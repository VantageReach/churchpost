// Pulls everything recently published on each connected account into SocialPost, wherever it was made:
// ChurchPost, the Facebook or Instagram app, YouTube Studio, a livestream. Runs with the Analytics sync.
import axios from "axios";
import prisma from "../lib/prisma.js";
import { decrypt } from "../lib/encryption.js";
import { graph, classifyMeta, youtubeToken } from "./analyticsFetcher.js";

export const IMPORT_DAYS = 90;
const MAX_ITEMS = 100; // per platform, newest first

const num = (v) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Math.round(Number(v)));

function insightMap(list) {
  const out = {};
  for (const item of list?.data ?? []) {
    const v = item.total_value?.value ?? item.values?.slice(-1)[0]?.value ?? null;
    out[item.name] = typeof v === "number" ? v : null;
  }
  return out;
}

// Follow Graph paging until we have enough or the posts are older than the window
async function pages(path, params, token, since, dateOf) {
  const items = [];
  let next = null;
  do {
    const data = next ? (await axios.get(next, { timeout: 20000 })).data : await graph(path, params, token);
    for (const it of data?.data ?? []) {
      if (new Date(dateOf(it)) < since) return items;
      items.push(it);
      if (items.length >= MAX_ITEMS) return items;
    }
    next = data?.paging?.next ?? null;
  } while (next);
  return items;
}

// Ask for stats in the same request; if Meta refuses that, fetch the list without them
async function withFallback(path, fields, statsFields, token, since, dateOf) {
  try {
    return { items: await pages(path, { fields: `${fields},${statsFields}`, limit: 50, since: Math.floor(since / 1000) }, token, since, dateOf), withStats: true };
  } catch (err) {
    if (classifyMeta(err) === "reconnect") throw err;
    return { items: await pages(path, { fields, limit: 50, since: Math.floor(since / 1000) }, token, since, dateOf), withStats: false };
  }
}

// ── Facebook ─────────────────────────────────────────────────────────────────

async function facebookItems(account, since) {
  const token = decrypt(account.accessToken);
  const { items } = await withFallback(
    `${account.accountId}/posts`,
    "id,message,story,created_time,permalink_url,full_picture,status_type,attachments{media_type,type,target{id}},reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0),shares",
    "insights.metric(post_media_view,post_total_media_view_unique)",
    token, since, (p) => p.created_time,
  );
  return items.map((p) => {
    const att = p.attachments?.data?.[0];
    const isVideo = att?.media_type === "video" || /video/.test(p.status_type ?? "");
    const isReel = /reel/i.test(att?.type ?? "") || /reel/i.test(p.status_type ?? "");
    const ins = insightMap(p.insights);
    return {
      externalId: p.id,
      altIds: att?.target?.id ? [att.target.id] : [],
      kind: isReel ? "reel" : isVideo ? "video" : p.full_picture ? "photo" : "post",
      text: p.message ?? p.story ?? null,
      thumbnailUrl: p.full_picture ?? null,
      permalink: p.permalink_url ?? null,
      publishedAt: new Date(p.created_time),
      views: num(ins.post_media_view),
      reach: num(ins.post_total_media_view_unique),
      likes: num(p.reactions?.summary?.total_count),
      comments: num(p.comments?.summary?.total_count),
      shares: num(p.shares?.count ?? 0),
      saves: null,
    };
  });
}

// ── Instagram ────────────────────────────────────────────────────────────────

async function instagramItems(account, since) {
  const token = decrypt(account.accessToken);
  const fields = "id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count";
  const { items } = await withFallback(`${account.accountId}/media`, fields, "insights.metric(views,reach,saved,shares)", token, since, (m) => m.timestamp)
    // Some media types refuse some metrics as a batch: drop to the always-available ones
    .catch(async (err) => {
      if (classifyMeta(err) === "reconnect") throw err;
      return { items: await pages(`${account.accountId}/media`, { fields, limit: 50 }, token, since, (m) => m.timestamp) };
    });
  return items.map((m) => {
    const ins = insightMap(m.insights);
    const kind = m.media_product_type === "REELS" ? "reel"
      : m.media_type === "CAROUSEL_ALBUM" ? "carousel"
      : m.media_type === "VIDEO" ? "video" : "photo";
    return {
      externalId: m.id,
      altIds: [],
      kind,
      text: m.caption ?? null,
      thumbnailUrl: m.thumbnail_url ?? m.media_url ?? null,
      permalink: m.permalink ?? null,
      publishedAt: new Date(m.timestamp),
      views: num(ins.views),
      reach: num(ins.reach),
      likes: num(m.like_count),
      comments: num(m.comments_count),
      shares: num(ins.shares),
      saves: num(ins.saved),
    };
  });
}

// ── YouTube ──────────────────────────────────────────────────────────────────

async function youtubeItems(account, since) {
  const token = await youtubeToken(account);
  const yt = (path, params) =>
    axios.get(`https://www.googleapis.com/youtube/v3/${path}`, { headers: { Authorization: `Bearer ${token}` }, params, timeout: 20000 }).then((r) => r.data);

  const ch = await yt("channels", { part: "contentDetails", id: account.accountId });
  const uploads = ch?.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
  if (!uploads) return [];

  // The uploads playlist lists videos, past livestreams and scheduled streams, newest first
  const ids = [];
  let pageToken;
  do {
    const pl = await yt("playlistItems", { part: "contentDetails", playlistId: uploads, maxResults: 50, pageToken });
    for (const it of pl.items ?? []) ids.push(it.contentDetails.videoId);
    pageToken = pl.nextPageToken;
    const oldest = pl.items?.slice(-1)[0]?.contentDetails?.videoPublishedAt;
    if (oldest && new Date(oldest) < since) break;
  } while (pageToken && ids.length < MAX_ITEMS);

  const out = [];
  for (let i = 0; i < ids.length; i += 50) {
    const v = await yt("videos", { part: "snippet,statistics,liveStreamingDetails,status", id: ids.slice(i, i + 50).join(",") });
    for (const it of v.items ?? []) {
      const live = it.snippet?.liveBroadcastContent; // live | upcoming | none
      const stream = it.liveStreamingDetails;
      const when = stream?.actualStartTime ?? stream?.scheduledStartTime ?? it.snippet?.publishedAt;
      if (live !== "upcoming" && new Date(when) < since) continue;
      const th = it.snippet?.thumbnails ?? {};
      out.push({
        externalId: it.id,
        altIds: [],
        kind: live === "upcoming" ? "upcoming" : stream ? "live" : "video",
        title: it.snippet?.title ?? null,
        text: it.snippet?.description ?? null,
        thumbnailUrl: (th.medium ?? th.high ?? th.default)?.url ?? null,
        permalink: `https://www.youtube.com/watch?v=${it.id}`,
        publishedAt: new Date(when),
        liveStatus: live === "live" ? "live" : live === "upcoming" ? "upcoming" : stream ? "ended" : null,
        privacy: it.status?.privacyStatus ?? null,
        views: num(it.statistics?.viewCount),
        reach: null,
        likes: num(it.statistics?.likeCount),
        comments: num(it.statistics?.commentCount),
        shares: null,
        saves: null,
      });
    }
  }
  return out;
}

// ── Saving ───────────────────────────────────────────────────────────────────

const FETCHERS = { facebook: facebookItems, instagram: instagramItems, youtube: youtubeItems };

// Import one account. Returns how many posts were saved; throws if the platform couldn't be read.
export async function importSocialPosts(account) {
  const fetch = FETCHERS[account.platform];
  if (!fetch) return 0;
  const since = new Date(Date.now() - IMPORT_DAYS * 86400000);
  const items = await fetch(account, since);

  // Link the ones ChurchPost published, so they aren't shown as made elsewhere
  const results = await prisma.platformResult.findMany({
    where: { platform: account.platform, externalId: { not: null }, post: { organizationId: account.organizationId } },
    select: { postId: true, externalId: true },
  });
  const byExternal = new Map(results.map((r) => [r.externalId, r.postId]));

  const now = new Date();
  for (const it of items) {
    const churchpostPostId = [it.externalId, ...it.altIds].map((id) => byExternal.get(id)).find(Boolean) ?? null;
    const data = {
      kind: it.kind, title: it.title ?? null, text: it.text, thumbnailUrl: it.thumbnailUrl, permalink: it.permalink,
      publishedAt: it.publishedAt, liveStatus: it.liveStatus ?? null, privacy: it.privacy ?? null, churchpostPostId,
      views: it.views, reach: it.reach, likes: it.likes, comments: it.comments, shares: it.shares, saves: it.saves,
      fetchedAt: now,
    };
    await prisma.socialPost.upsert({
      where: { organizationId_platform_externalId: { organizationId: account.organizationId, platform: account.platform, externalId: it.externalId } },
      update: data,
      create: { organizationId: account.organizationId, platform: account.platform, externalId: it.externalId, ...data },
    });
  }

  // Posts deleted on the platform disappear here too (only within the window we just read in full)
  if (items.length < MAX_ITEMS) {
    await prisma.socialPost.deleteMany({
      where: {
        organizationId: account.organizationId, platform: account.platform,
        publishedAt: { gte: since }, fetchedAt: { lt: now },
      },
    });
  }
  // Anything older than the window is dropped
  await prisma.socialPost.deleteMany({
    where: { organizationId: account.organizationId, platform: account.platform, publishedAt: { lt: new Date(since.getTime() - 30 * 86400000) } },
  });
  return items.length;
}
