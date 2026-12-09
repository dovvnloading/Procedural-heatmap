import type {
  Appearance,
  FieldLayer,
  FieldSettings,
  LayerParams,
  RasterSource,
  MeshData,
  Projection,
} from "./types";

export interface StudioDocument {
  name: string;
  layers: FieldLayer[];
  settings: FieldSettings;
  appearance: Appearance;
  sources: RasterSource[];
  mesh: MeshData | null;
  projection: Projection;
  heightScale: number;
}

let counter = 0;
export const uid = () =>
  `f-${Date.now().toString(36)}-${(++counter).toString(36)}`;
export const DEFAULT_PARAMS: LayerParams = {
  scale: 3.6,
  octaves: 5,
  persistence: 0.5,
  lacunarity: 2,
  warp: 0.7,
  seed: 0,
  noiseKind: "fbm",
  radius: 0.22,
  falloff: 2,
  distanceMode: "gaussian",
  angle: 0,
  offset: 0,
  channel: "luminance",
  invert: false,
  contrast: 1,
};
export function makeLayer(
  type: FieldLayer["type"],
  overrides: Partial<FieldLayer> = {},
): FieldLayer {
  const names = {
    noise: "Fractal noise",
    radial: "Point influence",
    gradient: "Linear gradient",
    image: "Image signal",
    data: "Point data",
    curvature: "Surface signal",
  };
  return {
    id: uid(),
    name: names[type],
    type,
    enabled: true,
    opacity: 1,
    blend: "normal",
    params: { ...DEFAULT_PARAMS },
    points: [],
    ...overrides,
  };
}
export const DEFAULT_SETTINGS: FieldSettings = {
  resolution: 512,
  seed: 2847,
  seamless: false,
  normalize: true,
  invert: false,
  gamma: 1,
  min: 0,
  max: 1,
};
export const DEFAULT_APPEARANCE: Appearance = {
  palette: "thermal",
  contours: true,
  contourCount: 16,
  grid: false,
  shade: true,
  opacity: 1,
};
export const PRESETS = [
  {
    id: "terrain",
    name: "Terrain density",
    use: "WORLD BUILDING",
    color: "#83cbbc",
    description: "Warped fractal terrain with fine ridge detail.",
  },
  {
    id: "proximity",
    name: "Proximity field",
    use: "DISTANCE & PLACEMENT",
    color: "#dab868",
    description: "Weighted sources with smooth distance falloff.",
  },
  {
    id: "curvature",
    name: "Surface curvature",
    use: "MESH ANALYSIS",
    color: "#b899da",
    description: "Read changes in surface normals on a mesh.",
  },
  {
    id: "vehicle",
    name: "Impact zones",
    use: "SURFACE AUTHORING",
    color: "#ec956b",
    description: "Author influence zones on a demonstration vehicle.",
  },
  {
    id: "cellular",
    name: "Cell structure",
    use: "MATERIAL MASKS",
    color: "#a7cba0",
    description: "Cellular distances for organic surface masks.",
  },
  {
    id: "flow",
    name: "Directional flow",
    use: "DENSITY & FLOW",
    color: "#90b9db",
    description: "A directional gradient shaped by fractal noise.",
  },
];

export function presetDocument(id: string): StudioDocument {
  const doc: StudioDocument = {
    name: "Terrain study",
    layers: [],
    settings: { ...DEFAULT_SETTINGS },
    appearance: { ...DEFAULT_APPEARANCE },
    sources: [],
    mesh: null,
    projection: "xy",
    heightScale: 0.32,
  };
  if (id === "terrain") {
    doc.layers = [
      makeLayer("noise", {
        name: "Terrain foundation",
        params: { ...DEFAULT_PARAMS, scale: 3.1, warp: 0.78, octaves: 5 },
      }),
      makeLayer("noise", {
        name: "Fine ridge detail",
        blend: "multiply",
        opacity: 0.24,
        params: {
          ...DEFAULT_PARAMS,
          scale: 12,
          warp: 0.18,
          noiseKind: "ridged",
          octaves: 3,
          seed: 91,
        },
      }),
    ];
  } else if (id === "proximity" || id === "vehicle") {
    doc.name = id === "vehicle" ? "Impact study" : "Proximity study";
    doc.layers = [
      makeLayer("radial", {
        name: id === "vehicle" ? "Surface influence" : "Distance sources",
        params: {
          ...DEFAULT_PARAMS,
          radius: id === "vehicle" ? 0.24 : 0.27,
          falloff: 2,
        },
        points: [
          { id: uid(), x: 0.28, y: 0.3, strength: 1, radius: 0.15 },
          { id: uid(), x: 0.69, y: 0.42, strength: 0.85, radius: 0.15 },
          { id: uid(), x: 0.45, y: 0.76, strength: 0.7, radius: 0.15 },
        ],
      }),
    ];
    doc.appearance.shade = id === "vehicle";
    doc.appearance.contourCount = 12;
  } else if (id === "cellular") {
    doc.name = "Cell structure";
    doc.settings.seed = 732;
    doc.layers = [
      makeLayer("noise", {
        name: "Cellular network",
        params: {
          ...DEFAULT_PARAMS,
          noiseKind: "cellular",
          scale: 8,
          warp: 0.18,
          contrast: 1.2,
        },
      }),
    ];
    doc.appearance.palette = "ice";
    doc.appearance.contourCount = 10;
  } else if (id === "flow") {
    doc.name = "Directional study";
    doc.layers = [
      makeLayer("gradient", {
        name: "Directional ramp",
        params: { ...DEFAULT_PARAMS, angle: 35 },
      }),
      makeLayer("noise", {
        name: "Flow variation",
        blend: "multiply",
        opacity: 0.78,
        params: { ...DEFAULT_PARAMS, scale: 4.8, warp: 1.3 },
      }),
    ];
    doc.appearance.palette = "viridis";
  } else {
    doc.name = "Curvature study";
    doc.layers = [
      makeLayer("noise", {
        name: "Surface variation",
        params: { ...DEFAULT_PARAMS, scale: 3, noiseKind: "ridged" },
      }),
    ];
    doc.appearance.palette = "magma";
    doc.appearance.contours = false;
  }
  return doc;
}
