import prisma from "../lib/prisma.js";
import { deleteFromR2, r2KeyFromUrl } from "../lib/r2.js";

// Once a post is live the platforms have their own copy, so ours is only kept briefly
// (long enough to retry a platform that hiccuped).
const PUBLISHED_RETENTION_DAYS = 2;
// Partly failed posts get a little longer, in case someone retries the failed platforms.
const PARTIAL_RETENTION_DAYS = 7;
// Uploads never attached to a post (composer closed without saving or posting).
const ABANDONED_AFTER_DAYS = 2;

const daysAgo = (n) => new Date(Date.now() - n * 24 * 60 * 60 * 1000);

const ASSET_SELECT = { id: true, url: true, originalUrl: true, variants: { select: { url: true } } };

export async function findCleanupCandidates() {
  const [published, abandoned] = await Promise.all([
    prisma.mediaAsset.findMany({
      where: {
        cleanedAt: null,
        OR: [
          { post: { status: "PUBLISHED", publishedAt: { lt: daysAgo(PUBLISHED_RETENTION_DAYS) } } },
          { post: { status: "PARTIAL", publishedAt: { lt: daysAgo(PARTIAL_RETENTION_DAYS) } } },
        ],
      },
      select: ASSET_SELECT,
    }),
    prisma.mediaAsset.findMany({
      where: { cleanedAt: null, postId: null, createdAt: { lt: daysAgo(ABANDONED_AFTER_DAYS) } },
      select: ASSET_SELECT,
    }),
  ]);
  return [...published, ...abandoned];
}

const urlsOf = (asset) => [...new Set([asset.url, asset.originalUrl, ...asset.variants.map((v) => v.url)].filter(Boolean))];

// A file can be shared: editing a post re-creates its media records with the same URLs, and the
// original upload record is left without a post. Never delete a file another live record still uses.
async function urlsStillInUse(urls, cleaningIds) {
  if (!urls.length) return new Set();
  const notCleaning = { id: { notIn: cleaningIds }, cleanedAt: null };
  const [assets, variants] = await Promise.all([
    prisma.mediaAsset.findMany({
      where: { ...notCleaning, OR: [{ url: { in: urls } }, { originalUrl: { in: urls } }] },
      select: { url: true, originalUrl: true },
    }),
    prisma.mediaVariant.findMany({
      where: { url: { in: urls }, asset: notCleaning },
      select: { url: true },
    }),
  ]);
  return new Set([...assets.flatMap((a) => [a.url, a.originalUrl]), ...variants.map((v) => v.url)].filter(Boolean));
}

export async function runMediaCleanup() {
  const assets = await findCleanupCandidates();
  if (assets.length === 0) {
    console.log("[MediaCleanup] Nothing to clean up.");
    return { deleted: 0, failed: 0, kept: 0 };
  }

  const ids = assets.map((a) => a.id);
  const inUse = await urlsStillInUse([...new Set(assets.flatMap(urlsOf))], ids);
  console.log(`[MediaCleanup] Cleaning ${assets.length} asset(s)`);

  let deleted = 0, failed = 0, kept = 0;
  for (const asset of assets) {
    try {
      for (const url of urlsOf(asset)) {
        if (inUse.has(url)) { kept++; continue; }
        const key = r2KeyFromUrl(url);
        if (key) await deleteFromR2(key);
      }
      await prisma.mediaAsset.update({ where: { id: asset.id }, data: { cleanedAt: new Date() } });
      deleted++;
    } catch (err) {
      console.error(`[MediaCleanup] Failed to clean asset ${asset.id}:`, err.message);
      failed++;
    }
  }

  console.log(`[MediaCleanup] Done — ${deleted} cleaned, ${failed} failed, ${kept} shared file(s) kept.`);
  return { deleted, failed, kept };
}

export function startMediaCleanupWorker() {
  console.log("[MediaCleanup] Scheduled — runs daily at 3 AM");

  // Run once at startup (catches any backlog), then daily at 3 AM
  setTimeout(() => runMediaCleanup().catch(console.error), 60_000);

  setInterval(() => {
    const now = new Date();
    if (now.getHours() === 3 && now.getMinutes() < 5) {
      runMediaCleanup().catch(console.error);
    }
  }, 5 * 60 * 1000); // check every 5 minutes
}
