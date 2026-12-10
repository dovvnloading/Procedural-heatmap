import { useEffect, useId, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { Appearance, FieldResult, MeshData, Projection } from "../types";
import { paletteColor } from "../engine/palettes";
import { contourCount } from "../engine/contours";

export interface SurfaceViewportProps {
  field: FieldResult | null;
  computing?: boolean;
  fieldError?: string;
  appearance: Appearance;
  mesh: MeshData | null;
  projection: Projection;
  heightScale: number;
  wireframe: boolean;
  onPoint?: (x: number, y: number) => void;
  tool?: string;
  resetKey?: number;
}

const vertexShader = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vLocalPosition;
  varying vec3 vLocalNormal;
  varying vec3 vViewNormal;
  varying vec3 vViewPosition;
  void main() {
    vUv = uv;
    vLocalPosition = position;
    vLocalNormal = normal;
    vViewNormal = normalize(normalMatrix * normal);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vViewPosition = -mv.xyz;
    gl_Position = projectionMatrix * mv;
  }
`;

const fragmentShader = /* glsl */ `
  uniform sampler2D fieldMap;
  uniform vec2 fieldSize;
  uniform sampler2D paletteMap;
  uniform vec3 boundMin;
  uniform vec3 boundSize;
  uniform int projectionMode;
  uniform float contourCount;
  uniform float fieldOpacity;
  uniform bool useContours;
  uniform bool useShade;
  varying vec2 vUv;
  varying vec3 vLocalPosition;
  varying vec3 vLocalNormal;
  varying vec3 vViewNormal;
  varying vec3 vViewPosition;
  float signalAt(vec2 uv) {
    vec2 sampleUv = (clamp(uv, 0.0, 1.0) * (fieldSize - 1.0) + 0.5) / fieldSize;
    vec2 encoded = texture2D(fieldMap, sampleUv).rg;
    return encoded.r * (65280.0 / 65535.0) + encoded.g * (255.0 / 65535.0);
  }
  void main() {
    vec3 p = (vLocalPosition - boundMin) / max(boundSize, vec3(0.000001));
    float signalValue;
    if (projectionMode == 0) signalValue = signalAt(vec2(vUv.x, 1.0 - vUv.y));
    else if (projectionMode == 1) signalValue = signalAt(vec2(p.x, 1.0 - p.y));
    else if (projectionMode == 2) signalValue = signalAt(vec2(p.x, 1.0 - p.z));
    else if (projectionMode == 3) signalValue = signalAt(vec2(p.z, 1.0 - p.y));
    else {
      vec3 w = abs(normalize(vLocalNormal)); w /= max(w.x + w.y + w.z, 0.000001);
      signalValue = signalAt(vec2(p.z, 1.0 - p.y)) * w.x + signalAt(vec2(p.x, 1.0 - p.z)) * w.y + signalAt(vec2(p.x, 1.0 - p.y)) * w.z;
    }
    vec3 color = texture2D(paletteMap, vec2(clamp(signalValue, 0.0, 1.0), 0.5)).rgb;
    if (useContours) {
      float level = signalValue * (contourCount + 1.0);
      float edge = abs(level - clamp(floor(level + 0.5), 1.0, contourCount));
      float lineWidth = max(fwidth(level), 0.012);
      float contour = 1.0 - smoothstep(lineWidth * 0.38, lineWidth * 1.05, edge);
      color *= 1.0 - contour * 0.24;
    }
    color = mix(vec3(0.31, 0.33, 0.37), color, fieldOpacity);
    vec3 n = normalize(vViewNormal) * (gl_FrontFacing ? 1.0 : -1.0);
    if (useShade) {
      float key = max(dot(n, normalize(vec3(-0.5, 0.8, 1.0))), 0.0);
      float fill = max(dot(n, normalize(vec3(0.8, 0.1, -0.4))), 0.0);
      float rim = pow(1.0 - max(dot(n, normalize(vViewPosition)), 0.0), 3.0);
      color = color * (0.66 + key * 0.35 + fill * 0.13) + vec3(0.05, 0.06, 0.08) * rim;
    }
    gl_FragColor = vec4(color, 1.0);
  }
`;

interface SceneState {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  object: THREE.Mesh | null;
  wire: THREE.Mesh | null;
  grid: THREE.GridHelper;
  material: THREE.ShaderMaterial;
  fieldTexture: THREE.DataTexture;
  paletteTexture: THREE.DataTexture;
  invalidate: () => void;
  reset: () => void;
}

function makeFieldTexture(field: FieldResult | null) {
  const values = field?.values ?? new Float32Array([0.5, 0.5, 0.5, 0.5]);
  const bytes = new Uint8Array(values.length * 4);
  for (let i = 0; i < values.length; i++) {
    const n = Math.round(Math.min(1, Math.max(0, values[i])) * 65535);
    bytes[i * 4] = n >> 8;
    bytes[i * 4 + 1] = n & 255;
    bytes[i * 4 + 3] = 255;
  }
  const texture = new THREE.DataTexture(
    bytes,
    field?.width ?? 2,
    field?.height ?? 2,
  );
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

function makePaletteTexture(palette: string) {
  const bytes = new Uint8Array(256 * 4);
  for (let i = 0; i < 256; i++) {
    bytes.set(paletteColor(i / 255, palette), i * 4);
    bytes[i * 4 + 3] = 255;
  }
  const texture = new THREE.DataTexture(bytes, 256, 1);
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

function heightAt(field: FieldResult | null, x: number, y: number) {
  if (!field) return 0;
  const px = x * (field.width - 1),
    py = y * (field.height - 1);
  const x0 = Math.floor(px),
    y0 = Math.floor(py),
    x1 = Math.min(x0 + 1, field.width - 1),
    y1 = Math.min(y0 + 1, field.height - 1);
  const a = px - x0,
    b = py - y0;
  return (
    (field.values[y0 * field.width + x0] * (1 - a) +
      field.values[y0 * field.width + x1] * a) *
      (1 - b) +
    (field.values[y1 * field.width + x0] * (1 - a) +
      field.values[y1 * field.width + x1] * a) *
      b
  );
}

function geometryFor(
  mesh: MeshData | null,
  field: FieldResult | null,
  heightScale: number,
) {
  if (mesh) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      "position",
      new THREE.BufferAttribute(mesh.positions, 3),
    );
    if (mesh.indices)
      geometry.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
    if (mesh.normals)
      geometry.setAttribute(
        "normal",
        new THREE.BufferAttribute(mesh.normals, 3),
      );
    else geometry.computeVertexNormals();
    geometry.setAttribute(
      "uv",
      new THREE.BufferAttribute(
        mesh.uvs ?? new Float32Array(mesh.vertexCount * 2),
        2,
      ),
    );
    return geometry;
  }
  const resolution = Math.min(180, field?.width ?? 128);
  const geometry = new THREE.PlaneGeometry(
    4,
    4,
    resolution - 1,
    resolution - 1,
  );
  geometry.rotateX(-Math.PI / 2);
  const positions = geometry.getAttribute("position"),
    uv = geometry.getAttribute("uv");
  for (let i = 0; i < positions.count; i++)
    positions.setY(
      i,
      heightAt(field, uv.getX(i), 1 - uv.getY(i)) * heightScale * 1.35,
    );
  positions.needsUpdate = true;
  geometry.computeVertexNormals();
  return geometry;
}

function removeObject(state: SceneState) {
  if (state.wire) {
    state.scene.remove(state.wire);
    (state.wire.material as THREE.Material).dispose();
    state.wire = null;
  }
  if (state.object) {
    state.scene.remove(state.object);
    state.object.geometry.dispose();
    state.object = null;
  }
}

export default function SurfaceViewport(props: SurfaceViewportProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const hintId = useId();
  const sceneRef = useRef<SceneState | null>(null);
  const latest = useRef(props);
  latest.current = props;
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(0);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: "high-performance",
      });
    } catch {
      setError(
        "3D rendering requires WebGL 2. The 2D field editor and all map exports remain available.",
      );
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setClearColor(0x111317, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.domElement.tabIndex = 0;
    renderer.domElement.setAttribute(
      "aria-label",
      "Interactive 3D heatmap. Drag to orbit, right-drag to pan, scroll to zoom. Keyboard: arrows pan, Shift and arrows orbit, plus and minus zoom, zero resets. With the source tool selected, Enter places a source at the view center.",
    );
    renderer.domElement.setAttribute("aria-describedby", hintId);
    renderer.domElement.setAttribute(
      "aria-keyshortcuts",
      "ArrowUp ArrowDown ArrowLeft ArrowRight + - 0 Enter",
    );
    renderer.domElement.setAttribute("role", "img");
    renderer.domElement.style.cssText =
      "display:block;width:100%;height:100%;touch-action:none";
    host.appendChild(renderer.domElement);
    const scene = new THREE.Scene(),
      camera = new THREE.PerspectiveCamera(39, 1, 0.01, 100);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.09;
    controls.minDistance = 1;
    controls.maxDistance = 24;
    controls.listenToKeyEvents(renderer.domElement);
    const grid = new THREE.GridHelper(16, 64, 0x454b55, 0x282d35);
    const gridMaterial = grid.material as THREE.Material;
    gridMaterial.transparent = true;
    gridMaterial.opacity = 0.4;
    scene.add(grid);
    const fieldTexture = makeFieldTexture(null),
      paletteTexture = makePaletteTexture(latest.current.appearance.palette);
    const material = new THREE.ShaderMaterial({
      vertexShader,
      fragmentShader,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
      uniforms: {
        fieldMap: { value: fieldTexture },
        fieldSize: { value: new THREE.Vector2(2, 2) },
        paletteMap: { value: paletteTexture },
        boundMin: { value: new THREE.Vector3() },
        boundSize: { value: new THREE.Vector3(1, 1, 1) },
        projectionMode: { value: 0 },
        contourCount: { value: 16 },
        useContours: { value: true },
        useShade: { value: true },
        fieldOpacity: { value: 1 },
      },
    });
    let frame = 0,
      disposed = false,
      contextLost = false;
    const render = () => {
      frame = 0;
      if (disposed || contextLost) return;
      // OrbitControls emits change while damping is active, scheduling only
      // the next needed frame. A settled viewport has no animation loop.
      controls.update();
      renderer.render(scene, camera);
    };
    const invalidate = () => {
      if (!frame && !disposed && !contextLost)
        frame = requestAnimationFrame(render);
    };
    const state: SceneState = {
      renderer,
      scene,
      camera,
      controls,
      object: null,
      wire: null,
      grid,
      material,
      fieldTexture,
      paletteTexture,
      invalidate,
      reset: () => {
        const bounds = new THREE.Box3(
          new THREE.Vector3(-2, 0, -2),
          new THREE.Vector3(2, 1, 2),
        );
        if (state.object) {
          state.object.updateMatrixWorld(true);
          bounds
            .copy(state.object.geometry.boundingBox!)
            .applyMatrix4(state.object.matrixWorld);
        }
        const center = bounds.getCenter(new THREE.Vector3());
        const direction = new THREE.Vector3(1, 0.85, 1).normalize();
        const right = new THREE.Vector3()
          .crossVectors(camera.up, direction)
          .normalize();
        const up = new THREE.Vector3()
          .crossVectors(direction, right)
          .normalize();
        const halfVertical = Math.tan(
          THREE.MathUtils.degToRad(camera.getEffectiveFOV()) / 2,
        );
        const halfHorizontal = halfVertical * Math.max(camera.aspect, 0.1);
        const padding = 1.2;
        let distance = controls.minDistance;
        // Each corner must fit at its own depth, rather than using a bounding sphere.
        for (const x of [bounds.min.x, bounds.max.x])
          for (const y of [bounds.min.y, bounds.max.y])
            for (const z of [bounds.min.z, bounds.max.z]) {
              const relative = new THREE.Vector3(x, y, z).sub(center);
              const depth = relative.dot(direction);
              distance = Math.max(
                distance,
                depth +
                  (padding * Math.abs(relative.dot(right))) / halfHorizontal,
                depth + (padding * Math.abs(relative.dot(up))) / halfVertical,
                depth + camera.near * 2,
              );
            }
        if (state.object) {
          const positions = state.object.geometry.getAttribute("position");
          const matrix = state.object.matrixWorld.elements;
          let occupiedDistance = controls.minDistance;
          // Empty box corners overestimate sparse shapes such as a torus knot.
          // Linear frustum constraints attain their extrema at triangle vertices.
          for (let i = 0; i < positions.count; i++) {
            const px = positions.getX(i),
              py = positions.getY(i),
              pz = positions.getZ(i);
            const x =
              matrix[0] * px +
              matrix[4] * py +
              matrix[8] * pz +
              matrix[12] -
              center.x;
            const y =
              matrix[1] * px +
              matrix[5] * py +
              matrix[9] * pz +
              matrix[13] -
              center.y;
            const z =
              matrix[2] * px +
              matrix[6] * py +
              matrix[10] * pz +
              matrix[14] -
              center.z;
            const depth = x * direction.x + y * direction.y + z * direction.z;
            occupiedDistance = Math.max(
              occupiedDistance,
              depth +
                (padding * Math.abs(x * right.x + y * right.y + z * right.z)) /
                  halfHorizontal,
              depth +
                (padding * Math.abs(x * up.x + y * up.y + z * up.z)) /
                  halfVertical,
              depth + camera.near * 2,
            );
          }
          if (Number.isFinite(occupiedDistance))
            distance = Math.min(distance, occupiedDistance);
        }
        // Fit must also work in narrow split views, where 24 units can be too close.
        controls.maxDistance = Math.max(24, distance * 2);
        camera.far = Math.max(100, distance * 4);
        camera.updateProjectionMatrix();
        distance = Math.max(controls.minDistance, distance);
        controls.target.copy(center);
        camera.position.copy(center).addScaledVector(direction, distance);
        camera.lookAt(center);
        controls.update();
        state.invalidate();
      },
    };
    state.reset();
    sceneRef.current = state;
    const resize = () => {
      const { width, height } = host.getBoundingClientRect();
      if (!width || !height) return;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      state.invalidate();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    resize();
    window.addEventListener("resize", resize);
    const change = state.invalidate;
    controls.addEventListener("change", change);
    let down: { id: number; x: number; y: number; moved: boolean } | null =
      null;
    const activePointers = new Set<number>();
    const pointerDown = (event: PointerEvent) => {
      activePointers.add(event.pointerId);
      if (event.button !== 0 || !event.isPrimary || activePointers.size !== 1)
        down = null;
      else
        down = {
          id: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          moved: false,
        };
      renderer.domElement.focus({ preventScroll: true });
    };
    const pointerMove = (event: PointerEvent) => {
      if (
        down?.id === event.pointerId &&
        Math.hypot(event.clientX - down.x, event.clientY - down.y) > 6
      )
        down.moved = true;
    };
    const pointerCancel = (event: PointerEvent) => {
      activePointers.delete(event.pointerId);
      down = null;
    };
    const placePointAt = (clientX: number, clientY: number) => {
      if (!state.object || !latest.current.field) return;
      const box = renderer.domElement.getBoundingClientRect();
      if (!box.width || !box.height) return;
      const pointer = new THREE.Vector2(
        ((clientX - box.left) / box.width) * 2 - 1,
        (-(clientY - box.top) / box.height) * 2 + 1,
      );
      const raycaster = new THREE.Raycaster();
      raycaster.setFromCamera(pointer, camera);
      const hit = raycaster.intersectObject(state.object)[0];
      if (!hit) return;
      const place = (x: number, y: number) =>
        latest.current.onPoint?.(
          Math.min(1, Math.max(0, x)),
          Math.min(1, Math.max(0, y)),
        );
      if (
        !latest.current.mesh ||
        (latest.current.projection === "uv" && latest.current.mesh.uvs)
      ) {
        if (hit.uv) place(hit.uv.x, 1 - hit.uv.y);
      } else {
        const local = state.object.worldToLocal(hit.point.clone());
        const { min, max } = latest.current.mesh.bounds;
        const x = (local.x - min[0]) / (max[0] - min[0] || 1),
          y = (local.y - min[1]) / (max[1] - min[1] || 1),
          z = (local.z - min[2]) / (max[2] - min[2] || 1);
        if (latest.current.projection === "xz") place(x, 1 - z);
        else if (latest.current.projection === "yz") place(z, 1 - y);
        else if (latest.current.projection === "triplanar") {
          // Triplanar has no unique UV. Match the shader's strongest normal
          // component so a click addresses the dominant visible projection.
          const normal =
            hit.normal ?? hit.face?.normal ?? new THREE.Vector3(0, 0, 1);
          const nx = Math.abs(normal.x),
            ny = Math.abs(normal.y),
            nz = Math.abs(normal.z);
          if (nx >= ny && nx >= nz) place(z, 1 - y);
          else if (ny >= nz) place(x, 1 - z);
          else place(x, 1 - y);
        } else place(x, 1 - y);
      }
    };
    const pointerUp = (event: PointerEvent) => {
      activePointers.delete(event.pointerId);
      const click = down;
      down = null;
      if (
        event.button !== 0 ||
        click?.id !== event.pointerId ||
        click.moved ||
        !["source", "point", "brush", "add"].includes(
          latest.current.tool ?? "",
        ) ||
        Math.hypot(event.clientX - click.x, event.clientY - click.y) > 6
      )
        return;
      placePointAt(event.clientX, event.clientY);
    };
    const keyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (["+", "=", "-", "_"].includes(event.key)) {
        event.preventDefault();
        const offset = camera.position.clone().sub(controls.target);
        const distance = Math.min(
          controls.maxDistance,
          Math.max(
            controls.minDistance,
            offset.length() *
              (event.key === "+" || event.key === "=" ? 0.9 : 1.1),
          ),
        );
        camera.position.copy(controls.target).add(offset.setLength(distance));
        controls.update();
        state.invalidate();
      } else if (event.key === "0") {
        event.preventDefault();
        state.reset();
      } else if (
        (event.key === "Enter" || event.key === " ") &&
        ["source", "point", "brush", "add"].includes(latest.current.tool ?? "")
      ) {
        event.preventDefault();
        if (event.repeat) return;
        const box = renderer.domElement.getBoundingClientRect();
        placePointAt(box.left + box.width / 2, box.top + box.height / 2);
      }
    };
    const lost = (event: Event) => {
      event.preventDefault();
      contextLost = true;
      cancelAnimationFrame(frame);
      frame = 0;
      setError(
        "The graphics connection was interrupted. Use the 2D view while the browser restores it.",
      );
    };
    const restored = () => {
      contextLost = false;
      setError(null);
      state.fieldTexture.needsUpdate = true;
      state.paletteTexture.needsUpdate = true;
      state.invalidate();
    };
    renderer.domElement.addEventListener("pointerdown", pointerDown);
    renderer.domElement.addEventListener("pointerup", pointerUp);
    renderer.domElement.addEventListener("pointermove", pointerMove);
    renderer.domElement.addEventListener("pointercancel", pointerCancel);
    renderer.domElement.addEventListener("keydown", keyDown);
    renderer.domElement.addEventListener("webglcontextlost", lost);
    renderer.domElement.addEventListener("webglcontextrestored", restored);
    state.invalidate();
    setReady((value) => value + 1);
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", resize);
      controls.removeEventListener("change", change);
      controls.dispose();
      removeObject(state);
      grid.geometry.dispose();
      gridMaterial.dispose();
      material.dispose();
      state.fieldTexture.dispose();
      state.paletteTexture.dispose();
      renderer.domElement.removeEventListener("pointerdown", pointerDown);
      renderer.domElement.removeEventListener("pointerup", pointerUp);
      renderer.domElement.removeEventListener("pointermove", pointerMove);
      renderer.domElement.removeEventListener("pointercancel", pointerCancel);
      renderer.domElement.removeEventListener("keydown", keyDown);
      renderer.domElement.removeEventListener("webglcontextlost", lost);
      renderer.domElement.removeEventListener("webglcontextrestored", restored);
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
      sceneRef.current = null;
    };
  }, [hintId]);

  useEffect(() => {
    const state = sceneRef.current;
    if (!state) return;
    state.fieldTexture.dispose();
    state.fieldTexture = makeFieldTexture(props.field);
    state.material.uniforms.fieldMap.value = state.fieldTexture;
    state.material.uniforms.fieldSize.value.set(
      props.field?.width ?? 2,
      props.field?.height ?? 2,
    );
    state.invalidate();
  }, [props.field, ready]);

  useEffect(() => {
    const state = sceneRef.current;
    if (!state) return;
    removeObject(state);
    const geometry = geometryFor(props.mesh, props.field, props.heightScale);
    const object = new THREE.Mesh(geometry, state.material);
    object.visible = !!props.field;
    geometry.computeBoundingBox();
    const box = geometry.boundingBox!;
    state.material.uniforms.boundMin.value.copy(box.min);
    state.material.uniforms.boundSize.value.copy(
      box.getSize(new THREE.Vector3()),
    );
    if (props.mesh) {
      const size = box.getSize(new THREE.Vector3()),
        scale = 4 / Math.max(size.x, size.y, size.z);
      object.scale.setScalar(scale);
      object.position
        .copy(box.getCenter(new THREE.Vector3()))
        .multiplyScalar(-scale);
      state.grid.position.y = (-size.y * scale) / 2 - 0.04;
    } else state.grid.position.y = -0.04;
    state.scene.add(object);
    state.object = object;
    state.invalidate();
  }, [
    props.mesh,
    props.mesh ? null : props.field,
    props.mesh ? null : props.heightScale,
    ready,
  ]);

  useEffect(() => {
    const state = sceneRef.current;
    if (!state?.object) return;
    if (state.wire) {
      state.scene.remove(state.wire);
      (state.wire.material as THREE.Material).dispose();
      state.wire = null;
    }
    if (props.wireframe) {
      const wire = new THREE.Mesh(
        state.object.geometry,
        new THREE.MeshBasicMaterial({
          color: 0x171a20,
          wireframe: true,
          transparent: true,
          opacity: 0.34,
          depthWrite: false,
        }),
      );
      wire.visible = !!props.field;
      wire.position.copy(state.object.position);
      wire.scale.copy(state.object.scale);
      state.scene.add(wire);
      state.wire = wire;
    }
    state.invalidate();
  }, [
    props.wireframe,
    props.mesh,
    props.mesh ? null : props.field,
    props.mesh ? null : props.heightScale,
    ready,
  ]);

  useEffect(() => {
    const state = sceneRef.current;
    if (!state) return;
    if (state.object) state.object.visible = !!props.field;
    if (state.wire) state.wire.visible = !!props.field;
    state.invalidate();
  }, [props.field, ready]);

  useEffect(() => {
    const state = sceneRef.current;
    if (!state) return;
    state.paletteTexture.dispose();
    state.paletteTexture = makePaletteTexture(props.appearance.palette);
    state.material.uniforms.paletteMap.value = state.paletteTexture;
    state.invalidate();
  }, [props.appearance.palette, ready]);

  useEffect(() => {
    const state = sceneRef.current;
    if (!state) return;
    state.material.uniforms.useContours.value = props.appearance.contours;
    state.material.uniforms.contourCount.value = contourCount(props.appearance.contourCount);
    state.material.uniforms.fieldOpacity.value = props.appearance.opacity;
    state.material.uniforms.useShade.value = props.appearance.shade;
    state.grid.visible = props.appearance.grid;
    const projection = props.mesh
      ? props.projection === "uv" && !props.mesh.uvs
        ? "xy"
        : props.projection
      : "uv";
    state.material.uniforms.projectionMode.value = {
      uv: 0,
      xy: 1,
      xz: 2,
      yz: 3,
      triplanar: 4,
    }[projection];
    state.invalidate();
  }, [props.appearance, props.projection, props.mesh, ready]);

  useEffect(() => {
    sceneRef.current?.reset();
  }, [props.resetKey, props.mesh, ready]);
  useEffect(() => {
    const state = sceneRef.current;
    if (!state) return;
    const placing = ["source", "point", "brush", "add"].includes(
      props.tool ?? "",
    );
    state.controls.enableRotate = !placing;
    state.controls.mouseButtons.LEFT =
      props.tool === "pan" ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE;
    state.controls.touches.ONE =
      props.tool === "pan" ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE;
    state.renderer.domElement.style.cursor = placing ? "crosshair" : "grab";
  }, [props.tool, ready]);

  return (
    <div
      className="surface-viewport"
      aria-busy={props.computing ?? !props.field}
      style={{
        width: "100%",
        height: "100%",
        position: "relative",
        overflow: "hidden",
      }}
    >
      <div ref={hostRef} style={{ width: "100%", height: "100%" }} />
      {error && (
        <div
          role="status"
          className="surface-error"
          style={{
            position: "absolute",
            inset: 0,
            display: "grid",
            placeContent: "center",
            gap: 8,
            padding: 32,
            textAlign: "center",
            background: "var(--viewport-bg, #111317)",
            color: "var(--muted, #9ba3af)",
            fontSize: 13,
            lineHeight: 1.7,
          }}
        >
          <strong style={{ color: "var(--text, #edf0f4)", fontSize: 17 }}>
            3D view unavailable
          </strong>
          {error}
        </div>
      )}
      {!error && !props.field && (
        <div className="field-loading surface-empty" role="status">
          {(props.computing ?? true) && !props.fieldError && (
            <span className="spinner" aria-hidden="true" />
          )}
          {props.fieldError
            ? "Field unavailable"
            : (props.computing ?? true)
              ? "Generating field"
              : "No field to display"}
        </div>
      )}
      {!error && (
        <div className="viewport-hint surface-hint" id={hintId}>
          {["source", "point", "brush", "add"].includes(props.tool ?? "")
            ? props.mesh && props.projection === "triplanar"
              ? "Click to add a source · Uses the dominant face direction"
              : "Click to add a source · Scroll to zoom"
            : props.tool === "pan"
              ? "Drag to pan · Scroll to zoom"
              : "Drag to rotate · Scroll to zoom · Right-drag to pan"}
        </div>
      )}
    </div>
  );
}

export { SurfaceViewport };
