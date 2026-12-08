import { useState, useEffect, useRef, useCallback } from "react";
import { fabric } from "fabric";
import {
  X, Undo2, Redo2, Download, RotateCcw, Sparkles, ChevronDown, Wand2, Check, Loader2, CloudOff,
  LayoutTemplate, Type, Image as ImageIcon, Shapes, Palette, Layers, FolderOpen,
} from "lucide-react";
import { useOrgSettings } from "../../hooks/useOrgSettings.js";
import { useAuth } from "@clerk/clerk-react";
import api from "../../lib/api.js";
import { cn } from "../../lib/utils.js";
import { PLATFORM_SIZES, FONT_OPTIONS, GRADIENT_DIRECTIONS } from "./constants.js";
import { applyTemplate, proxyLogoUrl, TEMPLATE_FONTS } from "./templates.js";
import {
  CUSTOM_PROPS, loadGoogleFont, isTextObj, cloneObject, setLocked, attachSnapping, isLightColor, relayoutTextWhenFontsLoad,
  resizeDesign,
} from "./fabricHelpers.js";
import FullGraphicModal from "./FullGraphicModal.jsx";
import { Popover, ToolButton } from "./ui.jsx";
import ContextToolbar from "./ContextToolbar.jsx";
import {
  TemplatesPanel, TextPanel, PhotosPanel, ElementsPanel, BackgroundPanel, LayersPanel, DesignsPanel, readBackground,
} from "./panels.jsx";

const TOOLS = [
  { key: "designs", label: "Designs", Icon: FolderOpen },
  { key: "templates", label: "Templates", Icon: LayoutTemplate },
  { key: "text", label: "Text", Icon: Type },
  { key: "photos", label: "Photos", Icon: ImageIcon },
  { key: "elements", label: "Elements", Icon: Shapes },
  { key: "background", label: "Background", Icon: Palette },
  { key: "layers", label: "Layers", Icon: Layers },
];

const TEXT_PRESETS = {
  heading: { size: 0.11, fontWeight: "bold", text: "Add a heading" },
  subheading: { size: 0.065, fontWeight: "600", text: "Add a subheading" },
  body: { size: 0.04, fontWeight: "normal", text: "Add a little body text" },
  quote: { size: 0.06, fontWeight: "normal", fontStyle: "italic", text: "“Add a quote”" },
  label: { size: 0.032, fontWeight: "600", charSpacing: 300, text: "ADD A SMALL LABEL" },
};

// After loading saved JSON: Fabric doesn't save lock or selectable flags, so put them back
function rehydrate(canvas) {
  canvas.getObjects().forEach((o) => {
    if (o.customType === "decoration") o.set({ selectable: false, evented: false });
    if (o.userLocked) setLocked(o, true);
  });
}

function fontsIn(json) {
  const out = new Set();
  const walk = (objs) => (objs || []).forEach((o) => { if (o.fontFamily) out.add(o.fontFamily); if (o.objects) walk(o.objects); });
  walk(json?.objects);
  return [...out];
}

// A name for a design nobody has named yet: its main text
function autoName(canvas) {
  const texts = canvas.getObjects().filter(isTextObj);
  const main = texts.find((o) => o.id === "primary-text") ?? [...texts].sort((a, b) => b.fontSize - a.fontSize)[0];
  const t = (main?.text || "").replace(/\s+/g, " ").trim();
  return t ? (t.length > 48 ? `${t.slice(0, 48)}…` : t) : "Untitled design";
}

function absoluteLogoUrl(url) {
  if (!url) return url;
  return url.startsWith("/") && import.meta.env.DEV ? `http://localhost:3001${url}` : url;
}

export default function GraphicBuilderModal({ open, onClose, onExport, onFullGraphicGen, prefill }) {
  const settings = useOrgSettings();
  const { getToken } = useAuth();

  const [templateKey, setTemplateKey] = useState(prefill?.template ?? "scripture");
  const [sizeKey, setSizeKey] = useState("square");
  const [selectedObj, setSelectedObj] = useState(null);
  const [, setTick] = useState(0); // re-render panels/toolbar after canvas changes
  const [tool, setTool] = useState("templates");
  const [panelOpen, setPanelOpen] = useState(() => typeof window === "undefined" || window.innerWidth >= 1024);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [aiBgGenerating, setAiBgGenerating] = useState(false);
  const [aiBgError, setAiBgError] = useState(null);
  const [scale, setScale] = useState(1);
  const [fontReady, setFontReady] = useState(false);
  const [designId, setDesignId] = useState(null);
  const [designName, setDesignName] = useState("");
  const [saveStatus, setSaveStatus] = useState("idle"); // idle | unsaved | saving | saved | error
  const [designsRefresh, setDesignsRefresh] = useState(0);
  const [polish, setPolish] = useState(null); // { image, aspect } while "Polish with AI" is open
  const [preparingPolish, setPreparingPolish] = useState(false);
  const [resizeCopy, setResizeCopy] = useState(true);

  const canvasElRef = useRef(null);
  const fabricRef = useRef(null);
  const stageRef = useRef(null);
  const historyRef = useRef({ states: [], index: -1 });
  const dirtyRef = useRef(false); // true once the user has changed the design
  const editTimerRef = useRef(null);
  const clipboardRef = useRef(null);
  const scaleRef = useRef(1);
  const brandRef = useRef(null);
  const designIdRef = useRef(null);
  const restoringRef = useRef(false); // loading saved JSON: its "object added" events aren't edits
  const nameRef = useRef(""); // what the user typed as the name ("" = name it from the text)
  const templateKeyRef = useRef(templateKey);
  const unsavedRef = useRef(false);
  const saveTimerRef = useRef(null);
  const savingRef = useRef(null);
  const saveAgainRef = useRef(false);
  const getTokenRef = useRef(getToken);
  getTokenRef.current = getToken;

  const bump = useCallback(() => setTick((t) => t + 1), []);

  const brand = {
    primaryColor: settings?.brandPrimaryColor ?? "#6366f1",
    secondaryColor: settings?.brandSecondaryColor ?? "#818cf8",
    fontFamily: settings?.brandFontFamily ?? "Sora",
    logoUrl: settings?.logoFullUrl || settings?.logoIconUrl,
    logoDarkUrl: settings?.logoDarkUrl,
    orgName: settings?.orgName,
  };
  brandRef.current = brand;
  const brandColors = [...new Set([brand.primaryColor, brand.secondaryColor, "#ffffff", "#111111"])];
  const fontOptions = FONT_OPTIONS.includes(brand.fontFamily) ? FONT_OPTIONS : [brand.fontFamily, ...FONT_OPTIONS];
  const logos = [
    settings?.logoFullUrl && { url: settings.logoFullUrl, label: "logo", dark: false },
    settings?.logoDarkUrl && { url: settings.logoDarkUrl, label: "logo for dark backgrounds", dark: true },
    settings?.logoIconUrl && { url: settings.logoIconUrl, label: "icon", dark: false },
  ].filter(Boolean).map((l) => ({ ...l, preview: absoluteLogoUrl(l.url) }));

  // ── History ────────────────────────────────────────────────────────────────
  function saveHistory() {
    const canvas = fabricRef.current;
    if (!canvas || restoringRef.current) return;
    const state = JSON.stringify({ size: canvas.__sizeKey, json: canvas.toJSON(CUSTOM_PROPS) });
    const h = historyRef.current;
    if (h.states[h.index] === state) return;
    h.states = [...h.states.slice(0, h.index + 1), state].slice(-60);
    h.index = h.states.length - 1;
    setCanUndo(h.index > 0);
    setCanRedo(false);
    if (dirtyRef.current) scheduleAutosave();
  }

  // Edits come in bursts (sliders, typing) — one undo step per burst
  function recordEdit() {
    dirtyRef.current = true;
    bump();
    clearTimeout(editTimerRef.current);
    editTimerRef.current = setTimeout(saveHistory, 350);
  }

  function restore(index) {
    const h = historyRef.current;
    const canvas = fabricRef.current;
    if (!canvas || index < 0 || index >= h.states.length) return;
    h.index = index;
    dirtyRef.current = true;
    const { size, json } = JSON.parse(h.states[index]);
    if (size && size !== canvas.__sizeKey) {
      const sz = PLATFORM_SIZES[size];
      canvas.setWidth(sz.displayW);
      canvas.setHeight(sz.displayH);
      canvas.__sizeKey = size;
      setSizeKey(size);
      fitCanvas();
    }
    restoringRef.current = true;
    canvas.loadFromJSON(json, () => {
      restoringRef.current = false;
      rehydrate(canvas);
      canvas.renderAll();
      scheduleAutosave();
      setCanUndo(index > 0);
      setCanRedo(index < h.states.length - 1);
      setSelectedObj(null);
      bump();
    });
  }
  const undo = () => restore(historyRef.current.index - 1);
  const redo = () => restore(historyRef.current.index + 1);

  // ── Autosave ─────────────────────────────────────────────────────────────────
  // Every change is saved to "My designs" a moment after it's made.
  function scheduleAutosave() {
    unsavedRef.current = true;
    setSaveStatus((st) => (st === "saving" ? st : "unsaved"));
    clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => saveNow(), 1500);
  }

  function designPayload(canvas) {
    const size = PLATFORM_SIZES[canvas.__sizeKey];
    let thumbnail = null;
    try {
      thumbnail = canvas.toDataURL({ format: "jpeg", quality: 0.7, multiplier: 260 / Math.max(size.displayW, size.displayH) });
    } catch { /* a photo from a site without CORS taints the canvas; save without a preview */ }
    return {
      name: nameRef.current.trim() || autoName(canvas),
      sizeKey: canvas.__sizeKey,
      templateKey: templateKeyRef.current,
      data: { v: 1, json: canvas.toJSON(CUSTOM_PROPS) },
      thumbnail,
    };
  }

  async function saveNow() {
    clearTimeout(saveTimerRef.current);
    const canvas = fabricRef.current;
    if (!canvas || !unsavedRef.current) return savingRef.current;
    if (savingRef.current) { saveAgainRef.current = true; return savingRef.current; }
    unsavedRef.current = false;
    const payload = designPayload(canvas);
    if (!nameRef.current.trim()) setDesignName(payload.name);
    setSaveStatus("saving");
    savingRef.current = (async () => {
      try {
        const cfg = { headers: { Authorization: `Bearer ${await getTokenRef.current()}` } };
        if (designIdRef.current) {
          await api.put(`/designs/${designIdRef.current}`, payload, cfg);
        } else {
          const { data } = await api.post("/designs", payload, cfg);
          designIdRef.current = data.design.id;
          setDesignId(data.design.id);
        }
        setSaveStatus(unsavedRef.current ? "unsaved" : "saved");
        setDesignsRefresh((n) => n + 1);
      } catch (err) {
        console.error("[Graphic Builder] Save failed:", err?.response?.data?.error || err.message);
        unsavedRef.current = true;
        setSaveStatus("error");
      } finally {
        savingRef.current = null;
        if (saveAgainRef.current) { saveAgainRef.current = false; saveNow(); }
      }
    })();
    return savingRef.current;
  }

  // Start a fresh, not-yet-saved design (the last one stays in My designs)
  function detachDesign() {
    designIdRef.current = null;
    setDesignId(null);
    nameRef.current = "";
    setDesignName("");
    unsavedRef.current = false;
    setSaveStatus("idle");
  }

  function renameDesign(name) {
    nameRef.current = name;
    setDesignName(name);
    if (designIdRef.current || dirtyRef.current) scheduleAutosave();
  }

  async function openDesign(id) {
    const canvas = fabricRef.current;
    if (!canvas) return;
    await saveNow();
    try {
      const token = await getToken();
      const { data } = await api.get(`/designs/${id}`, { headers: { Authorization: `Bearer ${token}` } });
      const d = data.design;
      const json = d.data?.json ?? d.data;
      await Promise.all(fontsIn(json).map(loadGoogleFont));
      const size = PLATFORM_SIZES[d.sizeKey] ?? PLATFORM_SIZES.square;
      canvas.discardActiveObject();
      canvas.setWidth(size.displayW);
      canvas.setHeight(size.displayH);
      canvas.__sizeKey = size.key;
      setSizeKey(size.key);
      restoringRef.current = true;
      await new Promise((resolve) => canvas.loadFromJSON(json, resolve)).finally(() => { restoringRef.current = false; });
      rehydrate(canvas);
      canvas.renderAll();
      fitCanvas();
      designIdRef.current = d.id;
      setDesignId(d.id);
      nameRef.current = d.name;
      setDesignName(d.name);
      templateKeyRef.current = d.templateKey;
      if (d.templateKey) setTemplateKey(d.templateKey);
      unsavedRef.current = false;
      setSaveStatus("saved");
      dirtyRef.current = false;
      historyRef.current = { states: [], index: -1 };
      saveHistory();
      setSelectedObj(null);
      if (window.innerWidth < 1024) setPanelOpen(false);
      bump();
    } catch (err) {
      window.alert("Couldn't open that design.");
    }
  }

  async function newDesign() {
    await saveNow();
    detachDesign();
    setTool("templates");
    renderTemplate(templateKeyRef.current || "blank", sizeKey);
  }

  function onDesignDeleted(id) {
    if (id === designIdRef.current) detachDesign();
  }

  // ── Canvas size on screen ────────────────────────────────────────────────────
  // The design is laid out at the size's display dimensions; only the on-screen size changes,
  // drawn at screen resolution (Fabric's retina scaling) so text stays sharp.
  const fitCanvas = useCallback(() => {
    const canvas = fabricRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) return;
    const size = PLATFORM_SIZES[canvas.__sizeKey ?? "square"];
    const s = Math.min((stage.clientWidth - 48) / size.displayW, (stage.clientHeight - 48) / size.displayH, 1.6);
    const next = Math.max(0.2, s);
    fabric.devicePixelRatio = (window.devicePixelRatio || 1) * next;
    canvas.setDimensions({ width: `${size.displayW * next}px`, height: `${size.displayH * next}px` }, { cssOnly: true });
    canvas.requestRenderAll();
    scaleRef.current = next;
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
    await Promise.all([brandRef.current.fontFamily, ...TEMPLATE_FONTS].map(loadGoogleFont));
    setFontReady(true);
    if (fabricRef.current !== canvas) return; // closed while the font loaded
    canvas.__sizeKey = sKey;
    templateKeyRef.current = key;
    await applyTemplate(key, brandRef.current, canvas, PLATFORM_SIZES[sKey]);
    if (fabricRef.current !== canvas) return;
    fitCanvas();
    setSelectedObj(null);
    dirtyRef.current = false;
    historyRef.current = { states: [], index: -1 };
    setTimeout(saveHistory, 60);
    bump();
  }

  // ── Canvas setup ─────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!open || !canvasElRef.current) return;
    if (fabricRef.current) { fabricRef.current.dispose(); fabricRef.current = null; }

    const size = PLATFORM_SIZES[sizeKey];
    const canvas = new fabric.Canvas(canvasElRef.current, {
      width: size.displayW, height: size.displayH, backgroundColor: "#ffffff",
      selection: true, preserveObjectStacking: true,
      selectionColor: "rgba(124,58,237,0.06)", selectionBorderColor: "#7c3aed",
    });
    fabricRef.current = canvas;
    canvas.__sizeKey = sizeKey;
    detachDesign();
    clearTimeout(saveTimerRef.current);

    // Canva-like selection handles
    fabric.Object.prototype.set({
      borderColor: "#7c3aed", cornerColor: "#ffffff", cornerStrokeColor: "#7c3aed",
      cornerStyle: "circle", cornerSize: 10, transparentCorners: false, borderScaleFactor: 1.5, padding: 4,
    });

    const syncSelection = () => { setSelectedObj(canvas.getActiveObject() ?? null); bump(); };
    canvas.on("selection:created", syncSelection);
    canvas.on("selection:updated", syncSelection);
    canvas.on("selection:cleared", syncSelection);
    canvas.on("object:modified", () => { dirtyRef.current = true; saveHistory(); bump(); });
    canvas.on("object:added", () => { saveHistory(); bump(); });
    canvas.on("object:removed", bump);
    canvas.on("text:changed", recordEdit);
    canvas.on("text:editing:exited", recordEdit);
    attachSnapping(canvas, () => scaleRef.current);
    const stopFontWatch = relayoutTextWhenFontsLoad(canvas);

    renderTemplate(templateKey, sizeKey).then(() => {
      if (prefill?.text) {
        const obj = canvas.getObjects().find((o) => o.id === "primary-text");
        if (obj) { obj.set({ text: prefill.text }); canvas.renderAll(); }
      }
    });
    return () => { stopFontWatch(); canvas.dispose(); fabricRef.current = null; };
  }, [open]); // eslint-disable-line

  // Brand settings can arrive after the builder opens — redraw with them if nothing's been changed yet
  const brandKey = `${brand.primaryColor}|${brand.secondaryColor}|${brand.fontFamily}|${brand.logoUrl ?? ""}`;
  useEffect(() => {
    if (fabricRef.current && !dirtyRef.current && !designIdRef.current) renderTemplate(templateKey, sizeKey);
  }, [brandKey]); // eslint-disable-line

  // ── Keyboard shortcuts ───────────────────────────────────────────────────────
  useEffect(() => {
    if (!open) return;
    function onKey(e) {
      const canvas = fabricRef.current;
      if (!canvas) return;
      const el = document.activeElement;
      if (el && (["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) || el.isContentEditable)) {
        // Fabric types through a hidden textarea; let everything else keep its own keys
        if (!canvas.getActiveObject()?.isEditing) return;
      }
      const active = canvas.getActiveObject();
      if (active?.isEditing) {
        if (e.key === "Escape") { active.exitEditing(); canvas.requestRenderAll(); }
        return; // typing on the canvas
      }
      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();
      if (mod && k === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
      if (mod && k === "y") { e.preventDefault(); redo(); return; }
      if (mod && k === "c" && active) { copy(); return; }
      if (mod && k === "v" && clipboardRef.current) { e.preventDefault(); paste(); return; }
      if (mod && k === "d" && active) { e.preventDefault(); duplicate(); return; }
      if (mod && k === "a") { e.preventDefault(); selectAll(); return; }
      if (e.key === "Escape") { canvas.discardActiveObject(); canvas.requestRenderAll(); return; }
      if (!active) return;
      if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); deleteSelected(); return; }
      if (e.key === "Enter" && isTextObj(active) && !active.userLocked) {
        e.preventDefault(); active.enterEditing(); active.selectAll(); canvas.requestRenderAll(); return;
      }
      const step = e.shiftKey ? 10 : 1;
      const move = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      if (move && !active.userLocked) {
        e.preventDefault();
        active.set({ left: active.left + move[0], top: active.top + move[1] });
        active.setCoords();
        canvas.requestRenderAll();
        recordEdit();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]); // eslint-disable-line

  // ── Selection actions ────────────────────────────────────────────────────────
  function deleteSelected() {
    const canvas = fabricRef.current;
    if (!canvas) return;
    const items = canvas.getActiveObjects().filter((o) => !o.userLocked);
    if (!items.length) return;
    canvas.discardActiveObject();
    items.forEach((o) => canvas.remove(o));
    canvas.requestRenderAll();
    dirtyRef.current = true;
    saveHistory();
  }

  async function copy() {
    const active = fabricRef.current?.getActiveObject();
    if (active) clipboardRef.current = await cloneObject(active);
  }

  async function paste(source = clipboardRef.current) {
    const canvas = fabricRef.current;
    if (!canvas || !source) return;
    const clone = await cloneObject(source);
    canvas.discardActiveObject();
    clone.set({ left: clone.left + 16, top: clone.top + 16, evented: true });
    if (clone.type === "activeSelection") {
      clone.canvas = canvas;
      clone.forEachObject((o) => { o.set({ id: `${o.customType ?? "obj"}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}` }); canvas.add(o); });
      clone.setCoords();
    } else {
      clone.set({ id: `${clone.customType ?? "obj"}-${Date.now()}` });
      canvas.add(clone);
    }
    // Each paste lands a little further down-right
    if (source === clipboardRef.current) clipboardRef.current.set({ left: source.left + 16, top: source.top + 16 });
    canvas.setActiveObject(clone);
    canvas.requestRenderAll();
    dirtyRef.current = true;
    saveHistory();
  }

  async function duplicate() {
    const active = fabricRef.current?.getActiveObject();
    if (active && !active.userLocked) await paste(active);
  }

  function selectAll() {
    const canvas = fabricRef.current;
    const items = canvas.getObjects().filter((o) => o.selectable && o.visible && !o.userLocked);
    if (!items.length) return;
    canvas.discardActiveObject();
    canvas.setActiveObject(items.length === 1 ? items[0] : new fabric.ActiveSelection(items, { canvas }));
    canvas.requestRenderAll();
  }

  function toggleLock() {
    const obj = fabricRef.current?.getActiveObject();
    if (!obj || obj.type === "activeSelection") return;
    setLocked(obj, !obj.userLocked);
    fabricRef.current.requestRenderAll();
    recordEdit();
  }

  function selectFromLayers(obj) {
    const canvas = fabricRef.current;
    if (!obj.visible) return;
    // Template decorations start unselectable; picking them in Layers makes them editable
    if (!obj.selectable) obj.set({ selectable: true, evented: true });
    canvas.setActiveObject(obj);
    canvas.requestRenderAll();
  }

  // ── Adding things ────────────────────────────────────────────────────────────
  function place(obj, { edit = false } = {}) {
    const canvas = fabricRef.current;
    dirtyRef.current = true;
    canvas.add(obj);
    canvas.setActiveObject(obj);
    if (edit && isTextObj(obj)) { obj.enterEditing(); obj.selectAll(); }
    canvas.requestRenderAll();
    // On phones the panel covers the design — close it so the new thing and its toolbar show
    if (window.innerWidth < 1024) setPanelOpen(false);
  }

  function textColorForBackground() {
    const bg = readBackground(fabricRef.current);
    if (bg.type === "photo") return "#ffffff";
    return isLightColor(bg.type === "gradient" ? bg.color1 : bg.color) ? "#111111" : "#ffffff";
  }

  function addText(presetKey) {
    const canvas = fabricRef.current;
    if (!canvas) return;
    const p = TEXT_PRESETS[presetKey];
    const w = canvas.getWidth(), h = canvas.getHeight();
    const count = canvas.getObjects().filter(isTextObj).length;
    const t = new fabric.Textbox(p.text, {
      width: w * 0.8, left: w * 0.1, top: h * 0.4 + (count % 5) * 12,
      fontSize: Math.round(Math.min(w, h) * p.size), fontFamily: brandRef.current.fontFamily,
      fontWeight: p.fontWeight, fontStyle: p.fontStyle ?? "normal", charSpacing: p.charSpacing ?? 0,
      fill: textColorForBackground(), textAlign: "center",
      shadow: readBackground(canvas).type === "photo" ? new fabric.Shadow({ color: "rgba(0,0,0,0.35)", blur: 8, offsetY: 2 }) : null,
      id: `text-${Date.now()}`, customType: "text", name: "Text",
    });
    place(t, { edit: true });
  }

  function addShape(type) {
    const canvas = fabricRef.current;
    if (!canvas) return;
    const w = canvas.getWidth(), h = canvas.getHeight();
    const s = Math.min(w, h) * 0.25;
    const fill = brandRef.current.secondaryColor;
    const base = { fill, left: (w - s) / 2, top: (h - s) / 2, id: `shape-${Date.now()}`, customType: "shape", strokeWidth: 0 };
    const make = {
      rect: () => new fabric.Rect({ ...base, width: s, height: s, name: "Square" }),
      rounded: () => new fabric.Rect({ ...base, width: s, height: s, rx: s * 0.15, ry: s * 0.15, name: "Rounded square" }),
      circle: () => new fabric.Circle({ ...base, radius: s / 2, name: "Circle" }),
      triangle: () => new fabric.Triangle({ ...base, width: s, height: s, name: "Triangle" }),
      line: () => new fabric.Line([w * 0.3, h / 2, w * 0.7, h / 2], { stroke: fill, strokeWidth: 3, id: base.id, customType: "shape", name: "Line" }),
      bar: () => new fabric.Rect({ ...base, width: w * 0.25, height: Math.max(4, h * 0.012), top: h / 2, left: w * 0.375, name: "Bar" }),
    }[type];
    if (make) place(make());
  }

  function addIcon(prefix, name, color) {
    const canvas = fabricRef.current;
    if (!canvas) return;
    const w = canvas.getWidth(), h = canvas.getHeight();
    const url = `https://api.iconify.design/${prefix}/${name}.svg?color=${encodeURIComponent(color)}&width=160&height=160`;
    fabric.Image.fromURL(url, (img) => {
      if (!img || !fabricRef.current) return;
      const s = Math.min(w, h) * 0.16;
      img.scaleToWidth(s);
      img.set({ left: (w - s) / 2, top: (h - s) / 2, id: `icon-${Date.now()}`, customType: "icon", name, iconPrefix: prefix, iconName: name, iconColor: color });
      place(img);
    }, { crossOrigin: "anonymous" });
  }

  function addLogo(url) {
    const canvas = fabricRef.current;
    if (!canvas) return;
    fabric.Image.fromURL(proxyLogoUrl(url), (img) => {
      if (!img || !fabricRef.current) return;
      const w = canvas.getWidth(), h = canvas.getHeight();
      img.scaleToWidth(w * 0.2);
      const pad = w * 0.05;
      img.set({ left: w - img.getScaledWidth() - pad, top: h - img.getScaledHeight() - pad, id: `logo-${Date.now()}`, customType: "logo", name: "Logo" });
      place(img);
    }, { crossOrigin: "anonymous" });
  }

  // Uploaded and AI-made images only exist in this browser — store them so a saved design can reload them
  async function persistImage(url) {
    if (!/^(blob:|data:)/.test(url)) return url;
    try {
      const blob = await (await fetch(url)).blob();
      const form = new FormData();
      form.append("file", new File([blob], `image.${(blob.type.split("/")[1] || "png").replace("jpeg", "jpg")}`, { type: blob.type || "image/png" }));
      const token = await getToken();
      const { data } = await api.post("/designs/assets", form, { headers: { Authorization: `Bearer ${token}` } });
      return proxyLogoUrl(data.url);
    } catch (err) {
      console.warn("[Graphic Builder] Couldn't store image, using it locally:", err.message);
      return url;
    }
  }

  // Photos fill the background like CSS "cover", or drop in as a movable element
  async function applyPhoto(rawUrl, mode) {
    const canvas = fabricRef.current;
    if (!canvas) return;
    const url = await persistImage(rawUrl);
    if (fabricRef.current !== canvas) return;
    fabric.Image.fromURL(url, (img) => {
      if (!img || !img.width || !fabricRef.current) return;
      const w = canvas.getWidth(), h = canvas.getHeight();
      if (mode === "background") {
        const s = Math.max(w / img.width, h / img.height);
        canvas.setBackgroundImage(img, () => { canvas.requestRenderAll(); recordEdit(); }, {
          scaleX: s, scaleY: s, originX: "center", originY: "center", left: w / 2, top: h / 2,
        });
      } else {
        img.scaleToWidth(w * 0.6);
        img.set({ left: w * 0.2, top: (h - img.getScaledHeight()) / 2, id: `img-${Date.now()}`, customType: "canvasImage", name: "Photo" });
        place(img);
      }
    }, { crossOrigin: "anonymous" });
  }

  async function aiBackground(prompt) {
    setAiBgGenerating(true);
    setAiBgError(null);
    try {
      const token = await getToken();
      const { data } = await api.post("/ai/generate-image", { prompt }, { headers: { Authorization: `Bearer ${token}` } });
      applyPhoto(data.url, "background");
    } catch (err) {
      setAiBgError(err?.response?.data?.error || err.message || "Image generation failed");
    } finally {
      setAiBgGenerating(false);
    }
  }

  function setSolid(color) {
    const canvas = fabricRef.current;
    canvas.setBackgroundImage(null, () => {});
    canvas.setBackgroundColor(color, () => { canvas.requestRenderAll(); recordEdit(); });
  }

  function setGradient({ color1, color2, dir = GRADIENT_DIRECTIONS[0] }) {
    const canvas = fabricRef.current;
    const w = canvas.getWidth(), h = canvas.getHeight();
    const gradient = new fabric.Gradient({
      type: "linear",
      coords: { x1: dir.x1 * w, y1: dir.y1 * h, x2: dir.x2 * w, y2: dir.y2 * h },
      colorStops: [{ offset: 0, color: color1 }, { offset: 1, color: color2 }],
    });
    canvas.setBackgroundImage(null, () => {});
    canvas.setBackgroundColor(gradient, () => { canvas.requestRenderAll(); recordEdit(); });
  }

  function removePhotoBackground() {
    const canvas = fabricRef.current;
    canvas.setBackgroundImage(null, () => { canvas.requestRenderAll(); recordEdit(); });
  }

  // Rewrites the selected text; throws so the toolbar can show the error
  async function aiSuggest(obj) {
    const token = await getToken();
    const res = await api.post("/ai/suggest", {
      topic: `Rewrite this short text for a church social media graphic, keeping its meaning and about the same length: "${obj.text}"`,
      platforms: ["instagram"], maxTokens: 80,
    }, { headers: { Authorization: `Bearer ${token}` } });
    const suggestion = res.data?.suggestion || res.data?.caption || res.data?.suggestions?.[0]?.caption || "";
    const clean = suggestion.replace(/#\w+/g, "").replace(/\n\n[\s\S]*/g, "").trim();
    if (!clean) throw new Error("empty");
    obj.set({ text: clean });
    obj.initDimensions?.();
    fabricRef.current?.requestRenderAll();
    recordEdit();
  }

  // ── Template / size / reset / close ─────────────────────────────────────────
  function confirmReplace(message) {
    return !dirtyRef.current || window.confirm(message);
  }

  // A new template starts a new design; the one being edited is already saved in My designs
  async function changeTemplate(key) {
    if (saveStatus === "error" && !window.confirm("Your last changes couldn't be saved. Switch templates anyway?")) return;
    if (dirtyRef.current || designIdRef.current) { await saveNow(); detachDesign(); }
    setTemplateKey(key);
    renderTemplate(key, sizeKey);
    if (window.innerWidth < 1024) setPanelOpen(false);
  }

  // Smart resize: lay the design out again for the new size instead of starting over
  async function changeSize(key) {
    const canvas = fabricRef.current;
    if (!canvas || key === canvas.__sizeKey) return;
    if (!dirtyRef.current) { // untouched template: just draw it at the new size
      if (designIdRef.current && resizeCopy) { await saveNow(); detachDesign(); }
      setSizeKey(key);
      renderTemplate(templateKeyRef.current || templateKey, key);
      return;
    }
    if (designIdRef.current && resizeCopy) {
      // Keep the original; the resized one becomes a new design
      await saveNow();
      const base = nameRef.current.trim() || autoName(canvas);
      detachDesign();
      nameRef.current = `${base} (${PLATFORM_SIZES[key].shortLabel})`;
      setDesignName(nameRef.current);
    }
    const from = PLATFORM_SIZES[canvas.__sizeKey], to = PLATFORM_SIZES[key];
    resizeDesign(canvas, { w: from.displayW, h: from.displayH }, { w: to.displayW, h: to.displayH });
    canvas.__sizeKey = key;
    setSizeKey(key);
    setSelectedObj(null);
    fitCanvas();
    dirtyRef.current = true;
    // A resized copy starts its own undo history (the original is kept as it was)
    if (!designIdRef.current) historyRef.current = { states: [], index: -1 };
    saveHistory();
    bump();
  }

  function resetCanvas() {
    if (!confirmReplace("Start this template over? Your edits will be lost.")) return;
    renderTemplate(templateKey, sizeKey);
  }

  async function handleClose() {
    if (unsavedRef.current || savingRef.current) await saveNow();
    if (unsavedRef.current && !window.confirm("Your latest changes couldn't be saved. Close anyway?")) return;
    onClose();
  }

  // Polish with AI: hand the finished design to the AI to adjust
  async function handlePolish() {
    const canvas = fabricRef.current;
    if (!canvas) return;
    setPreparingPolish(true);
    try {
      const image = exportDataUrl(canvas, 1536);
      const size = PLATFORM_SIZES[canvas.__sizeKey];
      const ratio = size.exportW / size.exportH;
      setPolish({ image, aspect: ratio > 1.2 ? "landscape" : ratio < 0.83 ? "portrait" : "square" });
      saveNow();
    } catch (err) {
      window.alert("Couldn't prepare this design for AI. If you used a photo from another website, try uploading it instead.");
    } finally {
      setPreparingPolish(false);
    }
  }

  // The design as a PNG at its real size (or capped to maxSide), without the "LOGO" hint
  function exportDataUrl(canvas, maxSide) {
    canvas.discardActiveObject();
    const placeholders = canvas.getObjects().filter((o) => o.id === "logo" && isTextObj(o) && o.text === "LOGO" && o.visible);
    placeholders.forEach((o) => o.set({ visible: false }));
    canvas.renderAll();
    const size = PLATFORM_SIZES[canvas.__sizeKey];
    let mult = size.exportW / size.displayW;
    if (maxSide) mult = Math.min(mult, maxSide / Math.max(size.displayW, size.displayH));
    try {
      return canvas.toDataURL({ format: "png", multiplier: mult });
    } finally {
      placeholders.forEach((o) => o.set({ visible: true }));
      canvas.renderAll();
    }
  }

  async function handleExport() {
    const canvas = fabricRef.current;
    if (!canvas) return;
    setExporting(true);
    try {
      const dataUrl = exportDataUrl(canvas);
      const blob = await (await fetch(dataUrl)).blob();
      await saveNow();
      onExport(new File([blob], `graphic-${Date.now()}.png`, { type: "image/png" }));
      dirtyRef.current = false;
      onClose();
    } catch (err) {
      console.error("[Graphic Builder] Export failed:", err);
      window.alert("Couldn't export this design. If you used a photo from another website, try uploading it instead.");
    } finally {
      setExporting(false);
    }
  }

  function chooseTool(key) {
    if (tool === key && panelOpen) setPanelOpen(false);
    else { setTool(key); setPanelOpen(true); }
  }

  if (!open) return null;
  const canvas = fabricRef.current;
  const currentSize = PLATFORM_SIZES[sizeKey];

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[#F7F7F5]">
      {/* Top bar */}
      <div className="flex items-center gap-1.5 px-3 h-14 border-b border-gray-200 bg-white flex-shrink-0">
        <button onClick={handleClose} className="p-2 rounded-lg text-gray-500 hover:text-gray-900 hover:bg-gray-100" title="Close">
          <X className="h-4 w-4" />
        </button>
        <div className="hidden md:flex flex-col justify-center min-w-0 mr-1">
          <input
            value={designName}
            onChange={(e) => renameDesign(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
            placeholder="Untitled design"
            title="Rename this design"
            className="w-[200px] lg:w-[240px] text-[13px] font-semibold text-gray-900 bg-transparent rounded-md px-1.5 py-0.5 -ml-1.5 outline-none hover:bg-gray-100 focus:bg-gray-100 placeholder-gray-400 truncate"
          />
          <SaveIndicator status={saveStatus} />
        </div>
        <Popover
          title="Size"
          width={270}
          button={
            <button type="button" className="flex items-center gap-1.5 px-3 h-9 rounded-lg border border-gray-200 hover:border-gray-400 text-[12px] font-medium text-gray-700 whitespace-nowrap">
              {currentSize.label}
              <ChevronDown className="h-3.5 w-3.5 text-gray-400" />
            </button>
          }
        >
          {(close) => (
            <div className="space-y-0.5">
              <p className="text-[11px] text-gray-500 px-2 pb-1.5">Your design is rearranged to fit the new size.</p>
              {Object.values(PLATFORM_SIZES).map((s) => (
                <button key={s.key} type="button" onClick={() => { close(); changeSize(s.key); }}
                  className={cn("w-full flex items-center gap-3 px-2 py-2 rounded-lg text-left hover:bg-gray-100", s.key === sizeKey && "bg-gray-100")}>
                  <span className="w-6 flex justify-center flex-shrink-0">
                    <span className="border-2 border-gray-400 rounded-sm" style={{ width: 22 * Math.min(1, s.exportW / s.exportH), height: 22 * Math.min(1, s.exportH / s.exportW) }} />
                  </span>
                  <span>
                    <span className="block text-[12px] font-medium text-gray-900">{s.label}</span>
                    <span className="block text-[11px] text-gray-400">{s.platforms} · {s.exportW}×{s.exportH}</span>
                  </span>
                </button>
              ))}
              {designId && (
                <label className="flex items-center gap-2 px-2 pt-2 mt-1 border-t border-gray-100 text-[11px] text-gray-600 cursor-pointer">
                  <input type="checkbox" checked={resizeCopy} onChange={(e) => setResizeCopy(e.target.checked)} className="rounded accent-gray-900" />
                  Keep this size too (resize makes a copy)
                </label>
              )}
            </div>
          )}
        </Popover>
        <div className="flex-1" />
        <ToolButton title="Undo (Ctrl+Z)" onClick={undo} disabled={!canUndo}><Undo2 className="h-4 w-4" /></ToolButton>
        <ToolButton title="Redo (Ctrl+Shift+Z)" onClick={redo} disabled={!canRedo}><Redo2 className="h-4 w-4" /></ToolButton>
        <ToolButton title="Start template over" onClick={resetCanvas} className="hidden sm:inline-flex"><RotateCcw className="h-4 w-4" /></ToolButton>
        <button onClick={handlePolish} disabled={preparingPolish} title="Have AI adjust this design"
          className="flex items-center gap-1.5 px-2.5 sm:px-3 h-9 rounded-lg text-[12px] font-semibold text-violet-700 bg-violet-50 hover:bg-violet-100 disabled:opacity-60">
          {preparingPolish ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />}
          <span className="hidden sm:inline">AI polish</span>
        </button>
        {onFullGraphicGen && (
          <button onClick={onFullGraphicGen} title="Let AI design a complete graphic"
            className="hidden lg:flex items-center gap-1.5 px-3 h-9 rounded-lg text-[12px] font-semibold text-gray-700 border border-gray-200 hover:border-gray-400">
            <Sparkles className="h-4 w-4" /> New AI design
          </button>
        )}
        <button onClick={handleExport} disabled={exporting}
          className="flex items-center gap-1.5 px-4 h-9 rounded-lg text-[13px] font-semibold text-white shadow-sm hover:opacity-90 disabled:opacity-60 whitespace-nowrap"
          style={{ background: "var(--brand-primary)" }}>
          <Download className="h-4 w-4" />
          {exporting ? "Exporting…" : <><span className="sm:hidden">Export</span><span className="hidden sm:inline">Export & attach</span></>}
        </button>
      </div>

      <div className="flex flex-1 min-h-0 flex-col-reverse lg:flex-row">
        {/* Tool rail: left on desktop, bottom bar on phones */}
        <nav className="flex lg:flex-col bg-white border-t lg:border-t-0 lg:border-r border-gray-200 flex-shrink-0 lg:w-[76px] lg:py-2 overflow-x-auto">
          {TOOLS.map(({ key, label, Icon }) => {
            const active = panelOpen && tool === key;
            return (
              <button key={key} type="button" onClick={() => chooseTool(key)}
                className={cn("flex-1 lg:flex-none flex flex-col items-center gap-1 py-2 lg:py-3 min-w-[50px] text-[10px] font-medium transition-colors",
                  active ? "text-gray-900" : "text-gray-500 hover:text-gray-900")}>
                <span className={cn("h-8 w-8 rounded-lg flex items-center justify-center", active && "bg-gray-100")}>
                  <Icon className="h-[18px] w-[18px]" />
                </span>
                {label}
              </button>
            );
          })}
        </nav>

        {/* Panel: beside the rail on desktop, a sheet above the bottom bar on phones */}
        {panelOpen && (
          <aside className="bg-white border-t lg:border-t-0 lg:border-r border-gray-200 lg:w-[300px] max-h-[42vh] lg:max-h-none overflow-y-auto flex-shrink-0">
            <div className="p-4">
              {tool === "designs" && (
                <DesignsPanel currentId={designId} refreshKey={designsRefresh} onOpen={openDesign} onNew={newDesign} onDeleted={onDesignDeleted} />
              )}
              {tool === "templates" && <TemplatesPanel brand={brand} sizeKey={sizeKey} current={templateKey} onPick={changeTemplate} fontReady={fontReady} />}
              {tool === "text" && <TextPanel brand={brand} onAddText={addText} />}
              {tool === "photos" && <PhotosPanel onUsePhoto={applyPhoto} onAiBackground={aiBackground} aiGenerating={aiBgGenerating} aiError={aiBgError} />}
              {tool === "elements" && <ElementsPanel brandColors={brandColors} onAddShape={addShape} onAddIcon={addIcon} />}
              {tool === "background" && (
                <BackgroundPanel canvas={canvas} brandColors={brandColors} onSolid={setSolid} onGradient={setGradient}
                  onRemovePhoto={removePhotoBackground} logos={logos} onAddLogo={addLogo} />
              )}
              {tool === "layers" && <LayersPanel canvas={canvas} selected={selectedObj} onSelect={selectFromLayers} onChange={recordEdit} />}
            </div>
          </aside>
        )}

        {/* Canvas area */}
        <div className="flex-1 min-w-0 min-h-0 flex flex-col">
          <div className="h-12 flex items-center px-2 bg-white border-b border-gray-200 overflow-x-auto flex-shrink-0">
            <ContextToolbar
              canvas={canvas} obj={selectedObj} brandColors={brandColors} fontOptions={fontOptions}
              onEdit={recordEdit} onDuplicate={duplicate} onDelete={deleteSelected} onToggleLock={toggleLock} onAiSuggest={aiSuggest}
            />
          </div>
          <div
            ref={stageRef}
            className="flex-1 min-h-0 flex items-center justify-center bg-[#EBEBE8]"
            onMouseDown={(e) => { if (e.target === e.currentTarget && canvas) { canvas.discardActiveObject(); canvas.requestRenderAll(); } }}
          >
            <div className="relative shadow-xl" style={{ width: currentSize.displayW * scale, height: currentSize.displayH * scale }}>
              <canvas ref={canvasElRef} />
            </div>
          </div>
        </div>
      </div>

      <FullGraphicModal
        open={!!polish}
        initialImage={polish?.image}
        aspect={polish?.aspect}
        useLabel="Use this graphic"
        onClose={() => setPolish(null)}
        onUse={(file) => { onExport(file); onClose(); }}
      />
    </div>
  );
}

function SaveIndicator({ status }) {
  const map = {
    idle: { text: "Saves automatically", cls: "text-gray-400" },
    unsaved: { text: "Saving soon…", cls: "text-gray-400" },
    saving: { text: "Saving…", cls: "text-gray-400", Icon: Loader2, spin: true },
    saved: { text: "Saved to My designs", cls: "text-emerald-600", Icon: Check },
    error: { text: "Couldn't save — retrying on your next change", cls: "text-red-500", Icon: CloudOff },
  }[status] ?? { text: "", cls: "" };
  return (
    <span className={cn("flex items-center gap-1 text-[10px] leading-none px-0.5", map.cls)}>
      {map.Icon && <map.Icon className={cn("h-3 w-3", map.spin && "animate-spin")} />}
      {map.text}
    </span>
  );
}
