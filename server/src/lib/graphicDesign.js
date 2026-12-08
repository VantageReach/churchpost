import axios from "axios";
import sharp from "sharp";

// Shared design brief for every AI-made graphic. The image model gets three layers:
// fixed design rules (below), the church's brand from Settings → Branding, and the
// church's own "Design instructions" box. Keep the rules concrete — vague words like
// "uplifting" or "decorative" are what push image models into brush-stroke clichés.

const VISUAL_RULES = `DESIGN RULES — follow strictly:
- Look like the work of a professional graphic designer at a modern church, not AI art.
- One clear focal point. Generous empty space. Strong alignment on a simple grid.
- Backgrounds: flat color, a subtle gradient, or one real-looking photograph. Nothing busy.
- Use the brand colors as the main palette, plus white, black or neutral tones.
- NEVER use: brush strokes, paint splatters, watercolor washes, grunge textures, light rays or god-rays, lens flares, glowing halos, bokeh sparkles, swirls, ribbons, ornate flourishes, bevels, clip-art doves or crosses, stock-looking cartoon people, fake paper textures, or frames around the whole image.`;

const TYPE_RULES = `TYPOGRAPHY:
- At most two typefaces. Big, confident headline; everything else small and quiet. Perfect spelling.
- Keep text short: a headline plus at most two short supporting lines.
- Use only the words, dates, times and places given below — never invent details, Bible verses, web addresses or names.
- No drop shadows, outlines, glows or 3D effects on text.`;

export const GRAPHIC_STYLES = {
  modern: "STYLE: Modern. Clean geometric layout, bold sans-serif headline, flat brand-color blocks, crisp edges.",
  minimal: "STYLE: Minimal. Mostly empty space, one small precise headline, a single accent of brand color, refined and quiet.",
  photo: "STYLE: Photo. One natural, real-looking photograph fills the frame (people, place or object relevant to the topic, candid not posed), with a simple solid or gradient band so the text stays readable.",
  bold: "STYLE: Bold type. Typography is the whole design — an oversized headline filling most of the frame on a flat brand-color background, tight and confident.",
};

// Describe the brand font in words the image model can follow
const FONT_STYLES = {
  Sora: "a geometric modern sans-serif",
  Inter: "a clean neutral sans-serif",
  "DM Sans": "a friendly geometric sans-serif",
  Nunito: "a soft rounded sans-serif",
  Poppins: "a geometric sans-serif",
  Montserrat: "a wide geometric sans-serif",
  Lato: "a warm humanist sans-serif",
  Raleway: "an elegant thin sans-serif",
  "Playfair Display": "a high-contrast elegant serif",
  Merriweather: "a sturdy readable serif",
};

const DEFAULT_PRIMARY = "#6366f1";

export function buildGraphicPrompt({ orgName, settings, prompt, style, withLogo, forBackground = false }) {
  const parts = [];
  const name = orgName?.trim();

  if (forBackground) {
    parts.push(`A background image for a social media graphic for ${name || "a local church"}. It must contain NO text, letters, numbers, logos or watermarks — text is added later.`);
  } else {
    parts.push(`A square social media graphic for ${name || "a local church"}, ready to post on Instagram and Facebook.`);
    if (name) {
      parts.push(`The church is "${name}". If the church name appears, spell it exactly "${name}". Never show any other church's name.`);
    }
  }

  parts.push(VISUAL_RULES);
  if (!forBackground) parts.push(TYPE_RULES);

  const brand = [];
  const primary = settings?.brandPrimaryColor;
  const secondary = settings?.brandSecondaryColor;
  // Purple defaults mean the church never set colors — don't force them onto the design
  if (primary && primary.toLowerCase() !== DEFAULT_PRIMARY) {
    brand.push(`Brand colors: primary ${primary}${secondary ? `, secondary ${secondary}` : ""}.`);
  }
  if (!forBackground && settings?.brandFontFamily) {
    brand.push(`Brand typeface feel: ${FONT_STYLES[settings.brandFontFamily] || settings.brandFontFamily}.`);
  }
  if (brand.length) parts.push(`BRAND: ${brand.join(" ")}`);

  if (style && GRAPHIC_STYLES[style]) parts.push(GRAPHIC_STYLES[style]);

  if (settings?.designInstructions?.trim()) {
    parts.push(`THIS CHURCH'S OWN DESIGN INSTRUCTIONS (follow these over the style above if they conflict):\n${settings.designInstructions.trim()}`);
  }

  if (withLogo && !forBackground) {
    parts.push("Leave the bottom-right corner (about a fifth of the width) plain and empty — the church's real logo is placed there afterwards. Do not draw any logo, emblem or symbol yourself.");
  } else if (!forBackground) {
    parts.push("Do not draw any logo, emblem or watermark.");
  }

  parts.push(`${forBackground ? "WHAT IT IS FOR" : "WHAT TO MAKE"}: ${prompt.trim()}`);

  return parts.join("\n\n");
}

function absoluteUrl(url) {
  if (!url) return null;
  if (url.startsWith("http")) return url;
  return `${process.env.API_URL || "http://localhost:3001"}${url}`;
}

// Put the church's real logo in the bottom-right corner (the prompt leaves it empty),
// choosing the dark-background version when that corner is dark.
export async function overlayLogo(imageBuffer, settings) {
  const lightLogo = settings?.logoFullUrl || settings?.logoIconUrl;
  const darkLogo = settings?.logoDarkUrl;
  if (!lightLogo && !darkLogo) return imageBuffer;

  const base = sharp(imageBuffer);
  const { width, height } = await base.metadata();
  const logoMaxW = Math.round(width * 0.18);
  const logoMaxH = Math.round(height * 0.1);
  const margin = Math.round(width * 0.045);

  const corner = await sharp(imageBuffer)
    .extract({ left: width - logoMaxW - margin, top: height - logoMaxH - margin, width: logoMaxW, height: logoMaxH })
    .stats();
  const [r, g, b] = corner.channels.map((c) => c.mean);
  const cornerIsDark = 0.2126 * r + 0.7152 * g + 0.0722 * b < 128;

  const logoUrl = absoluteUrl(cornerIsDark ? darkLogo || lightLogo : lightLogo || darkLogo);
  const { data } = await axios.get(logoUrl, { responseType: "arraybuffer", timeout: 15000 });
  const logo = await sharp(Buffer.from(data), { density: 300 })
    .resize({ width: logoMaxW, height: logoMaxH, fit: "inside" })
    .png()
    .toBuffer();
  const logoMeta = await sharp(logo).metadata();

  return sharp(imageBuffer)
    .composite([{
      input: logo,
      left: width - logoMeta.width - margin,
      top: height - logoMeta.height - margin,
    }])
    .png()
    .toBuffer();
}

// Edit an existing graphic: change only what was asked and keep the rest of the design.
// logo: "place" (we add the real logo afterwards), "keep" (the image already has it) or "none"
export function buildRefinePrompt({ orgName, settings, instruction, logo = "none" }) {
  const name = orgName?.trim();
  const parts = [
    "Edit this social media graphic. Make ONLY the change requested below and keep everything else as it is: the same layout, colors, photo, typefaces and wording, unless the change asks otherwise.",
    `CHANGE REQUESTED: ${instruction.trim()}`,
  ];
  if (name) parts.push(`The church is "${name}". If the church name appears, spell it exactly "${name}". Never show any other church's name.`);
  parts.push(VISUAL_RULES, TYPE_RULES);
  if (settings?.designInstructions?.trim()) {
    parts.push(`THIS CHURCH'S OWN DESIGN INSTRUCTIONS:\n${settings.designInstructions.trim()}`);
  }
  parts.push({
    place: "Keep the bottom-right corner (about a fifth of the width) plain and empty — the church's real logo is placed there afterwards. Do not draw any logo yourself.",
    keep: "The design already shows the church's real logo. Keep that logo exactly as it is — same artwork, size and position — and do not add any other logo, emblem or watermark.",
    none: "Do not draw any logo, emblem or watermark.",
  }[logo] ?? "Do not draw any logo, emblem or watermark.");
  return parts.join("\n\n");
}
