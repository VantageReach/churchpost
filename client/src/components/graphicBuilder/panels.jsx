import { useState, useEffect, useRef } from "react";
import { fabric } from "fabric";
import {
  Search, Loader2, Sparkles, Upload, Eye, EyeOff, Lock, Unlock, GripVertical,
  Type, Image as ImageIcon, Square, Circle, Triangle, Minus, Shapes, X, Plus, Copy, Trash2,
} from "lucide-react";
import { useAuth } from "@clerk/clerk-react";
import api from "../../lib/api.js";
import { cn } from "../../lib/utils.js";
import { PLATFORM_SIZES, GRADIENT_DIRECTIONS } from "./constants.js";
import { applyTemplate, TEMPLATES, TEMPLATE_CATEGORIES } from "./templates.js";
import { SectionHead, Swatches, ColorPicker } from "./ui.jsx";
import { objectLabel, isTextObj, setLocked, isLightColor } from "./fabricHelpers.js";

// ── Templates: real previews drawn in the church's brand ────────────────────
const thumbCache = new Map(); // `${brand}|${size}|${key}` → data URL, kept while the app is open

export function TemplatesPanel({ brand, sizeKey, current, onPick, fontReady }) {
  const [thumbs, setThumbs] = useState({});
  const [category, setCategory] = useState("All");
  const brandKey = `${brand.primaryColor}|${brand.secondaryColor}|${brand.fontFamily}|${brand.logoUrl ?? ""}|${brand.logoDarkUrl ?? ""}|${brand.orgName ?? ""}`;

  useEffect(() => {
    if (!fontReady) return;
    let cancelled = false;
    const size = PLATFORM_SIZES[sizeKey];
    const cacheKey = (key) => `${brandKey}|${sizeKey}|${key}`;
    const ready = {};
    TEMPLATES.forEach((t) => { if (thumbCache.has(cacheKey(t.key))) ready[t.key] = thumbCache.get(cacheKey(t.key)); });
    setThumbs(ready);
    (async () => {
      for (const tpl of TEMPLATES) {
        if (cancelled) return;
        if (ready[tpl.key]) continue;
        const sc = new fabric.StaticCanvas(null, { width: size.displayW, height: size.displayH, enableRetinaScaling: false });
        try {
          await applyTemplate(tpl.key, brand, sc, size);
          if (tpl.key === "blank") {
            sc.add(new fabric.Text("Blank", { left: size.displayW / 2, top: size.displayH / 2, originX: "center", originY: "center", fontSize: Math.min(size.displayW, size.displayH) * 0.08, fill: "rgba(0,0,0,0.22)", fontFamily: brand.fontFamily }));
          }
          sc.renderAll();
          const url = sc.toDataURL({ format: "jpeg", quality: 0.85, multiplier: 300 / size.displayW });
          thumbCache.set(cacheKey(tpl.key), url);
          if (!cancelled) setThumbs((t) => ({ ...t, [tpl.key]: url }));
        } catch { /* a preview that can't draw just stays gray */ }
        sc.dispose();
        await new Promise((r) => setTimeout(r, 0)); // let the page breathe between previews
      }
    })();
    return () => { cancelled = true; };
  }, [brandKey, sizeKey, fontReady]); // eslint-disable-line

  const size = PLATFORM_SIZES[sizeKey];
  const cats = ["All", ...TEMPLATE_CATEGORIES.filter((c) => c !== "Start fresh")];
  const shown = category === "All" ? TEMPLATES : TEMPLATES.filter((t) => t.category === category || t.key === "blank");
  return (
    <div>
      <SectionHead>Templates in your brand</SectionHead>
      <div className="flex gap-1.5 overflow-x-auto pb-2 -mx-1 px-1 mb-1" style={{ scrollbarWidth: "none" }}>
        {cats.map((c) => (
          <button key={c} type="button" onClick={() => setCategory(c)}
            className={cn("px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap transition-colors",
              category === c ? "bg-gray-900 text-white" : "bg-gray-100 text-gray-600 hover:bg-gray-200")}>
            {c}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2.5">
        {shown.map((tpl) => (
          <button key={tpl.key} type="button" onClick={() => onPick(tpl.key)} className="text-left group">
            <div
              className={cn(
                "rounded-lg overflow-hidden border-2 bg-gray-100 transition-all",
                current === tpl.key ? "border-gray-900" : "border-transparent group-hover:border-gray-300"
              )}
              style={{ aspectRatio: `${size.displayW} / ${size.displayH}` }}
            >
              {thumbs[tpl.key]
                ? <img src={thumbs[tpl.key]} alt={tpl.label} className="w-full h-full object-cover" />
                : <div className="w-full h-full animate-pulse bg-gray-200" />}
            </div>
            <p className="text-[11px] font-medium text-gray-700 mt-1 truncate">{tpl.label}</p>
          </button>
        ))}
      </div>
    </div>
  );
}

// ── My designs: everything the team has made, autosaved ─────────────────────
function timeAgo(iso) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} hr ago`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)} day${s < 172800 ? "" : "s"} ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function DesignsPanel({ currentId, refreshKey, onOpen, onNew, onDeleted }) {
  const { getToken } = useAuth();
  const [designs, setDesigns] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null);

  async function auth() { return { headers: { Authorization: `Bearer ${await getToken()}` } }; }

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { data } = await api.get("/designs", await auth());
        if (!cancelled) { setDesigns(data.designs ?? []); setError(null); }
      } catch {
        if (!cancelled) setError("Couldn't load your designs.");
      }
    })();
    return () => { cancelled = true; };
  }, [refreshKey]); // eslint-disable-line

  async function remove(d) {
    if (!window.confirm(`Delete "${d.name}"? This can't be undone.`)) return;
    setBusy(d.id);
    try {
      await api.delete(`/designs/${d.id}`, await auth());
      setDesigns((list) => list.filter((x) => x.id !== d.id));
      onDeleted?.(d.id);
    } catch { window.alert("Couldn't delete that design."); }
    setBusy(null);
  }

  async function duplicate(d) {
    setBusy(d.id);
    try {
      const { data } = await api.post(`/designs/${d.id}/duplicate`, {}, await auth());
      setDesigns((list) => [data.design, ...list]);
    } catch { window.alert("Couldn't copy that design."); }
    setBusy(null);
  }

  return (
    <div>
      <button type="button" onClick={onNew}
        className="w-full mb-4 py-2.5 rounded-xl border-2 border-dashed border-gray-200 text-[12px] font-medium text-gray-600 hover:border-gray-400 flex items-center justify-center gap-2">
        <Plus className="h-4 w-4" /> New design
      </button>
      <SectionHead>Your church's designs</SectionHead>
      <p className="text-[11px] text-gray-400 -mt-1 mb-3">Designs save automatically as you work. Everyone on your team can open them.</p>
      {error && <p className="text-[12px] text-red-500">{error}</p>}
      {!designs && !error && <div className="grid grid-cols-2 gap-2.5">{[0, 1, 2, 3].map((i) => <div key={i} className="aspect-square rounded-lg bg-gray-100 animate-pulse" />)}</div>}
      {designs?.length === 0 && <p className="text-[12px] text-gray-500 py-6 text-center">No saved designs yet. Start from a template and your work will appear here.</p>}
      {designs?.length > 0 && (
        <div className="grid grid-cols-2 gap-2.5">
          {designs.map((d) => {
            const size = PLATFORM_SIZES[d.sizeKey] ?? PLATFORM_SIZES.square;
            return (
              <div key={d.id} className={cn("group relative", busy === d.id && "opacity-50 pointer-events-none")}>
                <button type="button" onClick={() => onOpen(d.id)} className="block w-full text-left">
                  <div className={cn("rounded-lg overflow-hidden border-2 bg-gray-100 flex items-center justify-center transition-all",
                    d.id === currentId ? "border-gray-900" : "border-transparent group-hover:border-gray-300")}
                    style={{ aspectRatio: "1 / 1" }}>
                    {d.thumbnail
                      ? <img src={d.thumbnail} alt="" className="max-w-full max-h-full object-contain" style={{ aspectRatio: `${size.displayW} / ${size.displayH}` }} />
                      : <ImageIcon className="h-5 w-5 text-gray-300" />}
                  </div>
                  <p className="text-[11px] font-medium text-gray-800 mt-1 truncate">{d.name}</p>
                  <p className="text-[10px] text-gray-400 truncate">{size.shortLabel} · {timeAgo(d.updatedAt)}</p>
                </button>
                <div className="absolute top-1 right-1 flex gap-1 opacity-100 lg:opacity-0 group-hover:opacity-100 transition-opacity">
                  <button type="button" onClick={() => duplicate(d)} title="Make a copy" className="h-6 w-6 rounded-md bg-white/95 shadow flex items-center justify-center text-gray-600 hover:text-gray-900"><Copy className="h-3 w-3" /></button>
                  <button type="button" onClick={() => remove(d)} title="Delete" className="h-6 w-6 rounded-md bg-white/95 shadow flex items-center justify-center text-gray-600 hover:text-red-600"><Trash2 className="h-3 w-3" /></button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ── Text presets ─────────────────────────────────────────────────────────────
export function TextPanel({ brand, onAddText }) {
  const presets = [
    { key: "heading", label: "Add a heading", cls: "text-[22px] font-bold" },
    { key: "subheading", label: "Add a subheading", cls: "text-[16px] font-semibold" },
    { key: "body", label: "Add a little body text", cls: "text-[13px]" },
    { key: "quote", label: "“Add a quote”", cls: "text-[16px] italic" },
    { key: "label", label: "ADD A SMALL LABEL", cls: "text-[11px] font-semibold tracking-[0.2em]" },
  ];
  return (
    <div className="space-y-2">
      <SectionHead>Click to add text</SectionHead>
      {presets.map((p) => (
        <button
          key={p.key}
          type="button"
          onClick={() => onAddText(p.key)}
          className={cn("w-full text-left px-3 py-3 rounded-xl border border-gray-200 hover:border-gray-400 hover:bg-gray-50 transition-colors text-gray-900", p.cls)}
          style={{ fontFamily: `'${brand.fontFamily}', system-ui, sans-serif` }}
        >
          {p.label}
        </button>
      ))}
      <p className="text-[11px] text-gray-400 pt-1">Tip: double-click any text on the design to type.</p>
    </div>
  );
}

// ── Photos: stock search, upload, AI — as the background or as an element ───
export function PhotosPanel({ onUsePhoto, onAiBackground, aiGenerating, aiError }) {
  const { getToken } = useAuth();
  const [mode, setMode] = useState("background");
  const [q, setQ] = useState("");
  const [photos, setPhotos] = useState(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState(null);
  const [aiPrompt, setAiPrompt] = useState("");
  const fileRef = useRef(null);

  async function search(term = q) {
    if (!term.trim()) return;
    setQ(term);
    setSearching(true);
    setError(null);
    try {
      const token = await getToken();
      const { data } = await api.get(`/media/unsplash/search?q=${encodeURIComponent(term.trim())}`, { headers: { Authorization: `Bearer ${token}` } });
      setPhotos(data.photos ?? []);
    } catch (err) {
      setPhotos(null);
      setError(err?.response?.status === 503
        ? "Photo search isn't set up yet (needs an Unsplash key on the server)."
        : "Photo search failed. Try again.");
    } finally {
      setSearching(false);
    }
  }

  async function pick(photo) {
    onUsePhoto(photo.regular, mode);
    try {
      const token = await getToken();
      api.post("/media/unsplash/track", { downloadLocation: photo.downloadLocation }, { headers: { Authorization: `Bearer ${token}` } });
    } catch { /* attribution ping only */ }
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 p-0.5 rounded-lg bg-gray-100 text-[12px] font-medium">
        {[["background", "Set as background"], ["element", "Add to design"]].map(([k, l]) => (
          <button key={k} type="button" onClick={() => setMode(k)}
            className={cn("py-1.5 rounded-md transition-all", mode === k ? "bg-white shadow-sm text-gray-900" : "text-gray-500")}>
            {l}
          </button>
        ))}
      </div>

      <button type="button" onClick={() => fileRef.current?.click()}
        className="w-full py-2.5 rounded-xl border-2 border-dashed border-gray-200 text-[12px] font-medium text-gray-600 hover:border-gray-400 flex items-center justify-center gap-2">
        <Upload className="h-4 w-4" /> Upload a photo
      </button>
      <input ref={fileRef} type="file" accept="image/*" className="hidden"
        onChange={(e) => { const f = e.target.files[0]; if (f) onUsePhoto(URL.createObjectURL(f), mode); e.target.value = ""; }} />

      <div>
        <SectionHead>Free stock photos</SectionHead>
        <div className="flex gap-1.5">
          <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && search()}
            placeholder="Search photos…" className="flex-1 min-w-0 text-[12px] rounded-lg border border-gray-200 px-2.5 py-2 outline-none focus:border-gray-400" />
          <button type="button" onClick={() => search()} disabled={!q.trim() || searching}
            className="px-2.5 rounded-lg bg-gray-900 text-white disabled:opacity-40">
            {searching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
          </button>
        </div>
        {!photos && !error && (
          <div className="flex flex-wrap gap-1.5 mt-2">
            {["worship", "community", "sunrise", "coffee", "kids", "nature", "city", "christmas"].map((t) => (
              <button key={t} type="button" onClick={() => search(t)} className="px-2.5 py-1 rounded-full bg-gray-100 text-[11px] text-gray-600 hover:bg-gray-200">{t}</button>
            ))}
          </div>
        )}
        {error && <p className="mt-2 text-[11px] text-red-500">{error}</p>}
        {photos && (
          <>
            <div className="mt-2 grid grid-cols-2 gap-1.5">
              {photos.map((p) => (
                <button key={p.id} type="button" onClick={() => pick(p)} title={`Photo by ${p.photographer} on Unsplash`}
                  className="rounded-lg overflow-hidden aspect-[4/3] hover:ring-2 hover:ring-gray-900 transition-all" style={{ backgroundColor: p.color }}>
                  <img src={p.thumb} alt={p.alt ?? ""} className="w-full h-full object-cover" loading="lazy" />
                </button>
              ))}
            </div>
            {photos.length === 0 && <p className="text-center text-[11px] text-gray-400 py-3">No photos found</p>}
            <p className="text-[10px] text-gray-400 mt-1.5 text-center">Photos from <a href="https://unsplash.com" target="_blank" rel="noreferrer" className="underline">Unsplash</a></p>
          </>
        )}
      </div>

      <div className="pt-3 border-t border-gray-100">
        <SectionHead>Make a background with AI</SectionHead>
        <textarea value={aiPrompt} onChange={(e) => setAiPrompt(e.target.value)} rows={2}
          placeholder="e.g. soft morning light over a field"
          className="w-full text-[12px] rounded-lg border border-gray-200 px-2.5 py-2 resize-none outline-none focus:border-gray-400" />
        {aiError && <p className="text-[11px] text-red-500 mb-1">{aiError}</p>}
        <button type="button" disabled={!aiPrompt.trim() || aiGenerating} onClick={() => onAiBackground(aiPrompt.trim())}
          className="w-full flex items-center justify-center gap-1.5 py-2 rounded-lg text-[12px] font-semibold text-white bg-violet-600 hover:bg-violet-700 disabled:opacity-50">
          {aiGenerating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
          {aiGenerating ? "Generating… (about 10 seconds)" : "Generate background"}
        </button>
        <p className="text-[10px] text-gray-400 mt-1">AI backgrounds never include text — add yours on top.</p>
      </div>
    </div>
  );
}

// ── Elements: shapes and icons ───────────────────────────────────────────────
const CURATED_ICONS = [
  ["mdi", "cross"], ["mdi", "bird"], ["mdi", "heart"], ["mdi", "star-four-points"],
  ["mdi", "book-open-variant"], ["mdi", "hands-pray"], ["mdi", "fire"], ["mdi", "music-note"],
  ["mdi", "leaf"], ["mdi", "crown"], ["mdi", "water"], ["mdi", "candle"],
  ["mdi", "church"], ["mdi", "account-group"], ["mdi", "calendar"], ["mdi", "map-marker"],
  ["mdi", "clock-outline"], ["mdi", "coffee"], ["mdi", "gift"], ["mdi", "arrow-right"],
];

export function ElementsPanel({ brandColors, onAddShape, onAddIcon }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState(null);
  const [searching, setSearching] = useState(false);
  const [color, setColor] = useState(brandColors[0] ?? "#111111");

  async function search() {
    if (!q.trim()) { setResults(null); return; }
    setSearching(true);
    try {
      const res = await fetch(`https://api.iconify.design/search?query=${encodeURIComponent(q.trim())}&limit=32`);
      const data = await res.json();
      setResults((data.icons ?? []).map((i) => i.split(":")));
    } catch {
      setResults([]);
    } finally {
      setSearching(false);
    }
  }

  const icons = results ?? CURATED_ICONS;
  const tileBg = isLightColor(color) ? "#374151" : "#f9fafb";
  const shapes = [
    ["rect", Square, "Square"], ["rounded", Square, "Rounded"], ["circle", Circle, "Circle"],
    ["triangle", Triangle, "Triangle"], ["line", Minus, "Line"], ["bar", Minus, "Bar"],
  ];

  return (
    <div className="space-y-5">
      <div>
        <SectionHead>Shapes</SectionHead>
        <div className="grid grid-cols-3 gap-1.5">
          {shapes.map(([type, Icon, label]) => (
            <button key={type} type="button" onClick={() => onAddShape(type)}
              className="flex flex-col items-center gap-1 py-3 rounded-xl border border-gray-200 hover:border-gray-400 text-gray-600">
              <Icon className={cn("h-5 w-5", type === "rounded" && "rounded", type === "bar" && "stroke-[4]")} />
              <span className="text-[11px]">{label}</span>
            </button>
          ))}
        </div>
      </div>
      <div>
        <div className="flex items-center justify-between mb-2">
          <SectionHead>Icons</SectionHead>
          <div className="flex items-center gap-1 -mt-2">
            <span className="text-[11px] text-gray-400">Color</span>
            <ColorPicker title="Icon color" color={color} brandColors={brandColors} onChange={setColor} />
          </div>
        </div>
        <div className="flex gap-1.5 mb-2">
          <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && search()}
            placeholder="Search icons…" className="flex-1 min-w-0 text-[12px] rounded-lg border border-gray-200 px-2.5 py-2 outline-none focus:border-gray-400" />
          <button type="button" onClick={search} className="px-2.5 rounded-lg bg-gray-100 hover:bg-gray-200">
            {searching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
          </button>
        </div>
        <div className="grid grid-cols-5 gap-1.5">
          {icons.map(([prefix, name]) => (
            <button key={`${prefix}:${name}`} type="button" onClick={() => onAddIcon(prefix, name, color)} title={name}
              className="aspect-square rounded-lg border border-gray-200 hover:border-gray-400 flex items-center justify-center p-1.5" style={{ background: tileBg }}>
              <img src={`https://api.iconify.design/${prefix}/${name}.svg?color=${encodeURIComponent(color)}&width=32&height=32`} alt={name} className="w-6 h-6" loading="lazy" />
            </button>
          ))}
        </div>
        {results?.length === 0 && <p className="text-[11px] text-gray-400 text-center mt-2">No icons found for “{q}”</p>}
      </div>
    </div>
  );
}

// ── Background (shows what the design actually has) ─────────────────────────
export function readBackground(canvas) {
  if (!canvas) return { type: "solid", color: "#ffffff" };
  if (canvas.backgroundImage) return { type: "photo" };
  const bg = canvas.backgroundColor;
  if (bg && typeof bg === "object" && bg.colorStops) {
    const stops = [...bg.colorStops].sort((a, b) => a.offset - b.offset);
    return { type: "gradient", color1: stops[0]?.color ?? "#000000", color2: stops[stops.length - 1]?.color ?? "#ffffff", coords: bg.coords };
  }
  return { type: "solid", color: typeof bg === "string" && bg ? bg : "#ffffff" };
}

export function BackgroundPanel({ canvas, brandColors, onSolid, onGradient, onRemovePhoto, logos, onAddLogo }) {
  const bg = readBackground(canvas);
  const [tab, setTab] = useState(bg.type === "gradient" ? "gradient" : "solid");
  const [g, setG] = useState({
    color1: bg.color1 ?? brandColors[0], color2: bg.color2 ?? brandColors[1] ?? "#ffffff", dir: GRADIENT_DIRECTIONS[2],
  });
  const neutrals = ["#ffffff", "#f5f5f4", "#e7e5e4", "#a8a29e", "#44403c", "#111111"];

  function setGradient(next) { setG(next); onGradient(next); }

  return (
    <div className="space-y-5">
      {bg.type === "photo" && (
        <div className="flex items-center justify-between rounded-xl bg-gray-50 border border-gray-200 px-3 py-2.5">
          <span className="text-[12px] text-gray-700 flex items-center gap-1.5"><ImageIcon className="h-4 w-4" /> Photo background</span>
          <button type="button" onClick={onRemovePhoto} className="text-[11px] text-gray-500 hover:text-red-600 flex items-center gap-0.5"><X className="h-3 w-3" />Remove</button>
        </div>
      )}
      <div className="grid grid-cols-2 p-0.5 rounded-lg bg-gray-100 text-[12px] font-medium">
        {[["solid", "Solid color"], ["gradient", "Gradient"]].map(([k, l]) => (
          <button key={k} type="button" onClick={() => setTab(k)}
            className={cn("py-1.5 rounded-md transition-all", tab === k ? "bg-white shadow-sm text-gray-900" : "text-gray-500")}>{l}</button>
        ))}
      </div>

      {tab === "solid" ? (
        <div className="space-y-3">
          <div><SectionHead>Brand colors</SectionHead><Swatches colors={brandColors.slice(0, 2)} onSelect={onSolid} current={bg.color} /></div>
          <div><SectionHead>Neutrals</SectionHead><Swatches colors={neutrals} onSelect={onSolid} current={bg.color} /></div>
          <div className="flex items-center gap-2">
            <span className="text-[12px] text-gray-500">Custom</span>
            <ColorPicker title="Background color" color={bg.color ?? "#ffffff"} brandColors={brandColors} onChange={onSolid} />
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="h-16 rounded-xl border border-black/10" style={{ background: `linear-gradient(135deg, ${g.color1}, ${g.color2})` }} />
          <div className="flex items-center gap-3">
            <span className="text-[12px] text-gray-500">From</span>
            <ColorPicker title="Start color" color={g.color1} brandColors={brandColors} onChange={(c) => setGradient({ ...g, color1: c })} />
            <span className="text-[12px] text-gray-500">to</span>
            <ColorPicker title="End color" color={g.color2} brandColors={brandColors} onChange={(c) => setGradient({ ...g, color2: c })} />
          </div>
          <div className="flex gap-1">
            {GRADIENT_DIRECTIONS.map((d) => (
              <button key={d.key} type="button" onClick={() => setGradient({ ...g, dir: d })}
                className={cn("flex-1 py-1.5 rounded-lg text-[11px] font-medium", g.dir?.key === d.key ? "bg-gray-900 text-white" : "bg-gray-100 text-gray-600")}>
                {d.label}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="pt-3 border-t border-gray-100">
        <SectionHead>Your logo</SectionHead>
        {logos.length ? (
          <div className="grid grid-cols-2 gap-2">
            {logos.map((l) => (
              <button key={l.url} type="button" onClick={() => onAddLogo(l.url)}
                className={cn("h-20 rounded-xl border border-gray-200 hover:border-gray-400 p-2 flex items-center justify-center", l.dark ? "bg-gray-800" : "bg-gray-50")}
                title={`Add ${l.label}`}>
                <img src={l.preview} alt={l.label} className="max-h-full max-w-full object-contain" />
              </button>
            ))}
          </div>
        ) : (
          <p className="text-[12px] text-gray-400">No logo uploaded yet. Add one in Settings → Branding.</p>
        )}
      </div>
    </div>
  );
}

// ── Layers: reorder (drag), show/hide, lock ──────────────────────────────────
export function LayersPanel({ canvas, selected, onSelect, onChange }) {
  const [dragIdx, setDragIdx] = useState(null);
  if (!canvas) return null;
  const objects = canvas.getObjects();
  const rows = objects.map((o, i) => ({ o, i })).reverse(); // top of the stack first
  const selectedSet = new Set(selected?.type === "activeSelection" ? selected.getObjects() : selected ? [selected] : []);

  function iconFor(o) {
    if (isTextObj(o)) return Type;
    if (o.type === "image") return ImageIcon;
    return Shapes;
  }

  return (
    <div>
      <SectionHead>Layers · top to bottom</SectionHead>
      {!rows.length && <p className="text-[12px] text-gray-400">Nothing on the design yet.</p>}
      <ul className="space-y-1">
        {rows.map(({ o, i }) => {
          const Icon = iconFor(o);
          return (
            <li
              key={`${i}-${o.id ?? ""}`}
              draggable
              onDragStart={() => setDragIdx(i)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => {
                if (dragIdx === null || dragIdx === i) return;
                canvas.moveTo(objects[dragIdx], i);
                canvas.requestRenderAll();
                setDragIdx(null);
                onChange();
              }}
              onClick={() => onSelect(o)}
              className={cn(
                "flex items-center gap-2 px-2 py-2 rounded-lg border cursor-pointer text-[12px]",
                selectedSet.has(o) ? "border-gray-900 bg-gray-50" : "border-gray-200 hover:border-gray-300",
                !o.visible && "opacity-50"
              )}
            >
              <GripVertical className="h-3.5 w-3.5 text-gray-300 cursor-grab flex-shrink-0" />
              <Icon className="h-3.5 w-3.5 text-gray-500 flex-shrink-0" />
              <span className="flex-1 truncate text-gray-700">{objectLabel(o)}</span>
              <button type="button" title={o.visible ? "Hide" : "Show"} className="p-1 rounded hover:bg-gray-200 text-gray-500"
                onClick={(e) => { e.stopPropagation(); o.set({ visible: !o.visible }); if (!o.visible) canvas.discardActiveObject(); canvas.requestRenderAll(); onChange(); }}>
                {o.visible ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
              </button>
              <button type="button" title={o.userLocked ? "Unlock" : "Lock"} className="p-1 rounded hover:bg-gray-200 text-gray-500"
                onClick={(e) => { e.stopPropagation(); setLocked(o, !o.userLocked); canvas.requestRenderAll(); onChange(); }}>
                {o.userLocked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5 opacity-40" />}
              </button>
            </li>
          );
        })}
      </ul>
      <p className="text-[11px] text-gray-400 mt-2">Drag rows to change what sits on top.</p>
    </div>
  );
}
