import { createAnalyticsWorker, analyticsQueue } from "../lib/redis.js";
import prisma from "../lib/prisma.js";
import { syncPostMetrics, syncOrgAnalytics, markOrgSyncing } from "../services/analyticsFetcher.js";

const worker = createAnalyticsWorker(async (job) => {
  const { type, organizationId, postId } = job.data;
  if (type === "sync-post") await syncPostMetrics(postId);
  else if (type === "sync-org") await syncOrgAnalytics(organizationId);
});

worker.on("failed", (job, err) => {
  console.error(`[analyticsWorker] job ${job?.id} failed:`, err.message);
});

export function startAnalyticsWorker() {
  console.log("[analyticsWorker] started");
  return worker;
}

// Full org refresh in the background. While one is queued or running, another request joins it.
export async function enqueueOrgAnalyticsSync(organizationId) {
  await markOrgSyncing(organizationId);
  try {
    await analyticsQueue.add("sync-org", { type: "sync-org", organizationId }, {
      jobId: `sync-org-${organizationId}`,
      removeOnComplete: true, // finished jobs must not block the next sync with the same ID
      removeOnFail: true,
      attempts: 2,
      backoff: { type: "exponential", delay: 30000 },
    });
  } catch (err) {
    // Queue unavailable: run it here instead of leaving the page stuck on "syncing"
    console.warn("[analytics] queue unavailable, syncing inline:", err.message);
    syncOrgAnalytics(organizationId).catch((e) => console.error("[analytics] inline sync failed:", e.message));
  }
}

// A sync stuck on "syncing" this long died with the server (e.g. a deploy)
export const STALLED_MS = 20 * 60 * 1000;
const AUTO_SYNC_AFTER_MS = 3 * 60 * 60 * 1000;

// Opening Analytics or Posts refreshes numbers older than 3 hours, so nobody has to click Sync now
export async function syncIfStale(org) {
  if (org.isDemo) return false;
  try {
    const rows = await prisma.analyticsSync.findMany({ where: { organizationId: org.id }, select: { lastSyncedAt: true, updatedAt: true, status: true } });
    const busy = rows.some((s) => s.status === "syncing" && Date.now() - new Date(s.updatedAt).getTime() < STALLED_MS);
    const last = Math.max(0, ...rows.map((s) => new Date(s.lastSyncedAt ?? s.updatedAt ?? 0).getTime()));
    if (busy || Date.now() - last <= AUTO_SYNC_AFTER_MS) return busy;
    if (!(await prisma.platformAccount.count({ where: { organizationId: org.id } }))) return false;
    await enqueueOrgAnalyticsSync(org.id);
    return true;
  } catch (e) {
    console.error("[analytics] auto-sync failed:", e.message);
    return false;
  }
}

// A post's numbers keep growing after it goes out: check at 1 hour, 1 day and 7 days
const POST_CHECKS = [["1h", 60 * 60 * 1000], ["1d", 24 * 60 * 60 * 1000], ["7d", 7 * 24 * 60 * 60 * 1000]];
export async function enqueuePostMetricsSync(postId) {
  for (const [label, delay] of POST_CHECKS) {
    await analyticsQueue.add("sync-post", { type: "sync-post", postId }, {
      jobId: `sync-post-${postId}-${label}`,
      delay,
      removeOnComplete: true,
      removeOnFail: true,
      attempts: 3,
      backoff: { type: "exponential", delay: 60000 },
    });
  }
}

// Once a day, refresh every church with connected accounts (followers over time need a daily reading)
const SWEEP_EVERY_MS = 60 * 60 * 1000;
const STALE_AFTER_MS = 20 * 60 * 60 * 1000;
export function startAnalyticsScheduler() {
  async function sweep() {
    try {
      const orgs = await prisma.organization.findMany({
        where: { isDemo: false, platformAccounts: { some: {} } },
        select: { id: true, analyticsSync: { select: { lastSyncedAt: true, updatedAt: true, status: true } } },
      });
      for (const org of orgs) {
        const last = Math.max(0, ...org.analyticsSync.map((s) => Math.max(s.lastSyncedAt?.getTime() ?? 0, s.status === "syncing" ? 0 : s.updatedAt?.getTime() ?? 0)));
        if (Date.now() - last > STALE_AFTER_MS) await enqueueOrgAnalyticsSync(org.id);
      }
    } catch (err) {
      console.error("[analytics] daily sweep failed:", err.message);
    }
  }
  setTimeout(sweep, 2 * 60 * 1000); // let the server settle after a deploy
  return setInterval(sweep, SWEEP_EVERY_MS);
}
