import { fabric } from "fabric";

// Our own properties that must survive undo/redo, copy/paste and duplicate
export const CUSTOM_PROPS = ["id", "customType", "name", "iconPrefix", "iconName", "iconColor", "userLocked"];

const fontStylesheets = {};

export function loadGoogleFont(family) {
  if (!family) return Promise.resolve();
  if (!fontStylesheets[family]) {
    const id = `gfont-${family.replace(/\s+/g, "-")}`;
    let link = document.getElementById(id);
    fontStylesheets[family] = new Promise((resolve) => {
      if (link?.sheet) return resolve(); // already loaded by another screen
      if (!link) {
        link = document.createElement("link");
        link.id = id;
        link.rel = "stylesheet";
        link.href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(family)}:ital,wght@0,400;0,500;0,600;0,700;1,400;1,700&display=swap`;
        document.head.appendChild(link);
      }
      link.addEventListener("load", () => resolve(), { once: true });
      link.addEventListener("error", () => resolve(), { once: true });
    });
  }
  // Canvas text draws with whatever font is ready, so wait for the stylesheet and then the
  // font files themselves (document.fonts.load finds nothing until the stylesheet is in).
  return Promise.race([
    fontStylesheets[family].then(() => Promise.all([
      document.fonts.load(`400 24px "${family}"`), document.fonts.load(`700 24px "${family}"`),
      document.fonts.load(`italic 400 24px "${family}"`),
    ])),
    new Promise((r) => setTimeout(r, 4000)),
  ]).catch(() => {});
}

// If a font finishes loading after text was drawn, Fabric keeps the fallback font's letter
// widths cached — clear them and re-measure so the text lays out with the real font.
export function relayoutTextWhenFontsLoad(canvas) {
  const onDone = () => {
    if (!canvas.getContext()) return;
    fabric.util.clearFabricFontCache();
    canvas.getObjects().forEach((o) => { if (isTextObj(o)) { o.initDimensions?.(); o.setCoords(); } });
    canvas.requestRenderAll();
  };
  document.fonts.addEventListener("loadingdone", onDone);
  return () => document.fonts.removeEventListener("loadingdone", onDone);
}

export function isTextObj(obj) {
  return obj?.type === "textbox" || obj?.type === "i-text" || obj?.type === "text";
}

export function isLightColor(hex) {
  if (typeof hex !== "string" || !/^#[0-9a-f]{6}$/i.test(hex)) return false;
  const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 > 160;
}

// What to call an object in the layers list
export function objectLabel(obj) {
  if (isTextObj(obj)) {
    const t = (obj.text || "").replace(/\s+/g, " ").trim();
    return t ? (t.length > 28 ? `${t.slice(0, 28)}…` : t) : "Text";
  }
  if (obj.customType === "logo") return "Logo";
  if (obj.customType === "icon") return obj.iconName ? `Icon · ${obj.iconName}` : "Icon";
  if (obj.customType === "decoration") return obj.type === "line" ? "Divider line" : "Accent shape";
  if (obj.name) return obj.name;
  return { rect: "Rectangle", circle: "Circle", triangle: "Triangle", line: "Line", image: "Image" }[obj.type] || "Element";
}

export function cloneObject(obj) {
  return new Promise((resolve) => obj.clone((c) => resolve(c), CUSTOM_PROPS));
}

export function setLocked(obj, locked) {
  obj.set({
    userLocked: locked,
    lockMovementX: locked, lockMovementY: locked,
    lockScalingX: locked, lockScalingY: locked,
    lockRotation: locked,
    hasControls: !locked,
  });
  if (isTextObj(obj)) obj.set({ editable: !locked });
}

// Line an object (or a multi-selection) up with the page: left/center/right/top/middle/bottom
export function alignToPage(canvas, obj, where) {
  const w = canvas.getWidth(), h = canvas.getHeight();
  const r = obj.getBoundingRect(true, true);
  const pad = Math.round(w * 0.05);
  const dx = { left: pad - r.left, center: (w - r.width) / 2 - r.left, right: w - pad - r.width - r.left }[where] ?? 0;
  const dy = { top: pad - r.top, middle: (h - r.height) / 2 - r.top, bottom: h - pad - r.height - r.top }[where] ?? 0;
  obj.set({ left: obj.left + dx, top: obj.top + dy });
  obj.setCoords();
}

// Line up the items of a multi-selection with each other
export function alignSelection(canvas, where) {
  const sel = canvas.getActiveObject();
  if (sel?.type !== "activeSelection") return;
  const items = sel.getObjects();
  canvas.discardActiveObject();
  const rects = items.map((o) => o.getBoundingRect(true, true));
  const minL = Math.min(...rects.map((r) => r.left));
  const maxR = Math.max(...rects.map((r) => r.left + r.width));
  const minT = Math.min(...rects.map((r) => r.top));
  const maxB = Math.max(...rects.map((r) => r.top + r.height));
  items.forEach((o, i) => {
    const r = rects[i];
    const dx = { left: minL - r.left, center: (minL + maxR) / 2 - (r.left + r.width / 2), right: maxR - (r.left + r.width) }[where] ?? 0;
    const dy = { top: minT - r.top, middle: (minT + maxB) / 2 - (r.top + r.height / 2), bottom: maxB - (r.top + r.height) }[where] ?? 0;
    o.set({ left: o.left + dx, top: o.top + dy });
    o.setCoords();
  });
  canvas.setActiveObject(new fabric.ActiveSelection(items, { canvas }));
  canvas.requestRenderAll();
}

// Snap a dragged object to the page's edges and center, and to other objects' edges and centers,
// drawing pink guide lines while it is snapped (like Canva). getScale gives the on-screen zoom.
export function attachSnapping(canvas, getScale) {
  let guides = [];
  let drawn = false;

  canvas.on("object:moving", (e) => {
    const obj = e.target;
    const thr = 6 / (getScale() || 1);
    const w = canvas.getWidth(), h = canvas.getHeight();
    const moving = new Set(obj.type === "activeSelection" ? obj.getObjects() : [obj]);
    const xs = [0, w / 2, w], ys = [0, h / 2, h];
    canvas.getObjects().forEach((o) => {
      if (moving.has(o) || !o.visible) return;
      const r = o.getBoundingRect(true, true);
      xs.push(r.left, r.left + r.width / 2, r.left + r.width);
      ys.push(r.top, r.top + r.height / 2, r.top + r.height);
    });

    const r = obj.getBoundingRect(true, true);
    const best = (points, targets) => {
      let hit = null;
      for (const p of points) for (const t of targets) {
        const d = t - p;
        if (Math.abs(d) <= thr && (!hit || Math.abs(d) < Math.abs(hit.d))) hit = { d, t };
      }
      return hit;
    };
    const sx = best([r.left, r.left + r.width / 2, r.left + r.width], xs);
    const sy = best([r.top, r.top + r.height / 2, r.top + r.height], ys);
    guides = [];
    if (sx) { obj.set({ left: obj.left + sx.d }); guides.push({ x: sx.t }); }
    if (sy) { obj.set({ top: obj.top + sy.d }); guides.push({ y: sy.t }); }
    obj.setCoords();
  });

  const clear = () => { if (guides.length) { guides = []; canvas.requestRenderAll(); } };
  canvas.on("mouse:up", clear);

  // Guides go on the top layer so they never end up in an export
  canvas.on("after:render", () => {
    const ctx = canvas.contextTop;
    if (!ctx) return;
    if (!guides.length) {
      if (drawn) { canvas.clearContext(ctx); drawn = false; }
      return;
    }
    canvas.clearContext(ctx);
    ctx.save();
    ctx.strokeStyle = "#ec4899";
    ctx.lineWidth = 1 / (getScale() || 1);
    ctx.setLineDash([4 / (getScale() || 1), 3 / (getScale() || 1)]);
    for (const g of guides) {
      ctx.beginPath();
      if (g.x !== undefined) { ctx.moveTo(g.x, 0); ctx.lineTo(g.x, canvas.getHeight()); }
      else { ctx.moveTo(0, g.y); ctx.lineTo(canvas.getWidth(), g.y); }
      ctx.stroke();
    }
    ctx.restore();
    drawn = true;
  });
}
