import { useEffect, useRef, useState } from "react";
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

export default function FieldViewport({
  field,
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
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [pointer, setPointer] = useState<{
    x: number;
    y: number;
    value: number;
  } | null>(null);
  const drag = useRef<{
    id?: string;
    startX: number;
    startY: number;
    x: number;
    y: number;
  } | null>(null);
  const latest = useRef({ zoom, onZoom });
  latest.current = { zoom, onZoom };
  useEffect(() => {
    setPan({ x: 0, y: 0 });
  }, [resetKey]);
  useEffect(() => {
    const element = viewport.current;
    const handler = (e: WheelEvent) => {
      e.preventDefault();
      latest.current.onZoom(
        Math.max(
          0.4,
          Math.min(5, latest.current.zoom * Math.exp(-e.deltaY * 0.0015)),
        ),
      );
    };
    element?.addEventListener("wheel", handler, { passive: false });
    return () => element?.removeEventListener("wheel", handler);
  }, []);
  useEffect(() => {
    if (!field || !canvas.current) return;
    const c = canvas.current;
    c.width = field.width;
    c.height = field.height;
    const ctx = c.getContext("2d")!;
    if (underlay?.rgba && appearance.opacity < 1) {
      const back = document.createElement("canvas");
      back.width = underlay.width;
      back.height = underlay.height;
      back
        .getContext("2d")!
        .putImageData(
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
      heat
        .getContext("2d")!
        .putImageData(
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
    }
    if (repeat && frame.current)
      frame.current.style.setProperty("--tile", `url(${c.toDataURL()})`);
  }, [field, appearance, underlay, repeat]);
  function coords(e: React.PointerEvent) {
    const r = canvas.current?.getBoundingClientRect();
    if (!r) return { x: 0, y: 0 };
    return {
      x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)),
      y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)),
    };
  }
  return (
    <div
      className={`field-viewport tool-${tool} ${appearance.grid ? "with-grid" : ""}`}
      ref={viewport}
      onPointerDown={(e) => {
        if (tool === "pan" || e.button === 1) {
          e.preventDefault();
          drag.current = {
            startX: e.clientX,
            startY: e.clientY,
            x: pan.x,
            y: pan.y,
          };
          e.currentTarget.setPointerCapture(e.pointerId);
        }
      }}
      onPointerMove={(e) => {
        if (drag.current) {
          if (drag.current.id) {
            const p = coords(e);
            onMovePoint(drag.current.id, p.x, p.y);
          } else
            setPan({
              x: drag.current.x + e.clientX - drag.current.startX,
              y: drag.current.y + e.clientY - drag.current.startY,
            });
        }
      }}
      onPointerUp={() => {
        drag.current = null;
      }}
      onPointerCancel={() => {
        drag.current = null;
      }}
    >
      <div className="ruler ruler-x">
        {[0, 0.25, 0.5, 0.75, 1].map((n) => (
          <span key={n}>{n.toFixed(2)}</span>
        ))}
      </div>
      <div className="ruler ruler-y">
        {[0, 0.25, 0.5, 0.75, 1].map((n) => (
          <span key={n}>{n.toFixed(2)}</span>
        ))}
      </div>
      <div className="domain-label">
        NORMALIZED DOMAIN <span>XY</span>
      </div>
      <div
        className="field-frame"
        ref={frame}
        style={{
          transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
        }}
      >
        {repeat && <div className="repeated-field" />}
        <div className="canvas-corners" />
        <canvas
          ref={canvas}
          role="img"
          aria-label="Generated procedural scalar field. Use the influence tool to place heat sources."
          onPointerMove={(e) => {
            if (!field || drag.current) return;
            const p = coords(e),
              value = sampleField(
                field.values,
                field.width,
                field.height,
                p.x,
                p.y,
              );
            setPointer({ ...p, value });
            onInspect({ ...p, value });
          }}
          onPointerLeave={() => {
            setPointer(null);
            onInspect(null);
          }}
          onPointerDown={(e) => {
            if (e.button === 0 && tool === "source") {
              const p = coords(e);
              onPoint(p.x, p.y);
            }
          }}
        />
        {appearance.grid && <div className="field-grid" />}
        {!repeat &&
          points.map((point, i) => (
            <button
              key={point.id}
              aria-label={`Influence ${i + 1}; drag to move`}
              className={`source-point ${selectedPoint === point.id ? "selected" : ""}`}
              style={
                {
                  left: `${point.x * 100}%`,
                  top: `${point.y * 100}%`,
                  "--inv-zoom": 1 / zoom,
                } as React.CSSProperties
              }
              onClick={() => onSelectPoint(point.id)}
              onKeyDown={(e) => {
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
                    Math.max(
                      0,
                      Math.min(
                        1,
                        point.x +
                          (e.key === "ArrowRight"
                            ? delta
                            : e.key === "ArrowLeft"
                              ? -delta
                              : 0),
                      ),
                    ),
                    Math.max(
                      0,
                      Math.min(
                        1,
                        point.y +
                          (e.key === "ArrowDown"
                            ? delta
                            : e.key === "ArrowUp"
                              ? -delta
                              : 0),
                      ),
                    ),
                  );
                }
              }}
              onPointerDown={(e) => {
                e.stopPropagation();
                onSelectPoint(point.id);
                drag.current = {
                  id: point.id,
                  startX: e.clientX,
                  startY: e.clientY,
                  x: 0,
                  y: 0,
                };
                viewport.current?.setPointerCapture(e.pointerId);
              }}
            >
              <span className="point-ring" />
              <Plus size={13} />
              <span className="point-label">
                {String(i + 1).padStart(2, "0")}
              </span>
            </button>
          ))}
        {pointer && tool === "inspect" && !repeat && (
          <div
            className="inspect-cross"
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
          <div className="field-loading">
            <span className="spinner" />
            Generating field
          </div>
        )}
      </div>
      <div className="viewport-hint">
        {tool === "source" ? (
          <>
            <Plus size={12} /> Click to add influence · drag a point to move
          </>
        ) : tool === "pan" ? (
          <>
            <Move size={12} /> Drag to pan · scroll to zoom
          </>
        ) : (
          <>
            <Crosshair size={12} /> Hover to inspect · scroll to zoom
          </>
        )}
      </div>
    </div>
  );
}
