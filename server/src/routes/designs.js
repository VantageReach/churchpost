import { Router } from "express";
import multer from "multer";
import { randomBytes } from "crypto";
import { requireOrgRole } from "../middleware/auth.js";
import { uploadToR2 } from "../lib/r2.js";
import prisma from "../lib/prisma.js";

// Graphic builder designs. Every design belongs to the church, so anyone on the team can reopen it.
const router = Router();
const canEdit = requireOrgRole("ORG_ADMIN", "EDITOR");

const SIZE_KEYS = ["square", "portrait", "story", "landscape", "fbCover"];
const MAX_DATA_BYTES = 3 * 1024 * 1024;
const MAX_THUMB_BYTES = 200 * 1024;

const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 12 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => cb(null, /^image\/(jpeg|png|gif|webp)$/.test(file.mimetype)),
});

function cleanFields(body) {
  const out = {};
  if (body.name !== undefined) out.name = String(body.name || "Untitled design").trim().slice(0, 80) || "Untitled design";
  if (body.sizeKey !== undefined) {
    if (!SIZE_KEYS.includes(body.sizeKey)) throw Object.assign(new Error("Unknown size"), { status: 400 });
    out.sizeKey = body.sizeKey;
  }
  if (body.templateKey !== undefined) out.templateKey = body.templateKey ? String(body.templateKey).slice(0, 40) : null;
  if (body.data !== undefined) {
    if (!body.data || typeof body.data !== "object") throw Object.assign(new Error("data must be an object"), { status: 400 });
    if (JSON.stringify(body.data).length > MAX_DATA_BYTES) {
      throw Object.assign(new Error("This design is too large to save. Remove an image and try again."), { status: 413 });
    }
    out.data = body.data;
  }
  if (body.thumbnail !== undefined) {
    const t = body.thumbnail;
    out.thumbnail = typeof t === "string" && /^data:image\/(jpeg|png|webp);base64,/.test(t) && t.length <= MAX_THUMB_BYTES ? t : null;
  }
  return out;
}

function sendError(res, next, err) {
  if (err.status) return res.status(err.status).json({ error: err.message });
  next(err);
}

// GET /api/designs — newest first, without the heavy design data
router.get("/", async (req, res, next) => {
  try {
    const designs = await prisma.design.findMany({
      where: { organizationId: req.org.id },
      orderBy: { updatedAt: "desc" },
      take: 100,
      select: { id: true, name: true, sizeKey: true, templateKey: true, thumbnail: true, updatedAt: true },
    });
    res.json({ designs });
  } catch (err) { next(err); }
});

// GET /api/designs/:id — one design with its canvas data
router.get("/:id", async (req, res, next) => {
  try {
    const design = await prisma.design.findFirst({ where: { id: req.params.id, organizationId: req.org.id } });
    if (!design) return res.status(404).json({ error: "Design not found" });
    res.json({ design });
  } catch (err) { next(err); }
});

// POST /api/designs — create (autosave's first save)
router.post("/", canEdit, async (req, res, next) => {
  try {
    const fields = cleanFields(req.body);
    if (!fields.data || !fields.sizeKey) return res.status(400).json({ error: "sizeKey and data are required" });
    const design = await prisma.design.create({
      data: { name: "Untitled design", ...fields, organizationId: req.org.id, createdByClerkId: req.orgUser?.clerkId ?? null },
      select: { id: true, name: true, updatedAt: true },
    });
    res.status(201).json({ design });
  } catch (err) { sendError(res, next, err); }
});

// PUT /api/designs/:id — update (autosave, rename)
router.put("/:id", canEdit, async (req, res, next) => {
  try {
    const fields = cleanFields(req.body);
    const { count } = await prisma.design.updateMany({ where: { id: req.params.id, organizationId: req.org.id }, data: fields });
    if (!count) return res.status(404).json({ error: "Design not found" });
    res.json({ ok: true, updatedAt: new Date().toISOString() });
  } catch (err) { sendError(res, next, err); }
});

// POST /api/designs/:id/duplicate
router.post("/:id/duplicate", canEdit, async (req, res, next) => {
  try {
    const src = await prisma.design.findFirst({ where: { id: req.params.id, organizationId: req.org.id } });
    if (!src) return res.status(404).json({ error: "Design not found" });
    const design = await prisma.design.create({
      data: {
        organizationId: req.org.id, createdByClerkId: req.orgUser?.clerkId ?? null,
        name: `${src.name} (copy)`.slice(0, 80), sizeKey: src.sizeKey, templateKey: src.templateKey,
        data: src.data, thumbnail: src.thumbnail,
      },
      select: { id: true, name: true, sizeKey: true, templateKey: true, thumbnail: true, updatedAt: true },
    });
    res.status(201).json({ design });
  } catch (err) { next(err); }
});

// DELETE /api/designs/:id
router.delete("/:id", canEdit, async (req, res, next) => {
  try {
    const { count } = await prisma.design.deleteMany({ where: { id: req.params.id, organizationId: req.org.id } });
    if (!count) return res.status(404).json({ error: "Design not found" });
    res.json({ ok: true });
  } catch (err) { next(err); }
});

// POST /api/designs/assets — store an uploaded or AI-made image so a saved design can load it later
router.post("/assets", canEdit, imageUpload.single("file"), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: "Upload a JPEG, PNG, GIF or WebP image." });
    const ext = { "image/jpeg": "jpg", "image/png": "png", "image/gif": "gif", "image/webp": "webp" }[req.file.mimetype];
    const key = `designs/${req.org.id}/${randomBytes(10).toString("hex")}.${ext}`;
    const url = await uploadToR2(req.file.buffer, key, req.file.mimetype);
    res.json({ url });
  } catch (err) { next(err); }
});

export default router;
