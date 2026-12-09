import { useEffect, useRef } from "react";
import type { FieldResult } from "../types";
import { paletteColor } from "../engine/palettes";

export default function Histogram({
  field,
  palette,
}: {
  field: FieldResult | null;
  palette: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, c.width, c.height);
    if (!field) return;
    c.width = 640;
    c.height = 100;
    const histogram = field.stats.histogram,
      max = Math.max(1, ...histogram);
    ctx.clearRect(0, 0, c.width, c.height);
    const bar = c.width / histogram.length;
    histogram.forEach((v, i) => {
      const [r, g, b] = paletteColor(i / (histogram.length - 1), palette);
      ctx.fillStyle = `rgba(${r},${g},${b},.85)`;
      const h = Math.max(1, (v / max) * 92);
      ctx.fillRect(i * bar, c.height - h, Math.max(1, bar - 1.5), h);
    });
    ctx.strokeStyle = "#ffffff12";
    ctx.lineWidth = 1;
    [25, 50, 75].forEach((y) => {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(c.width, y);
      ctx.stroke();
    });
  }, [field, palette]);
  return (
    <canvas
      className="histogram"
      ref={ref}
      role="img"
      aria-label="Histogram of the generated field values, from zero to one"
    />
  );
}
