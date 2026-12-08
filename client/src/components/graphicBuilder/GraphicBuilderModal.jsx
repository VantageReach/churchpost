import { useState, useEffect, useRef, useCallback } from "react";
import { fabric } from "fabric";
import { HexColorPicker } from "react-colorful";
import {
  X, Undo2, Redo2, Download, RotateCcw, Plus, Trash2,
  AlignLeft, AlignCenter, AlignRight, Sparkles,
  Image as ImageIcon, Palette, Type, Monitor, ChevronLeft,
  Search, Loader2, Square, Circle, Triangle, Minus,
} from "lucide-react";
import { useOrgSettings } from "../../hooks/useOrgSettings.js";
import { PLATFORM_SIZES, TEMPLATE_META, FONT_OPTIONS, GRADIENT_DIRECTIONS } from "./constants.js";
import { applyTemplate } from "./templates.js";
import { cn } from "../../lib/utils.js";
import { useAuth } from "@clerk/clerk-react";
import api from "../../lib/api.js";

// Fonts the text controls offer; the church's own brand font is added on top
function loadGoogleFont(family) {
  if (!family) return Promise.resolve();
  const id = `gfont-${family.replace(/\s+/g, "-")}`;
  if (!document.getElementById(id)) {
    const link = document.createElement("link");
    link.id = id;
    link.rel = "stylesheet";
    link.href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(family)}:wght@400;500;600;700&display=swap`;
    document.head.appendChild(link);
  }
  // Canvas text draws with whatever font is ready, so wait for it (but never hang)
  return Promise.race([
    Promise.all([document.fonts.load(`400 24px "${family}"`), document.fonts.load(`700 24px "${family}"`)]),
    new Promise((r) => setTimeout(r, 2500)),
  ]).catch(() => {});
}

// Curated church-relevant Iconify icons (prefix:name pairs)
const CURATED_ICONS = [
  { prefix: "mdi", name: "cross", label: "Cross" },
  { prefix: "mdi", name: "bird", label: "Dove" },
  { prefix: "mdi", name: "heart", label: "Heart" },
  { prefix: "mdi", name: "star-four-points", label: "Star" },
  { prefix: "mdi", name: "book-open-variant", label: "Bible" },
  { prefix: "mdi", name: "hands-pray", label: "Prayer" },
  { prefix: "mdi", name: "fire", label: "Flame" },
  { prefix: "mdi", name: "music-note", label: "Music" },
  { prefix: "mdi", name: "flower", label: "Flower" },
  { prefix: "mdi", name: "leaf", label: "Leaf" },
  { prefix: "mdi", name: "crown", label: "Crown" },
  { prefix: "mdi", name: "infinity", label: "Infinity" },
  { prefix: "mdi", name: "water", label: "Water" },
  { prefix: "mdi", name: "candle", label: "Candle" },
  { prefix: "mdi", name: "church", label: "Church" },
  { prefix: "mdi", name: "account-group", label: "People" },
];

function iconUrl(prefix, name, color = "#ffffff") {
  const encoded = encodeURIComponent(color);
  return `https://api.iconify.design/${prefix}/${name}.svg?color=${encoded}&width=80&height=80`;
}

function isLightColor(hex) {
  if (!hex || hex.length < 7) return true;
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 > 180;
}

// ── Color swatch + popover ─────────────────────────────────────────────────
function ColorSwatch({ color, onChange, label, opacity, onOpacityChange }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    function close(e) { if (ref.current && !ref.current.contains(e.target)) setOpen(false); }
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  return (
    <div className="relative" ref={ref}>
      {label && <p className="text-[11px] text-gray-400 mb-1">{label}</p>}
      <button
        onClick={() => setOpen(!open)}
        className="h-8 w-8 rounded-lg border-2 border-white shadow-sm ring-1 ring-gray-200 flex-shrink-0"
        style={{ background: color }}
        title={color}
      />
      {open && (
        <div className="absolute z-50 top-10 left-0 bg-white rounded-xl shadow-xl p-3 border border-gray-100 min-w-[200px]">
          <HexColorPicker color={color} onChange={onChange} />
          <input
            type="text"
            value={color}
            onChange={(e) => onChange(e.target.value)}
            className="w-full mt-2 text-[11px] border border-gray-200 rounded-lg px-2 py-1 font-mono"
          />
          {onOpacityChange !== undefined && (
            <div className="mt-2 pt-2 border-t border-gray-100">
              <div className="flex items-center justify-between mb-1">
                <span className="text-[10px] text-gray-400">Opacity</span>
                <span className="text-[10px] font-semibold text-gray-600">{Math.round((opacity ?? 1) * 100)}%</span>
              </div>
              <input
                type="range" min={0} max={100}
                value={Math.round((opacity ?? 1) * 100)}
                onChange={(e) => onOpacityChange(+e.target.value / 100)}
                className="w-full accent-indigo-500"
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function BrandSwatches({ colors, onSelect }) {
  return (
    <div className="flex gap-1.5 flex-wrap">
      {colors.map((c) => (
        <button
          key={c}
          onClick={() => onSelect(c)}
          className="h-6 w-6 rounded-md border border-white ring-1 ring-gray-200 shadow-sm flex-shrink-0 hover:scale-110 transition-transform"
          style={{ background: c }}
          title={c}
        />
      ))}
    </div>
  );
}

function SectionHead({ label }) {
  return <p className="text-[10px] font-bold uppercase tracking-[0.1em] text-gray-400 mb-2">{label}</p>;
}

// ── Panel back button ──────────────────────────────────────────────────────
function BackButton({ onBack, label = "Background" }) {
  return (
    <button
      onClick={onBack}
      className="flex items-center gap-1 text-[11px] font-medium text-gray-400 hover:text-gray-700 transition-colors mb-3 -mt-1"
    >
      <ChevronLeft className="h-3.5 w-3.5" />
      Back to {label}
    </button>
  );
}

// ── Template thumbnail ─────────────────────────────────────────────────────
function TemplateThumbnail({ tpl, selected, onClick }) {
  const gradients = {
    scripture:    "linear-gradient(135deg, #6366f1, #7c3aed)",
    event:        "linear-gradient(135deg, #059669, #0d9488)",
    sermon:       "linear-gradient(135deg, #1f2937, #111827)",
    announcement: "linear-gradient(135deg, #f59e0b, #ea580c)",
    thisSunday:   "#ffffff",
    blank:        "#f3f4f6",
  };
  const bg = gradients[tpl.key];
  const isDark = !["thisSunday", "blank"].includes(tpl.key);

  return (
    <button
      onClick={onClick}
      className={cn(
        "w-full rounded-xl overflow-hidden border-2 transition-all duration-150 text-left",
        selected ? "border-indigo-400 ring-2 ring-indigo-100" : "border-gray-200 hover:border-gray-300"
      )}
    >
      <div className="h-20 flex flex-col items-center justify-center gap-1 px-2" style={{ background: bg }}>
        <span className="text-xl">{tpl.emoji}</span>
        <p className={cn("text-[10px] font-bold text-center leading-tight", isDark ? "text-white" : "text-gray-700")}>
          {tpl.label}
        </p>
      </div>
      <div className="px-2 py-1.5 bg-white">
        <p className="text-[10px] text-gray-400 truncate">{tpl.desc}</p>
      </div>
    </button>
  );
}

// ── Background controls ────────────────────────────────────────────────────
function BackgroundControls({ bgType, setBgType, bgSolid, setBgSolid, bgGradient, setBgGradient, brandColors, onApplyBg, onPhotoUpload, onAiGenerate, aiGenerating }) {
  const fileRef = useRef(null);
  const [showAiPrompt, setShowAiPrompt] = useState(false);
  const [aiPrompt, setAiPrompt] = useState("");
  const { getToken } = useAuth();
  const [unsplashQuery, setUnsplashQuery] = useState("");
  const [unsplashPhotos, setUnsplashPhotos] = useState(null);
  const [unsplashSearching, setUnsplashSearching] = useState(false);
  const [unsplashError, setUnsplashError] = useState(null);

  function handleAiGenerate() {
    if (!aiPrompt.trim()) return;
    onAiGenerate(aiPrompt.trim());
    setShowAiPrompt(false);
    setAiPrompt("");
  }

  async function searchUnsplash(q) {
    if (!q?.trim()) return;
    setUnsplashSearching(true);
    setUnsplashError(null);
    try {
      const token = await getToken();
      const { data } = await api.get(`/media/unsplash/search?q=${encodeURIComponent(q.trim())}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      setUnsplashPhotos(data.photos ?? []);
    } catch (err) {
      setUnsplashPhotos(null);
      setUnsplashError(err?.response?.status === 503
        ? "Photo search isn't set up yet (needs an Unsplash key on the server)."
        : "Photo search failed. Try again.");
    } finally {
      setUnsplashSearching(false);
    }
  }

  async function applyUnsplashPhoto(photo) {
    onApplyBg("photo", { url: photo.regular });
    try {
      const token = await getToken();
      api.post("/media/unsplash/track", { downloadLocation: photo.downloadLocation }, {
        headers: { Authorization: `Bearer ${token}` },
      });
    } catch { /* non-critical */ }
  }

  return (
    <div className="space-y-4">
      <div>
        <SectionHead label="Background type" />
        <div className="grid grid-cols-3 gap-1.5">
          {["solid", "gradient", "photo"].map((t) => (
            <button
              key={t}
              onClick={() => { setBgType(t); onApplyBg(t); }}
              className={cn("py-1.5 rounded-lg text-[11px] font-semibold capitalize transition-all", bgType === t ? "text-white shadow-sm" : "bg-gray-100 text-gray-500 hover:bg-gray-200")}
              style={bgType === t ? { background: "var(--brand-primary)" } : {}}
            >
              {t}
            </button>
          ))}
        </div>
      </div>

      {bgType === "solid" && (
        <div>
          <SectionHead label="Color" />
          <div className="flex items-center gap-3">
            <ColorSwatch color={bgSolid} onChange={(c) => { setBgSolid(c); onApplyBg("solid", { solid: c }); }} />
            <BrandSwatches colors={brandColors} onSelect={(c) => { setBgSolid(c); onApplyBg("solid", { solid: c }); }} />
          </div>
        </div>
      )}

      {bgType === "gradient" && (
        <div className="space-y-3">
          <SectionHead label="Gradient" />
          <div className="flex gap-3 items-end">
            <ColorSwatch label="Start" color={bgGradient.color1} onChange={(c) => { const g = { ...bgGradient, color1: c }; setBgGradient(g); onApplyBg("gradient", { gradient: g }); }} />
            <ColorSwatch label="End" color={bgGradient.color2} onChange={(c) => { const g = { ...bgGradient, color2: c }; setBgGradient(g); onApplyBg("gradient", { gradient: g }); }} />
          </div>
          <div>
            <p className="text-[11px] text-gray-400 mb-1">Direction</p>
            <div className="flex gap-1.5">
              {GRADIENT_DIRECTIONS.map((d) => (
                <button
                  key={d.key}
                  onClick={() => { const g = { ...bgGradient, dir: d }; setBgGradient(g); onApplyBg("gradient", { gradient: g }); }}
                  className={cn("flex-1 py-1 rounded text-[10px] font-medium transition-all", bgGradient.dir?.key === d.key ? "text-white" : "bg-gray-100 text-gray-500")}
                  style={bgGradient.dir?.key === d.key ? { background: "var(--brand-primary)" } : {}}
                >
                  {d.label.split(" ")[0]}
                </button>
              ))}
            </div>
          </div>
          <BrandSwatches colors={brandColors} onSelect={(c) => { const g = { ...bgGradient, color1: c }; setBgGradient(g); onApplyBg("gradient", { gradient: g }); }} />
        </div>
      )}

      {bgType === "photo" && (
        <div className="space-y-3">
          <SectionHead label="Photo background" />
          <button
            onClick={() => fileRef.current?.click()}
            className="w-full py-2.5 rounded-xl border-2 border-dashed border-gray-200 text-[12px] text-gray-500 hover:border-gray-300 transition-colors flex items-center justify-center gap-2"
          >
            <ImageIcon className="h-4 w-4" />
            Upload photo
          </button>
          <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => { if (e.target.files[0]) onPhotoUpload(e.target.files[0]); }} />

          <div className="flex items-center gap-2 text-[10px] text-gray-300">
            <div className="flex-1 h-px bg-gray-100" />
            <span>or</span>
            <div className="flex-1 h-px bg-gray-100" />
          </div>

          {!showAiPrompt ? (
            <button
              onClick={() => setShowAiPrompt(true)}
              className="w-full py-2.5 rounded-xl border-2 border-dashed border-indigo-200 text-[12px] text-indigo-500 hover:border-indigo-300 hover:bg-indigo-50 transition-colors flex items-center justify-center gap-2"
            >
              <Sparkles className="h-4 w-4" />
              Generate image with AI
            </button>
          ) : (
            <div className="space-y-2">
              <textarea
                value={aiPrompt}
                onChange={(e) => setAiPrompt(e.target.value)}
                placeholder='e.g. "He is Risen" Easter graphic with golden sunrise and cross, or a peaceful nature photo for a background'
                rows={3}
                className="w-full text-[12px] rounded-xl border border-gray-200 px-3 py-2 resize-none outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
                autoFocus
                onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) handleAiGenerate(); }}
              />
              <div className="flex gap-2">
                <button
                  onClick={() => { setShowAiPrompt(false); setAiPrompt(""); }}
                  className="flex-1 py-1.5 rounded-lg text-[11px] font-medium text-gray-500 border border-gray-200 hover:bg-gray-50 transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={handleAiGenerate}
                  disabled={!aiPrompt.trim() || aiGenerating}
                  className="flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-[11px] font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 transition-colors"
                >
                  {aiGenerating ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
                  {aiGenerating ? "Generating…" : "Generate"}
                </button>
              </div>
            </div>
          )}

          <div className="flex items-center gap-2 text-[10px] text-gray-300">
            <div className="flex-1 h-px bg-gray-100" />
            <span>or</span>
            <div className="flex-1 h-px bg-gray-100" />
          </div>

          {/* Unsplash search */}
          <div>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={unsplashQuery}
                onChange={(e) => setUnsplashQuery(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") searchUnsplash(unsplashQuery); }}
                placeholder="Search Unsplash photos…"
                className="flex-1 text-[12px] rounded-lg border border-gray-200 px-2.5 py-1.5 outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100"
              />
              <button
                onClick={() => searchUnsplash(unsplashQuery)}
                disabled={!unsplashQuery.trim() || unsplashSearching}
                className="px-2.5 py-1.5 rounded-lg bg-emerald-500 text-white hover:bg-emerald-600 disabled:opacity-50 transition-colors flex-shrink-0"
              >
                {unsplashSearching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
              </button>
            </div>
            {unsplashError && <p className="mt-2 text-[11px] text-red-500">{unsplashError}</p>}
            {unsplashPhotos !== null && (
              <>
                <div className="mt-2 grid grid-cols-3 gap-1 max-h-44 overflow-y-auto">
                  {unsplashPhotos.map((photo) => (
                    <button
                      key={photo.id}
                      onClick={() => applyUnsplashPhoto(photo)}
                      title={`Photo by ${photo.photographer} on Unsplash`}
                      className="relative rounded-lg overflow-hidden aspect-square bg-gray-100 hover:ring-2 hover:ring-emerald-400 transition-all flex-shrink-0"
                      style={{ backgroundColor: photo.color }}
                    >
                      <img src={photo.thumb} alt={photo.alt ?? ""} className="w-full h-full object-cover" loading="lazy" />
                    </button>
                  ))}
                  {unsplashPhotos.length === 0 && (
                    <p className="col-span-3 text-center text-[11px] text-gray-400 py-3">No results found</p>
                  )}
                </div>
                <p className="text-[9px] text-gray-300 mt-1 text-center">
                  Photos from <a href="https://unsplash.com" target="_blank" rel="noreferrer" className="underline">Unsplash</a>
                </p>
              </>
            )}
          </div>
        </div>
      )}

    </div>
  );
}

// ── Assets panel (icons + photos) ──────────────────────────────────────────
function AssetsPanel({ iconColor, setIconColor, onAddIcon, onAddImageFile }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState(null);
  const [searching, setSearching] = useState(false);
  const fileRef = useRef(null);

  async function search() {
    if (!query.trim()) { setResults(null); return; }
    setSearching(true);
    try {
      const res = await fetch(`https://api.iconify.design/search?query=${encodeURIComponent(query.trim())}&limit=16`);
      const data = await res.json();
      setResults(data.icons ?? []);
    } catch {
      setResults([]);
    } finally {
      setSearching(false);
    }
  }

  const displayIcons = results ?? CURATED_ICONS.map((ic) => `${ic.prefix}:${ic.name}`);

  return (
    <div className="space-y-4 pt-4 border-t border-gray-100">
      <SectionHead label="Icons & Images" />

      {/* Add image file */}
      <div>
        <p className="text-[11px] text-gray-500 mb-2">Add image to canvas</p>
        <button
          onClick={() => fileRef.current?.click()}
          className="w-full py-2 rounded-xl border-2 border-dashed border-gray-200 text-[12px] text-gray-500 hover:border-indigo-300 hover:text-indigo-600 transition-all flex items-center justify-center gap-2"
        >
          <ImageIcon className="h-3.5 w-3.5" />
          Upload image or graphic
        </button>
        <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => { if (e.target.files[0]) onAddImageFile(e.target.files[0]); }} />
      </div>

      {/* Icon picker */}
      <div>
        <div className="flex items-center gap-2 mb-2">
          <p className="text-[11px] text-gray-500 flex-1">Icons</p>
          <div className="flex items-center gap-1.5">
            <p className="text-[10px] text-gray-400">Color:</p>
            <ColorSwatch color={iconColor} onChange={setIconColor} />
          </div>
        </div>

        {/* Search */}
        <div className="flex gap-1.5 mb-2">
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && search()}
            placeholder="Search icons…"
            className="flex-1 text-[11px] rounded-lg border border-gray-200 px-2 py-1.5 outline-none focus:border-indigo-400"
          />
          <button
            onClick={search}
            className="p-1.5 rounded-lg bg-gray-100 hover:bg-gray-200 transition-colors"
          >
            {searching ? <Loader2 className="h-3.5 w-3.5 animate-spin text-gray-500" /> : <Search className="h-3.5 w-3.5 text-gray-500" />}
          </button>
        </div>

        {/* Icon grid */}
        <div className="grid grid-cols-4 gap-1.5">
          {displayIcons.map((icon) => {
            const [prefix, name] = icon.split(":");
            const curated = CURATED_ICONS.find((c) => `${c.prefix}:${c.name}` === icon);
            const btnBg = isLightColor(iconColor) ? "#374151" : "#f9fafb";
            return (
              <button
                key={icon}
                onClick={() => onAddIcon(prefix, name)}
                title={curated?.label ?? name}
                className="aspect-square rounded-lg border border-gray-200 hover:border-indigo-300 transition-all flex items-center justify-center p-1.5"
                style={{ background: btnBg }}
              >
                <img
                  src={`https://api.iconify.design/${prefix}/${name}.svg?color=%23${iconColor.replace("#", "")}&width=32&height=32`}
                  alt={name}
                  className="w-6 h-6 object-contain"
                />
              </button>
            );
          })}
        </div>
        {results?.length === 0 && (
          <p className="text-[11px] text-gray-400 text-center mt-2">No icons found for "{query}"</p>
        )}
        <p className="text-[10px] text-gray-300 mt-2 text-center">200k+ icons via Iconify · no API key needed</p>
      </div>

    </div>
  );
}

// ── Text controls ──────────────────────────────────────────────────────────
function TextControls({ obj, canvas, brandColors, fontOptions, onAiSuggest, onDelete, onBack, onEdit }) {
  const [text, setText] = useState(obj?.text ?? "");
  const [fontSize, setFontSize] = useState(Math.round(obj?.fontSize ?? 24));
  const [fontFamily, setFontFamily] = useState(obj?.fontFamily ?? "Sora");
  const [fontWeight, setFontWeight] = useState(obj?.fontWeight ?? "normal");
  const [align, setAlign] = useState(obj?.textAlign ?? "center");
  const [color, setColor] = useState(typeof obj?.fill === "string" ? obj.fill : "#ffffff");
  const [opacity, setOpacity] = useState(obj?.opacity ?? 1);
  const [shadow, setShadow] = useState(!!obj?.shadow);
  const [suggesting, setSuggesting] = useState(false);
  const [suggestError, setSuggestError] = useState(null);

  async function suggest() {
    setSuggesting(true);
    setSuggestError(null);
    try {
      const newText = await onAiSuggest();
      if (newText) setText(newText);
    } catch (err) {
      setSuggestError(err?.response?.data?.error || "Couldn't get a suggestion. Try again.");
    } finally {
      setSuggesting(false);
    }
  }

  useEffect(() => {
    if (!obj) return;
    setText(obj.text ?? "");
    setFontSize(Math.round(obj.fontSize ?? 24));
    setFontFamily(obj.fontFamily ?? "Sora");
    setFontWeight(obj.fontWeight ?? "normal");
    setAlign(obj.textAlign ?? "center");
    setColor(typeof obj.fill === "string" ? obj.fill : "#ffffff");
    setOpacity(obj.opacity ?? 1);
    setShadow(!!obj.shadow);
  }, [obj]);

  function update(props) {
    if (!obj || !canvas) return;
    obj.set(props);
    canvas.renderAll();
    onEdit?.();
  }

  return (
    <div className="space-y-4">
      <BackButton onBack={onBack} />
      <div className="flex items-center justify-between">
        <SectionHead label={`Text: ${obj?.name ?? "Block"}`} />
        <button onClick={onDelete} className="p-1 rounded text-gray-300 hover:text-red-500 transition-colors">
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>

      <textarea
        value={text}
        onChange={(e) => { setText(e.target.value); update({ text: e.target.value }); }}
        rows={3}
        className="w-full text-[12px] rounded-xl border border-gray-200 px-3 py-2 resize-none outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
      />
      <button
        onClick={suggest}
        disabled={suggesting}
        className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-[11px] font-semibold text-indigo-600 bg-indigo-50 hover:bg-indigo-100 disabled:opacity-60 transition-colors"
      >
        {suggesting ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
        {suggesting ? "Thinking…" : "Suggest text with AI"}
      </button>
      {suggestError && <p className="text-[11px] text-red-500 -mt-2">{suggestError}</p>}

      <div>
        <SectionHead label="Font" />
        <select value={fontFamily} onChange={(e) => { const f = e.target.value; setFontFamily(f); loadGoogleFont(f).then(() => { update({ fontFamily: f }); obj?.initDimensions?.(); canvas?.renderAll(); }); }} className="w-full text-[12px] rounded-lg border border-gray-200 px-2 py-1.5 outline-none focus:border-indigo-400">
          {fontOptions.map((f) => <option key={f} value={f}>{f}</option>)}
        </select>
      </div>

      <div>
        <div className="flex items-center justify-between mb-1">
          <p className="text-[11px] text-gray-400">Size</p>
          <span className="text-[11px] font-semibold text-gray-600">{fontSize}px</span>
        </div>
        <input type="range" min={8} max={120} value={fontSize} onChange={(e) => { const s = +e.target.value; setFontSize(s); update({ fontSize: s }); }} className="w-full accent-indigo-500" />
      </div>

      <div className="flex gap-2">
        <div className="flex-1">
          <SectionHead label="Weight" />
          <select value={fontWeight} onChange={(e) => { setFontWeight(e.target.value); update({ fontWeight: e.target.value }); }} className="w-full text-[12px] rounded-lg border border-gray-200 px-2 py-1.5 outline-none focus:border-indigo-400">
            <option value="normal">Regular</option>
            <option value="500">Medium</option>
            <option value="600">SemiBold</option>
            <option value="bold">Bold</option>
          </select>
        </div>
        <div>
          <SectionHead label="Align" />
          <div className="flex gap-0.5">
            {[["left", AlignLeft], ["center", AlignCenter], ["right", AlignRight]].map(([a, Icon]) => (
              <button key={a} onClick={() => { setAlign(a); update({ textAlign: a }); }}
                className={cn("p-1.5 rounded-lg transition-colors", align === a ? "text-white" : "text-gray-400 hover:text-gray-700")}
                style={align === a ? { background: "var(--brand-primary)" } : {}}>
                <Icon className="h-3.5 w-3.5" />
              </button>
            ))}
          </div>
        </div>
      </div>

      <div>
        <SectionHead label="Color" />
        <div className="flex items-center gap-3">
          <ColorSwatch
            color={color}
            onChange={(c) => { setColor(c); update({ fill: c }); }}
            opacity={opacity}
            onOpacityChange={(v) => { setOpacity(v); update({ opacity: v }); }}
          />
          <BrandSwatches colors={brandColors} onSelect={(c) => { setColor(c); update({ fill: c }); }} />
        </div>
      </div>

      <label className="flex items-center gap-2 cursor-pointer">
        <input type="checkbox" checked={shadow} onChange={(e) => { setShadow(e.target.checked); update({ shadow: e.target.checked ? new fabric.Shadow({ color: "rgba(0,0,0,0.4)", blur: 6, offsetX: 2, offsetY: 2 }) : null }); }} className="rounded accent-indigo-500" />
        <span className="text-[12px] text-gray-600">Text shadow</span>
      </label>
    </div>
  );
}

// ── Canvas image controls ──────────────────────────────────────────────────
function CanvasImageControls({ obj, canvas, onDelete, onBack, onEdit }) {
  const [opacity, setOpacity] = useState(Math.round((obj?.opacity ?? 1) * 100));

  useEffect(() => {
    if (obj) setOpacity(Math.round((obj.opacity ?? 1) * 100));
  }, [obj]);

  function update(props) {
    if (!obj || !canvas) return;
    obj.set(props);
    canvas.renderAll();
    onEdit?.();
  }

  return (
    <div className="space-y-4">
      <BackButton onBack={onBack} />
      <div className="flex items-center justify-between">
        <SectionHead label={obj?.name ?? "Image"} />
        <button onClick={onDelete} className="p-1 rounded text-gray-300 hover:text-red-500 transition-colors">
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>

      <p className="text-[11px] text-gray-400">Drag to reposition. Use handles to resize.</p>

      <div>
        <div className="flex items-center justify-between mb-1">
          <p className="text-[11px] text-gray-400">Opacity</p>
          <span className="text-[11px] font-semibold text-gray-600">{opacity}%</span>
        </div>
        <input
          type="range" min={10} max={100} value={opacity}
          onChange={(e) => { const v = +e.target.value; setOpacity(v); update({ opacity: v / 100 }); }}
          className="w-full accent-indigo-500"
        />
      </div>

      <div>
        <p className="text-[11px] text-gray-400 mb-2">Arrange</p>
        <div className="flex gap-1.5">
          <button onClick={() => { canvas?.bringToFront(obj); canvas?.renderAll(); onEdit?.(); }} className="flex-1 py-1.5 rounded-lg bg-gray-100 text-[11px] text-gray-600 hover:bg-gray-200 transition-colors">Front</button>
          <button onClick={() => { canvas?.sendToBack(obj); canvas?.renderAll(); onEdit?.(); }} className="flex-1 py-1.5 rounded-lg bg-gray-100 text-[11px] text-gray-600 hover:bg-gray-200 transition-colors">Back</button>
        </div>
      </div>
    </div>
  );
}

// ── Icon controls ──────────────────────────────────────────────────────────
function IconControls({ obj, canvas, brandColors, onDelete, onBack, onEdit }) {
  const [color, setColor] = useState(obj?.iconColor ?? "#ffffff");
  const [opacity, setOpacity] = useState(obj?.opacity ?? 1);

  useEffect(() => {
    if (!obj) return;
    setColor(obj.iconColor ?? "#ffffff");
    setOpacity(obj.opacity ?? 1);
  }, [obj]);

  function recolor(newColor) {
    if (!obj || !canvas) return;
    const prefix = obj.iconPrefix;
    const name = obj.iconName;
    if (!prefix || !name) return;
    const url = `https://api.iconify.design/${prefix}/${name}.svg?color=${encodeURIComponent(newColor)}&width=80&height=80`;
    obj.setSrc(url, () => {
      obj.set({ iconColor: newColor });
      canvas.renderAll();
      setColor(newColor);
      onEdit?.();
    }, { crossOrigin: "anonymous" });
  }

  return (
    <div className="space-y-4">
      <BackButton onBack={onBack} />
      <div className="flex items-center justify-between">
        <SectionHead label={obj?.name ?? "Icon"} />
        <button onClick={onDelete} className="p-1 rounded text-gray-300 hover:text-red-500 transition-colors">
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>

      <div>
        <SectionHead label="Color" />
        <div className="flex items-center gap-3">
          <ColorSwatch
            color={color}
            onChange={recolor}
            opacity={opacity}
            onOpacityChange={(v) => { setOpacity(v); obj?.set({ opacity: v }); canvas?.renderAll(); onEdit?.(); }}
          />
          <BrandSwatches colors={brandColors} onSelect={recolor} />
        </div>
      </div>

      <div>
        <p className="text-[11px] text-gray-400 mb-2">Arrange</p>
        <div className="flex gap-1.5">
          <button onClick={() => { canvas?.bringToFront(obj); canvas?.renderAll(); onEdit?.(); }} className="flex-1 py-1.5 rounded-lg bg-gray-100 text-[11px] text-gray-600 hover:bg-gray-200 transition-colors">Front</button>
          <button onClick={() => { canvas?.sendToBack(obj); canvas?.renderAll(); onEdit?.(); }} className="flex-1 py-1.5 rounded-lg bg-gray-100 text-[11px] text-gray-600 hover:bg-gray-200 transition-colors">Back</button>
        </div>
      </div>
    </div>
  );
}

// ── Shape controls ─────────────────────────────────────────────────────────
function ShapeControls({ obj, canvas, brandColors, onDelete, onBack, onEdit }) {
  const [color, setColor] = useState(typeof obj?.fill === "string" && obj?.fill ? obj.fill : "#6366f1");
  const [opacity, setOpacity] = useState(obj?.opacity ?? 1);
  const [strokeColor, setStrokeColor] = useState(obj?.stroke && obj.stroke !== "transparent" ? obj.stroke : "#000000");
  const [strokeWidth, setStrokeWidth] = useState(obj?.strokeWidth ?? 0);

  useEffect(() => {
    if (!obj) return;
    setColor(typeof obj.fill === "string" && obj.fill ? obj.fill : "#6366f1");
    setOpacity(obj.opacity ?? 1);
    setStrokeColor(obj.stroke && obj.stroke !== "transparent" ? obj.stroke : "#000000");
    setStrokeWidth(obj.strokeWidth ?? 0);
  }, [obj]);

  function update(props) {
    if (!obj || !canvas) return;
    obj.set(props);
    canvas.renderAll();
    onEdit?.();
  }

  const isLine = obj?.type === "line";

  return (
    <div className="space-y-4">
      <BackButton onBack={onBack} />
      <div className="flex items-center justify-between">
        <SectionHead label={obj?.name ?? "Shape"} />
        <button onClick={onDelete} className="p-1 rounded text-gray-300 hover:text-red-500 transition-colors">
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>

      {!isLine && (
        <div>
          <SectionHead label="Fill" />
          <div className="flex items-center gap-3">
            <ColorSwatch
              color={color}
              onChange={(c) => { setColor(c); update({ fill: c }); }}
              opacity={opacity}
              onOpacityChange={(v) => { setOpacity(v); update({ opacity: v }); }}
            />
            <BrandSwatches colors={brandColors} onSelect={(c) => { setColor(c); update({ fill: c }); }} />
          </div>
        </div>
      )}

      <div>
        <SectionHead label={isLine ? "Color" : "Stroke"} />
        <div className="flex items-center gap-3">
          <ColorSwatch
            color={isLine ? (typeof obj?.stroke === "string" ? obj.stroke : "#6366f1") : strokeColor}
            onChange={(c) => {
              if (isLine) { update({ stroke: c }); }
              else { setStrokeColor(c); if (strokeWidth > 0) update({ stroke: c }); }
            }}
          />
          {!isLine && (
            <div className="flex-1">
              <p className="text-[11px] text-gray-400 mb-1">Width: {strokeWidth}px</p>
              <input type="range" min={0} max={20} value={strokeWidth}
                onChange={(e) => { const w = +e.target.value; setStrokeWidth(w); update({ strokeWidth: w, stroke: w === 0 ? "transparent" : strokeColor }); }}
                className="w-full accent-indigo-500" />
            </div>
          )}
          {isLine && (
            <div className="flex-1">
              <p className="text-[11px] text-gray-400 mb-1">Width: {obj?.strokeWidth ?? 4}px</p>
              <input type="range" min={1} max={20} defaultValue={obj?.strokeWidth ?? 4}
                onChange={(e) => update({ strokeWidth: +e.target.value })}
                className="w-full accent-indigo-500" />
            </div>
          )}
        </div>
      </div>

      {obj?.type === "rect" && (
        <div>
          <SectionHead label="Corner radius" />
          <input type="range" min={0} max={50} defaultValue={obj?.rx ?? 8}
            onChange={(e) => { const r = +e.target.value; update({ rx: r, ry: r }); }}
            className="w-full accent-indigo-500" />
        </div>
      )}

      <div>
        <p className="text-[11px] text-gray-400 mb-2">Arrange</p>
        <div className="flex gap-1.5">
          <button onClick={() => { canvas?.bringToFront(obj); canvas?.renderAll(); onEdit?.(); }} className="flex-1 py-1.5 rounded-lg bg-gray-100 text-[11px] text-gray-600 hover:bg-gray-200 transition-colors">Front</button>
          <button onClick={() => { canvas?.sendToBack(obj); canvas?.renderAll(); onEdit?.(); }} className="flex-1 py-1.5 rounded-lg bg-gray-100 text-[11px] text-gray-600 hover:bg-gray-200 transition-colors">Back</button>
        </div>
      </div>
    </div>
  );
}

// ── Logo controls ──────────────────────────────────────────────────────────
function LogoControls({ obj, canvas, settings, onBack, onEdit }) {
  const positions = [
    { key: "tl", label: "↖ Top left" }, { key: "tr", label: "↗ Top right" },
    { key: "bl", label: "↙ Bottom left" }, { key: "br", label: "↘ Bottom right" },
    { key: "bc", label: "↓ Bottom center" },
  ];

  function snap(pos) {
    if (!obj || !canvas) return;
    const w = canvas.getWidth(), h = canvas.getHeight();
    const ow = obj.getScaledWidth(), oh = obj.getScaledHeight();
    const pad = 16;
    const pts = { tl: [pad, pad], tr: [w - ow - pad, pad], bl: [pad, h - oh - pad], br: [w - ow - pad, h - oh - pad], bc: [(w - ow) / 2, h - oh - pad] };
    obj.set({ left: pts[pos][0], top: pts[pos][1] });
    obj.setCoords();
    canvas.renderAll();
    onEdit?.();
  }

  return (
    <div className="space-y-4">
      <BackButton onBack={onBack} />
      <SectionHead label="Logo" />
      {(!settings?.logoFullUrl && !settings?.logoIconUrl) && (
        <p className="text-[12px] text-gray-400">No logo uploaded. Go to Settings → Branding.</p>
      )}
      <div className="grid grid-cols-2 gap-1.5">
        {positions.map((p) => (
          <button key={p.key} onClick={() => snap(p.key)} className="py-1.5 rounded-lg text-[11px] text-gray-600 bg-gray-100 hover:bg-gray-200 transition-colors">
            {p.label}
          </button>
        ))}
      </div>
      <div>
        <SectionHead label="Size" />
        <input type="range" min={20} max={120} defaultValue={50}
          onChange={(e) => { if (!obj || !canvas) return; obj.scaleToWidth(+e.target.value); canvas.renderAll(); onEdit?.(); }}
          className="w-full accent-indigo-500" />
      </div>
    </div>
  );
}

// ── Main modal ─────────────────────────────────────────────────────────────
export default function GraphicBuilderModal({ open, onClose, onExport, onFullGraphicGen, prefill }) {
  const settings = useOrgSettings();
  const { getToken } = useAuth();

  const [templateKey, setTemplateKey] = useState(prefill?.template ?? "scripture");
  const [sizeKey, setSizeKey] = useState("square");
  const [selectedObj, setSelectedObj] = useState(null);
  const [bgType, setBgType] = useState("solid");
  const [bgSolid, setBgSolid] = useState(settings?.brandPrimaryColor ?? "#6366f1");
  const [bgGradient, setBgGradient] = useState({ color1: settings?.brandPrimaryColor ?? "#6366f1", color2: settings?.brandSecondaryColor ?? "#818cf8", dir: GRADIENT_DIRECTIONS[0] });
  const [iconColor, setIconColor] = useState("#ffffff");
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [bgAiGenerating, setBgAiGenerating] = useState(false);
  const [bgAiError, setBgAiError] = useState(null);
  const [mobilePanel, setMobilePanel] = useState("templates");
  const [showShapeMenu, setShowShapeMenu] = useState(false);
  const [showAiMenu, setShowAiMenu] = useState(false);
  const [aiMenuPrompt, setAiMenuPrompt] = useState("");
  const shapeMenuRef = useRef(null);
  const aiMenuRef = useRef(null);

  const canvasElRef = useRef(null);
  const fabricRef = useRef(null);
  const historyRef = useRef({ states: [], index: -1 });
  const brandRef = useRef(null);
  const imageFileRef = useRef(null);
  const stageRef = useRef(null);
  const dirtyRef = useRef(false); // true once the user has changed the design
  const editTimerRef = useRef(null);
  const [scale, setScale] = useState(1);

  // Close floating menus on outside click
  useEffect(() => {
    function handleOutside(e) {
      if (shapeMenuRef.current && !shapeMenuRef.current.contains(e.target)) setShowShapeMenu(false);
      if (aiMenuRef.current && !aiMenuRef.current.contains(e.target)) setShowAiMenu(false);
    }
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  const brand = {
    primaryColor: settings?.brandPrimaryColor ?? "#6366f1",
    secondaryColor: settings?.brandSecondaryColor ?? "#818cf8",
    fontFamily: settings?.brandFontFamily ?? "Sora",
    logoUrl: settings?.logoFullUrl || settings?.logoIconUrl,
  };
  brandRef.current = brand;
  const brandColors = [...new Set([brand.primaryColor, brand.secondaryColor, "#ffffff", "#000000", "#f3f4f6"])];
  const fontOptions = FONT_OPTIONS.includes(brand.fontFamily) ? FONT_OPTIONS : [brand.fontFamily, ...FONT_OPTIONS];

  // ── Canvas init ──────────────────────────────────────────────────────────
  useEffect(() => {
    if (!open || !canvasElRef.current) return;
    if (fabricRef.current) { fabricRef.current.dispose(); fabricRef.current = null; }

    const size = PLATFORM_SIZES[sizeKey];
    const canvas = new fabric.Canvas(canvasElRef.current, {
      width: size.displayW, height: size.displayH, backgroundColor: "#ffffff", selection: true,
    });
    fabricRef.current = canvas;

    canvas.on("selection:created", (e) => setSelectedObj(e.selected?.[0] ?? null));
    canvas.on("selection:updated", (e) => setSelectedObj(e.selected?.[0] ?? null));
    canvas.on("selection:cleared", () => setSelectedObj(null));
    canvas.on("object:modified", () => { dirtyRef.current = true; saveHistory(); });
    canvas.on("object:added", saveHistory);
    canvas.on("text:changed", recordEdit);

    function handleKeyDown(e) {
      if (e.key !== "Delete" && e.key !== "Backspace") return;
      const tag = document.activeElement?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || document.activeElement?.isContentEditable) return;
      const active = fabricRef.current?.getActiveObject();
      if (!active) return;
      if (active.isEditing) return; // deleting letters while typing on the canvas
      fabricRef.current.remove(active);
      fabricRef.current.renderAll();
      setSelectedObj(null);
      dirtyRef.current = true;
      saveHistory();
    }
    window.addEventListener("keydown", handleKeyDown);

    renderTemplate(templateKey, sizeKey).then(() => {
      if (prefill?.text) {
        const obj = canvas.getObjects().find((o) => o.id === "primary-text");
        if (obj) { obj.set({ text: prefill.text }); canvas.renderAll(); }
      }
    });
    return () => { canvas.dispose(); fabricRef.current = null; window.removeEventListener("keydown", handleKeyDown); };
  }, [open]); // eslint-disable-line

  // Brand settings can arrive after the builder opens — redraw with them if nothing's been changed yet
  const brandKey = `${brand.primaryColor}|${brand.secondaryColor}|${brand.fontFamily}|${brand.logoUrl ?? ""}`;
  useEffect(() => {
    setBgSolid(brand.primaryColor);
    setBgGradient((g) => ({ ...g, color1: brand.primaryColor, color2: brand.secondaryColor }));
    if (fabricRef.current && !dirtyRef.current) renderTemplate(templateKey, sizeKey);
  }, [brandKey]); // eslint-disable-line

  // Keep the canvas as large as the space allows (and on screen on phones). The design
  // is laid out at the size's display dimensions; only the on-screen size changes.
  const fitCanvas = useCallback(() => {
    const canvas = fabricRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) return;
    const size = PLATFORM_SIZES[canvas.__sizeKey ?? "square"];
    const s = Math.min((stage.clientWidth - 32) / size.displayW, (stage.clientHeight - 32) / size.displayH, 1.5);
    const next = Math.max(0.2, s);
    // Draw at the on-screen pixel size (Fabric's retina scaling) so text stays sharp when enlarged.
    // Export is unaffected: toDataURL ignores this unless asked.
    fabric.devicePixelRatio = (window.devicePixelRatio || 1) * next;
    canvas.setDimensions({ width: `${size.displayW * next}px`, height: `${size.displayH * next}px` }, { cssOnly: true });
    canvas.requestRenderAll();
    setScale(next);
  }, []);

  useEffect(() => {
    if (!open || !stageRef.current) return;
    const ro = new ResizeObserver(() => fitCanvas());
    ro.observe(stageRef.current);
    return () => ro.disconnect();
  }, [open, fitCanvas]);

  async function renderTemplate(key, sKey) {
    const canvas = fabricRef.current;
    if (!canvas) return;
    await loadGoogleFont(brandRef.current.fontFamily);
    if (fabricRef.current !== canvas) return; // closed while the font loaded
    canvas.__sizeKey = sKey;
    applyTemplate(key, brandRef.current, canvas, PLATFORM_SIZES[sKey]);
    fitCanvas();
    setSelectedObj(null);
    dirtyRef.current = false;
    historyRef.current = { states: [], index: -1 };
    setTimeout(saveHistory, 50);
  }

  function confirmReplace(message) {
    return !dirtyRef.current || window.confirm(message);
  }

  // Edits from the side panel come in bursts (sliders, typing) — save one undo step per burst
  function recordEdit() {
    dirtyRef.current = true;
    clearTimeout(editTimerRef.current);
    editTimerRef.current = setTimeout(saveHistory, 400);
  }

  function saveHistory() {
    const canvas = fabricRef.current;
    if (!canvas) return;
    const state = JSON.stringify(canvas.toJSON(["id", "customType", "name", "iconPrefix", "iconName", "iconColor"]));
    const h = historyRef.current;
    h.states = [...h.states.slice(0, h.index + 1), state];
    h.index = h.states.length - 1;
    setCanUndo(h.index > 0);
    setCanRedo(false);
  }

  function undo() {
    const h = historyRef.current;
    if (h.index <= 0) return;
    h.index--;
    dirtyRef.current = true;
    fabricRef.current?.loadFromJSON(h.states[h.index], () => { fabricRef.current?.renderAll(); setCanUndo(h.index > 0); setCanRedo(true); setSelectedObj(null); });
  }

  function redo() {
    const h = historyRef.current;
    if (h.index >= h.states.length - 1) return;
    h.index++;
    dirtyRef.current = true;
    fabricRef.current?.loadFromJSON(h.states[h.index], () => { fabricRef.current?.renderAll(); setCanUndo(true); setCanRedo(h.index < h.states.length - 1); setSelectedObj(null); });
  }

  function deselect() {
    fabricRef.current?.discardActiveObject();
    fabricRef.current?.renderAll();
    setSelectedObj(null);
  }

  function changeTemplate(key) {
    if (key === templateKey && !dirtyRef.current) return;
    if (!confirmReplace("Switch templates? This replaces your current design.")) return;
    setTemplateKey(key);
    renderTemplate(key, sizeKey);
  }

  function changeSize(key) {
    if (key === sizeKey) return;
    if (!confirmReplace("Change the size? The template will be laid out again and your edits will be lost.")) return;
    setSizeKey(key);
    renderTemplate(templateKey, key);
  }

  function applyBg(type, opts = {}) {
    const canvas = fabricRef.current;
    if (!canvas) return;
    recordEdit();
    if (type === "solid") {
      const c = opts.solid ?? bgSolid;
      canvas.setBackgroundColor(c, canvas.renderAll.bind(canvas));
      canvas.setBackgroundImage(null, canvas.renderAll.bind(canvas));
    } else if (type === "gradient") {
      const g = opts.gradient ?? bgGradient;
      const w = canvas.getWidth(), h = canvas.getHeight();
      const dir = g.dir ?? GRADIENT_DIRECTIONS[0];
      const gradient = new fabric.Gradient({ type: "linear", coords: { x1: dir.x1 * w, y1: dir.y1 * h, x2: dir.x2 * w, y2: dir.y2 * h }, colorStops: [{ offset: 0, color: g.color1 }, { offset: 1, color: g.color2 }] });
      canvas.setBackgroundColor(gradient, canvas.renderAll.bind(canvas));
      canvas.setBackgroundImage(null, canvas.renderAll.bind(canvas));
    } else if (type === "photo" && opts.url) {
      fabric.Image.fromURL(opts.url, (img) => {
        img.scaleToWidth(canvas.getWidth());
        canvas.setBackgroundImage(img, canvas.renderAll.bind(canvas), { originX: "center", originY: "center", left: canvas.getWidth() / 2, top: canvas.getHeight() / 2 });
      });
    }
  }

  function handlePhotoUpload(file) {
    applyBg("photo", { url: URL.createObjectURL(file) });
  }

  async function handleAiGenerateBg(prompt) {
    setBgAiGenerating(true);
    setBgAiError(null);
    try {
      const token = await getToken();
      const { data } = await api.post("/ai/generate-image", { prompt }, { headers: { Authorization: `Bearer ${token}` } });
      applyBg("photo", { url: data.url });
      setBgType("photo");
    } catch (err) {
      const msg = err?.response?.data?.error || err.message || "Image generation failed";
      setBgAiError(msg);
      setShowAiMenu(true); // re-open the popup so the error is visible
    } finally {
      setBgAiGenerating(false);
    }
  }

  function addTextBlock() {
    const canvas = fabricRef.current;
    if (!canvas) return;
    const textCount = canvas.getObjects().filter((o) => o.customType === "text").length;
    const t = new fabric.Textbox("New text block", {
      left: 40, top: 40 + (textCount % 8) * 30,
      width: canvas.getWidth() - 80,
      fontSize: 24, fontFamily: brandRef.current?.fontFamily ?? "Sora",
      fill: "#ffffff", textAlign: "center",
      id: `text-${Date.now()}`, customType: "text", name: "Text",
    });
    dirtyRef.current = true;
    canvas.add(t);
    canvas.setActiveObject(t);
    setSelectedObj(t);
    canvas.renderAll();
  }

  function addShape(type) {
    const canvas = fabricRef.current;
    if (!canvas) return;
    const cx = canvas.getWidth() / 2;
    const cy = canvas.getHeight() / 2;
    const fill = brandRef.current?.primaryColor ?? "#6366f1";
    const base = { fill, opacity: 1, id: `shape-${Date.now()}`, customType: "shape" };
    let obj;
    if (type === "rect") {
      obj = new fabric.Rect({ ...base, left: cx - 50, top: cy - 50, width: 100, height: 100, rx: 8, ry: 8, name: "Rectangle" });
    } else if (type === "circle") {
      obj = new fabric.Circle({ ...base, left: cx - 50, top: cy - 50, radius: 50, name: "Circle" });
    } else if (type === "triangle") {
      obj = new fabric.Triangle({ ...base, left: cx - 50, top: cy - 50, width: 100, height: 100, name: "Triangle" });
    } else if (type === "line") {
      obj = new fabric.Line([cx - 60, cy, cx + 60, cy], { stroke: fill, strokeWidth: 4, fill: "", id: `shape-${Date.now()}`, customType: "shape", name: "Line" });
    }
    if (obj) {
      dirtyRef.current = true;
      canvas.add(obj);
      canvas.setActiveObject(obj);
      setSelectedObj(obj);
      canvas.renderAll();
      saveHistory();
    }
    setShowShapeMenu(false);
  }

  function addImageToCanvas(file) {
    const canvas = fabricRef.current;
    if (!canvas) return;
    const url = URL.createObjectURL(file);
    fabric.Image.fromURL(url, (img) => {
      if (!img) return;
      const maxW = Math.min(canvas.getWidth() * 0.6, 220);
      if (img.width > maxW) img.scaleToWidth(maxW);
      img.set({ left: 40, top: 40, id: `img-${Date.now()}`, customType: "canvasImage", name: "Image" });
      dirtyRef.current = true;
      canvas.add(img);
      canvas.setActiveObject(img);
      setSelectedObj(img);
      canvas.renderAll();
    });
  }

  function addIconToCanvas(prefix, name) {
    const canvas = fabricRef.current;
    if (!canvas) return;
    const url = `https://api.iconify.design/${prefix}/${name}.svg?color=${encodeURIComponent(iconColor)}&width=80&height=80`;
    fabric.Image.fromURL(url, (img) => {
      if (!img) return;
      img.scaleToWidth(80);
      img.set({
        left: canvas.getWidth() / 2 - 40,
        top: canvas.getHeight() / 2 - 40,
        id: `icon-${Date.now()}`,
        customType: "icon",
        name: `Icon: ${name}`,
        iconPrefix: prefix,
        iconName: name,
        iconColor,
      });
      dirtyRef.current = true;
      canvas.add(img);
      canvas.setActiveObject(img);
      setSelectedObj(img);
      canvas.renderAll();
    }, { crossOrigin: "anonymous" });
  }

  function deleteSelected() {
    const canvas = fabricRef.current;
    if (!canvas || !selectedObj) return;
    canvas.remove(selectedObj);
    setSelectedObj(null);
    canvas.renderAll();
    dirtyRef.current = true;
    saveHistory();
  }

  function resetCanvas() {
    if (!confirmReplace("Start this template over? Your edits will be lost.")) return;
    renderTemplate(templateKey, sizeKey);
  }

  // Returns the new text (the panel shows it); throws so the panel can show the error
  async function handleAiSuggest() {
    if (!selectedObj) return null;
    const token = await getToken();
    const res = await api.post("/ai/suggest", { topic: `Short punchy text for a "${selectedObj.name || "text block"}" in a social media graphic`, platforms: ["instagram"], maxTokens: 80 }, { headers: { Authorization: `Bearer ${token}` } });
    const suggestion = res.data?.suggestion || res.data?.caption || "";
    const clean = suggestion.replace(/#\w+/g, "").replace(/\n\n[\s\S]*/g, "").trim();
    if (!clean) throw new Error("empty");
    if (fabricRef.current) { selectedObj.set({ text: clean }); fabricRef.current.renderAll(); recordEdit(); }
    return clean;
  }

  async function handleExport() {
    const canvas = fabricRef.current;
    if (!canvas) return;
    setExporting(true);
    try {
      canvas.discardActiveObject();
      // The "LOGO" placeholder (shown when no logo is uploaded) is a hint, not part of the design
      const placeholders = canvas.getObjects().filter((o) => o.id === "logo" && o.type === "textbox" && o.visible !== false);
      placeholders.forEach((o) => o.set({ visible: false }));
      canvas.renderAll();
      const size = PLATFORM_SIZES[sizeKey];
      // The canvas is laid out at display size; scale up to the platform's real pixel size
      const dataUrl = canvas.toDataURL({ format: "png", multiplier: size.exportW / size.displayW });
      placeholders.forEach((o) => o.set({ visible: true }));
      canvas.renderAll();
      const arr = dataUrl.split(","), mime = arr[0].match(/:(.*?);/)[1];
      const bstr = atob(arr[1]), u8 = new Uint8Array(bstr.length);
      for (let i = 0; i < bstr.length; i++) u8[i] = bstr.charCodeAt(i);
      const file = new File([u8], `graphic-${Date.now()}.png`, { type: mime });
      onExport(file);
      onClose();
    } finally { setExporting(false); }
  }

  const isTextSelected = selectedObj?.customType === "text";
  const isLogoSelected = selectedObj?.customType === "logo";
  const isImageSelected = selectedObj?.customType === "canvasImage";
  const isShapeSelected = selectedObj?.customType === "shape";
  const isIconSelected = selectedObj?.customType === "icon";
  const currentSize = PLATFORM_SIZES[sizeKey];

  // Controls panel content (shared between desktop right panel and mobile drawer)
  function ControlsContent() {
    if (isTextSelected) return <TextControls obj={selectedObj} canvas={fabricRef.current} brandColors={brandColors} fontOptions={fontOptions} onAiSuggest={handleAiSuggest} onDelete={deleteSelected} onBack={deselect} onEdit={recordEdit} />;
    if (isLogoSelected) return <LogoControls obj={selectedObj} canvas={fabricRef.current} settings={settings} onBack={deselect} onEdit={recordEdit} />;
    if (isImageSelected) return <CanvasImageControls obj={selectedObj} canvas={fabricRef.current} onDelete={deleteSelected} onBack={deselect} onEdit={recordEdit} />;
    if (isShapeSelected) return <ShapeControls obj={selectedObj} canvas={fabricRef.current} brandColors={brandColors} onDelete={deleteSelected} onBack={deselect} onEdit={recordEdit} />;
    if (isIconSelected) return <IconControls obj={selectedObj} canvas={fabricRef.current} brandColors={brandColors} onDelete={deleteSelected} onBack={deselect} onEdit={recordEdit} />;
    return (
      <>
        <BackgroundControls bgType={bgType} setBgType={setBgType} bgSolid={bgSolid} setBgSolid={setBgSolid} bgGradient={bgGradient} setBgGradient={setBgGradient} brandColors={brandColors} onApplyBg={applyBg} onPhotoUpload={handlePhotoUpload} onAiGenerate={handleAiGenerateBg} aiGenerating={bgAiGenerating} />
        <AssetsPanel iconColor={iconColor} setIconColor={setIconColor} onAddIcon={addIconToCanvas} onAddImageFile={addImageToCanvas} />
      </>
    );
  }

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[#F7F7F5]">
      {/* Top bar */}
      <div className="flex items-center justify-between px-4 h-12 border-b border-gray-200 bg-white flex-shrink-0">
        <div className="flex items-center gap-3">
          <button onClick={onClose} className="p-1.5 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors">
            <X className="h-4 w-4" />
          </button>
          <h2 className="text-[14px] font-semibold text-gray-900 font-display">Graphic Builder</h2>
        </div>
        <div className="flex items-center gap-2">
          <div className="hidden sm:flex items-center gap-1 border border-gray-200 rounded-lg overflow-hidden">
            <button onClick={undo} disabled={!canUndo} className="p-1.5 text-gray-400 hover:text-gray-700 disabled:opacity-30 transition-colors" title="Undo"><Undo2 className="h-3.5 w-3.5" /></button>
            <button onClick={redo} disabled={!canRedo} className="p-1.5 text-gray-400 hover:text-gray-700 disabled:opacity-30 transition-colors" title="Redo"><Redo2 className="h-3.5 w-3.5" /></button>
          </div>
          <button onClick={resetCanvas} className="hidden sm:flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] text-gray-500 border border-gray-200 hover:bg-gray-50 transition-colors">
            <RotateCcw className="h-3.5 w-3.5" /> Reset
          </button>
          <button onClick={handleExport} disabled={exporting}
            className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-[13px] font-semibold text-white shadow-sm hover:opacity-90 transition-opacity disabled:opacity-60"
            style={{ background: "var(--brand-primary)" }}>
            <Download className="h-3.5 w-3.5" />
            {exporting ? "Exporting…" : "Export & attach"}
          </button>
        </div>
      </div>

      {/* Platform size selector */}
      <div className="flex items-center gap-1 px-4 py-2 border-b border-gray-200 bg-white flex-shrink-0 overflow-x-auto">
        <Monitor className="h-3.5 w-3.5 text-gray-400 flex-shrink-0 mr-1" />
        {Object.values(PLATFORM_SIZES).map((s) => (
          <button key={s.key} onClick={() => changeSize(s.key)}
            className={cn("px-2.5 py-1 rounded-lg text-[11px] font-medium whitespace-nowrap flex-shrink-0 transition-all", sizeKey === s.key ? "text-white shadow-sm" : "text-gray-500 hover:text-gray-700 hover:bg-gray-100")}
            style={sizeKey === s.key ? { background: "var(--brand-primary)" } : {}} title={s.platforms}>
            {s.shortLabel}
          </button>
        ))}
        <span className="text-[10px] text-gray-400 ml-2 hidden sm:block flex-shrink-0">{currentSize.platforms} · {currentSize.exportW}×{currentSize.exportH}</span>
      </div>

      {/* Main body */}
      <div className="flex flex-1 overflow-hidden">
        {/* Left panel — templates */}
        <div className="hidden lg:flex flex-col w-48 flex-shrink-0 border-r border-gray-200 bg-white overflow-y-auto">
          <div className="p-3">
            <p className="text-[10px] font-bold uppercase tracking-[0.1em] text-gray-400 mb-2.5">Templates</p>
            <div className="space-y-2">
              {TEMPLATE_META.map((tpl) => (
                <TemplateThumbnail key={tpl.key} tpl={tpl} selected={templateKey === tpl.key} onClick={() => changeTemplate(tpl.key)} />
              ))}
            </div>
          </div>
        </div>

        {/* Center — canvas */}
        <div className="flex-1 min-w-0 flex flex-col overflow-hidden bg-[#E8E8E5]">
          <div ref={stageRef} className="flex-1 min-h-0 flex items-center justify-center">
            <div className="relative shadow-2xl" style={{ width: currentSize.displayW * scale, height: currentSize.displayH * scale }}>
              <canvas ref={canvasElRef} />
            </div>
          </div>
          {/* Action row */}
          <div className="flex flex-wrap justify-center gap-2 px-3 py-3 flex-shrink-0">
            <button onClick={addTextBlock}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium text-gray-600 bg-white border border-gray-200 hover:border-gray-300 transition-colors shadow-sm">
              <Type className="h-3.5 w-3.5" />
              Add text
            </button>
            <button onClick={() => imageFileRef.current?.click()}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium text-gray-600 bg-white border border-gray-200 hover:border-indigo-300 hover:text-indigo-600 transition-colors shadow-sm">
              <ImageIcon className="h-3.5 w-3.5" />
              Add image
            </button>
            <div className="relative" ref={shapeMenuRef}>
              <button
                onClick={() => setShowShapeMenu((v) => !v)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium text-gray-600 bg-white border border-gray-200 hover:border-violet-300 hover:text-violet-600 transition-colors shadow-sm">
                <Square className="h-3.5 w-3.5" />
                Add shape
              </button>
              {showShapeMenu && (
                <div className="absolute bottom-full mb-2 left-0 bg-white rounded-xl border border-gray-200 shadow-xl p-2 flex gap-1.5 z-50">
                  {[
                    { type: "rect", Icon: Square, label: "Rect" },
                    { type: "circle", Icon: Circle, label: "Circle" },
                    { type: "triangle", Icon: Triangle, label: "Triangle" },
                    { type: "line", Icon: Minus, label: "Line" },
                  ].map(({ type, Icon, label }) => (
                    <button key={type} onClick={() => addShape(type)}
                      className="flex flex-col items-center gap-1 px-3 py-2 rounded-lg text-gray-600 hover:bg-violet-50 hover:text-violet-600 transition-colors"
                      title={label}>
                      <Icon className="h-4 w-4" />
                      <span className="text-[10px] font-medium">{label}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="relative" ref={aiMenuRef}>
              <button
                onClick={() => { setShowAiMenu((v) => !v); setBgAiError(null); }}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium border transition-colors shadow-sm"
                style={{ background: showAiMenu ? "#4f46e5" : "white", color: showAiMenu ? "white" : "#6366f1", borderColor: "#a5b4fc" }}
                title="Generate an AI photo to use as the canvas background"
              >
                {bgAiGenerating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                AI background
              </button>
              {showAiMenu && (
                <div className="absolute bottom-full mb-2 left-0 bg-white rounded-xl border border-indigo-100 shadow-xl p-3 z-50 w-72">
                  <p className="text-[11px] font-semibold text-gray-700 mb-0.5">Generate image with AI</p>
                  <p className="text-[10px] text-gray-400 mb-2">Describe a full graphic or just a background photo — the AI will generate it.</p>
                  {bgAiError && (
                    <div className="mb-2 px-2.5 py-2 rounded-lg bg-red-50 border border-red-100">
                      <p className="text-[11px] text-red-600">{bgAiError}</p>
                    </div>
                  )}
                  <textarea
                    value={aiMenuPrompt}
                    onChange={(e) => setAiMenuPrompt(e.target.value)}
                    placeholder='e.g. "He is Risen" Easter graphic with golden sunrise and cross, or a peaceful nature photo for a background'
                    rows={3}
                    className="w-full text-[12px] rounded-lg border border-gray-200 px-2.5 py-2 resize-none outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
                    autoFocus
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                        if (!aiMenuPrompt.trim() || bgAiGenerating) return;
                        setBgType("photo");
                        handleAiGenerateBg(aiMenuPrompt.trim());
                        setAiMenuPrompt("");
                        setShowAiMenu(false);
                      }
                    }}
                  />
                  <div className="flex gap-2 mt-2">
                    <button
                      onClick={() => { setShowAiMenu(false); setAiMenuPrompt(""); }}
                      className="flex-1 py-1.5 rounded-lg text-[11px] font-medium text-gray-500 border border-gray-200 hover:bg-gray-50 transition-colors"
                    >
                      Cancel
                    </button>
                    <button
                      onClick={() => {
                        if (!aiMenuPrompt.trim() || bgAiGenerating) return;
                        setBgType("photo");
                        handleAiGenerateBg(aiMenuPrompt.trim());
                        setAiMenuPrompt("");
                        setShowAiMenu(false);
                      }}
                      disabled={!aiMenuPrompt.trim() || bgAiGenerating}
                      className="flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-[11px] font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 transition-colors"
                    >
                      {bgAiGenerating ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
                      {bgAiGenerating ? "Generating…" : "Generate"}
                    </button>
                  </div>
                </div>
              )}
            </div>
            {onFullGraphicGen && (
              <button
                onClick={onFullGraphicGen}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-semibold border transition-colors shadow-sm"
                style={{ background: "#7c3aed", color: "white", borderColor: "#7c3aed" }}
                title="Let AI design a complete graphic — poster, flyer, announcement"
              >
                <Sparkles className="h-3.5 w-3.5" />
                AI full graphic
              </button>
            )}
            <input ref={imageFileRef} type="file" accept="image/*" className="hidden" onChange={(e) => { if (e.target.files[0]) addImageToCanvas(e.target.files[0]); }} />
          </div>
        </div>

        {/* Right panel — controls */}
        <div className="hidden lg:flex flex-col w-60 flex-shrink-0 border-l border-gray-200 bg-white overflow-y-auto">
          <div className="p-4">
            {/* Context label */}
            <div className="flex items-center gap-2 mb-3">
              {isTextSelected ? <Type className="h-3.5 w-3.5 text-indigo-500" /> : isImageSelected ? <ImageIcon className="h-3.5 w-3.5 text-emerald-500" /> : isLogoSelected ? <ImageIcon className="h-3.5 w-3.5 text-amber-500" /> : isShapeSelected ? <Square className="h-3.5 w-3.5 text-violet-500" /> : isIconSelected ? <Sparkles className="h-3.5 w-3.5 text-rose-400" /> : <Palette className="h-3.5 w-3.5 text-gray-400" />}
              <p className="text-[11px] font-bold text-gray-500">
                {isTextSelected ? "Text Controls" : isImageSelected ? "Image Controls" : isLogoSelected ? "Logo Controls" : isShapeSelected ? "Shape Controls" : isIconSelected ? "Icon Controls" : "Background & Assets"}
              </p>
            </div>
            <ControlsContent />
          </div>
        </div>
      </div>

      {/* Mobile bottom panel */}
      <div className="lg:hidden border-t border-gray-200 bg-white flex-shrink-0">
        <div className="flex border-b border-gray-100">
          {["templates", "controls"].map((p) => (
            <button key={p} onClick={() => setMobilePanel(p)}
              className={cn("flex-1 py-2.5 text-[12px] font-semibold capitalize transition-colors", mobilePanel === p ? "text-gray-900 border-b-2 border-indigo-500" : "text-gray-400")}>
              {p === "controls" && (isTextSelected || isImageSelected || isLogoSelected || isShapeSelected) ? "✏️ Controls" : p}
            </button>
          ))}
        </div>
        <div className="h-52 overflow-y-auto p-3">
          {mobilePanel === "templates" && (
            <div className="flex gap-2 overflow-x-auto pb-1">
              {TEMPLATE_META.map((tpl) => (
                <div key={tpl.key} className="flex-shrink-0 w-28">
                  <TemplateThumbnail tpl={tpl} selected={templateKey === tpl.key} onClick={() => changeTemplate(tpl.key)} />
                </div>
              ))}
            </div>
          )}
          {mobilePanel === "controls" && <ControlsContent />}
        </div>
      </div>
    </div>
  );
}
