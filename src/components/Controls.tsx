import { useEffect, useRef, useState, type ReactNode } from "react";
import { X, ChevronDown } from "lucide-react";

export function IconButton({
  label,
  children,
  active,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string;
  active?: boolean;
}) {
  return (
    <button
      type="button"
      className={`icon-button ${active ? "active" : ""} ${props.className || ""}`}
      title={label}
      aria-label={label}
      aria-pressed={active}
      {...props}
    >
      {children}
    </button>
  );
}
export function Toggle({
  label,
  checked,
  onChange,
  detail,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  detail?: string;
}) {
  return (
    <label className="toggle-row">
      <span>
        {label}
        {detail && <small>{detail}</small>}
      </span>
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="switch" aria-hidden="true" />
    </label>
  );
}
export function Slider({
  label,
  value,
  min,
  max,
  step = 0.01,
  onChange,
  suffix = "",
  display,
  hint,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (n: number) => void;
  suffix?: string;
  display?: string;
  hint?: string;
}) {
  const digits = step >= 1 ? 0 : step >= 0.1 ? 1 : 2;
  return (
    <label className="slider-control" title={hint}>
      <span className="control-label">
        <span>{label}</span>
        <span className="numeric-value">
          <input
            aria-label={`${label} value`}
            type="number"
            value={Number(value.toFixed(digits))}
            min={min}
            max={max}
            step={step}
            onChange={(e) => {
              if (e.target.value !== "")
                onChange(Math.max(min, Math.min(max, Number(e.target.value))));
            }}
          />
          {suffix && <span>{suffix}</span>}
          {display && <small>{display}</small>}
        </span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={label}
        onChange={(e) => onChange(Number(e.target.value))}
        style={
          {
            "--progress": `${((value - min) / (max - min)) * 100}%`,
          } as React.CSSProperties
        }
      />
    </label>
  );
}
export function Select({
  label,
  value,
  onChange,
  options,
  compact = false,
  disabled = false,
}: {
  label: string;
  value: string | number;
  onChange: (s: string) => void;
  options: { value: string | number; label: string }[];
  compact?: boolean;
  disabled?: boolean;
}) {
  return (
    <label className={`select-control ${compact ? "compact" : ""}`}>
      <span>{label}</span>
      <span className="select-wrap">
        <select
          disabled={disabled}
          aria-label={label}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        >
          {options.map((x) => (
            <option key={x.value} value={x.value}>
              {x.label}
            </option>
          ))}
        </select>
        <ChevronDown size={12} />
      </span>
    </label>
  );
}
export function Section({
  title,
  children,
  trailing,
  defaultOpen = true,
}: {
  title: string;
  children: ReactNode;
  trailing?: ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className={`control-section ${open ? "open" : ""}`}>
      <div className="section-head">
        <button
          className="section-toggle"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
        >
          <ChevronDown size={12} />
          {title}
        </button>
        {trailing}
      </div>
      {open && <div className="section-body">{children}</div>}
    </section>
  );
}
export function Modal({
  title,
  eyebrow,
  onClose,
  children,
  wide = false,
}: {
  title: string;
  eyebrow?: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const prev = document.activeElement as HTMLElement;
    const container = ref.current;
    container
      ?.querySelector<HTMLElement>('button, input, select, [tabindex="0"]')
      ?.focus();
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") close.current();
      if (e.key !== "Tab" || !container) return;
      const focus = Array.from(
        container.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input, select, textarea, a[href], [tabindex="0"]',
        ),
      ).filter((x) => x.offsetParent !== null);
      const first = focus[0],
        last = focus[focus.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last?.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener("keydown", handler);
    return () => {
      document.removeEventListener("keydown", handler);
      prev?.focus();
    };
  }, []);
  return (
    <div
      className="modal-backdrop"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        ref={ref}
        className={`modal ${wide ? "wide" : ""}`}
      >
        <div className="modal-header">
          <div>
            {eyebrow && <div className="eyebrow">{eyebrow}</div>}
            <h2>{title}</h2>
          </div>
          <IconButton label="Close dialog" onClick={onClose}>
            <X size={18} />
          </IconButton>
        </div>
        {children}
      </div>
    </div>
  );
}
