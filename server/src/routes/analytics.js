import { Router } from "express";
import prisma from "../lib/prisma.js";
import { enqueueOrgAnalyticsSync, syncIfStale, STALLED_MS } from "../workers/analyticsWorker.js";

const router = Router();

// A sync stuck on "syncing" longer than STALLED_MS died with the server (e.g. a deploy) — say so instead of spinning
function syncStatusView(s) {
  if (s.status === "syncing" && Date.now() - new Date(s.updatedAt).getTime() > STALLED_MS) {
    return { ...s, status: "error", errorMessage: "The last sync didn't finish. Click Sync now to try again." };
  }
  return s;
}

// "all": everything published on the connected accounts (imported SocialPost rows, which include
// ChurchPost's own posts). "churchpost": only posts made in ChurchPost.
const scopeOf = (q) => (q.scope === "churchpost" ? "churchpost" : "all");
const platformOf = (q) => (["facebook", "instagram", "youtube", "tiktok"].includes(q.platform) ? q.platform : null);

function socialRate(r) {
  const base = r.reach || r.views;
  const total = (r.likes || 0) + (r.comments || 0) + (r.shares || 0) + (r.saves || 0);
  return base ? Math.round((total / base) * 10000) / 100 : null;
}

// Latest snapshot per platform from a list ordered newest first
function latestByPlatform(rows) {
  const out = {};
  for (const r of rows) if (!out[r.platform]) out[r.platform] = r;
  return out;
}

// GET /api/analytics/overview
// Totals for posts published in the window (each post counted once, at its latest numbers),
// plus whole-account numbers (followers, 28-day views and reach) for every connected platform.
router.get("/overview", async (req, res, next) => {
  try {
    const organizationId = req.org.id;
    const days = Math.min(365, Math.max(1, parseInt(req.query.days, 10) || 30));
    const since = new Date(Date.now() - days * 86400000);

    // Opening Analytics refreshes stale numbers by itself; the page then shows "Syncing…" and updates
    await syncIfStale(req.org);

    const scope = scopeOf(req.query);
    const platform = platformOf(req.query);
    const [posts, social, accountRows, syncRows, connectedRows] = await Promise.all([
      scope === "churchpost"
        ? prisma.post.findMany({
            where: { organizationId, status: { in: ["PUBLISHED", "PARTIAL"] }, publishedAt: { gte: since }, ...(platform ? { platforms: { has: platform } } : {}) },
            select: { id: true, postMetrics: { orderBy: { snapshotDate: "desc" } } },
          })
        : [],
      scope === "all"
        ? prisma.socialPost.findMany({
            where: { organizationId, publishedAt: { gte: since, lte: new Date() }, ...(platform ? { platform } : {}) },
          })
        : [],
      prisma.accountMetrics.findMany({ where: { organizationId }, orderBy: { snapshotDate: "desc" } }),
      prisma.analyticsSync.findMany({ where: { organizationId } }),
      prisma.platformAccount.findMany({ where: { organizationId }, select: { platform: true } }),
    ]);
    const connectedPlatforms = [...new Set(connectedRows.map((a) => a.platform))];

    // One reading per post and platform, in the same shape for both scopes
    const latest = scope === "all"
      ? social.map((r) => ({ impressions: r.views, reach: r.reach, likes: r.likes, comments: r.comments, shares: r.shares, saves: r.saves, engagementRate: socialRate(r) }))
      : posts.flatMap((p) => Object.values(latestByPlatform(p.postMetrics)).filter((m) => !platform || m.platform === platform));
    const sum = (key) => latest.reduce((s, m) => s + (m[key] || 0), 0);
    const rates = latest.map((m) => m.engagementRate).filter((r) => r != null);

    // Accounts: latest reading for each connected platform (old readings from disconnected ones are left out),
    // and the change in followers since the start of the window
    const accountMetrics = Object.fromEntries(Object.entries(latestByPlatform(accountRows)).filter(([p]) => connectedPlatforms.includes(p)));
    const followerChange = {};
    for (const [platform, now] of Object.entries(accountMetrics)) {
      const older = accountRows.filter((r) => r.platform === platform && r.followers != null && r.snapshotDate <= since)[0]
        ?? [...accountRows].reverse().find((r) => r.platform === platform && r.followers != null);
      followerChange[platform] = older && now.followers != null && older.id !== now.id
        ? { change: now.followers - older.followers, since: older.snapshotDate }
        : null;
    }
    const accounts = Object.values(accountMetrics);

    res.json({
      days,
      scope,
      totalPosts: scope === "all" ? social.length : posts.length,
      postsWithStats: scope === "all"
        ? social.filter((r) => [r.views, r.reach, r.likes, r.comments].some((v) => v != null)).length
        : posts.filter((p) => p.postMetrics.length).length,
      outsidePosts: scope === "all" ? social.filter((r) => !r.churchpostPostId).length : null,
      totalImpressions: sum("impressions"), // "views" — Meta replaced impressions with views
      totalReach: sum("reach"),
      totalLikes: sum("likes"),
      totalComments: sum("comments"),
      totalShares: sum("shares"),
      totalSaves: sum("saves"),
      totalVideoViews: sum("videoViews"),
      avgEngagementRate: rates.length ? Math.round((rates.reduce((a, b) => a + b, 0) / rates.length) * 100) / 100 : null,
      totalFollowers: accounts.reduce((s, m) => s + (m.followers || 0), 0),
      accountViews28: accounts.reduce((s, m) => s + (m.impressionsLast30 || 0), 0),
      accountReach28: accounts.reduce((s, m) => s + (m.reachLast30 || 0), 0),
      accountMetrics,
      followerChange,
      connectedPlatforms,
      syncStatuses: Object.fromEntries(syncRows.map((s) => [s.platform, syncStatusView(s)])),
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/analytics/posts
// Per-post metrics for posts published in the window, most recent snapshot
router.get("/posts", async (req, res) => {
  const organizationId = req.org.id;
  const { days = "30", platform, limit = "50", offset = "0" } = req.query;
  const since = new Date();
  since.setDate(since.getDate() - parseInt(days, 10));

  if (scopeOf(req.query) === "all") {
    const rows = await prisma.socialPost.findMany({
      where: { organizationId, publishedAt: { gte: since, lte: new Date() }, ...(platformOf(req.query) ? { platform: platformOf(req.query) } : {}) },
      orderBy: { publishedAt: "desc" },
      take: Math.min(200, parseInt(limit, 10) || 50),
      skip: parseInt(offset, 10) || 0,
    });
    const result = rows.map((r) => ({
      id: r.id,
      title: r.title,
      captions: { [r.platform]: r.text ?? "" },
      platforms: [r.platform],
      publishedAt: r.publishedAt,
      thumbnail: r.thumbnailUrl,
      permalink: r.permalink,
      kind: r.kind,
      fromChurchPost: !!r.churchpostPostId,
      metrics: { [r.platform]: { impressions: r.views, reach: r.reach, likes: r.likes, comments: r.comments, shares: r.shares, saves: r.saves, engagementRate: socialRate(r) } },
    }));
    return res.json({ posts: result, total: result.length });
  }

  const posts = await prisma.post.findMany({
    where: {
      organizationId,
      status: { in: ["PUBLISHED", "PARTIAL"] },
      publishedAt: { gte: since },
      ...(platform && platform !== "all" ? { platforms: { has: platform } } : {}),
    },
    include: {
      postMetrics: { orderBy: { snapshotDate: "desc" }, take: 20 },
      platformResults: true,
      mediaAssets: { take: 1 },
    },
    orderBy: { publishedAt: "desc" },
    take: parseInt(limit, 10),
    skip: parseInt(offset, 10),
  });

  // Collapse metrics: one object per platform (most recent snapshot)
  const result = posts.map((post) => {
    const metricsByPlatform = {};
    for (const m of post.postMetrics) {
      if (!metricsByPlatform[m.platform]) metricsByPlatform[m.platform] = m;
    }
    return {
      id: post.id,
      title: post.title,
      captions: post.captions,
      platforms: post.platforms,
      publishedAt: post.publishedAt,
      thumbnail: post.mediaAssets?.[0]?.url ?? null,
      platformResults: post.platformResults,
      metrics: metricsByPlatform,
    };
  });

  res.json({ posts: result, total: result.length });
});

// GET /api/analytics/posts/:postId
// Full time-series metrics for a single post (all snapshots)
router.get("/posts/:postId", async (req, res) => {
  const organizationId = req.org.id;
  const { postId } = req.params;

  const post = await prisma.post.findFirst({
    where: { id: postId, organizationId },
    include: {
      postMetrics: { orderBy: { snapshotDate: "asc" } },
      platformResults: true,
      mediaAssets: { take: 1 },
    },
  });

  if (!post) return res.status(404).json({ error: "Post not found" });

  res.json({
    id: post.id,
    title: post.title,
    captions: post.captions,
    platforms: post.platforms,
    publishedAt: post.publishedAt,
    thumbnail: post.mediaAssets?.[0]?.url ?? null,
    platformResults: post.platformResults,
    metrics: post.postMetrics,
  });
});

// GET /api/analytics/account
// Account-level follower / impression time-series per platform
router.get("/account", async (req, res) => {
  const organizationId = req.org.id;
  const { days = "90", platform } = req.query;
  const since = new Date();
  since.setDate(since.getDate() - parseInt(days, 10));

  const metrics = await prisma.accountMetrics.findMany({
    where: {
      organizationId,
      snapshotDate: { gte: since },
      ...(platform && platform !== "all" ? { platform } : {}),
    },
    orderBy: { snapshotDate: "asc" },
  });

  res.json({ metrics });
});

// POST /api/analytics/sync
// Start a full refresh in the background; the page polls /overview for each platform's status
router.post("/sync", async (req, res, next) => {
  if (req.org.isDemo) return res.status(403).json({ error: "Analytics sync is disabled in demo mode." });
  try {
    await enqueueOrgAnalyticsSync(req.org.id);
    res.status(202).json({ queued: true });
  } catch (err) {
    next(err);
  }
});

export default router;
