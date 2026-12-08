import { fabric } from "fabric";
import { fitTextWidth, isLightColor, resizeDesign } from "./fabricHelpers.js";

const API_BASE = import.meta.env.VITE_API_URL || (import.meta.env.DEV ? "http://localhost:3001/api" : "/api");

// Route R2 URLs through our server proxy so Fabric.js canvas doesn't taint on missing CORS headers
export function proxyLogoUrl(url) {
  if (!url) return url;
  if (/\.r2\.dev|\.r2\.cloudflarestorage\.com/.test(url)) {
    return `${API_BASE}/proxy-image?url=${encodeURIComponent(url)}`;
  }
  return url;
}

// Fonts the templates use besides the church's brand font
export const TEMPLATE_FONTS = ["Playfair Display"];
const SERIF = "Playfair Display";

// ── Colors ───────────────────────────────────────────────────────────────────
function normHex(c, fallback) {
  if (typeof c !== "string") return fallback;
  let h = c.trim();
  if (/^#[0-9a-f]{3}$/i.test(h)) h = `#${h[1]}${h[1]}${h[2]}${h[2]}${h[3]}${h[3]}`;
  return /^#[0-9a-f]{6}$/i.test(h) ? h.toLowerCase() : fallback;
}
function mix(a, b, amt) {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return `#${pa.map((v, i) => Math.round(v + (pb[i] - v) * amt).toString(16).padStart(2, "0")).join("")}`;
}
const INK = "#16181d";
const PAPER = "#f6f3ee";
const on = (bg) => (isLightColor(bg) ? INK : "#ffffff");

// ── Building blocks ──────────────────────────────────────────────────────────
// Templates are drawn on a 480×480 page (fractions of it below), then laid out again for other sizes.
const B = 480;

function makeKit(canvas, brand) {
  const P = normHex(brand.primaryColor, "#4f46e5");
  const S = normHex(brand.secondaryColor, mix(P, "#ffffff", 0.35));
  const dark = mix(P, "#000000", 0.78);
  const k = {
    c: canvas, P, S, dark, font: brand.fontFamily || "Sora",
    tint: mix(P, "#ffffff", 0.88),
    // the brand color, lightened enough to read on a dark background
    glow: isLightColor(S) ? S : isLightColor(P) ? P : mix(P, "#ffffff", 0.55),
    // a warm accent for light backgrounds: the secondary color if it's bright, else the primary
    warm: isLightColor(S) ? S : P,
    // the brand color, darkened enough to read on a light background
    deep: isLightColor(P) ? mix(P, "#000000", 0.45) : P,
    seq: 0,
    logoReq: null,
  };

  k.bg = (color) => canvas.setBackgroundColor(color, () => {});
  k.grad = (c1, c2, dir = "diag") => {
    const d = { diag: [0, 0, B, B], down: [0, 0, 0, B] }[dir];
    canvas.setBackgroundColor(new fabric.Gradient({
      type: "linear", coords: { x1: d[0], y1: d[1], x2: d[2], y2: d[3] },
      colorStops: [{ offset: 0, color: c1 }, { offset: 1, color: c2 }],
    }), () => {});
  };

  // o: x, w (fractions); one of y (top), cy (middle) or by (bottom); size (fraction of page)
  k.text = (str, o) => {
    const t = new fabric.Textbox(o.upper ? str.toUpperCase() : str, {
      left: (o.x ?? 0.1) * B, top: 0, width: (o.w ?? 0.8) * B,
      fontSize: o.size * B, fontFamily: o.font ?? k.font,
      fontWeight: o.weight ?? "normal", fontStyle: o.italic ? "italic" : "normal",
      fill: o.color, textAlign: o.align ?? "center",
      charSpacing: o.spacing ?? 0, lineHeight: o.lh ?? 1.16, opacity: o.opacity ?? 1,
      id: o.id ?? `text-${k.seq++}`, customType: "text", name: o.name ?? "Text",
    });
    fitTextWidth(t, (o.w ?? 0.8) * B);
    if (o.cy !== undefined) t.set({ top: o.cy * B - t.height / 2 });
    else if (o.by !== undefined) t.set({ top: o.by * B - t.height });
    else t.set({ top: (o.y ?? 0) * B });
    canvas.add(t);
    return t;
  };
  const deco = (name) => ({ selectable: false, evented: false, id: `deco-${k.seq++}`, customType: "decoration", name });
  k.rect = (o) => {
    const r = new fabric.Rect({
      left: o.x * B, top: o.y * B, width: o.w * B, height: o.h * B,
      fill: o.fill ?? "", stroke: o.stroke ?? null, strokeWidth: o.stroke ? (o.sw ?? 2) : 0,
      rx: (o.r ?? 0) * B, ry: (o.r ?? 0) * B, opacity: o.opacity ?? 1, ...deco(o.name ?? "Accent shape"),
    });
    canvas.add(r);
    return r;
  };
  k.circle = (o) => {
    const c = new fabric.Circle({
      left: (o.cx - o.r) * B, top: (o.cy - o.r) * B, radius: o.r * B,
      fill: o.fill ?? "", stroke: o.stroke ?? null, strokeWidth: o.stroke ? (o.sw ?? 2) : 0,
      opacity: o.opacity ?? 1, ...deco(o.name ?? "Circle"),
    });
    canvas.add(c);
    return c;
  };
  k.line = (o) => {
    const l = new fabric.Line([o.x1 * B, o.y * B, o.x2 * B, o.y * B], {
      stroke: o.color, strokeWidth: o.width ?? 2, opacity: o.opacity ?? 1, ...deco("Divider line"),
    });
    canvas.add(l);
    return l;
  };
  // A button-like label: rounded box with centered text
  k.pill = (str, o) => {
    k.rect({ x: o.x, y: o.y, w: o.w, h: o.h, r: o.h / 2, fill: o.fill, name: "Button shape" });
    const t = k.text(str, {
      x: o.x, w: o.w, cy: o.y + o.h / 2, size: o.size ?? 0.032, weight: o.weight ?? "700",
      color: o.color, spacing: o.spacing ?? 40, upper: o.upper, name: "Button text",
    });
    return t;
  };
  k.star = (o) => {
    const pts = [];
    for (let i = 0; i < 10; i++) {
      const rad = i % 2 ? o.r * 0.42 : o.r;
      const a = (Math.PI / 5) * i - Math.PI / 2;
      pts.push({ x: Math.cos(a) * rad * B, y: Math.sin(a) * rad * B });
    }
    const s = new fabric.Polygon(pts, { left: (o.cx - o.r) * B, top: (o.cy - o.r) * B, fill: o.fill, opacity: o.opacity ?? 1, ...deco("Star") });
    s.set({ left: o.cx * B - s.width / 2, top: o.cy * B - s.height / 2 });
    canvas.add(s);
    return s;
  };
  // Where the church logo goes: x/y is the logo's middle (or its left/right edge with anchor)
  k.logo = (o) => { k.logoReq = { w: 0.18, anchor: "center", ...o }; };
  return k;
}

// ── The templates ────────────────────────────────────────────────────────────
export const TEMPLATE_CATEGORIES = [
  "Sunday & services", "Scripture", "Sermons", "Events", "Announcements",
  "Giving & serving", "Community", "Seasonal", "Start fresh",
];

const T = [];
const add = (key, label, category, build) => T.push({ key, label, category, build });

// Sunday & services
add("thisSunday", "This Sunday", "Sunday & services", (k) => {
  const fg = on(k.P);
  k.bg(k.P);
  k.circle({ cx: 0.95, cy: 0.05, r: 0.32, fill: fg, opacity: 0.07 });
  k.text("This Sunday", { x: 0.08, w: 0.84, y: 0.1, size: 0.03, weight: "700", spacing: 300, upper: true, color: fg, opacity: 0.8, align: "left" });
  k.text("Sermon or Series Title", { x: 0.08, w: 0.84, cy: 0.42, size: 0.11, weight: "800", lh: 1.0, color: fg, align: "left", id: "primary-text", name: "Title" });
  k.line({ x1: 0.08, x2: 0.2, y: 0.665, color: fg, width: 3 });
  k.text("10:00 AM  ·  123 Main Street", { x: 0.08, w: 0.84, y: 0.7, size: 0.036, weight: "600", color: fg, align: "left", name: "Time & place" });
  k.logo({ x: 0.08, y: 0.9, anchor: "left", bg: k.P });
});

add("serviceTimes", "Service Times", "Sunday & services", (k) => {
  k.bg(PAPER);
  k.text("Join us Sunday", { cy: 0.15, size: 0.03, weight: "700", spacing: 300, upper: true, color: k.deep });
  k.text("Service Times", { cy: 0.28, size: 0.1, weight: "800", color: INK, id: "primary-text", name: "Title" });
  [[0.08, "9:00 AM", "Traditional"], [0.52, "11:00 AM", "Contemporary"]].forEach(([x, time, kind]) => {
    k.rect({ x, y: 0.42, w: 0.4, h: 0.26, r: 0.03, fill: k.tint, name: "Card" });
    k.text(time, { x, w: 0.4, cy: 0.52, size: 0.065, weight: "800", color: k.deep, name: "Time" });
    k.text(kind, { x, w: 0.4, cy: 0.6, size: 0.03, color: INK, opacity: 0.7, name: "Service" });
  });
  k.text("123 Main Street  ·  Everyone welcome", { cy: 0.78, size: 0.032, color: INK, opacity: 0.65, name: "Address" });
  k.logo({ x: 0.5, y: 0.91, bg: PAPER });
});

add("weekend", "Plan Your Visit", "Sunday & services", (k) => {
  k.bg(k.dark);
  k.rect({ x: 0, y: 0, w: 0.42, h: 1, fill: k.P, name: "Side panel" });
  const fg = on(k.P);
  k.text("Sun", { x: 0.05, w: 0.32, cy: 0.33, size: 0.09, weight: "800", color: fg, upper: true, spacing: 100, name: "Day" });
  k.text("10 AM", { x: 0.05, w: 0.32, cy: 0.45, size: 0.06, weight: "700", color: fg, name: "Time" });
  k.line({ x1: 0.15, x2: 0.27, y: 0.55, color: fg, width: 2, opacity: 0.6 });
  k.text("Kids · Coffee · Worship", { x: 0.05, w: 0.32, cy: 0.62, size: 0.026, color: fg, opacity: 0.85, name: "Details" });
  k.text("Plan your visit", { x: 0.48, w: 0.46, y: 0.12, size: 0.03, weight: "700", spacing: 300, upper: true, color: k.glow, align: "left" });
  k.text("We saved you a seat.", { x: 0.48, w: 0.46, cy: 0.4, size: 0.075, weight: "800", lh: 1.02, color: "#ffffff", align: "left", id: "primary-text", name: "Title" });
  k.text("Come as you are. We'll help you find your way around.", { x: 0.48, w: 0.44, y: 0.62, size: 0.03, lh: 1.4, color: "#ffffff", opacity: 0.75, align: "left", name: "Body" });
  k.logo({ x: 0.92, y: 0.9, anchor: "right", bg: k.dark, w: 0.16 });
});

// Scripture
add("scripture", "Scripture Quote", "Scripture", (k) => {
  k.bg(k.dark);
  k.text("“", { cy: 0.2, size: 0.26, font: SERIF, color: k.glow, lh: 1, name: "Quote mark" });
  k.text("Enter your scripture quote here and let the Word speak.", { x: 0.1, w: 0.8, cy: 0.47, size: 0.064, font: SERIF, italic: true, lh: 1.3, color: "#ffffff", id: "primary-text", name: "Quote" });
  k.text("John 3:16", { cy: 0.71, size: 0.03, weight: "700", spacing: 300, upper: true, color: k.glow, id: "reference-text", name: "Reference" });
  k.logo({ x: 0.5, y: 0.9, bg: k.dark });
});

add("verseCard", "Verse of the Week", "Scripture", (k) => {
  k.bg(PAPER);
  k.rect({ x: 0.08, y: 0.12, w: 0.012, h: 0.07, fill: k.P, name: "Accent bar" });
  k.text("Verse of the week", { x: 0.115, w: 0.7, cy: 0.155, size: 0.028, weight: "700", spacing: 300, upper: true, color: k.deep, align: "left" });
  k.text("“For I know the plans I have for you,” declares the Lord, “plans to give you hope and a future.”", { x: 0.08, w: 0.84, cy: 0.47, size: 0.062, font: SERIF, lh: 1.3, color: INK, align: "left", id: "primary-text", name: "Verse" });
  k.text("— Jeremiah 29:11", { x: 0.08, w: 0.6, y: 0.75, size: 0.034, color: INK, opacity: 0.6, align: "left", id: "reference-text", name: "Reference" });
  k.logo({ x: 0.92, y: 0.9, anchor: "right", bg: PAPER });
});

add("verseBold", "Big Type Verse", "Scripture", (k) => {
  const fg = on(k.P);
  k.bg(k.P);
  k.text("Be still and know.", { x: 0.08, w: 0.84, cy: 0.44, size: 0.15, weight: "900", lh: 0.92, upper: true, color: fg, id: "primary-text", name: "Verse" });
  k.line({ x1: 0.44, x2: 0.56, y: 0.69, color: fg, width: 3 });
  k.text("Psalm 46:10", { cy: 0.75, size: 0.032, weight: "700", spacing: 300, upper: true, color: fg, opacity: 0.85, id: "reference-text", name: "Reference" });
  k.logo({ x: 0.5, y: 0.91, bg: k.P });
});

// Sermons
add("sermon", "Sermon Series", "Sermons", (k) => {
  k.bg("#111318");
  k.rect({ x: 0, y: 0, w: 1, h: 0.012, fill: k.P, name: "Top band" });
  k.text("Sermon series name", { cy: 0.2, size: 0.03, weight: "700", spacing: 300, upper: true, color: k.glow, id: "series-text", name: "Series" });
  k.text("Part 3", { cy: 0.27, size: 0.026, upper: true, spacing: 200, color: "#ffffff", opacity: 0.5, name: "Part" });
  k.text("The Sermon Title Goes Here", { x: 0.08, w: 0.84, cy: 0.48, size: 0.1, weight: "800", lh: 1.04, color: "#ffffff", id: "primary-text", name: "Sermon title" });
  k.text("John 15:1–17", { cy: 0.71, size: 0.032, color: "#ffffff", opacity: 0.55, name: "Scripture" });
  k.logo({ x: 0.5, y: 0.9, bg: "#111318" });
});

add("seriesSplit", "New Series", "Sermons", (k) => {
  k.bg(PAPER);
  k.rect({ x: 0, y: 0, w: 1, h: 0.58, fill: k.P, name: "Color block" });
  const fg = on(k.P);
  k.text("New series", { x: 0.08, w: 0.84, y: 0.09, size: 0.03, weight: "700", spacing: 300, upper: true, color: fg, opacity: 0.8, align: "left" });
  k.text("Series\nTitle", { x: 0.08, w: 0.84, by: 0.52, size: 0.15, weight: "900", lh: 0.9, color: fg, align: "left", id: "primary-text", name: "Series title" });
  k.text("Starts this Sunday · 10:00 AM", { x: 0.08, w: 0.84, y: 0.65, size: 0.042, weight: "700", color: INK, align: "left", name: "When" });
  k.text("Invite a friend and come as you are.", { x: 0.08, w: 0.6, y: 0.73, size: 0.032, color: INK, opacity: 0.6, align: "left", name: "Body" });
  k.logo({ x: 0.92, y: 0.9, anchor: "right", bg: PAPER });
});

add("sermonRecap", "Missed Sunday?", "Sermons", (k) => {
  k.bg(k.tint);
  k.circle({ cx: 0.5, cy: 0.44, r: 0.36, fill: "#ffffff", opacity: 0.55 });
  k.text("Missed Sunday?", { cy: 0.25, size: 0.03, weight: "700", spacing: 300, upper: true, color: k.deep });
  k.text("Catch up on this week's message", { x: 0.14, w: 0.72, cy: 0.43, size: 0.085, weight: "800", lh: 1.06, color: INK, id: "primary-text", name: "Title" });
  k.pill("Watch now", { x: 0.32, y: 0.62, w: 0.36, h: 0.085, fill: k.P, color: on(k.P) });
  k.logo({ x: 0.5, y: 0.9, bg: k.tint });
});

// Events
add("event", "Event Announcement", "Events", (k) => {
  const low = mix(k.P, "#000000", 0.6);
  const fg = on(mix(k.P, low, 0.5));
  k.grad(k.P, low);
  k.circle({ cx: 0.85, cy: 0.12, r: 0.22, fill: k.glow, opacity: 0.18 });
  k.text("You're invited", { cy: 0.17, size: 0.03, weight: "700", spacing: 300, upper: true, color: fg, opacity: 0.85 });
  k.text("Event Title", { x: 0.08, w: 0.84, cy: 0.38, size: 0.12, weight: "800", lh: 1, color: fg, id: "primary-text", name: "Event title" });
  k.line({ x1: 0.42, x2: 0.58, y: 0.53, color: k.glow, width: 3 });
  k.text("Sunday, May 25 · 10:00 AM", { cy: 0.61, size: 0.042, weight: "700", color: fg, id: "date-text", name: "Date & time" });
  k.text("123 Main Street", { cy: 0.68, size: 0.033, color: fg, opacity: 0.8, id: "location-text", name: "Location" });
  k.logo({ x: 0.5, y: 0.89, bg: low });
});

add("eventDate", "Date Block", "Events", (k) => {
  k.bg(PAPER);
  k.rect({ x: 0.08, y: 0.08, w: 0.3, h: 0.3, r: 0.02, fill: k.P, name: "Date block" });
  const fg = on(k.P);
  k.text("14", { x: 0.08, w: 0.3, cy: 0.2, size: 0.15, weight: "900", lh: 1, color: fg, name: "Day" });
  k.text("June", { x: 0.08, w: 0.3, cy: 0.315, size: 0.03, weight: "700", spacing: 300, upper: true, color: fg, name: "Month" });
  k.text("Church Family Picnic", { x: 0.08, w: 0.84, y: 0.45, size: 0.1, weight: "800", lh: 1.02, color: INK, align: "left", id: "primary-text", name: "Event title" });
  k.text("Saturday · 11 AM – 2 PM\nCity Park Pavilion", { x: 0.08, w: 0.7, y: 0.71, size: 0.036, lh: 1.4, color: INK, opacity: 0.7, align: "left", name: "Details" });
  k.logo({ x: 0.92, y: 0.9, anchor: "right", bg: PAPER });
});

add("invite", "Elegant Invite", "Events", (k) => {
  const fg = on(k.P);
  k.bg(k.P);
  k.rect({ x: 0.05, y: 0.05, w: 0.9, h: 0.9, stroke: fg, sw: 1.5, opacity: 0.45, name: "Frame" });
  k.text("You're invited", { cy: 0.19, size: 0.028, weight: "700", spacing: 400, upper: true, color: fg, opacity: 0.85 });
  k.text("A Night of Worship", { x: 0.12, w: 0.76, cy: 0.38, size: 0.1, font: SERIF, lh: 1.08, color: fg, id: "primary-text", name: "Event title" });
  k.line({ x1: 0.45, x2: 0.55, y: 0.53, color: fg, width: 1.5, opacity: 0.7 });
  k.text("Friday, September 20 · 7:00 PM", { cy: 0.6, size: 0.036, weight: "700", color: fg, name: "Date & time" });
  k.text("Childcare provided · All are welcome", { cy: 0.67, size: 0.03, color: fg, opacity: 0.75, name: "Details" });
  k.logo({ x: 0.5, y: 0.84, bg: k.P, w: 0.16 });
});

add("kidsEvent", "Kids & Family", "Events", (k) => {
  const base = mix(k.S, "#ffffff", 0.82);
  k.bg(base);
  k.circle({ cx: 0.1, cy: 0.12, r: 0.17, fill: k.P, opacity: 0.9 });
  k.circle({ cx: 0.9, cy: 0.12, r: 0.06, fill: k.S });
  k.circle({ cx: 0.92, cy: 0.88, r: 0.2, fill: k.S, opacity: 0.9 });
  k.circle({ cx: 0.1, cy: 0.88, r: 0.05, fill: k.P, opacity: 0.8 });
  k.text("Kids & family", { cy: 0.3, size: 0.03, weight: "700", spacing: 300, upper: true, color: k.deep });
  k.text("Family Fun Night", { x: 0.12, w: 0.76, cy: 0.46, size: 0.12, weight: "900", lh: 0.98, color: INK, id: "primary-text", name: "Event title" });
  k.text("Friday · 6 PM · Games, food & fun", { cy: 0.64, size: 0.036, weight: "600", color: INK, opacity: 0.75, name: "Details" });
  k.logo({ x: 0.5, y: 0.82, bg: base, w: 0.16 });
});

// Announcements
add("announcement", "Announcement", "Announcements", (k) => {
  const fg = on(k.P);
  k.bg(k.P);
  k.pill("Announcement", { x: 0.31, y: 0.2, w: 0.38, h: 0.07, fill: fg, color: k.P, size: 0.026, spacing: 200, upper: true });
  k.text("Important Announcement", { x: 0.08, w: 0.84, cy: 0.45, size: 0.1, weight: "800", lh: 1.04, color: fg, id: "primary-text", name: "Heading" });
  k.text("Add more details or a call to action here.", { x: 0.15, w: 0.7, cy: 0.64, size: 0.036, lh: 1.35, color: fg, opacity: 0.85, id: "sub-text", name: "Details" });
  k.logo({ x: 0.5, y: 0.89, bg: k.P });
});

add("bigNews", "Big News", "Announcements", (k) => {
  k.bg("#111318");
  k.text("Big\nnews", { x: 0.08, w: 0.84, y: 0.08, size: 0.25, weight: "900", lh: 0.84, upper: true, color: k.glow, align: "left", id: "primary-text", name: "Headline" });
  k.line({ x1: 0.08, x2: 0.2, y: 0.6, color: k.glow, width: 3 });
  k.text("Something new is coming. Here's what you need to know.", { x: 0.08, w: 0.7, y: 0.64, size: 0.042, lh: 1.3, color: "#ffffff", opacity: 0.85, align: "left", name: "Details" });
  k.logo({ x: 0.92, y: 0.9, anchor: "right", bg: "#111318", w: 0.16 });
});

add("reminder", "Reminder", "Announcements", (k) => {
  k.bg(k.tint);
  k.pill("Reminder", { x: 0.08, y: 0.12, w: 0.26, h: 0.07, fill: k.P, color: on(k.P), size: 0.026, spacing: 200, upper: true });
  k.text("Don't forget to set your clocks back this weekend", { x: 0.08, w: 0.84, cy: 0.45, size: 0.085, weight: "800", lh: 1.08, color: INK, align: "left", id: "primary-text", name: "Message" });
  k.text("Sunday · 10:00 AM", { x: 0.08, w: 0.6, y: 0.7, size: 0.04, weight: "700", color: k.deep, align: "left", name: "When" });
  k.logo({ x: 0.92, y: 0.9, anchor: "right", bg: k.tint });
});

// Giving & serving
add("give", "Generosity", "Giving & serving", (k) => {
  k.bg(k.dark);
  k.text("Give", { cy: 0.2, size: 0.032, weight: "700", spacing: 500, upper: true, color: k.glow });
  k.text("Your generosity changes lives", { x: 0.12, w: 0.76, cy: 0.4, size: 0.092, font: SERIF, lh: 1.1, color: "#ffffff", id: "primary-text", name: "Headline" });
  k.text("Thank you for partnering with us in ministry.", { x: 0.15, w: 0.7, cy: 0.58, size: 0.033, lh: 1.35, color: "#ffffff", opacity: 0.7, name: "Body" });
  k.pill("Give online", { x: 0.32, y: 0.67, w: 0.36, h: 0.085, fill: k.P, color: on(k.P) });
  k.logo({ x: 0.5, y: 0.9, bg: k.dark });
});

add("volunteer", "Volunteer Call", "Giving & serving", (k) => {
  const fg = on(k.P);
  k.bg(k.P);
  k.text("We need you", { x: 0.08, w: 0.5, y: 0.13, size: 0.03, weight: "700", spacing: 300, upper: true, color: fg, opacity: 0.8, align: "left" });
  k.text("Join the\nWelcome Team", { x: 0.08, w: 0.84, cy: 0.35, size: 0.1, weight: "900", lh: 0.98, color: fg, align: "left", id: "primary-text", name: "Headline" });
  k.text("Serve one Sunday a month and help people feel at home.", { x: 0.08, w: 0.68, y: 0.55, size: 0.034, lh: 1.35, color: fg, opacity: 0.9, align: "left", name: "Body" });
  k.pill("Sign up today", { x: 0.08, y: 0.76, w: 0.38, h: 0.085, fill: fg, color: k.P });
  k.logo({ x: 0.92, y: 0.14, anchor: "right", bg: k.P, w: 0.16 });
});

add("thankYou", "Thank You", "Giving & serving", (k) => {
  const fg = on(k.P);
  k.bg(k.P);
  const dots = [];
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) {
    dots.push(new fabric.Circle({ left: (0.732 + c * 0.06) * B, top: (0.082 + r * 0.06) * B, radius: 0.008 * B, fill: fg, opacity: 0.35 }));
  }
  k.c.add(new fabric.Group(dots, { selectable: false, evented: false, id: "deco-dots", customType: "decoration", name: "Dot pattern" }));
  k.text("Thank\nyou!", { x: 0.08, w: 0.84, y: 0.27, size: 0.165, weight: "900", lh: 0.86, color: fg, align: "left", id: "primary-text", name: "Headline" });
  k.text("To every volunteer who made Sunday possible — we see you, and we're so grateful.", { x: 0.08, w: 0.7, y: 0.7, size: 0.033, lh: 1.35, color: fg, opacity: 0.9, align: "left", name: "Body" });
  k.logo({ x: 0.08, y: 0.92, anchor: "left", bg: k.P });
});

// Community
add("welcome", "Welcome Home", "Community", (k) => {
  const fg = on(k.P);
  k.bg(k.P);
  k.circle({ cx: 0.88, cy: 0.12, r: 0.3, fill: fg, opacity: 0.08 });
  k.circle({ cx: 0.08, cy: 0.96, r: 0.22, fill: fg, opacity: 0.08 });
  k.text("You belong here", { cy: 0.27, size: 0.03, weight: "700", spacing: 300, upper: true, color: fg, opacity: 0.8 });
  k.text("Welcome\nhome.", { cy: 0.43, size: 0.15, weight: "900", lh: 0.92, color: fg, id: "primary-text", name: "Headline" });
  k.text("Whoever you are, wherever you're from — there's a seat saved for you this Sunday.", { x: 0.16, w: 0.68, cy: 0.69, size: 0.032, lh: 1.4, color: fg, opacity: 0.85, name: "Body" });
  k.logo({ x: 0.5, y: 0.9, bg: k.P });
});

add("smallGroups", "Small Groups", "Community", (k) => {
  k.bg(PAPER);
  k.circle({ cx: 0.78, cy: 0.2, r: 0.12, fill: k.P, opacity: 0.9 });
  k.circle({ cx: 0.9, cy: 0.31, r: 0.08, fill: k.S, opacity: 0.9 });
  k.circle({ cx: 0.68, cy: 0.33, r: 0.05, fill: k.P, opacity: 0.4 });
  k.text("Small groups", { x: 0.08, w: 0.5, y: 0.13, size: 0.03, weight: "700", spacing: 300, upper: true, color: k.deep, align: "left" });
  k.text("Find your\npeople.", { x: 0.08, w: 0.84, cy: 0.48, size: 0.14, weight: "900", lh: 0.94, color: INK, align: "left", id: "primary-text", name: "Headline" });
  k.text("New groups start the week of Sept 10. Sign up at the Connect table.", { x: 0.08, w: 0.72, y: 0.66, size: 0.035, lh: 1.38, color: INK, opacity: 0.7, align: "left", name: "Body" });
  k.logo({ x: 0.08, y: 0.9, anchor: "left", bg: PAPER });
});

add("prayer", "Prayer", "Community", (k) => {
  k.bg(k.tint);
  k.circle({ cx: 0.5, cy: 0.44, r: 0.34, fill: "#ffffff", opacity: 0.6 });
  k.text("Prayer", { cy: 0.24, size: 0.03, weight: "700", spacing: 400, upper: true, color: k.deep });
  k.text("How can we pray for you?", { x: 0.18, w: 0.64, cy: 0.42, size: 0.085, font: SERIF, italic: true, lh: 1.15, color: INK, id: "primary-text", name: "Headline" });
  k.text("Send us a message — our prayer team would love to pray with you.", { x: 0.2, w: 0.6, cy: 0.62, size: 0.031, lh: 1.4, color: INK, opacity: 0.7, name: "Body" });
  k.logo({ x: 0.5, y: 0.89, bg: k.tint });
});

add("baptism", "Baptism Sunday", "Community", (k) => {
  const low = mix(k.P, "#000000", 0.55);
  k.grad(k.P, low, "down");
  const fg = on(mix(k.P, low, 0.5));
  [0.2, 0.3, 0.4].forEach((r) => k.circle({ cx: 0.5, cy: 0.47, r, stroke: fg, sw: 1.5, opacity: 0.16, name: "Ripple" }));
  k.text("Take the next step", { cy: 0.3, size: 0.028, weight: "700", spacing: 300, upper: true, color: fg, opacity: 0.85 });
  k.text("Baptism Sunday", { x: 0.1, w: 0.8, cy: 0.47, size: 0.11, weight: "900", lh: 1, color: fg, id: "primary-text", name: "Headline" });
  k.text("June 9 · Sign up by June 2", { cy: 0.63, size: 0.036, weight: "600", color: fg, opacity: 0.9, name: "Details" });
  k.logo({ x: 0.5, y: 0.9, bg: low });
});

// Seasonal
add("christmas", "Christmas Eve", "Seasonal", (k) => {
  k.bg(k.dark);
  [[0.12, 0.1], [0.25, 0.2], [0.85, 0.08], [0.72, 0.18], [0.92, 0.3], [0.06, 0.35], [0.4, 0.08], [0.6, 0.1]].forEach(([cx, cy], i) =>
    k.circle({ cx, cy, r: i % 3 ? 0.005 : 0.008, fill: "#ffffff", opacity: 0.55, name: "Star dot" }));
  k.star({ cx: 0.5, cy: 0.19, r: 0.045, fill: k.glow });
  k.text("Join us for", { cy: 0.3, size: 0.03, weight: "700", spacing: 300, upper: true, color: "#ffffff", opacity: 0.75 });
  k.text("Christmas Eve", { x: 0.08, w: 0.84, cy: 0.42, size: 0.12, font: SERIF, lh: 1.04, color: "#ffffff", id: "primary-text", name: "Headline" });
  k.text("Candlelight Services", { cy: 0.54, size: 0.04, weight: "700", spacing: 100, color: k.glow, name: "Subtitle" });
  k.text("4:00 PM  ·  6:00 PM  ·  11:00 PM", { cy: 0.64, size: 0.036, color: "#ffffff", opacity: 0.85, name: "Times" });
  k.logo({ x: 0.5, y: 0.88, bg: k.dark });
});

add("easter", "Easter", "Seasonal", (k) => {
  k.grad(mix(k.P, "#ffffff", 0.8), PAPER, "down");
  k.circle({ cx: 0.5, cy: 0.33, r: 0.24, fill: k.warm, opacity: 0.18 });
  k.circle({ cx: 0.5, cy: 0.33, r: 0.15, fill: k.warm, opacity: 0.28 });
  k.text("He is risen.", { x: 0.08, w: 0.84, cy: 0.33, size: 0.12, font: SERIF, italic: true, lh: 1, color: INK, id: "primary-text", name: "Headline" });
  k.text("Easter Sunday", { cy: 0.56, size: 0.032, weight: "700", spacing: 300, upper: true, color: k.deep, name: "Label" });
  k.text("9:00 AM & 11:00 AM", { cy: 0.64, size: 0.05, weight: "800", color: INK, name: "Times" });
  k.text("123 Main Street · Everyone welcome", { cy: 0.71, size: 0.03, color: INK, opacity: 0.6, name: "Address" });
  k.logo({ x: 0.5, y: 0.89, bg: PAPER });
});

add("newYear", "New Year", "Seasonal", (k) => {
  k.bg("#111318");
  const now = new Date();
  const year = String(now.getFullYear() + (now.getMonth() >= 9 ? 1 : 0));
  k.text(year, { x: 0.04, w: 0.92, cy: 0.36, size: 0.3, weight: "900", lh: 1, color: k.glow, opacity: 0.18, spacing: -20, name: "Year" });
  k.text("Start the year in prayer", { x: 0.1, w: 0.8, cy: 0.38, size: 0.09, weight: "800", lh: 1.05, color: "#ffffff", id: "primary-text", name: "Headline" });
  k.text("21 days of prayer & fasting · Jan 5–25", { cy: 0.6, size: 0.035, weight: "600", color: k.glow, name: "Details" });
  k.logo({ x: 0.5, y: 0.89, bg: "#111318" });
});

add("blank", "Blank Canvas", "Start fresh", (k) => {
  k.bg("#ffffff");
});

export const TEMPLATES = T.map(({ key, label, category }) => ({ key, label, category }));

// ── Drawing a template ───────────────────────────────────────────────────────
function loadImage(url) {
  return new Promise((resolve) => {
    fabric.Image.fromURL(url, (img) => resolve(img && img.width ? img : null), { crossOrigin: "anonymous" });
  });
}

async function placeLogo(k, brand) {
  const req = k.logoReq;
  if (!req) return;
  const darkBg = !isLightColor(normHex(req.bg, "#000000"));
  const url = darkBg ? (brand.logoDarkUrl || brand.logoUrl) : (brand.logoUrl || brand.logoDarkUrl);
  const color = on(normHex(req.bg, "#000000"));
  const img = url ? await loadImage(proxyLogoUrl(url)) : null;
  let obj;
  if (img) {
    img.scaleToWidth(req.w * B);
    if (img.getScaledHeight() > 0.085 * B) img.scaleToHeight(0.085 * B);
    obj = img;
  } else {
    // No logo uploaded: show the church's name; failing that, a hint that's left out of exports
    const name = brand.orgName?.trim();
    obj = new fabric.Textbox(name ? name.toUpperCase() : "LOGO", {
      width: 0.5 * B, fontSize: (name ? 0.024 : 0.024) * B, fontFamily: k.font, fontWeight: "700",
      charSpacing: 200, fill: color, opacity: name ? 0.85 : 0.45, textAlign: req.anchor === "right" ? "right" : req.anchor === "left" ? "left" : "center",
    });
    fitTextWidth(obj, 0.5 * B);
    obj.set({ width: Math.min(0.5 * B, obj.calcTextWidth() + 2) }); // hug the name so it can't crowd anything
    obj.initDimensions();
  }
  const w = obj.getScaledWidth(), h = obj.getScaledHeight();
  const left = req.anchor === "left" ? req.x * B : req.anchor === "right" ? req.x * B - w : req.x * B - w / 2;
  obj.set({ left, top: req.y * B - h / 2, id: "logo", customType: "logo", name: "Logo" });
  k.c.add(obj);
}

// Draws a template on the canvas at the given size (async: it waits for the logo)
export async function applyTemplate(key, brand, canvas, size) {
  const tpl = T.find((t) => t.key === key) ?? T.find((t) => t.key === "blank");
  canvas.clear();
  canvas.setBackgroundImage(null, () => {});
  canvas.setWidth(B);
  canvas.setHeight(B);
  const k = makeKit(canvas, brand);
  tpl.build(k);
  await placeLogo(k, brand);
  if (size && (size.displayW !== B || size.displayH !== B)) {
    resizeDesign(canvas, { w: B, h: B }, { w: size.displayW, h: size.displayH });
  }
  canvas.renderAll();
}
