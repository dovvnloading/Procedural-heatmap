import { useEffect, useId, useRef, useState } from "react";
import { Crosshair, Move, Plus } from "lucide-react";
import type {
  Appearance,
  FieldPoint,
  FieldResult,
  RasterSource,
} from "../types";
import { renderFieldPixels } from "../engine/palettes";
import { sampleField } from "../engine/field";

export interface FieldViewportProps {
  field: FieldResult | null;
  computing?: boolean;
  fieldError?: string;
  appearance: Appearance;
  tool: string;
  points: FieldPoint[];
  selectedPoint: string | null;
  onSelectPoint: (id: string) => void;
  onPoint: (x: number, y: number) => void;
  onMovePoint: (id: string, x: number, y: number) => void;
  onInspect: (v: { x: number; y: number; value: number } | null) => void;
  zoom: number;
  onZoom: (v: number) => void;
  resetKey: number;
  repeat: boolean;
  underlay?: RasterSource;
}

const clamp = (value: number) => Math.max(0, Math.min(1, value));
const clampZoom = (value: number) => Math.max(0.4, Math.min(5, value));
type Sample = { x: number; y: number; value: number };

export default function FieldViewport({
  field,
  computing = !field,
  fieldError,
  appearance,
  tool,
  points,
  selectedPoint,
  onSelectPoint,
  onPoint,
  onMovePoint,
  onInspect,
  zoom,
  onZoom,
  resetKey,
  repeat,
  underlay,
}: FieldViewportProps) {
  const canvas = useRef<HTMLCanvasElement>(null),
    frame = useRef<HTMLDivElement>(null),
    viewport = useRef<HTMLDivElement>(null);
  const hintId = useId();
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [pointer, setPointer] = useState<Sample | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const pointerRef = useRef<Sample | null>(null);
  const drag = useRef<{
    pointerId: number;
    id?: string;
    startX: number;
    startY: number;
    x: number;
    y: number;
  } | null>(null);
  const latest = useRef({ zoom, pan, onZoom, onInspect });
  latest.current = { zoom, pan, onZoom, onInspect };

  function inspectAt(x: number, y: number, announce = false) {
    if (!field) return;
    const sample = {
      x: clamp(x),
      y: clamp(y),
      value: sampleField(
        field.values,
        field.width,
        field.height,
        clamp(x),
        clamp(y),
      ),
    };
    pointerRef.current = sample;
    setPointer(sample);
    onInspect(sample);
    if (announce)
      setAnnouncement(
        `x ${sample.x.toFixed(3)}, y ${sample.y.toFixed(3)}, value ${sample.value.toFixed(3)}`,
      );
  }

  function clearInspection() {
    pointerRef.current = null;
    setPointer(null);
    onInspect(null);
  }

  useEffect(() => {
    setPan({ x: 0, y: 0 });
    drag.current = null;
  }, [resetKey]);

  useEffect(() => {
    const element = viewport.current;
    const handler = (e: WheelEvent) => {
      e.preventDefault();
      const current = latest.current;
      const delta =
        e.deltaY *
        (e.deltaMode === 1
          ? 16
          : e.deltaMode === 2
            ? element?.clientHeight || 600
            : 1);
      const nextZoom = clampZoom(current.zoom * Math.exp(-delta * 0.0015));
      const bounds = element?.getBoundingClientRect();
      if (bounds) {
        // Keep the field location under the pointer fixed while zooming.
        const ratio = nextZoom / current.zoom;
        const x = e.clientX - bounds.left - bounds.width / 2;
        const y = e.clientY - bounds.top - bounds.height / 2;
        const nextPan = {
          x: x - (x - current.pan.x) * ratio,
          y: y - (y - current.pan.y) * ratio,
        };
        latest.current = { ...current, zoom: nextZoom, pan: nextPan };
        setPan(nextPan);
      }
      current.onZoom(nextZoom);
    };
    element?.addEventListener("wheel", handler, { passive: false });
    return () => element?.removeEventListener("wheel", handler);
  }, []);

  useEffect(() => {
    const current = pointerRef.current;
    if (field && current) {
      const sample = {
        ...current,
        value: sampleField(
          field.values,
          field.width,
          field.height,
          current.x,
          current.y,
        ),
      };
      pointerRef.current = sample;
      setPointer(sample);
      latest.current.onInspect(sample);
    } else if (!field) {
      pointerRef.current = null;
      setPointer(null);
      latest.current.onInspect(null);
    }
  }, [field]);

  useEffect(() => () => latest.current.onInspect(null), []);

  useEffect(() => {
    if (!canvas.current) return;
    const c = canvas.current;
    if (!field) {
      c.getContext("2d")?.clearRect(0, 0, c.width, c.height);
      frame.current?.style.removeProperty("--tile");
      return;
    }
    c.width = field.width;
    c.height = field.height;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    if (underlay?.rgba && appearance.opacity < 1) {
      const back = document.createElement("canvas");
      back.width = underlay.width;
      back.height = underlay.height;
      const backContext = back.getContext("2d");
      if (!backContext) return;
      backContext.putImageData(
        new ImageData(
          new Uint8ClampedArray(underlay.rgba),
          underlay.width,
          underlay.height,
        ),
        0,
        0,
      );
      ctx.drawImage(back, 0, 0, c.width, c.height);
      const heat = document.createElement("canvas");
      heat.width = c.width;
      heat.height = c.height;
      const heatContext = heat.getContext("2d");
      if (!heatContext) return;
      heatContext.putImageData(
        new ImageData(
          new Uint8ClampedArray(
            renderFieldPixels(field.values, field.width, field.height, {
              ...appearance,
              opacity: 1,
            }),
          ),
          field.width,
          field.height,
        ),
        0,
        0,
      );
      ctx.globalAlpha = appearance.opacity;
      ctx.drawImage(heat, 0, 0);
      ctx.globalAlpha = 1;
    } else {
      ctx.putImageData(
        new ImageData(
          new Uint8ClampedArray(
            renderFieldPixels(
              field.values,
              field.width,
              field.height,
              appearance,
            ),
          ),
          field.width,
          field.height,
        ),
        0,
        0,
      );
    }
    if (repeat && frame.current)
      frame.current.style.setProperty("--tile", `url(${c.toDataURL()})`);
    else frame.current?.style.removeProperty("--tile");
  }, [field, appearance, underlay, repeat]);

  function coords(e: React.PointerEvent) {
    const r = canvas.current?.getBoundingClientRect();
    if (!r || !r.width || !r.height) return { x: 0.5, y: 0.5 };
    return {
      x: clamp((e.clientX - r.left) / r.width),
      y: clamp((e.clientY - r.top) / r.height),
    };
  }

  function stopDrag(e: React.PointerEvent) {
    if (drag.current?.pointerId !== e.pointerId) return;
    drag.current = null;
    if (viewport.current?.hasPointerCapture(e.pointerId))
      viewport.current.releasePointerCapture(e.pointerId);
  }

  return (
    <div
      className={`field-viewport tool-${tool} ${appearance.grid ? "with-grid" : ""}`}
      ref={viewport}
      aria-busy={computing}
      onPointerDown={(e) => {
        if (drag.current || !e.isPrimary) return;
        if ((tool === "pan" && e.button === 0) || e.button === 1) {
          e.preventDefault();
          clearInspection();
          canvas.current?.focus({ preventScroll: true });
          drag.current = {
            pointerId: e.pointerId,
            startX: e.clientX,
            startY: e.clientY,
            x: pan.x,
            y: pan.y,
          };
          e.currentTarget.setPointerCapture(e.pointerId);
        }
      }}
      onPointerMove={(e) => {
        const current = drag.current;
        if (!current || current.pointerId !== e.pointerId) return;
        if (current.id) {
          const p = coords(e);
          onMovePoint(current.id, p.x, p.y);
        } else {
          setPan({
            x: current.x + e.clientX - current.startX,
            y: current.y + e.clientY - current.startY,
          });
        }
      }}
      onPointerUp={stopDrag}
      onPointerCancel={stopDrag}
      onLostPointerCapture={(e) => {
        if (drag.current?.pointerId === e.pointerId) drag.current = null;
      }}
    >
      <div
        className="field-frame"
        ref={frame}
        style={{
          transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
        }}
      >
        <div className="ruler ruler-x" aria-hidden="true">
          {[0, 0.25, 0.5, 0.75, 1].map((n) => (
            <span key={n}>{n.toFixed(2)}</span>
          ))}
        </div>
        <div className="ruler ruler-y" aria-hidden="true">
          {[0, 0.25, 0.5, 0.75, 1].map((n) => (
            <span key={n}>{n.toFixed(2)}</span>
          ))}
        </div>
        {repeat && <div className="repeated-field" aria-hidden="true" />}
        <canvas
          ref={canvas}
          role="img"
          tabIndex={0}
          aria-label={`Procedural field. ${tool === "source" ? "Arrow keys position the source; Enter places it." : tool === "pan" ? "Arrow keys pan the view." : "Arrow keys inspect field values."} Plus and minus zoom; zero resets the view.`}
          aria-describedby={hintId}
          aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight + - 0 Enter"
          onFocus={() => {
            if (tool !== "pan" && !pointerRef.current)
              inspectAt(0.5, 0.5, true);
          }}
          onBlur={clearInspection}
          onKeyDown={(e) => {
            if (e.ctrlKey || e.metaKey || e.altKey) return;
            if (
              ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(
                e.key,
              )
            ) {
              e.preventDefault();
              const dx =
                e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
              const dy =
                e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
              if (tool === "pan") {
                const distance = e.shiftKey ? 96 : 24;
                setPan((current) => ({
                  x: current.x + dx * distance,
                  y: current.y + dy * distance,
                }));
              } else {
                const current = pointerRef.current ?? { x: 0.5, y: 0.5 };
                const stepX = e.shiftKey
                  ? 0.05
                  : 1 / Math.max(1, (field?.width ?? 101) - 1);
                const stepY = e.shiftKey
                  ? 0.05
                  : 1 / Math.max(1, (field?.height ?? 101) - 1);
                inspectAt(current.x + dx * stepX, current.y + dy * stepY, true);
              }
            } else if (["+", "=", "-", "_"].includes(e.key)) {
              e.preventDefault();
              onZoom(
                clampZoom(
                  zoom * (e.key === "+" || e.key === "=" ? 1.1 : 1 / 1.1),
                ),
              );
            } else if (e.key === "0" || e.key === "Home") {
              e.preventDefault();
              setPan({ x: 0, y: 0 });
              onZoom(1);
            } else if (
              (e.key === "Enter" || e.key === " ") &&
              tool === "source"
            ) {
              e.preventDefault();
              if (e.repeat) return;
              const current = pointerRef.current ?? { x: 0.5, y: 0.5 };
              onPoint(current.x, current.y);
            }
          }}
          onPointerMove={(e) => {
            if (!field || drag.current || tool === "pan") return;
            const p = coords(e);
            inspectAt(p.x, p.y);
          }}
          onPointerLeave={clearInspection}
          onPointerDown={(e) => {
            if (e.button !== 0 || !e.isPrimary || tool === "pan") return;
            e.currentTarget.focus({ preventScroll: true });
            const p = coords(e);
            inspectAt(p.x, p.y);
            if (tool === "source") onPoint(p.x, p.y);
          }}
        />
        {appearance.grid && <div className="field-grid" aria-hidden="true" />}
        {!repeat &&
          points.map((point, i) => (
            <button
              type="button"
              key={point.id}
              aria-label={`Source ${i + 1}, x ${point.x.toFixed(2)}, y ${point.y.toFixed(2)}. Drag or use arrow keys to move.`}
              aria-pressed={selectedPoint === point.id}
              className={`source-point ${selectedPoint === point.id ? "selected" : ""}`}
              style={
                {
                  left: `${point.x * 100}%`,
                  top: `${point.y * 100}%`,
                  "--inv-zoom": 1 / zoom,
                } as React.CSSProperties
              }
              onClick={() => {
                if (tool !== "pan") onSelectPoint(point.id);
              }}
              onKeyDown={(e) => {
                if (e.ctrlKey || e.metaKey || e.altKey) return;
                if (
                  ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(
                    e.key,
                  )
                ) {
                  e.preventDefault();
                  const delta = e.shiftKey ? 0.05 : 0.01;
                  onSelectPoint(point.id);
                  onMovePoint(
                    point.id,
                    clamp(
                      point.x +
                        (e.key === "ArrowRight"
                          ? delta
                          : e.key === "ArrowLeft"
                            ? -delta
                            : 0),
                    ),
                    clamp(
                      point.y +
                        (e.key === "ArrowDown"
                          ? delta
                          : e.key === "ArrowUp"
                            ? -delta
                            : 0),
                    ),
                  );
                }
              }}
              onPointerDown={(e) => {
                if (
                  e.button !== 0 ||
                  !e.isPrimary ||
                  tool === "pan" ||
                  drag.current
                )
                  return;
                e.stopPropagation();
                e.currentTarget.focus({ preventScroll: true });
                clearInspection();
                onSelectPoint(point.id);
                drag.current = {
                  pointerId: e.pointerId,
                  id: point.id,
                  startX: e.clientX,
                  startY: e.clientY,
                  x: 0,
                  y: 0,
                };
                viewport.current?.setPointerCapture(e.pointerId);
              }}
            >
              <span className="point-ring" aria-hidden="true" />
              <Plus size={13} aria-hidden="true" />
              <span className="point-label" aria-hidden="true">
                {i + 1}
              </span>
            </button>
          ))}
        {pointer && tool !== "pan" && !repeat && (
          <div
            className="inspect-cross"
            aria-hidden="true"
            style={
              {
                left: `${pointer.x * 100}%`,
                top: `${pointer.y * 100}%`,
                "--inv-zoom": 1 / zoom,
              } as React.CSSProperties
            }
          >
            <Crosshair size={20} />
            <span>{pointer.value.toFixed(3)}</span>
          </div>
        )}
        {!field && (
          <div className="field-loading" role="status">
            {computing && !fieldError && (
              <span className="spinner" aria-hidden="true" />
            )}
            {fieldError
              ? "Field unavailable"
              : computing
                ? "Generating field"
                : "No field to display"}
          </div>
        )}
      </div>
      <span
        role="status"
        aria-live="polite"
        style={{
          position: "absolute",
          width: 1,
          height: 1,
          padding: 0,
          overflow: "hidden",
          clipPath: "inset(50%)",
          whiteSpace: "nowrap",
        }}
      >
        {announcement}
      </span>
      <div className="viewport-hint" id={hintId}>
        {tool === "source" ? (
          <>
            <Plus size={12} aria-hidden="true" />
            Click to add a source · Drag to move
          </>
        ) : tool === "pan" ? (
          <>
            <Move size={12} aria-hidden="true" />
            Drag to pan · Scroll to zoom
          </>
        ) : (
          <>
            <Crosshair size={12} aria-hidden="true" />
            Hover to inspect · Scroll to zoom
          </>
        )}
      </div>
    </div>
  );
}
