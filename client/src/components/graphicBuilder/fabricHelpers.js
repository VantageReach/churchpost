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

// Shrink a textbox's font until its longest word fits its width (Fabric would widen the box instead)
export function fitTextWidth(obj, maxWidth = obj.width) {
  if (obj.type !== "textbox") return;
  obj.set({ width: maxWidth });
  obj.initDimensions();
  let guard = 0;
  while ((obj.dynamicMinWidth ?? 0) > maxWidth + 0.5 && obj.fontSize > 6 && guard++ < 40) {
    obj.set({ fontSize: obj.fontSize * 0.94, width: maxWidth });
    obj.initDimensions();
  }
}

// ── Smart resize ─────────────────────────────────────────────────────────────
// Lays a design out again for a new page size instead of stretching it: things keep their
// place on the page, full-width bands stretch to the new edges, small things near an edge
// keep their margin, text re-wraps at a font size suited to the new shape, and text is
// shrunk a little more if blocks would collide or run off the page.
export function resizeDesign(canvas, from, to) {
  const sx = to.w / from.w, sy = to.h / from.h;
  const s = Math.min(sx, sy);
  const t = Math.min(Math.sqrt(sx * sy), Math.max(sx, sy)); // scale for text and small things
  canvas.discardActiveObject?.(); // preview canvases have no selection

  const texts = [];
  const others = [];
  for (const o of canvas.getObjects()) {
    const r = o.getBoundingRect(true, true);
    const box = { left: r.left, top: r.top, right: r.left + r.width, bottom: r.top + r.height, width: r.width, height: r.height };
    (isTextObj(o) ? texts : others).push({ o, box });
  }

  canvas.setWidth(to.w);
  canvas.setHeight(to.h);

  const pos = (box, newW, newH) => {
    const cx = (box.left + box.width / 2) / from.w;
    const cy = (box.top + box.height / 2) / from.h;
    let x = cx * to.w, y = cy * to.h;
    // Small things hugging an edge (a logo in a corner) keep their distance from that edge
    const near = 0.14;
    if (box.width / from.w < 0.45) {
      if (box.left / from.w < near) x = (box.left * s) + newW / 2;
      else if ((from.w - box.right) / from.w < near) x = to.w - (from.w - box.right) * s - newW / 2;
    }
    if (box.height / from.h < 0.45) {
      if (box.top / from.h < near) y = (box.top * s) + newH / 2;
      else if ((from.h - box.bottom) / from.h < near) y = to.h - (from.h - box.bottom) * s - newH / 2;
    }
    return new fabric.Point(x, y);
  };

  const moved = new Map(); // object → { kx, ky, from: old center, to: new center }
  for (const { o, box } of others) {
    const fw = box.width / from.w, fh = box.height / from.h;
    let kx, ky;
    if ((o.type === "rect" || o.type === "line") && (fw >= 0.9 || fh >= 0.9)) {
      // Bands and full-bleed panels follow the page; their thickness follows the shape of the page
      kx = fw >= 0.9 || fw > 0.25 ? sx : t;
      ky = fh >= 0.9 || fh > 0.25 ? sy : t;
    } else {
      const k = Math.max(fw, fh) > 0.25 ? s : t;
      const fit = Math.min(k, (to.w * 0.98) / Math.max(1, box.width), (to.h * 0.98) / Math.max(1, box.height));
      kx = ky = Math.max(fw, fh) > 1 ? k : fit; // decorations spilling off the page may stay big
    }
    o.set({ scaleX: o.scaleX * kx, scaleY: o.scaleY * ky });
    const center = pos(box, box.width * kx, box.height * ky);
    o.setPositionByOrigin(center, "center", "center");
    o.setCoords();
    moved.set(o, { kx, ky, box, center });
  }

  // Text sitting inside a card, button or block moves and scales with it
  const containerOf = (tb) => {
    let best = null;
    for (const { o, box } of others) {
      if (o.type !== "rect" || (o.opacity ?? 1) < 0.9 || !o.visible) continue;
      if (box.width / from.w >= 0.9 || box.height / from.h >= 0.9) continue;
      const inside = tb.left >= box.left - 4 && tb.right <= box.right + 4 && tb.top >= box.top - 4 && tb.bottom <= box.bottom + 4;
      if (inside && (!best || box.width * box.height < best.box.width * best.box.height)) best = { o, box };
    }
    return best && moved.get(best.o);
  };

  // Text: same place, re-wrapped; shrink together until nothing collides or spills
  const items = texts.map(({ o, box }) => {
    const fontSize = o.fontSize * (o.scaleY || 1);
    const width = o.type === "textbox" ? o.width * (o.scaleX || 1) : null;
    // One-line text (labels, names) stays on one line if there's room
    const oneLine = o.type === "textbox" && (o.textLines?.length ?? 2) === 1 ? o.calcTextWidth() * (o.scaleX || 1) : null;
    o.set({ scaleX: 1, scaleY: 1 });
    return { o, box, fontSize, width, oneLine, container: containerOf(box) };
  });
  for (const it of items.filter((i) => i.container)) {
    const { o, box, container: c } = it;
    const k = Math.min(c.kx, c.ky);
    o.set({ fontSize: Math.max(6, it.fontSize * k) });
    if (o.type === "textbox") fitTextWidth(o, it.width * c.kx);
    else o.initDimensions?.();
    const oc = { x: c.box.left + c.box.width / 2, y: c.box.top + c.box.height / 2 };
    const tc = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    o.setPositionByOrigin(new fabric.Point(c.center.x + (tc.x - oc.x) * c.kx, c.center.y + (tc.y - oc.y) * c.ky), "center", "center");
    o.setCoords();
  }
  const free = items.filter((i) => !i.container);
  // Pairs stacked one above the other, with the gap between them to keep (in proportion)
  const above = [];
  for (const a of free) for (const b of free) {
    if (a === b) continue;
    const overlapX = Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left) > 2;
    const ac = a.box.top + a.box.height / 2, bc = b.box.top + b.box.height / 2;
    if (overlapX && ac < bc) {
      const gap = b.box.top - a.box.bottom;
      above.push([a, b, gap >= 0 ? gap * s : gap * t]);
    }
  }
  let f = 1;
  for (let i = 0; i < 14; i++) {
    for (const it of free) {
      const { o } = it;
      o.set({ fontSize: Math.max(6, it.fontSize * t * f) });
      if (o.type === "textbox") {
        let w = Math.min(it.width * sx, to.w * 0.92);
        if (it.oneLine) w = Math.max(w, Math.min(it.oneLine * t * f + 2, to.w * 0.92));
        fitTextWidth(o, w);
      }
      else o.initDimensions?.();
      const nb = o.getBoundingRect(true, true);
      o.setPositionByOrigin(pos(it.box, nb.width, nb.height), "center", "center");
      o.setCoords();
      it.now = o.getBoundingRect(true, true);
    }
    const spills = free.some(({ now }) => now.top < -1 || now.top + now.height > to.h + 1 || now.left < -1 || now.left + now.width > to.w + 1);
    const collides = above.some(([a, b, gap]) => b.now.top - (a.now.top + a.now.height) < gap - 1);
    if (!spills && !collides) break;
    f *= 0.92;
  }

  // Background: gradients follow the new page; photos re-cover it
  const bg = canvas.backgroundColor;
  if (bg && typeof bg === "object" && bg.coords) {
    const c = bg.coords;
    bg.coords = { ...c, x1: c.x1 * sx, x2: c.x2 * sx, y1: c.y1 * sy, y2: c.y2 * sy };
  }
  const img = canvas.backgroundImage;
  if (img && img.width) {
    const k = Math.max(to.w / img.width, to.h / img.height);
    img.set({ scaleX: k, scaleY: k, originX: "center", originY: "center", left: to.w / 2, top: to.h / 2 });
  }
  canvas.calcOffset?.();
  canvas.requestRenderAll();
}
