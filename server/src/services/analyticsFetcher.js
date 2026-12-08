import axios from "axios";
import prisma from "../lib/prisma.js";
import { decrypt, encrypt } from "../lib/encryption.js";
import { importSocialPosts } from "./socialImport.js";

// Stats for Facebook, Instagram and YouTube.
//
// Meta retired "impressions" (Instagram April 2025, Facebook November 2025) in favour of
// "views", and asking for a retired metric makes Meta reject the whole request. So we only
// ask for current metrics, and fall back to asking one metric at a time if a request is
// refused, so one unsupported metric can never blank out the rest.

const FB = "https://graph.facebook.com/v21.0";
const POST_WINDOW_DAYS = 45; // posts published this recently are refreshed on every sync
const PLATFORM_LABEL = { facebook: "Facebook", instagram: "Instagram", youtube: "YouTube", tiktok: "TikTok" };

// ── Errors ───────────────────────────────────────────────────────────────────

// Thrown when a platform's connection no longer works (password change, revoked access)
class ReconnectNeeded extends Error {}

function metaError(err) {
  const e = err?.response?.data?.error ?? {};
  return { code: e.code, subcode: e.error_subcode, type: e.type, message: e.message || err.message };
}

// "reconnect": the token is dead · "permission": the app wasn't granted this · "other": anything else
function classifyMeta(err) {
  const { code } = metaError(err);
  if (code === 190 || code === 102 || code === 463 || code === 467) return "reconnect";
  if (code === 10 || (code >= 200 && code <= 299)) return "permission";
  return "other";
}

// Collects what went wrong for one platform during a sync, for an honest status message
class Problems {
  constructor() { this.permission = false; this.permissionDetail = null; this.refused = new Set(); this.other = []; }
  note(err, where) {
    const kind = classifyMeta(err);
    if (kind === "reconnect") throw new ReconnectNeeded(metaError(err).message);
    if (kind === "permission") {
      this.permission = true;
      this.refused.add(where);
      this.permissionDetail ??= metaError(err).message;
    }
    else this.other.push(`${where}: ${metaError(err).message}`);
  }
}

// ── Meta helpers ─────────────────────────────────────────────────────────────

async function graph(path, params, token) {
  const { data } = await axios.get(`${FB}/${path}`, { params: { ...params, access_token: token }, timeout: 20000 });
  return data;
}

function insightValue(item) {
  if (!item) return null;
  const v = item.total_value?.value ?? item.values?.slice(-1)[0]?.value ?? item.value ?? null;
  if (typeof v === "number") return v;
  if (v && typeof v === "object") return Object.values(v).reduce((s, n) => s + (Number(n) || 0), 0);
  return null;
}

// Insight metrics: all at once, or one at a time if Meta refuses the batch
async function insights(id, edge, metrics, token, extra, problems, where) {
  const out = {};
  try {
    const d = await graph(`${id}/${edge}`, { metric: metrics.join(","), ...extra }, token);
    for (const item of d?.data ?? []) out[item.name] = insightValue(item);
    return out;
  } catch (err) {
    if (classifyMeta(err) !== "other") { problems.note(err, where); return out; }
  }
  for (const m of metrics) {
    try {
      const d = await graph(`${id}/${edge}`, { metric: m, ...extra }, token);
      out[m] = insightValue(d?.data?.[0]);
    } catch (err) {
      // An unsupported metric for this kind of post isn't a problem worth reporting
      if (classifyMeta(err) !== "other") problems.note(err, where);
    }
  }
  return out;
}

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : null);

function engagementRate({ likes, comments, shares, saves }, base) {
  const total = (likes || 0) + (comments || 0) + (shares || 0) + (saves || 0);
  return base && base > 0 ? Math.round((total / base) * 10000) / 100 : null;
}

// ── Facebook ─────────────────────────────────────────────────────────────────

async function facebookPost(externalId, token, problems) {
  let likes = null, comments = null, shares = null;
  // Feed posts are stored as PAGEID_POSTID; videos and reels by their bare video ID, which has different fields
  const isVideo = !String(externalId).includes("_");

  // Each count is read on its own, so one refused permission doesn't hide the others,
  // and the notice can name exactly which one Meta refused
  async function count(field, label, pick) {
    try {
      return pick(await graph(externalId, { fields: field }, token));
    } catch (err) {
      const kind = classifyMeta(err);
      if (kind !== "other") problems.note(err, `Facebook post ${label}`);
      return kind === "other" ? undefined : null; // undefined: the post itself may be gone
    }
  }
  const likeField = isVideo ? "likes.summary(true).limit(0)" : "reactions.summary(total_count).limit(0)";
  likes = await count(likeField, "reactions", (d) => (isVideo ? d.likes : d.reactions)?.summary?.total_count ?? null);
  comments = await count("comments.summary(total_count).limit(0)", "comments", (d) => d.comments?.summary?.total_count ?? null);
  if (!isVideo) shares = await count("shares", "shares", (d) => d.shares?.count ?? 0);
  // Deleted posts and expired stories have no stats at all
  if (likes === undefined && comments === undefined && (isVideo || shares === undefined)) return null;
  likes ??= null; comments ??= null; shares ??= null;

  let views = null, reach = null, clicks = null, videoViews = null;
  if (isVideo) {
    const ins = await insights(externalId, "video_insights", ["total_video_views", "total_video_views_unique"], token, {}, problems, "Facebook video views");
    videoViews = num(ins.total_video_views);
    views = videoViews;
    reach = num(ins.total_video_views_unique);
  } else {
    const ins = await insights(externalId, "insights", ["post_media_view", "post_total_media_view_unique", "post_clicks"], token, {}, problems, "Facebook post views");
    views = num(ins.post_media_view);
    reach = num(ins.post_total_media_view_unique);
    clicks = num(ins.post_clicks);
  }

  const m = { likes, comments, shares, saves: null };
  return {
    impressions: views, reach, ...m, clicks, videoViews, videoWatchTime: null,
    engagementRate: engagementRate(m, reach || views),
  };
}

async function facebookAccount(pageId, token, problems) {
  let followers = null;
  try {
    const d = await graph(pageId, { fields: "followers_count,fan_count" }, token);
    followers = d.followers_count ?? d.fan_count ?? null;
  } catch (err) {
    problems.note(err, "Facebook page");
  }
  const ins = await insights(pageId, "insights", ["page_media_view", "page_total_media_view_unique"], token, { period: "days_28" }, problems, "Facebook page");
  return {
    followers, following: null, totalPosts: null,
    impressionsLast30: num(ins.page_media_view), // views over the last 28 days
    reachLast30: num(ins.page_total_media_view_unique),
  };
}

// ── Instagram ────────────────────────────────────────────────────────────────

async function instagramPost(mediaId, token, problems) {
  let likes = null, comments = null, kind = null;
  try {
    const d = await graph(mediaId, { fields: "like_count,comments_count,media_product_type,media_type" }, token);
    likes = d.like_count ?? null;
    comments = d.comments_count ?? null;
    kind = d.media_product_type;
  } catch (err) {
    if (classifyMeta(err) !== "other") problems.note(err, "Instagram post");
    return null;
  }
  const metrics = kind === "STORY" ? ["views", "reach", "shares"] : ["views", "reach", "saved", "shares"];
  const ins = await insights(mediaId, "insights", metrics, token, {}, problems, "Instagram post");
  const reach = num(ins.reach);
  const m = { likes, comments, shares: num(ins.shares), saves: num(ins.saved) };
  return {
    impressions: num(ins.views), reach, ...m, clicks: null,
    videoViews: kind === "REELS" || kind === "VIDEO" ? num(ins.views) : null, videoWatchTime: null,
    engagementRate: engagementRate(m, reach || num(ins.views)),
  };
}

async function instagramAccount(igUserId, token, problems) {
  let followers = null, following = null, totalPosts = null;
  try {
    const d = await graph(igUserId, { fields: "followers_count,follows_count,media_count" }, token);
    followers = d.followers_count ?? null;
    following = d.follows_count ?? null;
    totalPosts = d.media_count ?? null;
  } catch (err) {
    problems.note(err, "Instagram account");
  }
  const until = Math.floor(Date.now() / 1000);
  const since = until - 28 * 86400;
  const ins = await insights(igUserId, "insights", ["views", "reach"], token,
    { period: "day", metric_type: "total_value", since, until }, problems, "Instagram account");
  return { followers, following, totalPosts, impressionsLast30: num(ins.views), reachLast30: num(ins.reach) };
}

// ── YouTube ──────────────────────────────────────────────────────────────────

async function youtubeToken(account) {
  const expiresAt = account.expiresAt ? new Date(account.expiresAt).getTime() : 0;
  if (expiresAt > Date.now() + 5 * 60 * 1000) return decrypt(account.accessToken);
  const refreshToken = account.refreshToken ? decrypt(account.refreshToken) : null;
  if (!refreshToken) throw new ReconnectNeeded("No YouTube refresh token");
  try {
    const { data } = await axios.post("https://oauth2.googleapis.com/token", {
      client_id: process.env.GOOGLE_CLIENT_ID,
      client_secret: process.env.GOOGLE_CLIENT_SECRET,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    });
    await prisma.platformAccount.update({
      where: { id: account.id },
      data: { accessToken: encrypt(data.access_token), expiresAt: new Date(Date.now() + data.expires_in * 1000) },
    });
    return data.access_token;
  } catch (err) {
    if (err?.response?.data?.error === "invalid_grant") throw new ReconnectNeeded("YouTube access was revoked");
    throw err;
  }
}

async function youtubeVideos(videoIds, token) {
  const out = {};
  for (let i = 0; i < videoIds.length; i += 50) {
    const { data } = await axios.get("https://www.googleapis.com/youtube/v3/videos", {
      headers: { Authorization: `Bearer ${token}` },
      params: { part: "statistics", id: videoIds.slice(i, i + 50).join(",") },
      timeout: 20000,
    });
    for (const v of data.items ?? []) {
      const s = v.statistics ?? {};
      const views = num(Number(s.viewCount)), likes = num(Number(s.likeCount)), comments = num(Number(s.commentCount));
      const m = { likes, comments, shares: null, saves: null };
      out[v.id] = {
        impressions: views, reach: null, ...m, clicks: null, videoViews: views, videoWatchTime: null,
        engagementRate: engagementRate(m, views),
      };
    }
  }
  return out;
}

async function youtubeAccount(channelId, token, problems) {
  const { data } = await axios.get("https://www.googleapis.com/youtube/v3/channels", {
    headers: { Authorization: `Bearer ${token}` },
    params: { part: "statistics", id: channelId },
    timeout: 20000,
  });
  const s = data?.items?.[0]?.statistics;
  let views28 = null;
  try {
    const end = new Date(), start = new Date(Date.now() - 28 * 86400000);
    const { data: r } = await axios.get("https://youtubeanalytics.googleapis.com/v2/reports", {
      headers: { Authorization: `Bearer ${token}` },
      params: { ids: "channel==MINE", startDate: start.toISOString().slice(0, 10), endDate: end.toISOString().slice(0, 10), metrics: "views" },
      timeout: 20000,
    });
    views28 = num(r?.rows?.[0]?.[0]);
  } catch (err) {
    // Optional: channel totals still count. Say why the 28-day views are missing.
    const e = err?.response?.data?.error;
    const reason = e?.errors?.[0]?.reason || e?.status || "";
    if (/accessNotConfigured|SERVICE_DISABLED/i.test(reason) || /has not been used|is disabled/i.test(e?.message || "")) {
      problems.other.push("YouTube views need the YouTube Analytics API turned on in Google Cloud.");
    } else if (err?.response?.status === 403 || err?.response?.status === 401) {
      problems.permission = true;
    } else {
      problems.other.push(`YouTube views: ${e?.message || err.message}`);
    }
  }
  return {
    followers: s && !s.hiddenSubscriberCount ? num(Number(s.subscriberCount)) : null,
    following: null,
    totalPosts: s ? num(Number(s.videoCount)) : null,
    impressionsLast30: views28,
    reachLast30: null,
  };
}

// ── Saving ───────────────────────────────────────────────────────────────────

function today() {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  return d;
}

async function savePostMetrics(postId, platform, metrics) {
  const snapshotDate = today();
  await prisma.postMetrics.upsert({
    where: { postId_platform_snapshotDate: { postId, platform, snapshotDate } },
    update: { ...metrics, fetchedAt: new Date() },
    create: { postId, platform, snapshotDate, ...metrics },
  });
}

async function saveAccountMetrics(organizationId, platform, metrics) {
  const snapshotDate = today();
  await prisma.accountMetrics.upsert({
    where: { organizationId_platform_snapshotDate: { organizationId, platform, snapshotDate } },
    update: { ...metrics, fetchedAt: new Date() },
    create: { organizationId, platform, snapshotDate, ...metrics },
  });
}

async function setStatus(organizationId, platform, status, errorMessage = null) {
  await prisma.analyticsSync.upsert({
    where: { organizationId_platform: { organizationId, platform } },
    update: { status, errorMessage, ...(status === "success" || status === "partial" ? { lastSyncedAt: new Date() } : {}) },
    create: { organizationId, platform, status, errorMessage, ...(status === "success" || status === "partial" ? { lastSyncedAt: new Date() } : {}) },
  });
}

// ── One platform ─────────────────────────────────────────────────────────────

// Fetches account stats (optional) and stats for the given posts on one platform
async function syncPlatform(account, posts, { withAccount = true } = {}) {
  const problems = new Problems();
  const platform = account.platform;
  const results = posts
    .map((p) => ({ postId: p.id, result: p.platformResults.find((r) => r.platform === platform) }))
    .filter(({ result }) => result && result.status === "published" && result.externalId);
  let saved = 0;

  if (platform === "facebook" || platform === "instagram") {
    const token = decrypt(account.accessToken);
    if (withAccount) {
      const m = platform === "facebook"
        ? await facebookAccount(account.accountId, token, problems)
        : await instagramAccount(account.accountId, token, problems);
      if (m.followers != null || m.impressionsLast30 != null) await saveAccountMetrics(account.organizationId, platform, m);
    }
    for (const { postId, result } of results) {
      const m = platform === "facebook"
        ? await facebookPost(result.externalId, token, problems)
        : await instagramPost(result.externalId, token, problems);
      if (m) { await savePostMetrics(postId, platform, m); saved++; }
    }
    if (platform === "facebook" && problems.refused.size) problems.diagnosis = await diagnoseFacebook(account, results);
  } else if (platform === "youtube") {
    const token = await youtubeToken(account);
    if (withAccount) await saveAccountMetrics(account.organizationId, platform, await youtubeAccount(account.accountId, token, problems));
    const stats = await youtubeVideos(results.map((r) => r.result.externalId), token);
    for (const { postId, result } of results) {
      if (stats[result.externalId]) { await savePostMetrics(postId, platform, stats[result.externalId]); saved++; }
    }
  }
  return { problems, saved, posts: results.length };
}

// When Meta refuses something, find out why: which permissions the connection really has,
// and whether the posts belong to the Page ChurchPost is connected to
async function diagnoseFacebook(account, results) {
  const notes = [];
  const otherPage = results.find(({ result }) => String(result.externalId).includes("_") && !String(result.externalId).startsWith(`${account.accountId}_`));
  if (otherPage) {
    notes.push(`ChurchPost is connected to the Page "${account.accountName}" (${account.accountId}), but some posts were published to Page ${String(otherPage.result.externalId).split("_")[0]}.`);
  }
  try {
    const userToken = account.refreshToken ? decrypt(account.refreshToken) : null;
    if (userToken) {
      const d = await graph("me/permissions", {}, userToken);
      const status = Object.fromEntries((d?.data ?? []).map((x) => [x.permission, x.status]));
      const missing = ["pages_read_engagement", "pages_read_user_content", "read_insights"].filter((p) => status[p] !== "granted");
      notes.push(missing.length
        ? `The Facebook connection is missing: ${missing.map((p) => `${p} (${status[p] ?? "not asked for"})`).join(", ")}.`
        : "The Facebook connection has pages_read_engagement, pages_read_user_content and read_insights.");
    }
  } catch (err) {
    notes.push(`Couldn't check the connection's permissions: ${metaError(err).message}`);
  }
  console.warn(`[analytics] facebook diagnosis for org ${account.organizationId}:`, notes);
  return notes.join(" ");
}

function reconnectMessage(platform) {
  const which = platform === "youtube" ? "YouTube" : "Facebook & Instagram";
  return `${PLATFORM_LABEL[platform]} is disconnected (for example after a password change). Reconnect ${which} in Settings → Integrations.`;
}

// ── Public ───────────────────────────────────────────────────────────────────

// Refresh one post's stats (scheduled 1 hour, 1 day and 7 days after it publishes)
export async function syncPostMetrics(postId) {
  const post = await prisma.post.findUnique({
    where: { id: postId },
    include: { platformResults: true, organization: { include: { platformAccounts: true } } },
  });
  if (!post) return;
  for (const account of post.organization.platformAccounts) {
    try {
      await syncPlatform(account, [post], { withAccount: false });
    } catch (err) {
      console.warn(`[analytics] post ${postId} ${account.platform}:`, err.message);
    }
  }
}

// Mark an org's platforms as syncing (so the page shows progress right away)
export async function markOrgSyncing(organizationId) {
  const accounts = await prisma.platformAccount.findMany({ where: { organizationId }, select: { platform: true } });
  for (const { platform } of accounts) await setStatus(organizationId, platform, "syncing");
}

// Full refresh: account stats for every connected platform + stats for recent posts
export async function syncOrgAnalytics(organizationId) {
  const accounts = await prisma.platformAccount.findMany({ where: { organizationId } });
  const connected = accounts.map((a) => a.platform);
  await prisma.analyticsSync.deleteMany({ where: { organizationId, platform: { notIn: connected } } });

  const since = new Date(Date.now() - POST_WINDOW_DAYS * 86400000);
  const posts = await prisma.post.findMany({
    where: { organizationId, status: { in: ["PUBLISHED", "PARTIAL"] }, publishedAt: { gte: since } },
    include: { platformResults: true },
  });

  const summary = {};
  for (const account of accounts) {
    const platform = account.platform;
    if (platform === "tiktok") {
      await setStatus(organizationId, platform, "unsupported", "TikTok stats aren't available in ChurchPost yet.");
      summary[platform] = { status: "unsupported" };
      continue;
    }
    await setStatus(organizationId, platform, "syncing");
    try {
      const { problems, saved, posts: n } = await syncPlatform(account, posts);
      // Also pull in everything else published on this account (posts made outside ChurchPost, livestreams)
      try {
        await importSocialPosts(account);
      } catch (err) {
        if (err instanceof ReconnectNeeded) throw err;
        problems.other.push(`Couldn't load recent ${PLATFORM_LABEL[platform]} posts: ${metaError(err).message}`);
      }
      let status = "success", message = null;
      if (problems.permission) {
        status = "partial";
        message = platform === "youtube"
          ? "YouTube's 28-day views need permission. Reconnect YouTube in Settings → Integrations and allow access to analytics."
          : `Some ${PLATFORM_LABEL[platform]} stats need permission. Reconnect Facebook & Instagram in Settings → Integrations and allow access to insights.`
            + (problems.refused.size ? ` Refused: ${[...problems.refused].join(", ")}.` : "")
            + (problems.permissionDetail ? ` (Meta said: ${problems.permissionDetail})` : "")
            + (problems.diagnosis ? ` Check: ${problems.diagnosis}` : "");
        console.warn(`[analytics] ${platform} permission problem for org ${organizationId}:`, [...problems.refused], problems.permissionDetail);
      } else if (problems.other.length) {
        status = "partial";
        message = `Some ${PLATFORM_LABEL[platform]} stats couldn't be read: ${problems.other[0]}`;
        console.warn(`[analytics] ${platform} problems for org ${organizationId}:`, problems.other.slice(0, 5));
      }
      await setStatus(organizationId, platform, status, message);
      summary[platform] = { status, saved, posts: n };
    } catch (err) {
      const reconnect = err instanceof ReconnectNeeded;
      const message = reconnect ? reconnectMessage(platform) : `Couldn't read ${PLATFORM_LABEL[platform]} stats: ${metaError(err).message}`;
      console.error(`[analytics] ${platform} sync failed for org ${organizationId}:`, err?.response?.data || err.message);
      await setStatus(organizationId, platform, reconnect ? "reconnect" : "error", message);
      summary[platform] = { status: reconnect ? "reconnect" : "error", error: message };
    }
  }
  return summary;
}

// Shared with the post importer
export { graph, classifyMeta, metaError, youtubeToken };
