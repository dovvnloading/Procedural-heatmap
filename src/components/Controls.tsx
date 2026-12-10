import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { X, ChevronDown } from "lucide-react";

export function IconButton({
  label,
  children,
  active,
  className = "",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string;
  active?: boolean;
}) {
  return (
    <button
      type="button"
      className={`icon-button ${active ? "active" : ""} ${className}`}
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
  disabled = false,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  detail?: string;
  disabled?: boolean;
}) {
  return (
    <label className="toggle-row">
      <span>
        {label}
        {detail && <small>{detail}</small>}
      </span>
      <input
        type="checkbox"
        aria-label={label}
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="switch" aria-hidden="true" />
    </label>
  );
}
export function NumericInput({
  value,
  min,
  max,
  step = 0.01,
  onChange,
  ...props
}: Omit<
  React.InputHTMLAttributes<HTMLInputElement>,
  "value" | "min" | "max" | "step" | "onChange" | "type"
> & {
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  const editing = useRef(false);
  const dirty = useRef(false);
  const digits = Math.max(0, (String(step).split(".")[1] || "").length);
  const normalize = (next: number) =>
    Number(
      Math.max(
        min,
        Math.min(max, min + Math.round((next - min) / step) * step),
      ).toFixed(digits),
    );
  useEffect(() => {
    if (!editing.current) setDraft(String(value));
  }, [value]);
  return (
    <input
      {...props}
      type="number"
      value={draft}
      min={min}
      max={max}
      step={step}
      onFocus={() => {
        editing.current = true;
        dirty.current = false;
      }}
      onChange={(e) => {
        dirty.current = true;
        setDraft(e.target.value);
        const next = e.target.valueAsNumber;
        if (Number.isFinite(next) && next >= min && next <= max) {
          const normalized = normalize(next);
          if (normalized !== value) onChange(normalized);
        }
      }}
      onBlur={() => {
        editing.current = false;
        if (!dirty.current) {
          setDraft(String(value));
          return;
        }
        const parsed = draft.trim() ? Number(draft) : NaN;
        const next = Number.isFinite(parsed) ? normalize(parsed) : value;
        if (next !== value) onChange(next);
        setDraft(String(next));
        dirty.current = false;
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
      }}
    />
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
  const id = useId();
  const progress =
    max > min
      ? Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100))
      : 0;
  return (
    <div className="slider-control" title={hint}>
      <span className="control-label">
        <label htmlFor={id}>{label}</label>
        <span className="numeric-value">
          <NumericInput
            aria-label={`${label} value`}
            value={value}
            min={min}
            max={max}
            step={step}
            onChange={onChange}
          />
          {suffix && <span>{suffix}</span>}
          {display && <small>{display}</small>}
        </span>
      </span>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={label}
        disabled={min === max}
        onChange={(e) => {
          const next = Number(e.target.value);
          if (next !== value) onChange(next);
        }}
        style={{ "--progress": `${progress}%` } as React.CSSProperties}
      />
    </div>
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
  const id = useId();
  return (
    <section className={`control-section ${open ? "open" : ""}`}>
      <div className="section-head">
        <button
          className="section-toggle"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls={id}
        >
          <ChevronDown size={12} />
          {title}
        </button>
        {trailing}
      </div>
      {open && (
        <div className="section-body" id={id}>
          {children}
        </div>
      )}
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
  const titleId = useId();
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const prev = document.activeElement as HTMLElement;
    const container = ref.current;
    container
      ?.querySelector<HTMLElement>('button, input, select, [tabindex="0"]')
      ?.focus();
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close.current();
        return;
      }
      if (e.key !== "Tab" || !container) return;
      const focus = Array.from(
        container.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex="0"]',
        ),
      ).filter((x) => x.offsetParent !== null);
      const first = focus[0],
        last = focus[focus.length - 1];
      if (!first) {
        e.preventDefault();
        container.focus();
        return;
      }
      if (!container.contains(document.activeElement)) {
        e.preventDefault();
        first.focus();
        return;
      }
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
        aria-labelledby={titleId}
        tabIndex={-1}
        ref={ref}
        className={`modal ${wide ? "wide" : ""}`}
      >
        <div className="modal-header">
          <div>
            {eyebrow && <div className="eyebrow">{eyebrow}</div>}
            <h2 id={titleId}>{title}</h2>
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
