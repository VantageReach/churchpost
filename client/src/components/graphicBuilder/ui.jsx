import { useState, useEffect, useRef, useLayoutEffect } from "react";
import { HexColorPicker } from "react-colorful";
import { cn } from "../../lib/utils.js";

// A button that opens a small floating panel. Positioned with `fixed` so it is never
// clipped by a scrolling toolbar (phones) and stays on screen near the edges.
export function Popover({ button, title, children, width = 240, className, align = "start" }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const btnRef = useRef(null);
  const panelRef = useRef(null);

  useLayoutEffect(() => {
    if (!open || !btnRef.current) return;
    const r = btnRef.current.getBoundingClientRect();
    const left = align === "end" ? r.right - width : r.left;
    const panelH = panelRef.current?.offsetHeight ?? 0;
    const below = r.bottom + 6;
    const top = below + panelH > window.innerHeight - 8 ? Math.max(8, r.top - panelH - 6) : below;
    setPos({ top, left: Math.min(Math.max(8, left), window.innerWidth - width - 8) });
  }, [open, width, align]);

  useEffect(() => {
    if (!open) return;
    function onDown(e) {
      if (panelRef.current?.contains(e.target) || btnRef.current?.contains(e.target)) return;
      setOpen(false);
    }
    function onKey(e) { if (e.key === "Escape") setOpen(false); }
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);

  return (
    <>
      <span ref={btnRef} className={cn("inline-flex", className)} onClick={() => setOpen((o) => !o)} title={title}>
        {typeof button === "function" ? button(open) : button}
      </span>
      {open && (
        <div
          ref={panelRef}
          className="fixed z-[80] bg-white rounded-xl shadow-2xl border border-gray-100 p-3"
          style={{ width, top: pos?.top ?? -9999, left: pos?.left ?? -9999 }}
        >
          {typeof children === "function" ? children(() => setOpen(false)) : children}
        </div>
      )}
    </>
  );
}

export function ToolButton({ active, onClick, title, children, disabled, className }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={title}
      className={cn(
        "h-8 min-w-8 px-2 inline-flex items-center justify-center gap-1 rounded-lg text-[12px] font-medium transition-colors flex-shrink-0",
        active ? "bg-gray-900 text-white" : "text-gray-700 hover:bg-gray-100",
        disabled && "opacity-30 pointer-events-none",
        className
      )}
    >
      {children}
    </button>
  );
}

export function Divider() {
  return <span className="w-px h-5 bg-gray-200 mx-1 flex-shrink-0" />;
}

export function SectionHead({ children }) {
  return <p className="text-[10px] font-bold uppercase tracking-[0.1em] text-gray-400 mb-2">{children}</p>;
}

export function Swatches({ colors, onSelect, current }) {
  return (
    <div className="flex gap-1.5 flex-wrap">
      {colors.map((c) => (
        <button
          key={c}
          type="button"
          onClick={() => onSelect(c)}
          className={cn(
            "h-7 w-7 rounded-lg border border-black/10 shadow-sm flex-shrink-0 hover:scale-110 transition-transform",
            current?.toLowerCase?.() === c.toLowerCase() && "ring-2 ring-offset-1 ring-gray-900"
          )}
          style={{ background: c }}
          title={c}
        />
      ))}
    </div>
  );
}

// Color button + picker. Brand colors come first so staying on-brand is one click.
export function ColorPicker({ color, onChange, brandColors = [], title = "Color", children }) {
  const safe = typeof color === "string" && color.startsWith("#") ? color : "#ffffff";
  return (
    <Popover
      title={title}
      width={232}
      button={
        <button type="button" className="h-8 w-8 rounded-lg hover:bg-gray-100 flex items-center justify-center flex-shrink-0" aria-label={title}>
          <span className="h-5 w-5 rounded-md border border-black/15 shadow-sm" style={{ background: safe }} />
        </button>
      }
    >
      {brandColors.length > 0 && (
        <div className="mb-3">
          <SectionHead>Brand colors</SectionHead>
          <Swatches colors={brandColors} onSelect={onChange} current={safe} />
        </div>
      )}
      <HexColorPicker color={safe} onChange={onChange} style={{ width: "100%" }} />
      <input
        type="text"
        value={safe}
        onChange={(e) => /^#[0-9a-f]{6}$/i.test(e.target.value) && onChange(e.target.value)}
        className="w-full mt-2 text-[11px] border border-gray-200 rounded-lg px-2 py-1 font-mono"
      />
      {children}
    </Popover>
  );
}

export function Slider({ label, value, min, max, step = 1, onChange, format = (v) => v }) {
  return (
    <div>
      <div className="flex items-center justify-between mb-1">
        <span className="text-[11px] text-gray-500">{label}</span>
        <span className="text-[11px] font-semibold text-gray-700">{format(value)}</span>
      </div>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(+e.target.value)} className="w-full accent-gray-900" />
    </div>
  );
}
