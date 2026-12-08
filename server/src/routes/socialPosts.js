import { Router } from "express";
import prisma from "../lib/prisma.js";
import { syncIfStale } from "../workers/analyticsWorker.js";

const router = Router();
const PLATFORMS = ["facebook", "instagram", "youtube"];

// GET /api/social-posts?platform=all|facebook|instagram|youtube&source=all|outside|churchpost&limit=&offset=
// Everything published on the connected accounts in the last 90 days, newest first
// (scheduled YouTube streams come first because their date is in the future).
router.get("/", async (req, res, next) => {
  try {
    const organizationId = req.org.id;
    const syncing = await syncIfStale(req.org);
    const platform = PLATFORMS.includes(req.query.platform) ? req.query.platform : null;
    const source = ["outside", "churchpost"].includes(req.query.source) ? req.query.source : "all";
    const limit = Math.min(300, Math.max(1, parseInt(req.query.limit, 10) || 50));
    const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);

    const where = {
      organizationId,
      ...(platform ? { platform } : {}),
      ...(source === "outside" ? { churchpostPostId: null } : source === "churchpost" ? { churchpostPostId: { not: null } } : {}),
    };
    const [posts, total, connected, last] = await Promise.all([
      prisma.socialPost.findMany({ where, orderBy: { publishedAt: "desc" }, take: limit, skip: offset }),
      prisma.socialPost.count({ where }),
      prisma.platformAccount.findMany({ where: { organizationId, platform: { in: PLATFORMS } }, select: { platform: true, accountName: true } }),
      prisma.socialPost.aggregate({ where: { organizationId }, _max: { fetchedAt: true } }),
    ]);
    res.json({ posts, total, connected, lastImportedAt: last._max.fetchedAt, syncing });
  } catch (err) {
    next(err);
  }
});

export default router;
