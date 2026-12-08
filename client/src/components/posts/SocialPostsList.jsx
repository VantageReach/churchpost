import { useState } from "react";
import { Link } from "react-router-dom";
import {
  Eye, Users, Heart, MessageCircle, Share2, Bookmark, ExternalLink, RefreshCw, Image, Radio, CalendarClock, Loader2, Plug,
} from "lucide-react";
import PlatformBadge from "../shared/PlatformBadge.jsx";
import { useSocialPosts, useRefreshSocialPosts } from "../../hooks/useSocialPosts.js";
import { cn } from "../../lib/utils.js";

const PLATFORM_NAMES = { facebook: "Facebook", instagram: "Instagram", youtube: "YouTube" };
const KIND_LABEL = { photo: "Photo", video: "Video", reel: "Reel", carousel: "Carousel", live: "Livestream", upcoming: "Upcoming stream", post: "Post" };
const PAGE = 50;

function fmt(n) {
  if (n == null) return null;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${Math.round(n / 1_000)}K`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

function when(date) {
  return new Date(date).toLocaleString("en-US", { month: "short", day: "numeric", year: new Date(date).getFullYear() !== new Date().getFullYear() ? "numeric" : undefined, hour: "numeric", minute: "2-digit" });
}

function ago(date) {
  const min = Math.round((Date.now() - new Date(date).getTime()) / 60000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  return h < 24 ? `${h} hour${h === 1 ? "" : "s"} ago` : when(date);
}

function Chip({ label, active, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn("px-3 py-1.5 rounded-lg text-[12px] font-medium transition-all",
        active ? "text-white shadow-sm" : "text-gray-500 bg-white border border-gray-200 hover:border-gray-300")}
      style={active ? { background: "var(--brand-primary)" } : {}}
    >
      {label}
    </button>
  );
}

function KindBadge({ post }) {
  if (post.liveStatus === "live") {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-red-600 text-white">
        <span className="h-1.5 w-1.5 rounded-full bg-white animate-pulse" /> LIVE NOW
      </span>
    );
  }
  if (post.liveStatus === "upcoming") {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-700">
        <CalendarClock className="h-3 w-3" /> Upcoming stream
      </span>
    );
  }
  const label = KIND_LABEL[post.kind] ?? "Post";
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-gray-100 text-gray-600">
      {post.kind === "live" && <Radio className="h-3 w-3" />}
      {label}
    </span>
  );
}

function SocialPostRow({ post }) {
  const isYouTube = post.platform === "youtube";
  const stats = [
    { icon: Eye, value: post.views, label: "Views" },
    { icon: Users, value: post.reach, label: "Reach" },
    { icon: Heart, value: post.likes, label: post.platform === "facebook" ? "Reactions" : "Likes" },
    { icon: MessageCircle, value: post.comments, label: "Comments" },
    { icon: Share2, value: post.shares, label: "Shares" },
    { icon: Bookmark, value: post.saves, label: "Saves" },
  ].filter((s) => s.value != null);

  return (
    <div className="flex items-start gap-3 lg:gap-4 px-3 lg:px-5 py-3 lg:py-4 border-b border-gray-100 hover:bg-gray-50/60 transition-colors">
      <div className={cn("flex-shrink-0 rounded-xl bg-gray-100 border border-gray-200 overflow-hidden flex items-center justify-center",
        isYouTube ? "h-12 w-[84px] lg:h-14 lg:w-[100px]" : "h-12 w-12 lg:h-14 lg:w-14")}>
        {post.thumbnailUrl
          ? <img src={post.thumbnailUrl} alt="" referrerPolicy="no-referrer" loading="lazy" className="h-full w-full object-cover" />
          : <Image className="h-5 w-5 text-gray-300" />}
      </div>

      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5 flex-wrap mb-1">
          <PlatformBadge platform={post.platform} size="sm" />
          <KindBadge post={post} />
          {post.churchpostPostId && (
            <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-700">From ChurchPost</span>
          )}
          {post.privacy && post.privacy !== "public" && (
            <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-gray-100 text-gray-500 capitalize">{post.privacy}</span>
          )}
          <span className="text-[11px] text-gray-400">
            {post.liveStatus === "upcoming" ? `Starts ${when(post.publishedAt)}` : when(post.publishedAt)}
          </span>
        </div>
        {post.title && <p className="text-[13px] font-semibold text-gray-800 truncate">{post.title}</p>}
        {post.text && <p className="text-[13px] text-gray-500 leading-snug line-clamp-2 whitespace-pre-line">{post.text}</p>}
        {!post.title && !post.text && <p className="text-[13px] text-gray-300 italic">No caption</p>}

        {stats.length > 0 && (
          <div className="flex items-center gap-3 mt-2 flex-wrap">
            {stats.map(({ icon: Icon, value, label }) => (
              <span key={label} className="flex items-center gap-1 text-[11px] text-gray-500" title={label}>
                <Icon className="h-3 w-3 text-gray-300" />
                <span className="font-medium">{fmt(value)}</span>
                <span className="text-gray-400 hidden sm:inline">{label.toLowerCase()}</span>
              </span>
            ))}
          </div>
        )}
      </div>

      {post.permalink && (
        <a
          href={post.permalink}
          target="_blank"
          rel="noopener noreferrer"
          className="flex-shrink-0 flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium text-gray-500 border border-gray-200 bg-white hover:text-indigo-600 hover:border-indigo-200 transition-colors"
        >
          <ExternalLink className="h-3 w-3" />
          <span className="hidden sm:inline">Open on {PLATFORM_NAMES[post.platform]}</span>
          <span className="sm:hidden">Open</span>
        </a>
      )}
    </div>
  );
}

export default function SocialPostsList() {
  const [platform, setPlatform] = useState("all");
  const [source, setSource] = useState("all");
  const [limit, setLimit] = useState(PAGE);
  const { data, isLoading } = useSocialPosts({ platform, source, limit });
  const refresh = useRefreshSocialPosts();

  const posts = data?.posts ?? [];
  const syncing = data?.syncing || refresh.isPending;
  const connected = data?.connected ?? [];

  const filterBar = (
    <div className="px-4 lg:px-8 py-3 border-b border-gray-100 bg-white overflow-x-auto">
      <div className="flex items-center gap-4 min-w-max lg:min-w-0 lg:flex-wrap">
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] text-gray-400 font-medium">Platform:</span>
          {["all", "facebook", "instagram", "youtube"].map((p) => (
            <Chip key={p} label={p === "all" ? "All" : PLATFORM_NAMES[p]} active={platform === p} onClick={() => { setPlatform(p); setLimit(PAGE); }} />
          ))}
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] text-gray-400 font-medium">Made:</span>
          {[["all", "Anywhere"], ["outside", "Outside ChurchPost"], ["churchpost", "In ChurchPost"]].map(([v, l]) => (
            <Chip key={v} label={l} active={source === v} onClick={() => { setSource(v); setLimit(PAGE); }} />
          ))}
        </div>
        <div className="flex items-center gap-2 lg:ml-auto">
          <span className="text-[11px] text-gray-400">
            {syncing ? "Updating from your accounts…" : data?.lastImportedAt ? `Updated ${ago(data.lastImportedAt)}` : ""}
          </span>
          <button
            type="button"
            onClick={() => refresh.mutate()}
            disabled={syncing}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] font-medium text-gray-600 border border-gray-200 bg-white hover:bg-gray-50 disabled:opacity-60"
          >
            <RefreshCw className={cn("h-3 w-3", syncing && "animate-spin")} /> Refresh
          </button>
        </div>
      </div>
    </div>
  );

  let body;
  if (isLoading) {
    body = (
      <div className="flex items-center justify-center py-20">
        <div className="h-6 w-6 rounded-full border-2 border-gray-200 border-t-indigo-500 animate-spin" />
      </div>
    );
  } else if (!connected.length) {
    body = (
      <div className="flex flex-col items-center justify-center py-24 text-center px-6">
        <div className="h-14 w-14 rounded-2xl bg-gray-100 flex items-center justify-center mb-4"><Plug className="h-6 w-6 text-gray-300" /></div>
        <h2 className="text-[15px] font-semibold text-gray-700 mb-1">No accounts connected</h2>
        <p className="text-[13px] text-gray-400 mb-6 max-w-xs">Connect Facebook, Instagram or YouTube to see everything you've published there.</p>
        <Link to="/settings/platforms" className="px-5 py-2.5 rounded-xl text-[13px] font-medium text-white shadow-sm hover:opacity-90" style={{ background: "var(--brand-primary)" }}>
          Connect accounts
        </Link>
      </div>
    );
  } else if (!posts.length) {
    body = (
      <div className="flex flex-col items-center justify-center py-24 text-center px-6">
        {syncing ? (
          <>
            <Loader2 className="h-6 w-6 text-indigo-400 animate-spin mb-4" />
            <h2 className="text-[15px] font-semibold text-gray-700 mb-1">Pulling in your posts…</h2>
            <p className="text-[13px] text-gray-400 max-w-xs">Reading the last 90 days from {connected.map((c) => PLATFORM_NAMES[c.platform]).join(", ")}. This takes a minute.</p>
          </>
        ) : (
          <>
            <h2 className="text-[15px] font-semibold text-gray-700 mb-1">Nothing here yet</h2>
            <p className="text-[13px] text-gray-400 max-w-xs">
              {platform !== "all" || source !== "all" ? "No posts match these filters." : "No posts found in the last 90 days. Click Refresh to check again."}
            </p>
          </>
        )}
      </div>
    );
  } else {
    body = (
      <>
        <div className="bg-white rounded-2xl m-3 lg:m-6 overflow-hidden border border-gray-100 shadow-sm">
          {posts.map((p) => <SocialPostRow key={p.id} post={p} />)}
        </div>
        <div className="flex flex-col items-center gap-2 pb-8">
          {data.total > posts.length && (
            <button type="button" onClick={() => setLimit((l) => l + PAGE)} className="px-4 py-2 rounded-xl text-[12px] font-medium text-gray-600 border border-gray-200 bg-white hover:bg-gray-50">
              Show more ({data.total - posts.length} left)
            </button>
          )}
          <p className="text-[11px] text-gray-400">Showing the last 90 days. TikTok isn't included yet.</p>
        </div>
      </>
    );
  }

  return (
    <>
      {filterBar}
      <div className="flex-1 overflow-y-auto">{body}</div>
    </>
  );
}
