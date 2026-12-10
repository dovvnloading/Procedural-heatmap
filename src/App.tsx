import { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  ArrowDownToLine,
  ArrowRight,
  Box,
  Check,
  ChevronDown,
  CircleHelp,
  Columns2,
  Download,
  FileJson,
  FolderOpen,
  Grid2X2,
  Grip,
  Image,
  Layers3,
  LoaderCircle,
  MapPin,
  Maximize2,
  MousePointer2,
  Mountain,
  Move,
  Plus,
  Redo2,
  Save,
  Settings2,
  Shuffle,
  Square,
  Undo2,
  Upload,
  Waves,
  X,
  Zap,
} from "lucide-react";
import type {
  Appearance,
  FieldLayer,
  FieldPoint,
  FieldResult,
  LayerParams,
  Projection,
} from "./types";
import {
  DEFAULT_PARAMS,
  makeLayer,
  PRESETS,
  presetDocument,
  uid,
  type StudioDocument,
} from "./presets";
import { useField, useStudio, generateExport } from "./state";
import { computeField } from "./engine/field";
import { paletteGradient, renderFieldPixels } from "./engine/palettes";
import { importPoints, importRaster } from "./io/imports";
import {
  exportProject,
  hydrateProject,
  parseProject,
  serializeProject,
} from "./io/project";
import {
  downloadBlob,
  exportContoursSVG,
  exportCSV,
  exportPNG,
  exportPNG16,
} from "./io/export";
import { createDemoMesh, importMesh } from "./mesh/import";
import { bakeMeshAsync } from "./mesh/signals-client";
import { createHeightfieldMesh, exportColoredMesh } from "./mesh/export";
import FieldViewport from "./components/FieldViewport";
import SurfaceViewport from "./components/SurfaceViewport";
import Histogram from "./components/Histogram";
import Inspector, { LayerIcon } from "./components/Inspector";
import {
  IconButton,
  Modal,
  NumericInput,
  Select,
  Slider,
  Toggle,
} from "./components/Controls";

type View = "field" | "surface" | "split";
type ExportFormat = "png" | "png16" | "gray" | "csv" | "rawcsv" | "svg" | "ply" | "obj";
const FILE_ACCEPT =
  ".png,.jpg,.jpeg,.webp,.avif,.bmp,.gif,.svg,.obj,.stl,.ply,.glb,.gltf,.csv,.tsv,.json,.geojson";
const FORMATS: {
  id: ExportFormat;
  name: string;
  detail: string;
  badge: string;
}[] = [
  {
    id: "png",
    name: "Color heatmap",
    detail: "Palette, contours & relief",
    badge: "PNG",
  },
  {
    id: "png16",
    name: "16-bit heightmap",
    detail: "65,536 grayscale levels",
    badge: "PNG · 16",
  },
  {
    id: "gray",
    name: "Grayscale mask",
    detail: "Linear scalar field",
    badge: "PNG · 8",
  },
  {
    id: "svg",
    name: "Vector contours",
    detail: "Editable isoline paths",
    badge: "SVG",
  },
  {
    id: "csv",
    name: "Scalar samples",
    detail: "Float32 scalar grid",
    badge: "CSV",
  },
  {
    id: "rawcsv",
    name: "Raw scalar samples",
    detail: "Before output levels & normalization",
    badge: "CSV · RAW",
  },
  {
    id: "ply",
    name: "Vertex-colored mesh",
    detail: "Geometry, RGB & scalar data",
    badge: "PLY",
  },
  {
    id: "obj",
    name: "Colored mesh (OBJ)",
    detail: "Geometry & vertex RGB",
    badge: "OBJ",
  },
];

function Logo() {
  return <Grid2X2 size={22} strokeWidth={1.8} aria-hidden="true" />;
}

function ExportPreview({
  field,
  appearance,
}: {
  field: FieldResult | null;
  appearance: Appearance;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!field || !ref.current) return;
    const size = 192;
    const values = new Float32Array(size * size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const sx = Math.round((x * (field.width - 1)) / (size - 1));
        const sy = Math.round((y * (field.height - 1)) / (size - 1));
        values[y * size + x] = field.values[sy * field.width + sx];
      }
    }
    ref.current
      .getContext("2d")
      ?.putImageData(
        new ImageData(
          new Uint8ClampedArray(
            renderFieldPixels(values, size, size, appearance),
          ),
          size,
          size,
        ),
        0,
        0,
      );
  }, [field, appearance]);
  return (
    <canvas
      ref={ref}
      width={192}
      height={192}
      role="img"
      aria-label="Current field preview"
    />
  );
}

function PresetThumb({ id }: { id: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const doc = presetDocument(id),
      c = canvas.current;
    if (!c) return;
    const field = computeField(
      doc.layers,
      { ...doc.settings, resolution: 64 },
      [],
    );
    c.width = 64;
    c.height = 64;
    c.getContext("2d")!.putImageData(
      new ImageData(
        new Uint8ClampedArray(
          renderFieldPixels(field.values, 64, 64, {
            ...doc.appearance,
            contours: false,
            shade: false,
          }),
        ),
        64,
        64,
      ),
      0,
      0,
    );
  }, [id]);
  return (
    <span className={`preset-thumb thumb-${id}`}>
      <canvas ref={canvas} />
      {id === "curvature" && <Box size={21} />}{" "}
      {id === "vehicle" && <Activity size={22} />}
    </span>
  );
}

export default function App() {
  const {
    doc,
    update: writeDocument,
    undo,
    redo,
    canUndo,
    canRedo,
    saveStatus,
    ready,
  } = useStudio();
  const currentDoc = useRef(doc);
  currentDoc.current = doc;
  const update = useCallback(
    (fn: (d: StudioDocument) => StudioDocument, key?: string) => {
      writeDocument((previous) => {
        const next = fn(previous);
        currentDoc.current = next;
        return next;
      }, key);
    },
    [writeDocument],
  );
  const operation = useRef(0);
  const bakeController = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      operation.current++;
      bakeController.current?.abort();
      exportController.current?.abort();
    },
    [],
  );
  const { field, computing, error } = useField(doc);
  const [selectedId, setSelectedId] = useState(doc.layers[0]?.id || "");
  const [selectedPoint, setSelectedPoint] = useState<string | null>(null);
  const [view, setView] = useState<View>("field");
  const [tool, setTool] = useState("inspect");
  const projection = doc.projection;
  const setProjection = (projection: Projection) =>
    update((d) => ({ ...d, projection }));
  const heightScale = doc.heightScale;
  const setHeightScale = (heightScale: number) =>
    update((d) => ({ ...d, heightScale }), "terrain-height");
  const [wireframe, setWireframe] = useState(false);
  const [zoom, setZoom] = useState(1),
    [resetKey, setResetKey] = useState(0),
    [repeat, setRepeat] = useState(false);
  const [inspect, setInspect] = useState<{
    x: number;
    y: number;
    value: number;
  } | null>(null);
  const [modal, setModal] = useState<
    "add" | "export" | "help" | "import" | null
  >(null);
  const [projectMenu, setProjectMenu] = useState(false),
    [mobilePanel, setMobilePanel] = useState<"inputs" | "canvas" | "controls">(
      "canvas",
    );
  const [toast, setToast] = useState<{ text: string; kind?: "error" } | null>(
    null,
  );
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [busy, setBusy] = useState(""),
    [dragging, setDragging] = useState(false);
  const [exportFormat, setExportFormat] = useState<ExportFormat>("png"),
    [exportSize, setExportSize] = useState(2048),
    [exporting, setExporting] = useState(false);
  const input = useRef<HTMLInputElement>(null),
    dragCounter = useRef(0);
  const [exportDone, setExportDone] = useState(false);
  const exportController = useRef<AbortController | null>(null);
  const [exportAsset, setExportAsset] = useState<{
    url: string;
    name: string;
  } | null>(null);
  useEffect(
    () => () => {
      if (exportAsset) URL.revokeObjectURL(exportAsset.url);
    },
    [exportAsset],
  );
  useEffect(() => {
    if (modal !== "export") setExportAsset(null);
  }, [modal]);
  const selected = doc.layers.find((l) => l.id === selectedId);
  const pointLayer =
    selected && (selected.type === "radial" || selected.type === "data")
      ? selected
      : doc.layers.find(
          (l) => (l.type === "radial" || l.type === "data") && l.enabled,
        );

  const notify = useCallback((text: string, kind?: "error") => {
    setToast({ text, kind });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(
      () => setToast(null),
      kind === "error" ? 8000 : 4000,
    );
  }, []);
  useEffect(() => {
    if (!doc.layers.some((l) => l.id === selectedId))
      setSelectedId(doc.layers[0]?.id || "");
  }, [doc.layers, selectedId]);
  useEffect(
    () => () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    },
    [],
  );

  const patchLayer = useCallback(
    (id: string, patch: Partial<FieldLayer>, key?: string) =>
      update(
        (d) => ({
          ...d,
          layers: d.layers.map((l) => (l.id === id ? { ...l, ...patch } : l)),
        }),
        key,
      ),
    [update],
  );
  const patchParams = (patch: Partial<LayerParams>, key?: string) => {
    if (selected)
      patchLayer(
        selected.id,
        { params: { ...selected.params, ...patch } },
        key,
      );
  };
  const patchPoint = (patch: Partial<FieldPoint>) => {
    if (!pointLayer || !selectedPoint) return;
    patchLayer(
      pointLayer.id,
      {
        points: pointLayer.points.map((p) =>
          p.id === selectedPoint ? { ...p, ...patch } : p,
        ),
      },
      "point-edit",
    );
  };
  const deletePoint = () => {
    if (pointLayer && selectedPoint) {
      patchLayer(pointLayer.id, {
        points: pointLayer.points.filter((p) => p.id !== selectedPoint),
      });
      setSelectedPoint(null);
    }
  };
  function addPoint(x: number, y: number) {
    if (doc.layers.reduce((n, l) => n + l.points.length, 0) >= 10000) {
      notify("A project supports up to 10,000 influence points.", "error");
      return;
    }
    const point: FieldPoint = { id: uid(), x, y, strength: 1, radius: 0.15 };
    if (pointLayer) {
      patchLayer(pointLayer.id, { points: [...pointLayer.points, point] });
      setSelectedId(pointLayer.id);
    } else {
      if (doc.layers.length >= 64) {
        notify("A project supports up to 64 layers.", "error");
        return;
      }
      const layer = makeLayer("radial", { blend: "add", points: [point] });
      update((d) => ({ ...d, layers: [...d.layers, layer] }));
      setSelectedId(layer.id);
    }
    setSelectedPoint(point.id);
  }
  function movePoint(id: string, x: number, y: number) {
    if (pointLayer)
      patchLayer(
        pointLayer.id,
        {
          points: pointLayer.points.map((p) =>
            p.id === id ? { ...p, x, y } : p,
          ),
        },
        `move-${id}`,
      );
  }
  function chooseTool(next: string) {
    setTool(next);
    if (next === "source" && pointLayer) setSelectedId(pointLayer.id);
  }
  function fit() {
    setZoom(1);
    setResetKey((k) => k + 1);
  }
  function randomize() {
    update((d) => ({
      ...d,
      settings: {
        ...d.settings,
        seed: crypto.getRandomValues(new Uint32Array(1))[0] % 1000000,
      },
    }));
  }
  function changeAppearance<K extends keyof Appearance>(
    key: K,
    value: Appearance[K],
  ) {
    update(
      (d) => ({ ...d, appearance: { ...d.appearance, [key]: value } }),
      `appearance-${key}`,
    );
  }

  async function applyPreset(id: string) {
    const request = ++operation.current;
    bakeController.current?.abort();
    const controller = new AbortController();
    bakeController.current = controller;
    const startedWith = currentDoc.current;
    try {
      const next = presetDocument(id);
      setBusy(id === "curvature" ? "Analyzing surface" : "");
      if (id === "curvature") {
        const mesh = createDemoMesh("torus"),
          projection = mesh.uvs ? "uv" : "xy";
        const source = await bakeMeshAsync(
          mesh,
          "curvature",
          512,
          projection,
          controller.signal,
        );
        if (request !== operation.current) return;
        if (currentDoc.current !== startedWith) {
          notify(
            "The project changed while the example was loading. Your edits were kept.",
          );
          return;
        }
        next.mesh = mesh;
        next.sources = [source];
        next.layers = [
          makeLayer("curvature", {
            name: "Surface curvature",
            params: { ...DEFAULT_PARAMS, sourceId: source.id },
          }),
        ];
        next.projection = projection;
        setView("surface");
      } else if (id === "vehicle") {
        next.mesh = createDemoMesh("vehicle");
        next.projection = "uv";
        setView("surface");
      } else setView("field");
      update(() => next);
      setSelectedId(next.layers[0]?.id || "");
      setSelectedPoint(null);
      setTool("inspect");
      fit();
      setMobilePanel("canvas");
    } catch (e) {
      if (
        request !== operation.current ||
        (e instanceof Error && e.name === "AbortError")
      )
        return;
      notify(
        e instanceof Error ? e.message : "Could not open preset.",
        "error",
      );
    } finally {
      if (request === operation.current) setBusy("");
    }
  }
  function addLayer(type: FieldLayer["type"]) {
    if (doc.layers.length >= 64) {
      notify("A project supports up to 64 layers.", "error");
      return;
    }
    if (type === "image" || type === "data") {
      setModal("import");
      return;
    }
    if (type === "curvature") {
      setModal(null);
      if (doc.mesh) void bake("curvature");
      else {
        notify("Import a mesh to analyze its surface.");
        input.current?.click();
      }
      return;
    }
    const layer = makeLayer(type, {
      blend: doc.layers.length ? "add" : "normal",
      opacity: type === "noise" && doc.layers.length ? 0.35 : 1,
    });
    update((d) => ({ ...d, layers: [...d.layers, layer] }));
    setSelectedId(layer.id);
    setSelectedPoint(null);
    setModal(null);
    if (type === "radial") {
      setTool("source");
      notify("Click the field or surface to place influence points.");
    }
  }
  function duplicateLayer() {
    if (!selected) return;
    if (
      doc.layers.length >= 64 ||
      doc.layers.reduce((n, l) => n + l.points.length, 0) +
        selected.points.length >
        10000
    ) {
      notify(
        "Duplicating this layer would exceed the 64-layer or 10,000-point limit.",
        "error",
      );
      return;
    }
    const clone = {
      ...selected,
      id: uid(),
      name: `${selected.name} copy`,
      params: { ...selected.params },
      points: selected.points.map((p) => ({ ...p, id: uid() })),
    };
    update((d) => ({ ...d, layers: [...d.layers, clone] }));
    setSelectedId(clone.id);
  }
  function deleteLayer() {
    if (!selected) return;
    update((d) => ({
      ...d,
      layers: d.layers.filter((l) => l.id !== selectedId),
    }));
  }
  function reorderLayer(dir: number) {
    if (!selected) return;
    update((d) => {
      const layers = [...d.layers],
        i = layers.findIndex((l) => l.id === selectedId),
        j = i + dir;
      if (j < 0 || j >= layers.length) return d;
      [layers[i], layers[j]] = [layers[j], layers[i]];
      return { ...d, layers };
    });
  }
  async function bake(mode: "curvature" | "height" | "slope") {
    if (!doc.mesh) return;
    if (
      doc.layers.length >= 64 ||
      doc.sources.length >= 32 ||
      doc.sources.reduce((n, s) => n + s.width * s.height, 0) +
        Math.min(1024, doc.settings.resolution) ** 2 >
        16 * 1024 * 1024
    ) {
      notify(
        "This bake would exceed the project capacity. Remove unused layers or sources first.",
        "error",
      );
      return;
    }
    const request = ++operation.current;
    bakeController.current?.abort();
    const controller = new AbortController();
    bakeController.current = controller;
    const startedWith = currentDoc.current;
    setBusy(`Baking ${mode}`);
    try {
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => resolve()),
      );
      const source = await bakeMeshAsync(
        doc.mesh,
        mode,
        Math.min(1024, doc.settings.resolution),
        projection,
        controller.signal,
      );
      if (request !== operation.current) return;
      if (currentDoc.current !== startedWith) {
        notify(
          "The project changed during the bake. Run the bake again to use the current settings.",
        );
        return;
      }
      const layer = makeLayer("curvature", {
        name: `Surface ${mode}`,
        params: { ...DEFAULT_PARAMS, sourceId: source.id },
      });
      update((d) => ({
        ...d,
        sources: [...d.sources, source],
        layers: [...d.layers, layer],
      }));
      setSelectedId(layer.id);
      notify(
        `${mode.charAt(0).toUpperCase() + mode.slice(1)} baked into a field layer.`,
      );
    } catch (e) {
      if (
        request !== operation.current ||
        (e instanceof Error && e.name === "AbortError")
      )
        return;
      notify(
        e instanceof Error ? e.message : "Could not bake surface.",
        "error",
      );
    } finally {
      if (request === operation.current) setBusy("");
    }
  }

  async function handleFiles(files: File[]) {
    if (!files.length) return;
    const request = ++operation.current;
    bakeController.current?.abort();
    exportController.current?.abort();
    setModal(null);
    setProjectMenu(false);
    for (const file of files) {
      if (request !== operation.current) break;
      const startedWith = currentDoc.current;
      const checkImport = () => {
        if (request !== operation.current)
          throw new DOMException("Import superseded", "AbortError");
        if (currentDoc.current !== startedWith)
          throw new Error(
            "The project changed during import. Your edits were kept; import the file again.",
          );
      };
      setBusy(`Importing ${file.name}`);
      try {
        if (file.size > 128 * 1024 * 1024)
          throw new Error("Files must be smaller than 128 MB.");
        const ext = file.name.split(".").pop()?.toLowerCase() || "";
        if (["obj", "stl", "ply", "glb", "gltf"].includes(ext)) {
          const mesh = await importMesh(file);
          checkImport();
          update((d) => ({ ...d, mesh, projection: mesh.uvs ? "uv" : "xy" }));
          setView("surface");
          fit();
          notify(
            `${mesh.name} · ${mesh.vertexCount.toLocaleString()} vertices loaded`,
          );
        } else if (["csv", "tsv", "json", "geojson"].includes(ext)) {
          const text = await file.text();
          checkImport();
          const json = ext === "json" ? JSON.parse(text) : null;
          if (
            json &&
            typeof json === "object" &&
            !Array.isArray(json) &&
            "version" in json &&
            "layers" in json
          ) {
            const project = parseProject(text),
              hydrated = hydrateProject(project);
            update(() => ({
              name: project.name,
              layers: project.layers,
              settings: project.settings,
              appearance: project.appearance,
              sources: hydrated.sources,
              mesh: hydrated.mesh || null,
              projection: hydrated.projection,
              heightScale: hydrated.heightScale,
            }));
            setSelectedId(project.layers[0]?.id || "");
            setView(hydrated.mesh ? "surface" : "field");
            fit();
            notify("Project restored, including its source assets.");
          } else {
            const points = importPoints(text),
              layer = makeLayer("data", {
                name: file.name.replace(/\.[^.]+$/, ""),
                points,
              });
            update((d) => {
              if (d.layers.length >= 64)
                throw new Error("A project supports up to 64 layers.");
              if (
                d.layers.reduce((n, l) => n + l.points.length, 0) +
                  points.length >
                10000
              )
                throw new Error("A project supports 10,000 points in total.");
              return { ...d, layers: [...d.layers, layer] };
            });
            setSelectedId(layer.id);
            setView("field");
            notify(
              `${points.length.toLocaleString()} weighted points imported and normalized to the field.`,
            );
          }
        } else {
          const source = await importRaster(file),
            layer = makeLayer("image", {
              name: file.name.replace(/\.[^.]+$/, ""),
              params: { ...DEFAULT_PARAMS, sourceId: source.id },
            });
          checkImport();
          update((d) => {
            if (d.layers.length >= 64)
              throw new Error("A project supports up to 64 layers.");
            if (d.sources.length >= 32)
              throw new Error("A project supports up to 32 raster sources.");
            if (
              d.sources.reduce((n, s) => n + s.width * s.height, 0) +
                source.width * source.height >
              16 * 1024 * 1024
            )
              throw new Error(
                "A project supports 16 million raster samples. Remove unused sources before importing.",
              );
            return {
              ...d,
              sources: [...d.sources, source],
              layers: [...d.layers, layer],
            };
          });
          setSelectedId(layer.id);
          setView("field");
          notify(`${source.name} · ${source.width} × ${source.height} loaded`);
        }
        setMobilePanel("canvas");
      } catch (e) {
        if (e instanceof Error && e.name === "AbortError") break;
        notify(
          e instanceof Error ? e.message : `Could not import ${file.name}.`,
          "error",
        );
      }
    }
    if (request === operation.current) setBusy("");
    if (input.current) input.current.value = "";
  }

  const safeName = () =>
    doc.name
      .trim()
      .replace(/[^a-zA-Z0-9_-]+/g, "-")
      .replace(/^-|-$/g, "")
      .toLowerCase() || "heatmap";
  function saveProject() {
    try {
      downloadBlob(
        new Blob(
          [
            exportProject(
              serializeProject({
                ...doc,
                name: doc.name.trim() || "Untitled field",
              }),
            ),
          ],
          { type: "application/json" },
        ),
        `${safeName()}.heatmap.json`,
      );
      notify("Project downloaded with its source assets.");
    } catch (e) {
      notify(
        e instanceof Error ? e.message : "Could not save project.",
        "error",
      );
    }
    setProjectMenu(false);
  }
  function openExport() {
    if (busy || !ready || !field || error) {
      if (busy)
        notify(
          "Wait for the current import or surface bake to finish before exporting.",
        );
      return;
    }
    setProjectMenu(false);
    setExportDone(false);
    setExportAsset(null);
    setModal("export");
  }
  async function runExport() {
    if (busy || !field || error) return;
    exportController.current?.abort();
    const controller = new AbortController();
    exportController.current = controller;
    setExporting(true);
    setExportDone(false);
    setExportAsset(null);
    try {
      const res =
        (exportFormat === "csv" || exportFormat === "rawcsv") ? Math.min(exportSize, 1024) : exportSize;
      const generated = await generateExport(doc, res, controller.signal, exportFormat === "rawcsv");
      let blob: Blob,
        extension: string = exportFormat;
      if (exportFormat === "png") {
        blob = await exportPNG(generated, doc.appearance);
        extension = "png";
      } else if (exportFormat === "gray") {
        blob = await exportPNG(
          generated,
          { ...doc.appearance, opacity: 1 },
          true,
        );
        extension = "png";
      } else if (exportFormat === "png16") {
        blob = await exportPNG16(generated);
        extension = "png";
      } else if (exportFormat === "svg")
        blob = exportContoursSVG(generated, doc.appearance.contourCount);
      else if (exportFormat === "csv" || exportFormat === "rawcsv") { blob = exportCSV(generated); extension = "csv"; }
      else {
        blob = exportColoredMesh(
          doc.mesh || createHeightfieldMesh(generated, heightScale),
          generated,
          doc.appearance.palette,
          doc.mesh ? projection : "uv",
          exportFormat,
        );
      }
      if (controller.signal.aborted)
        throw new DOMException("Export cancelled", "AbortError");
      const name = `${safeName()}-${exportFormat}-${res}.${extension}`;
      setExportAsset({ url: URL.createObjectURL(blob), name });
      downloadBlob(blob, name);
      setExportDone(true);
      notify(`${FORMATS.find((f) => f.id === exportFormat)?.name} exported.`);
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") {
        notify("Export cancelled.");
        return;
      }
      notify(
        e instanceof Error
          ? e.message
          : "Export failed. Try a lower resolution.",
        "error",
      );
    } finally {
      if (exportController.current === controller) {
        exportController.current = null;
        setExporting(false);
      }
    }
  }

  const shortcutRef = useRef({
    saveProject,
    openExport,
    deletePoint,
    deleteLayer,
    chooseTool,
  });
  shortcutRef.current = {
    saveProject,
    openExport,
    deletePoint,
    deleteLayer,
    chooseTool,
  };
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.defaultPrevented || modal || !ready) return;
      const el = e.target as HTMLElement;
      if (e.key === "Escape" && projectMenu) {
        e.preventDefault();
        setProjectMenu(false);
        document
          .querySelector<HTMLButtonElement>(".project-menu-button")
          ?.focus();
        return;
      }
      const editable =
        ["INPUT", "SELECT", "TEXTAREA"].includes(el.tagName) ||
        el.isContentEditable;
      if (e.metaKey || e.ctrlKey) {
        const key = e.key.toLowerCase();
        if (key === "s" || key === "e") {
          e.preventDefault();
          if (key === "s") shortcutRef.current.saveProject();
          else shortcutRef.current.openExport();
        } else if (key === "z" && !editable) {
          e.preventDefault();
          e.shiftKey ? redo() : undo();
        }
        return;
      }
      if (editable) return;
      if (e.key === "Escape") {
        setTool("inspect");
        setSelectedPoint(null);
        setProjectMenu(false);
      }
      if (e.key.toLowerCase() === "v") setTool("inspect");
      if (e.key.toLowerCase() === "h") setTool("pan");
      if (e.key.toLowerCase() === "b") shortcutRef.current.chooseTool("source");
      if (e.key.toLowerCase() === "f") fit();
      if (e.key.toLowerCase() === "l") setModal("add");
      if (e.key === "2") setView("field");
      if (e.key === "3") setView("surface");
      if (e.key === "4") setView("split");
      if (e.key === "?" || e.key === "/") setModal("help");
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        if (selectedPoint) shortcutRef.current.deletePoint();
      }
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [modal, undo, redo, selectedPoint, ready, projectMenu]);

  const visiblePoints = pointLayer?.enabled
    ? pointLayer.points.slice(0, 200)
    : [];
  if (
    pointLayer?.enabled &&
    selectedPoint &&
    !visiblePoints.some((p) => p.id === selectedPoint)
  ) {
    const selectedHandle = pointLayer.points.find(
      (p) => p.id === selectedPoint,
    );
    if (selectedHandle) visiblePoints.push(selectedHandle);
  }
  useEffect(() => {
    if (
      selectedPoint &&
      !pointLayer?.points.some((p) => p.id === selectedPoint)
    )
      setSelectedPoint(null);
  }, [pointLayer, selectedPoint]);
  useEffect(() => {
    setInspect(null);
  }, [field, view]);
  const underlay =
    doc.sources.find((s) => s.id === selected?.params.sourceId && s.rgba) ||
    doc.sources.find((s) => s.rgba);
  const fieldView = (
    <FieldViewport
      field={field}
      computing={computing}
      fieldError={error}
      appearance={doc.appearance}
      tool={tool}
      points={visiblePoints}
      selectedPoint={selectedPoint}
      onSelectPoint={(id) => {
        setSelectedPoint(id);
        if (pointLayer) setSelectedId(pointLayer.id);
      }}
      onPoint={addPoint}
      onMovePoint={movePoint}
      onInspect={setInspect}
      zoom={zoom}
      onZoom={setZoom}
      resetKey={resetKey}
      repeat={repeat}
      underlay={underlay}
    />
  );
  const surfaceView = (
    <SurfaceViewport
      field={field}
      computing={computing}
      fieldError={error}
      appearance={doc.appearance}
      mesh={doc.mesh}
      projection={projection}
      heightScale={heightScale}
      wireframe={wireframe}
      onPoint={addPoint}
      tool={tool}
      resetKey={resetKey}
    />
  );

  return (
    <div
      className={`studio mobile-${mobilePanel}`}
      onDragEnter={(e) => {
        if (e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          dragCounter.current++;
          setDragging(true);
        }
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) e.preventDefault();
      }}
      onDragLeave={(e) => {
        if (e.dataTransfer.types.includes("Files")) {
          dragCounter.current--;
          if (dragCounter.current <= 0) setDragging(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        dragCounter.current = 0;
        setDragging(false);
        void handleFiles(Array.from(e.dataTransfer.files));
      }}
    >
      <input
        ref={input}
        type="file"
        accept={FILE_ACCEPT}
        multiple
        hidden
        onChange={(e) => void handleFiles(Array.from(e.target.files || []))}
      />
      <header className="app-header" inert={modal !== null}>
        <div className="brand" aria-label="Procedural Heatmap">
          <Logo />
          <span>Heatmap</span>
        </div>
        <div className="header-divider" />
        <div className="project-title">
          <div>
            <input
              aria-label="Project name"
              value={doc.name}
              maxLength={60}
              onChange={(e) =>
                update((d) => ({ ...d, name: e.target.value }), "project-name")
              }
            />
            <button
              className="project-menu-button"
              aria-label="Project menu"
              aria-expanded={projectMenu}
              onClick={() => setProjectMenu((v) => !v)}
            >
              <ChevronDown size={13} />
            </button>
          </div>
          {projectMenu && (
            <>
              <div
                className="menu-dismiss"
                onClick={() => setProjectMenu(false)}
              />
              <div className="project-menu">
                <label className="mobile-project-name">
                  Project name
                  <input
                    aria-label="Rename project"
                    value={doc.name}
                    maxLength={60}
                    onChange={(e) =>
                      update(
                        (d) => ({ ...d, name: e.target.value }),
                        "project-name",
                      )
                    }
                  />
                </label>
                <button
                  onClick={() => {
                    void applyPreset("terrain");
                    setProjectMenu(false);
                  }}
                >
                  <Plus size={14} />
                  New project
                </button>
                <button
                  onClick={() => {
                    input.current?.click();
                    setProjectMenu(false);
                  }}
                >
                  <FolderOpen size={14} />
                  Open project
                </button>
                <button onClick={saveProject}>
                  <Save size={14} />
                  Save project<kbd>⌘ S</kbd>
                </button>
                <span>{saveStatus}</span>
              </div>
            </>
          )}
        </div>
        <div
          className={`save-status ${saveStatus.startsWith("Session only") || saveStatus.includes("could not") ? "warning" : ""}`}
          role="status"
        >
          <span />
          {saveStatus}
        </div>
        <div className="header-actions">
          <IconButton
            label="Keyboard shortcuts and guide"
            onClick={() => setModal("help")}
          >
            <CircleHelp size={17} />
          </IconButton>
          <button
            className="button secondary import-button"
            onClick={() => setModal("import")}
          >
            <Upload size={15} />
            Import<span className="hide-small"> asset</span>
          </button>
          <button
            className="button primary"
            onClick={openExport}
            disabled={!field || !ready || Boolean(error) || Boolean(busy)}
          >
            <ArrowDownToLine size={15} />
            Export<span className="hide-small"> field</span>
            <ChevronDown size={12} />
          </button>
        </div>
      </header>

      <div className="workspace" inert={modal !== null}>
        <aside className="source-panel panel" aria-label="Inputs and examples">
          <div className="panel-heading">
            <span>
              <FolderOpen size={16} /> Inputs
            </span>
            <IconButton label="Import files" onClick={() => setModal("import")}>
              <Plus size={16} />
            </IconButton>
          </div>
          <div className="source-scroll">
            {!doc.mesh && !doc.sources.length && (
              <p className="empty-sources">
                Import an image, mesh, or dataset to combine with your field.
              </p>
            )}
            {doc.mesh && (
              <div className="source-card">
                <div className="source-art mesh">
                  <Box size={22} />
                </div>
                <button
                  className="source-title"
                  onClick={() => setView("surface")}
                >
                  <strong title={doc.mesh.name}>{doc.mesh.name}</strong>
                  <small>
                    {doc.mesh.vertexCount.toLocaleString()} vertices
                  </small>
                </button>
                <IconButton
                  label="Remove mesh"
                  onClick={() => update((d) => ({ ...d, mesh: null }))}
                >
                  <X size={12} />
                </IconButton>
              </div>
            )}
            {doc.sources.map((s) => (
              <div className="source-card" key={s.id}>
                <div className="source-art image">
                  <Image size={18} />
                </div>
                <button
                  className="source-title"
                  onClick={() => {
                    const l = doc.layers.find(
                      (l) => l.params.sourceId === s.id,
                    );
                    if (l) setSelectedId(l.id);
                    setView("field");
                  }}
                >
                  <strong title={s.name}>{s.name}</strong>
                  <small>
                    {s.width} × {s.height} <span>·</span>{" "}
                    {s.rgba ? "IMAGE" : "SIGNAL"}
                  </small>
                </button>
                <IconButton
                  label={`Remove ${s.name}`}
                  onClick={() =>
                    update((d) => ({
                      ...d,
                      sources: d.sources.filter((x) => x.id !== s.id),
                      layers: d.layers.filter(
                        (l) => l.params.sourceId !== s.id,
                      ),
                    }))
                  }
                >
                  <X size={12} />
                </IconButton>
              </div>
            ))}
            <button className="import-zone" onClick={() => setModal("import")}>
              <Upload size={18} />
              <span>Import files</span>
              <small>or drop them anywhere</small>
            </button>
            <div className="section-label presets-heading">
              <span>Examples</span>
              <span className="examples-note">replaces project · undoable</span>
            </div>
            <div className="preset-list">
              {PRESETS.map((p) => (
                <button
                  key={p.id}
                  className="preset"
                  onClick={() => void applyPreset(p.id)}
                  title={p.description}
                >
                  <PresetThumb id={p.id} />
                  <span>
                    <strong>{p.name}</strong>
                  </span>
                  <ArrowRight size={14} />
                </button>
              ))}
            </div>
          </div>
          <div className="field-settings">
            <div className="section-label">
              <span>Field settings</span>
              <Settings2 size={12} />
            </div>
            <Select
              label="Resolution"
              compact
              value={doc.settings.resolution}
              onChange={(v) =>
                update((d) => ({
                  ...d,
                  settings: { ...d.settings, resolution: Number(v) },
                }))
              }
              options={[
                ...(![256, 512, 1024, 2048].includes(doc.settings.resolution)
                  ? [
                      {
                        value: doc.settings.resolution,
                        label: `${doc.settings.resolution} × ${doc.settings.resolution}`,
                      },
                    ]
                  : []),
                { value: 256, label: "256 × 256" },
                { value: 512, label: "512 × 512" },
                { value: 1024, label: "1024 × 1024" },
                { value: 2048, label: "2048 × 2048" },
              ]}
            />
            <div className="seed-control">
              <label htmlFor="global-seed">Seed</label>
              <div>
                <NumericInput
                  id="global-seed"
                  min={-2147483648}
                  max={2147483647}
                  step={1}
                  value={doc.settings.seed}
                  onChange={(seed) =>
                    update(
                      (d) => ({ ...d, settings: { ...d.settings, seed } }),
                      "global-seed",
                    )
                  }
                />
                <IconButton label="Randomize seed" onClick={randomize}>
                  <Shuffle size={13} />
                </IconButton>
              </div>
            </div>
            <Toggle
              label="Seamless tiling"
              checked={doc.settings.seamless}
              onChange={(v) =>
                update((d) => ({
                  ...d,
                  settings: { ...d.settings, seamless: v },
                }))
              }
            />
            <Toggle
              label="Normalize range"
              checked={doc.settings.normalize}
              onChange={(v) =>
                update((d) => ({
                  ...d,
                  settings: { ...d.settings, normalize: v },
                }))
              }
            />
          </div>
        </aside>

        <main className="main-workspace">
          <div className="viewport-toolbar">
            <div
              className="view-tabs"
              role="tablist"
              aria-label="Workspace view"
            >
              {[
                { id: "field", name: "2D field", icon: <Square size={13} /> },
                { id: "surface", name: "3D surface", icon: <Box size={14} /> },
                { id: "split", name: "Compare", icon: <Columns2 size={14} /> },
              ].map((v) => (
                <button
                  key={v.id}
                  role="tab"
                  aria-label={v.name}
                  aria-selected={view === v.id}
                  id={`view-tab-${v.id}`}
                  aria-controls="field-view-panel"
                  tabIndex={view === v.id ? 0 : -1}
                  className={view === v.id ? "selected" : ""}
                  onKeyDown={(e) => {
                    const views: View[] = ["field", "surface", "split"];
                    let index = views.indexOf(view);
                    if (e.key === "ArrowRight")
                      index = (index + 1) % views.length;
                    else if (e.key === "ArrowLeft")
                      index = (index + views.length - 1) % views.length;
                    else if (e.key === "Home") index = 0;
                    else if (e.key === "End") index = views.length - 1;
                    else return;
                    e.preventDefault();
                    setView(views[index]);
                    document
                      .getElementById(`view-tab-${views[index]}`)
                      ?.focus();
                  }}
                  onClick={() => setView(v.id as View)}
                >
                  {v.icon}
                  <span>{v.name}</span>
                </button>
              ))}
            </div>
            <div className="toolbar-actions">
              <IconButton
                label="Undo (Ctrl/⌘ Z)"
                disabled={!canUndo}
                onClick={undo}
              >
                <Undo2 size={15} />
              </IconButton>
              <IconButton
                label="Redo (Ctrl/⌘ Shift Z)"
                disabled={!canRedo}
                onClick={redo}
              >
                <Redo2 size={15} />
              </IconButton>
              <span className="toolbar-separator" />
              <IconButton label="Fit view (F)" onClick={fit}>
                <Maximize2 size={15} />
              </IconButton>
              <button
                className="zoom-label"
                aria-label="Reset zoom and fit view"
                onClick={fit}
              >
                {view === "surface" ? "ORBIT" : `${Math.round(zoom * 100)}%`}
              </button>
            </div>
          </div>
          <div
            className={`viewport-area view-${view}`}
            id="field-view-panel"
            role="tabpanel"
            aria-labelledby={`view-tab-${view}`}
            aria-busy={computing || Boolean(busy)}
          >
            <div className="viewport-topline">
              <div className="viewport-title">
                <span
                  className={`live-indicator ${computing ? "working" : ""}`}
                />
                <strong>
                  {doc.mesh && view !== "field"
                    ? doc.mesh.name
                    : "Scalar field"}
                </strong>
                <span className="viewport-title-separator">/</span>
                <span>{field && computing ? field.width : doc.settings.resolution}²</span>
              </div>
              <span className="computation-label">
                {computing ? (
                  <>
                    <LoaderCircle size={11} className="spinning" /> {field && field.width < doc.settings.resolution ? "Preview · refining" : "Updating"}
                  </>
                ) : error ? (
                  "Preview unavailable"
                ) : (
                  <>
                    <Check size={13} /> Up to date
                  </>
                )}
              </span>
            </div>
            <div
              className="floating-tools"
              role="toolbar"
              aria-label="Canvas tools"
            >
              <IconButton
                label="Inspect field (V)"
                active={tool === "inspect"}
                onClick={() => chooseTool("inspect")}
              >
                <MousePointer2 size={17} />
              </IconButton>
              <IconButton
                label="Add influence (B)"
                active={tool === "source"}
                onClick={() => chooseTool("source")}
              >
                <MapPin size={17} />
              </IconButton>
              <IconButton
                label="Pan view (H)"
                active={tool === "pan"}
                onClick={() => chooseTool("pan")}
              >
                <Move size={17} />
              </IconButton>
              <span />
              <IconButton
                label="Toggle grid"
                active={doc.appearance.grid}
                onClick={() => changeAppearance("grid", !doc.appearance.grid)}
              >
                <Grid2X2 size={16} />
              </IconButton>
              <IconButton
                label="Toggle isolines"
                active={doc.appearance.contours}
                onClick={() =>
                  changeAppearance("contours", !doc.appearance.contours)
                }
              >
                <Waves size={17} />
              </IconButton>
              {view !== "surface" && (
                <IconButton
                  label="Repeat tile preview"
                  active={repeat}
                  onClick={() => setRepeat((v) => !v)}
                >
                  <Grip size={17} />
                </IconButton>
              )}
            </div>
            <div className="view-content">
              {view === "field" ? (
                fieldView
              ) : view === "surface" ? (
                surfaceView
              ) : (
                <>
                  <div className="split-pane">
                    {fieldView}
                    <span className="split-label">2D field</span>
                  </div>
                  <div className="split-pane">
                    {surfaceView}
                    <span className="split-label">3D surface</span>
                  </div>
                </>
              )}
            </div>
            {view !== "field" && (
              <div className="surface-controls">
                {doc.mesh ? (
                  <Select
                    compact
                    label="Projection"
                    value={projection}
                    onChange={(v) => setProjection(v as Projection)}
                    options={[
                      ...(projection === "triplanar"
                        ? [{ value: "triplanar", label: "Triplanar" }]
                        : []),
                      ...(doc.mesh.uvs
                        ? [{ value: "uv", label: "Mesh UVs" }]
                        : []),
                      { value: "xy", label: "Planar XY" },
                      { value: "xz", label: "Planar XZ" },
                      { value: "yz", label: "Planar YZ" },
                    ]}
                  />
                ) : (
                  <label className="height-control">
                    <Mountain size={14} />
                    Relief
                    <input
                      aria-label="Surface height"
                      type="range"
                      min="0"
                      max="1"
                      step=".01"
                      value={heightScale}
                      onChange={(e) => setHeightScale(Number(e.target.value))}
                    />
                    <span>{heightScale.toFixed(2)}</span>
                  </label>
                )}
                <IconButton
                  label="Surface wireframe"
                  active={wireframe}
                  onClick={() => setWireframe((v) => !v)}
                >
                  <Grid2X2 size={14} />
                </IconButton>
                {doc.mesh && (
                  <button
                    className="bake-button"
                    onClick={() => void bake("curvature")}
                  >
                    <Activity size={13} />
                    Bake curvature
                  </button>
                )}
              </div>
            )}
            <div className="color-legend">
              <span>0.00</span>
              <div
                style={{ background: paletteGradient(doc.appearance.palette) }}
              >
                <i />
                <i />
                <i />
                <i />
                <i />
              </div>
              <span>1.00</span>
              <small>Value</small>
            </div>
            {error && (
              <div className="field-error" role="alert">
                <strong>Could not generate field</strong>
                <span>{error}</span>
              </div>
            )}
            {busy && (
              <div className="busy-indicator">
                <LoaderCircle size={16} className="spinning" />
                {busy}
              </div>
            )}
          </div>
          <div className="analysis-panel">
            <div className="histogram-block">
              <div className="analysis-label">
                <span>
                  <Activity size={14} /> Distribution
                </span>
              </div>
              <Histogram field={field} palette={doc.appearance.palette} />
              <div className="histogram-axis">
                <span>0.0</span>
                <span>0.5</span>
                <span>1.0</span>
              </div>
            </div>
            <div className="stat-block">
              <span>Mean</span>
              <strong>{field ? field.stats.mean.toFixed(3) : "—"}</strong>
              <small>field intensity</small>
            </div>
            <div className="stat-block">
              <span>Coverage</span>
              <strong>
                {field ? (field.stats.active * 100).toFixed(1) : "—"}
                <em>%</em>
              </strong>
              <small>above 0.50</small>
            </div>
            <div className="stat-block inspect-stat">
              <span>{inspect ? "Sample" : "Deviation"}</span>
              <strong>
                {inspect
                  ? inspect.value.toFixed(3)
                  : field
                    ? field.stats.std.toFixed(3)
                    : "—"}
              </strong>
              <small>
                {inspect
                  ? `X ${inspect.x.toFixed(2)} · Y ${inspect.y.toFixed(2)}`
                  : "standard deviation"}
              </small>
            </div>
          </div>
        </main>

        <Inspector
          doc={doc}
          field={field}
          computing={computing}
          selectedId={selectedId}
          onSelect={(id) => {
            setSelectedId(id);
            setSelectedPoint(null);
          }}
          update={update}
          patchLayer={patchLayer}
          patchParams={patchParams}
          onAdd={() => setModal("add")}
          onDuplicate={duplicateLayer}
          onDelete={deleteLayer}
          onReorder={reorderLayer}
          selectedPoint={selectedPoint}
          patchPoint={patchPoint}
          deletePoint={deletePoint}
          onBrush={() => chooseTool("source")}
          onBake={(mode) => void bake(mode)}
        />
      </div>
      <nav
        className="mobile-nav"
        aria-label="Workspace panels"
        inert={modal !== null}
      >
        <button
          aria-pressed={mobilePanel === "inputs"}
          className={mobilePanel === "inputs" ? "selected" : ""}
          onClick={() => setMobilePanel("inputs")}
        >
          <FolderOpen size={16} />
          Inputs
        </button>
        <button
          aria-pressed={mobilePanel === "canvas"}
          className={mobilePanel === "canvas" ? "selected" : ""}
          onClick={() => setMobilePanel("canvas")}
        >
          <Square size={16} />
          Canvas
        </button>
        <button
          aria-pressed={mobilePanel === "controls"}
          className={mobilePanel === "controls" ? "selected" : ""}
          onClick={() => setMobilePanel("controls")}
        >
          <SlidersIcon />
          Controls
        </button>
      </nav>
      <footer
        className={`statusbar ${saveStatus.startsWith("Session only") ? "has-save-warning" : ""}`}
        inert={modal !== null}
      >
        <div>
          <span className={`status-dot ${computing ? "working" : ""}`} />
          <span>
            {computing ? "Computing" : error ? "Field error" : "Ready"}
          </span>
          <span className="status-divider" />
          {field && (
            <span>
              {field.elapsed < 1000
                ? `${Math.round(field.elapsed)} ms`
                : `${(field.elapsed / 1000).toFixed(1)} s`}
            </span>
          )}
          <span className="status-divider" />
          <span>
            {doc.layers.filter((l) => l.enabled).length} active{" "}
            {doc.layers.filter((l) => l.enabled).length === 1
              ? "layer"
              : "layers"}
          </span>
        </div>
        <div>
          {saveStatus.startsWith("Session only") && (
            <button
              className="storage-warning"
              aria-label="Save project copy"
              onClick={saveProject}
            >
              <Download size={12} />
              Not saved · Download project
            </button>
          )}
          <span className="status-shortcuts">
            <kbd>V</kbd> Inspect <kbd>B</kbd> Influence <kbd>F</kbd> Fit
          </span>
          <span className="status-divider" />
          <button onClick={() => setModal("help")}>
            Shortcuts <kbd>?</kbd>
          </button>
        </div>
      </footer>

      {toast && (
        <div
          className={`toast ${toast.kind || ""}`}
          role={toast.kind === "error" ? "alert" : "status"}
        >
          {toast.kind === "error" ? (
            <Activity size={15} />
          ) : (
            <Check size={15} />
          )}
          <span>{toast.text}</span>
          <button
            aria-label="Dismiss notification"
            onClick={() => setToast(null)}
          >
            <X size={14} />
          </button>
        </div>
      )}
      {dragging && (
        <div className="drop-overlay">
          <Upload size={36} />
          <h2>Import files</h2>
          <p>Images · 3D meshes · point data · projects</p>
        </div>
      )}

      {modal === "add" && (
        <Modal title="Add a field layer" onClose={() => setModal(null)}>
          <p className="modal-intro">
            Every layer adds a controllable signal. Combine them to build the
            field you need.
          </p>
          <div className="layer-picker">
            {[
              {
                type: "noise",
                name: "Procedural noise",
                desc: "Fractals, ridges, billows, and cellular patterns.",
              },
              {
                type: "radial",
                name: "Point influence",
                desc: "Place weighted sources with distance falloff.",
              },
              {
                type: "gradient",
                name: "Directional gradient",
                desc: "A precise linear ramp or periodic wave.",
              },
              {
                type: "image",
                name: "Image signal",
                desc: "Extract luminance, color, or an alpha mask.",
              },
              {
                type: "data",
                name: "Point dataset",
                desc: "Map CSV, JSON, or GeoJSON point coordinates.",
              },
              {
                type: "curvature",
                name: "Mesh analysis",
                desc: "Bake surface curvature, height, or slope.",
              },
            ].map((item) => (
              <button
                key={item.type}
                onClick={() => addLayer(item.type as FieldLayer["type"])}
              >
                <span>
                  <LayerIcon type={item.type as FieldLayer["type"]} size={21} />
                </span>
                <strong>{item.name}</strong>
                <p>{item.desc}</p>
                <Plus size={15} />
              </button>
            ))}
          </div>
        </Modal>
      )}

      {modal === "import" && (
        <Modal title="Import files" onClose={() => setModal(null)} wide>
          <div
            className="import-dialog-zone"
            onClick={() => input.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                input.current?.click();
              }
            }}
          >
            <Upload size={28} />
            <strong>Drop your files here</strong>
            <p>or choose files from your device</p>
            <span className="button primary">
              Browse files <ArrowRight size={14} />
            </span>
          </div>
          <div className="format-guide">
            <div>
              <Image size={19} />
              <strong>Images & masks</strong>
              <span>PNG, JPG, WebP, SVG, AVIF, BMP, GIF</span>
              <p>
                Read luminance or individual channels. Images are capped at 2048
                px per side.
              </p>
            </div>
            <div>
              <Box size={19} />
              <strong>3D geometry</strong>
              <span>GLB, glTF, OBJ, STL, PLY</span>
              <p>
                Project a field or bake geometry signals. glTF assets must be
                embedded in the file.
              </p>
            </div>
            <div>
              <MapPin size={19} />
              <strong>Point data</strong>
              <span>CSV, TSV, JSON, GeoJSON</span>
              <p>
                Columns: x, y, strength, radius. Coordinates are normalized. Up
                to 10,000 points.
              </p>
            </div>
          </div>
          <div className="import-foot">
            <span>
              <Zap size={13} />
              Files are processed on this device.
            </span>
            <button
              onClick={() =>
                downloadBlob(
                  new Blob(
                    [
                      "x,y,strength,radius\n0.25,0.3,1,0.15\n0.7,0.45,0.8,0.2\n0.5,0.8,0.65,0.15\n",
                    ],
                    { type: "text/csv" },
                  ),
                  "heatmap-points-example.csv",
                )
              }
            >
              <Download size={13} />
              Example CSV
            </button>
          </div>
          <div className="demo-meshes">
            <span>Try a sample surface</span>
            {(["sphere", "torus", "vehicle"] as const).map((kind) => (
              <button
                key={kind}
                onClick={() => {
                  const mesh = createDemoMesh(kind);
                  update((d) => ({ ...d, mesh, projection: "uv" }));
                  setView("surface");
                  setModal(null);
                  setMobilePanel("canvas");
                  fit();
                }}
              >
                <Box size={12} />
                {kind}
              </button>
            ))}
          </div>
        </Modal>
      )}

      {modal === "export" && (
        <Modal
          title="Export field"
          onClose={() => {
            exportController.current?.abort();
            setModal(null);
          }}
          wide
        >
          <div className="export-layout">
            <div className="export-options">
              {FORMATS.map((f) => (
                <button
                  className={`export-option ${exportFormat === f.id ? "selected" : ""}`}
                  aria-pressed={exportFormat === f.id}
                  key={f.id}
                  disabled={exporting}
                  onClick={() => {
                    setExportFormat(f.id);
                    setExportDone(false);
                    setExportAsset(null);
                  }}
                >
                  <span className="radio-indicator">
                    {exportFormat === f.id && <span />}
                  </span>
                  <span>
                    <strong>{f.name}</strong>
                    <small>{f.detail}</small>
                  </span>
                  <em>{f.badge}</em>
                </button>
              ))}
            </div>
            <div className="export-settings">
              <div className="export-preview">
                <ExportPreview
                  field={field}
                  appearance={
                    exportFormat === "gray" || exportFormat === "png16"
                      ? {
                          ...doc.appearance,
                          palette: "mono",
                          contours: false,
                          shade: false,
                          opacity: 1,
                        }
                      : doc.appearance
                  }
                />
                <div>
                  <strong>{doc.name || "Untitled field"}</strong>
                  <small>
                    Current field · {doc.settings.resolution} ×{" "}
                    {doc.settings.resolution}
                  </small>
                </div>
              </div>
              <Select
                label="Export resolution"
                disabled={exporting}
                value={
                  (exportFormat === "csv" || exportFormat === "rawcsv")
                    ? Math.min(exportSize, 1024)
                    : exportSize
                }
                onChange={(v) => {
                  setExportSize(Number(v));
                  setExportDone(false);
                }}
                options={(exportFormat === "csv" || exportFormat === "rawcsv"
                  ? [256, 512, 1024]
                  : [256, 512, 1024, 2048, 4096]
                ).map((n) => ({
                  value: n,
                  label: `${n} × ${n}${n === 4096 ? " · 4K" : ""}`,
                }))}
              />
              <p className="export-note">
                {exportFormat === "png16"
                  ? "A genuine 16-bit grayscale PNG. Output levels are applied; colors, isolines, and relief are excluded."
                  : exportFormat === "svg"
                    ? "Editable contour paths sampled at up to 1024². The SVG viewBox preserves your selected resolution."
                    : exportFormat === "rawcsv"
                      ? "Raw composited Float32 samples before global normalization, levels, inversion or gamma. CSV is capped at 1024²."
                    : exportFormat === "csv"
                      ? "One row per field scanline; comma-separated scalar values with an upper-left origin. CSV is capped at 1024²."
                      : exportFormat === "ply" || exportFormat === "obj"
                        ? doc.mesh
                          ? "Exports the original geometry with the current field mapped to vertex colors. PLY also preserves scalar values."
                          : "Exports the displaced 3D terrain on a 4 × 4 unit domain, using the surface relief setting. The mesh has 180 segments per side and field vertex colors."
                        : exportFormat === "gray"
                          ? "An 8-bit linear grayscale mask from the processed field. Palette and display effects are excluded."
                          : "Exports the field with your palette, isolines, and relief. Source imagery, grid, and influence handles are excluded."}
              </p>
              <div className="export-meta">
                <span>Output range</span>
                <strong>{exportFormat === "rawcsv" ? "Unmapped scalar values" : "0.000 → 1.000"}</strong>
                <span>Destination</span>
                <strong>Local download</strong>
              </div>
            </div>
          </div>
          <div className="modal-footer">
            <span>
              {exportDone ? (
                <>
                  <Check size={14} />
                  Export ready
                </>
              ) : (
                <>
                  <Layers3 size={14} />
                  Your project remains editable.
                </>
              )}
            </span>
            <div className="export-actions">
              {exportDone && exportAsset && (
                <a
                  className="button secondary"
                  href={exportAsset.url}
                  download={exportAsset.name}
                >
                  <Download size={13} />
                  Download file
                </a>
              )}
              {exporting && (
                <button
                  className="button secondary"
                  onClick={() => exportController.current?.abort()}
                >
                  Cancel
                </button>
              )}
              <button
                className="button primary"
                disabled={
                  exporting || !field || Boolean(error) || Boolean(busy)
                }
                onClick={() => void runExport()}
              >
                {exporting ? (
                  <>
                    <LoaderCircle className="spinning" size={15} />
                    Generating export…
                  </>
                ) : (
                  <>
                    <Download size={15} />
                    {exportDone ? "Export again" : "Generate & download"}
                  </>
                )}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {modal === "help" && (
        <Modal title="Help & shortcuts" onClose={() => setModal(null)} wide>
          <div className="guide-intro">
            <Logo />
            <p>
              Shape scalar fields for worlds, materials, and geometry. Start
              with a preset, layer your signals, and move between a flat map and
              a surface.
            </p>
          </div>
          <div className="guide-columns">
            <section>
              <h3>Your workflow</h3>
              <ol>
                <li>
                  <strong>Start with a source.</strong> Generate a field, drop
                  an image, import a mesh, or bring weighted point data.
                </li>
                <li>
                  <strong>Compose signals.</strong> Add layers and control their
                  generators. Layers apply from the bottom of the stack to the
                  top.
                </li>
                <li>
                  <strong>Read the result.</strong> Inspect exact values,
                  contours, and the distribution. Normalize, remap levels, or
                  adjust gamma.
                </li>
                <li>
                  <strong>Use it anywhere.</strong> Export a mask, 16-bit
                  heightmap, contours, raw values, or a colored mesh.
                </li>
              </ol>
              <p className="guide-caveat">
                Surface curvature is a normal-variation proxy. Fields are
                authored signals, not simulated temperatures, engineering
                stresses, or rigging weights.
              </p>
            </section>
            <section>
              <h3>Keyboard & navigation</h3>
              <div className="shortcut-list">
                {[
                  ["V", "Inspect a value"],
                  ["B", "Place an influence"],
                  ["H", "Pan the 2D canvas"],
                  ["F", "Fit / reset the view"],
                  ["L", "Add a layer"],
                  ["2 / 3 / 4", "Field / surface / compare"],
                  ["⌘ / Ctrl Z", "Undo · Shift to redo"],
                  ["⌘ / Ctrl S", "Save editable project"],
                  ["⌘ / Ctrl E", "Export field"],
                  ["Delete", "Remove selected influence"],
                ].map(([key, label]) => (
                  <div key={key}>
                    <span>{label}</span>
                    <kbd>{key}</kbd>
                  </div>
                ))}
              </div>
              <p className="field-note">
                3D: drag to orbit, right-drag to pan, scroll to zoom. To move an
                influence, drag its handle in the 2D field.
              </p>
            </section>
          </div>
          <div className="guide-footer">
            <span>
              Local autosave keeps your workspace on this browser. Download a
              project for a portable backup.
            </span>
            <a
              href="https://github.com/dovvnloading/Procedural-heatmap"
              target="_blank"
              rel="noreferrer"
            >
              Source & documentation <ArrowRight size={13} />
            </a>
          </div>
        </Modal>
      )}
    </div>
  );
}

function SlidersIcon() {
  return <Settings2 size={16} />;
}
