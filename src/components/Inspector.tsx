import {
  ArrowDown,
  ArrowUp,
  Copy,
  Eye,
  EyeOff,
  Layers3,
  Plus,
  Trash2,
  Waves,
  MapPin,
  Image,
  Box,
  ArrowUpRight,
  SlidersHorizontal,
} from "lucide-react";
import type { FieldLayer, LayerParams, FieldPoint, FieldModifier, FieldResult } from "../types";
import { makeModifier, MAX_MODIFIERS } from "../engine/modifiers";
import type { StudioDocument } from "../presets";
import { PALETTES, paletteGradient } from "../engine/palettes";
import { MIN_CONTOURS, MAX_CONTOURS } from "../engine/contours";
import {
  IconButton,
  NumericInput,
  Section,
  Select,
  Slider,
  Toggle,
} from "./Controls";

export function LayerIcon({
  type,
  size = 16,
}: {
  type: FieldLayer["type"];
  size?: number;
}) {
  return type === "noise" ? (
    <Waves size={size} />
  ) : type === "radial" || type === "data" ? (
    <MapPin size={size} />
  ) : type === "image" ? (
    <Image size={size} />
  ) : type === "curvature" ? (
    <Box size={size} />
  ) : (
    <ArrowUpRight size={size} />
  );
}
export default function Inspector({
  doc,
  field,
  computing,
  selectedId,
  onSelect,
  update,
  patchLayer,
  patchParams,
  onAdd,
  onDuplicate,
  onDelete,
  onReorder,
  selectedPoint,
  patchPoint,
  deletePoint,
  onBrush,
  onBake,
}: {
  doc: StudioDocument;
  field: FieldResult | null;
  computing: boolean;
  selectedId: string;
  onSelect: (id: string) => void;
  update: (fn: (d: StudioDocument) => StudioDocument, key?: string) => void;
  patchLayer: (id: string, patch: Partial<FieldLayer>, key?: string) => void;
  patchParams: (patch: Partial<LayerParams>, key?: string) => void;
  onAdd: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onReorder: (dir: number) => void;
  selectedPoint: string | null;
  patchPoint: (patch: Partial<FieldPoint>) => void;
  deletePoint: () => void;
  onBrush: () => void;
  onBake: (mode: "curvature" | "height" | "slope") => void;
}) {
  const selected = doc.layers.find((l) => l.id === selectedId),
    point = selected?.points.find((p) => p.id === selectedPoint);
  const modifiers = selected?.modifiers ?? [];
  const setModifiers = (next: FieldModifier[], key?: string) => {
    if (selected) patchLayer(selected.id, { modifiers: next }, key);
  };
  const patchModifier = (index: number, modifier: FieldModifier, key?: string) => setModifiers(modifiers.map((m, i) => i === index ? modifier : m), key);
  const moveModifier = (index: number, direction: number) => {
    const next = [...modifiers], target = index + direction;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    setModifiers(next);
  };
  const param = <K extends keyof LayerParams>(key: K, value: LayerParams[K]) =>
    patchParams({ [key]: value }, `param-${key}`);
  const appearance = <K extends keyof StudioDocument["appearance"]>(
    key: K,
    value: StudioDocument["appearance"][K],
  ) =>
    update(
      (d) => ({ ...d, appearance: { ...d.appearance, [key]: value } }),
      `appearance-${key}`,
    );
  const setting = <K extends keyof StudioDocument["settings"]>(
    key: K,
    value: StudioDocument["settings"][K],
  ) =>
    update(
      (d) => ({ ...d, settings: { ...d.settings, [key]: value } }),
      `setting-${key}`,
    );
  return (
    <aside className="inspector panel" aria-label="Layers and controls">
      <div className="panel-heading">
        <span>
          <Layers3 size={16} /> Layers
        </span>
        <span className="count">{doc.layers.length}</span>
      </div>
      <div className="layer-stack">
        {[...doc.layers].reverse().map((layer) => (
          <div
            key={layer.id}
            className={`layer-row ${selectedId === layer.id ? "selected" : ""} ${!layer.enabled ? "disabled" : ""}`}
          >
            <button
              className="layer-select"
              onClick={() => onSelect(layer.id)}
              aria-pressed={selectedId === layer.id}
            >
              <span className="layer-type-icon">
                <LayerIcon type={layer.type} />
              </span>
              <span>
                <strong>{layer.name}</strong>
                <small>
                  {layer.type === "noise"
                    ? layer.params.noiseKind
                    : layer.type === "radial"
                      ? `${layer.points.length} points`
                      : layer.type}{" "}
                  <span>·</span>{" "}
                  {layer.enabled
                    ? `${Math.round(layer.opacity * 100)}%`
                    : "Hidden"}
                </small>
              </span>
            </button>
            <IconButton
              label={`${layer.enabled ? "Hide" : "Show"} ${layer.name}`}
              onClick={() => patchLayer(layer.id, { enabled: !layer.enabled })}
            >
              {layer.enabled ? <Eye size={14} /> : <EyeOff size={14} />}
            </IconButton>
          </div>
        ))}
        {!doc.layers.length && (
          <div className="empty-stack">Add a generator to begin.</div>
        )}
        <button className="add-layer" onClick={onAdd}>
          <Plus size={14} /> Add field layer <kbd>L</kbd>
        </button>
      </div>
      <div className="inspector-scroll">
        {selected && (
          <>
            <div className="selected-layer-heading">
              <div>
                <input
                  aria-label="Layer name"
                  value={selected.name}
                  maxLength={60}
                  onChange={(e) =>
                    patchLayer(
                      selected.id,
                      { name: e.target.value },
                      "layer-name",
                    )
                  }
                />
                <div className="layer-actions">
                  <IconButton
                    label="Move layer up"
                    disabled={
                      doc.layers.indexOf(selected) === doc.layers.length - 1
                    }
                    onClick={() => onReorder(1)}
                  >
                    <ArrowUp size={12} />
                  </IconButton>
                  <IconButton
                    label="Move layer down"
                    disabled={doc.layers.indexOf(selected) === 0}
                    onClick={() => onReorder(-1)}
                  >
                    <ArrowDown size={12} />
                  </IconButton>
                  <IconButton label="Duplicate layer" onClick={onDuplicate}>
                    <Copy size={12} />
                  </IconButton>
                  <IconButton label="Delete layer" onClick={onDelete}>
                    <Trash2 size={12} />
                  </IconButton>
                </div>
              </div>
            </div>
            <Section title="Generator" key={selected.id}>
              {selected.type === "noise" && (
                <>
                  <Select
                    label="Algorithm"
                    value={selected.params.noiseKind}
                    onChange={(v) =>
                      param("noiseKind", v as LayerParams["noiseKind"])
                    }
                    options={[
                      { value: "fbm", label: "Fractal Brownian motion" },
                      { value: "ridged", label: "Ridged multifractal" },
                      { value: "billow", label: "Billow noise" },
                      { value: "cellular", label: "Worley / cellular" },
                    ]}
                  />
                  <Slider
                    label="Frequency"
                    value={selected.params.scale}
                    min={0.5}
                    max={24}
                    step={0.1}
                    suffix="×"
                    onChange={(v) => param("scale", v)}
                    hint="Spatial frequency across the field. Higher values produce smaller features."
                  />
                  <Slider
                    label="Detail octaves"
                    value={selected.params.octaves}
                    min={1}
                    max={8}
                    step={1}
                    onChange={(v) => param("octaves", v)}
                  />
                  <Slider
                    label="Domain warp"
                    value={selected.params.warp}
                    min={0}
                    max={2}
                    step={0.01}
                    onChange={(v) => param("warp", v)}
                  />
                  <details className="advanced">
                    <summary>
                      Fractal parameters <SlidersHorizontal size={12} />
                    </summary>
                    <Slider
                      label="Persistence"
                      value={selected.params.persistence}
                      min={0}
                      max={1}
                      onChange={(v) => param("persistence", v)}
                    />
                    <Slider
                      label="Lacunarity"
                      value={selected.params.lacunarity}
                      min={1}
                      max={4}
                      step={0.1}
                      onChange={(v) => param("lacunarity", v)}
                    />
                    <label className="inline-input">
                      <span>Seed offset</span>
                      <NumericInput
                        aria-label="Layer seed offset"
                        min={-2147483648}
                        max={2147483647}
                        step={1}
                        value={selected.params.seed}
                        onChange={(v) => param("seed", v)}
                      />
                    </label>
                  </details>
                </>
              )}
              {(selected.type === "radial" ||
                (selected.type === "data" && selected.points.length > 0)) && (
                <>
                  <Select
                    label="Falloff model"
                    value={selected.params.distanceMode}
                    onChange={(v) =>
                      param("distanceMode", v as LayerParams["distanceMode"])
                    }
                    options={[
                      { value: "gaussian", label: "Gaussian density" },
                      { value: "linear", label: "Radial distance" },
                      { value: "inverse", label: "Inverse distance" },
                      { value: "nearest", label: "Nearest source" },
                    ]}
                  />
                  <Slider
                    label="Influence radius"
                    value={selected.params.radius}
                    min={0.02}
                    max={1}
                    onChange={(v) => param("radius", v)}
                  />
                  <Slider
                    label="Falloff exponent"
                    value={selected.params.falloff}
                    min={0.5}
                    max={6}
                    step={0.1}
                    onChange={(v) => param("falloff", v)}
                  />
                  <button className="subtle-action" onClick={onBrush}>
                    <Plus size={13} /> Add points <kbd>B</kbd>
                  </button>
                  <div className="point-summary">
                    <span>{selected.points.length} influence points</span>
                    {selected.points.length > 200 && (
                      <span>First 200 handles shown</span>
                    )}
                  </div>
                  {point && (
                    <div className="point-editor">
                      <div>
                        <span>Selected influence</span>
                        <IconButton
                          label="Delete selected influence"
                          onClick={deletePoint}
                        >
                          <Trash2 size={12} />
                        </IconButton>
                      </div>
                      <div className="coordinate-fields">
                        {(["x", "y"] as const).map((axis) => (
                          <label key={axis}>
                            {axis.toUpperCase()}
                            <NumericInput
                              aria-label={`Influence ${axis}`}
                              min={0}
                              max={1}
                              step={0.001}
                              value={point[axis]}
                              onChange={(v) => patchPoint({ [axis]: v })}
                            />
                          </label>
                        ))}
                      </div>
                      <Slider
                        label="Strength"
                        value={point.strength}
                        min={0}
                        max={3}
                        step={0.05}
                        onChange={(v) => patchPoint({ strength: v })}
                      />
                      <Slider
                        label="Point radius"
                        value={point.radius}
                        min={0.01}
                        max={0.5}
                        onChange={(v) => patchPoint({ radius: v })}
                      />
                    </div>
                  )}
                </>
              )}
              {selected.type === "gradient" && (
                <>
                  <Slider
                    label="Direction"
                    value={selected.params.angle}
                    min={0}
                    max={360}
                    step={1}
                    suffix="°"
                    onChange={(v) => param("angle", v)}
                  />
                  <Slider
                    label="Offset"
                    value={selected.params.offset}
                    min={-1}
                    max={1}
                    onChange={(v) => param("offset", v)}
                  />
                  <p className="field-note">
                    {doc.settings.seamless
                      ? "Tiling maps the ramp to a periodic wave."
                      : "A linear ramp across the normalized field."}
                  </p>
                </>
              )}
              {(selected.type === "image" ||
                selected.type === "curvature" ||
                (selected.type === "data" && !selected.points.length)) && (
                <>
                  <Select
                    label="Source"
                    value={selected.params.sourceId || ""}
                    onChange={(v) => param("sourceId", v)}
                    options={doc.sources.map((s) => ({
                      value: s.id,
                      label: s.name,
                    }))}
                  />
                  {selected.type === "image" && (
                    <Select
                      label="Channel"
                      value={selected.params.channel}
                      onChange={(v) =>
                        param("channel", v as LayerParams["channel"])
                      }
                      options={[
                        "luminance",
                        "red",
                        "green",
                        "blue",
                        "alpha",
                      ].map((v) => ({
                        value: v,
                        label: v.charAt(0).toUpperCase() + v.slice(1),
                      }))}
                    />
                  )}
                  {selected.type === "curvature" && (
                    <>
                      <p className="field-note">
                        Geometry-derived signal, baked into the current
                        projection.
                      </p>
                      <div className="bake-actions">
                        {(["curvature", "height", "slope"] as const).map(
                          (mode) => (
                            <button key={mode} onClick={() => onBake(mode)}>
                              {mode}
                            </button>
                          ),
                        )}
                      </div>
                    </>
                  )}
                </>
              )}
            </Section>
            <Section title="Modifiers" defaultOpen={false}>
              {modifiers.map((modifier, i) => (
                <div className="advanced" key={i}>
                  <Select label={`Modifier ${i + 1}`} value={modifier.kind}
                    onChange={v => patchModifier(i, makeModifier(v as FieldModifier["kind"]))}
                    options={[
                      { value: "smooth", label: "Smooth curve" },
                      { value: "threshold", label: "Threshold" },
                      { value: "terrace", label: "Terrace" },
                      { value: "levels", label: "Levels" },
                      { value: "invert", label: "Invert" },
                    ]} />
                  {modifier.kind === "threshold" && <>
                    <Slider label="Threshold" min={0} max={1} value={modifier.cutoff} onChange={v => patchModifier(i, { ...modifier, cutoff: v }, `modifier-${i}-cutoff`)} />
                    <Slider label="Softness" min={0} max={1} value={modifier.softness} onChange={v => patchModifier(i, { ...modifier, softness: v }, `modifier-${i}-softness`)} />
                  </>}
                  {modifier.kind === "terrace" && <Slider label="Terrace steps" min={1} max={64} step={1} value={modifier.steps} onChange={v => patchModifier(i, { ...modifier, steps: v }, `modifier-${i}-steps`)} />}
                  {modifier.kind === "levels" && <>
                    <Slider label="Modifier black point" min={0} max={Math.max(0, modifier.high - .01)} value={modifier.low} onChange={v => patchModifier(i, { ...modifier, low: Math.min(v, modifier.high - .0001) }, `modifier-${i}-low`)} />
                    <Slider label="Modifier white point" min={Math.min(1, modifier.low + .01)} max={1} value={modifier.high} onChange={v => patchModifier(i, { ...modifier, high: Math.max(v, modifier.low + .0001) }, `modifier-${i}-high`)} />
                  </>}
                  <div className="bake-actions">
                    <IconButton label={`Move modifier ${i + 1} up`} disabled={i === 0} onClick={() => moveModifier(i, -1)}><ArrowUp size={12}/></IconButton>
                    <IconButton label={`Move modifier ${i + 1} down`} disabled={i === modifiers.length - 1} onClick={() => moveModifier(i, 1)}><ArrowDown size={12}/></IconButton>
                    <IconButton label={`Remove modifier ${i + 1}`} onClick={() => setModifiers(modifiers.filter((_, index) => index !== i))}><Trash2 size={12}/></IconButton>
                  </div>
                </div>
              ))}
              <button className="subtle-action" disabled={modifiers.length >= MAX_MODIFIERS} onClick={() => setModifiers([...modifiers, makeModifier("smooth")])}>
                <Plus size={13}/> Add modifier
              </button>
            </Section>
            <Section title="Compositing" defaultOpen={false}>
              <Select
                label="Blend mode"
                value={selected.blend}
                onChange={(v) =>
                  patchLayer(selected.id, { blend: v as FieldLayer["blend"] })
                }
                options={[
                  "normal",
                  "add",
                  "multiply",
                  "screen",
                  "max",
                  "min",
                  "subtract",
                ].map((v) => ({
                  value: v,
                  label: v.charAt(0).toUpperCase() + v.slice(1),
                }))}
              />
              <Slider
                label="Opacity"
                value={selected.opacity * 100}
                min={0}
                max={100}
                step={1}
                suffix="%"
                onChange={(v) =>
                  patchLayer(selected.id, { opacity: v / 100 }, "layer-opacity")
                }
              />
              <Slider
                label="Contrast"
                value={selected.params.contrast}
                min={0.1}
                max={3}
                step={0.05}
                onChange={(v) => param("contrast", v)}
              />
              <Toggle
                label="Invert layer"
                checked={selected.params.invert}
                onChange={(v) => param("invert", v)}
              />
            </Section>
          </>
        )}
        <Section title="Appearance">
          <Select
            label="Palette"
            value={doc.appearance.palette}
            onChange={(v) => appearance("palette", v)}
            options={PALETTES.map((p) => ({ value: p.id, label: p.name }))}
          />
          <div
            className="palette-strip"
            style={{ background: paletteGradient(doc.appearance.palette) }}
          />
          <div className="palette-labels">
            <span>0</span>
            <span>1</span>
          </div>
          <div className="palette-options">
            {PALETTES.map((p) => (
              <button
                key={p.id}
                title={p.name}
                aria-label={`${p.name} palette`}
                aria-pressed={doc.appearance.palette === p.id}
                className={doc.appearance.palette === p.id ? "selected" : ""}
                style={{ background: paletteGradient(p.id) }}
                onClick={() => appearance("palette", p.id)}
              />
            ))}
          </div>
          <Toggle
            label="Isolines"
            checked={doc.appearance.contours}
            onChange={(v) => appearance("contours", v)}
          />
          {doc.appearance.contours && (
            <Slider
              label="Contour intervals"
              value={doc.appearance.contourCount}
              min={MIN_CONTOURS}
              max={MAX_CONTOURS}
              step={1}
              onChange={(v) => appearance("contourCount", v)}
            />
          )}
          <Toggle
            label="Relief shading"
            checked={doc.appearance.shade}
            onChange={(v) => appearance("shade", v)}
          />
          {doc.sources.some((s) => s.rgba) && (
            <Slider
              label="Heat overlay"
              value={doc.appearance.opacity * 100}
              min={0}
              max={100}
              step={1}
              suffix="%"
              onChange={(v) => appearance("opacity", v / 100)}
            />
          )}
        </Section>
        <Section title="Output levels" defaultOpen={false}>
          <Toggle label="Lock normalization range" detail="Keep the raw range stable across edits and export sizes" checked={Boolean(doc.settings.normalizationRange)} disabled={!doc.settings.normalizationRange && (computing || !field?.rawRange || field.rawRange.max - field.rawRange.min <= 1e-10)} onChange={enabled => {
            if (!enabled) setting("normalizationRange", undefined);
            else if (!computing && field?.rawRange && field.rawRange.max - field.rawRange.min > 1e-10) {
              const range = field.rawRange;
              update(d => ({ ...d, settings: { ...d.settings, normalize: true, normalizationRange: range } }));
            }
          }} />
          {doc.settings.normalizationRange && <div className="point-summary"><span>Locked raw range</span><span>{doc.settings.normalizationRange.min.toPrecision(4)} → {doc.settings.normalizationRange.max.toPrecision(4)}</span></div>}
          {!doc.settings.normalizationRange && (computing || !field?.rawRange || field.rawRange.max - field.rawRange.min <= 1e-10) && <div className="point-summary"><span>Wait for a nonconstant full-resolution field to lock its range.</span></div>}
          <Slider
            label="Black point"
            value={doc.settings.min}
            min={0}
            max={Math.max(0, doc.settings.max - 0.01)}
            onChange={(v) => setting("min", v)}
          />
          <Slider
            label="White point"
            value={doc.settings.max}
            min={Math.min(1, doc.settings.min + 0.01)}
            max={1}
            onChange={(v) => setting("max", v)}
          />
          <Slider
            label="Gamma"
            value={doc.settings.gamma}
            min={0.2}
            max={3}
            step={0.05}
            onChange={(v) => setting("gamma", v)}
          />
          <Toggle
            label="Invert output"
            checked={doc.settings.invert}
            onChange={(v) => setting("invert", v)}
          />
        </Section>
      </div>
    </aside>
  );
}
