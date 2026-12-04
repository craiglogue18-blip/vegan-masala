"use client";

import { useEffect, useMemo, useState } from "react";
import { useAutosavedAdminDraft } from "@/lib/admin/useAutosavedAdminDraft";
import type { QueueBatchAction } from "@/lib/social/core/queue";
import { isRecipePost } from "@/lib/social/core/recipe-post";

type QueuePlatform = "instagram" | "pinterest" | "facebook" | "tiktok" | "youtube";
type QueueStatus = "queued" | "posted" | "failed";
type QueueAssetType = "image" | "video";
type QueueContentType = "recipe" | "guide" | "store";
type QueueContentKind = "standard" | "ebook";
type QueueGroup = "recipe" | "guide" | "store";

type QueueItem = {
  id: string;
  slug: string;
  title: string;
  platform: QueuePlatform;
  caption: string;
  url: string;
  board?: string;
  scheduledFor: string;
  status: QueueStatus;
  createdAt: string;
  postedAt?: string;
  error?: string;
  contentType?: QueueContentType;
  kind?: QueueContentKind;
  assetType?: QueueAssetType;
  imageUrl?: string;
  publishImageUrl?: string;
  videoUrl?: string;
  carouselImageUrls?: string[];
  requiresApproval?: boolean;
  attemptCount?: number;
  retryable?: boolean;
  attemptedAt?: string;
  platformResponseId?: string | null;
  publishedUrl?: string | null;
  hiddenFromHistory?: boolean;
};

type SlugOption = {
  slug: string;
  title?: string;
  label: string;
  type?: "recipe" | "guide";
};

type StoreOption = {
  slug: string;
  label: string;
  type: "store";
  kind: QueueContentKind;
};

type PinterestBoard = {
  id: string;
  name: string;
};

type PlatformHealth = {
  youtube?: { configured: boolean; privacyStatus: string };
  tiktok?: { configured: boolean; directPostEnabled: boolean; privacyLevel: string };
};

type MetaHealth = {
  instagramConfigured?: boolean;
  facebookConfigured?: boolean;
};

type WeekPlanItem = {
  day: number;
  slug: string;
  title: string;
  platform: "instagram" | "pinterest" | "facebook";
  assetType: QueueAssetType;
  scheduledFor: string;
  board?: string;
};

const STORE_OPTIONS: StoreOption[] = [
  {
    slug: "vegan-indian-sweets-mini-ebook",
    label: "Vegan Indian Sweets Mini Ebook",
    type: "store",
    kind: "ebook",
  },
];

function withCacheBust(url?: string) {
  if (!url) return "";
  const joiner = url.includes("?") ? "&" : "?";
  return `${url}${joiner}v=${Date.now()}`;
}

function formatDateTimeLocal(date: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  const year = date.getFullYear();
  const month = pad(date.getMonth() + 1);
  const day = pad(date.getDate());
  const hours = pad(date.getHours());
  const mins = pad(date.getMinutes());
  return `${year}-${month}-${day}T${hours}:${mins}`;
}

function truncate(text: string, max = 140) {
  if (!text) return "";
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function statusClasses(status: QueueStatus) {
  if (status === "posted") {
    return "border-emerald-500/40 bg-emerald-500/10 text-emerald-300";
  }

  if (status === "failed") {
    return "border-red-500/40 bg-red-500/10 text-red-300";
  }

  return "border-yellow-500/40 bg-yellow-500/10 text-yellow-300";
}

function platformClasses(platform: QueuePlatform) {
  if (platform === "instagram") {
    return "border-pink-500/40 bg-pink-500/10 text-pink-300";
  }

  if (platform === "pinterest") {
    return "border-red-500/40 bg-red-500/10 text-red-300";
  }

  if (platform === "tiktok") {
    return "border-cyan-400/40 bg-cyan-400/10 text-cyan-200";
  }

  if (platform === "youtube") {
    return "border-red-400/40 bg-red-400/10 text-red-200";
  }

  return "border-blue-500/40 bg-blue-500/10 text-blue-300";
}

function assetClasses(assetType?: QueueAssetType) {
  if (assetType === "video") {
    return "border-purple-500/40 bg-purple-500/10 text-purple-300";
  }

  return "border-sky-500/40 bg-sky-500/10 text-sky-300";
}

function contentTypeClasses(contentType?: QueueContentType) {
  if (contentType === "store") {
    return "border-amber-500/40 bg-amber-500/10 text-amber-300";
  }

  if (contentType === "guide") {
    return "border-teal-500/40 bg-teal-500/10 text-teal-300";
  }

  return "border-white/10 bg-white/5 text-white/80";
}

function publishedPostUrl(item: QueueItem) {
  if (item.publishedUrl) return item.publishedUrl;
  if (!item.platformResponseId) return "";
  if (item.platform === "pinterest") {
    return `https://www.pinterest.com/pin/${item.platformResponseId}/`;
  }
  if (item.platform === "youtube") {
    return `https://www.youtube.com/watch?v=${encodeURIComponent(item.platformResponseId)}`;
  }
  if (item.platform === "facebook") {
    return item.assetType === "video"
      ? `https://www.facebook.com/watch/?v=${encodeURIComponent(item.platformResponseId)}`
      : `https://www.facebook.com/${encodeURIComponent(item.platformResponseId)}`;
  }
  return "";
}

function normalizeSlugOption(item: SlugOption): SlugOption {
  return {
    ...item,
    label: item.label || item.title || item.slug,
    type: item.type || "recipe",
  };
}

function SelectAllPosts({ label, total, selected, disabled, onChange }: {
  label: string;
  total: number;
  selected: number;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex w-full items-center gap-2 text-sm font-semibold text-white">
      <input
        type="checkbox"
        aria-label={label}
        className="h-4 w-4 accent-[var(--brand-gold)]"
        checked={total > 0 && selected === total}
        disabled={disabled || total === 0}
        ref={(input) => {
          if (input) input.indeterminate = selected > 0 && selected < total;
        }}
        onChange={(event) => onChange(event.currentTarget.checked)}
      />
      <span>Select all</span>
      <span className="font-normal text-[var(--text-soft)]">{selected} selected</span>
    </label>
  );
}

type HomepagePicks = { picks: string[]; eligible: { slug: string; title: string }[] };

export default function SocialQueuePage() {
  const [queueGroup, setQueueGroup] = useState<QueueGroup>("recipe");
  const [queueRecipeSlug, setQueueRecipeSlug] = useState("");
  const [queueGuideSlug, setQueueGuideSlug] = useState("");
  const [queueStoreSlug, setQueueStoreSlug] = useState(STORE_OPTIONS[0]?.slug || "");

  const [queuePlatform, setQueuePlatform] = useState<QueuePlatform>("instagram");
  const [queueAssetType, setQueueAssetType] = useState<QueueAssetType>("image");
  const [scheduledFor, setScheduledFor] = useState("");
  const [board, setBoard] = useState("");
  const [queueCaption, setQueueCaption] = useState("");

  const [queueItems, setQueueItems] = useState<QueueItem[]>([]);
  const [homepagePicks, setHomepagePicks] = useState<HomepagePicks | null>(null);
  const [homepagePicksBusy, setHomepagePicksBusy] = useState(false);
  const [homepagePicksError, setHomepagePicksError] = useState("");
  const [homepagePicksMessage, setHomepagePicksMessage] = useState("");
  const [queueReadFailed, setQueueReadFailed] = useState(false);
  const [awaitingOnly, setAwaitingOnly] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchStatus, setBatchStatus] = useState<{ section: QueueStatus; message: string } | null>(null);
  const [showHiddenPosts, setShowHiddenPosts] = useState(false);
  const [rescheduleId, setRescheduleId] = useState("");
  const [newSchedule, setNewSchedule] = useState("");
  const [scheduleError, setScheduleError] = useState("");
  const [availableSlugs, setAvailableSlugs] = useState<SlugOption[]>([]);
  const [boards, setBoards] = useState<PinterestBoard[]>([]);
  const [platformHealth, setPlatformHealth] = useState<PlatformHealth>({});
  const [metaHealth, setMetaHealth] = useState<MetaHealth>({});

  const [queueLoading, setQueueLoading] = useState(false);
  const [slugsLoading, setSlugsLoading] = useState(false);
  const [boardsLoading, setBoardsLoading] = useState(false);
  const [autoQueueLoading, setAutoQueueLoading] = useState(false);
  const [weekPlan, setWeekPlan] = useState<WeekPlanItem[]>([]);
  const [weekPlanStartDate, setWeekPlanStartDate] = useState("");
  const [itemActionLoadingId, setItemActionLoadingId] = useState<string | null>(null);

  const [log, setLog] = useState("Waiting...");
  const [debugResponse, setDebugResponse] = useState("");
  const [showDebug, setShowDebug] = useState(false);
  const [failedRegenerationIds, setFailedRegenerationIds] = useState<string[]>([]);

  useEffect(() => {
    const applyView = () => setAwaitingOnly(new URLSearchParams(window.location.search).get("view") === "review");
    applyView();
    window.addEventListener("popstate", applyView);
    return () => window.removeEventListener("popstate", applyView);
  }, []);

  const draftHydrated = useAutosavedAdminDraft(
    "publishing-composer",
    { queueGroup, queueRecipeSlug, queueGuideSlug, queueStoreSlug, queuePlatform, queueAssetType, scheduledFor, board, queueCaption },
    (draft) => {
      if (draft.queueGroup) setQueueGroup(draft.queueGroup);
      if (draft.queueRecipeSlug) setQueueRecipeSlug(draft.queueRecipeSlug);
      if (draft.queueGuideSlug) setQueueGuideSlug(draft.queueGuideSlug);
      if (draft.queueStoreSlug) setQueueStoreSlug(draft.queueStoreSlug);
      if (draft.queuePlatform) setQueuePlatform(draft.queuePlatform);
      if (draft.queueAssetType) setQueueAssetType(draft.queueAssetType);
      if (draft.scheduledFor) setScheduledFor(draft.scheduledFor);
      if (draft.board) setBoard(draft.board);
      if (typeof draft.queueCaption === "string") setQueueCaption(draft.queueCaption);
    }
  );

  const recipeSlugs = useMemo(
    () => availableSlugs.filter((item) => item.type === "recipe"),
    [availableSlugs]
  );

  const guideSlugs = useMemo(
    () => availableSlugs.filter((item) => item.type === "guide"),
    [availableSlugs]
  );

  const storeSlugs = STORE_OPTIONS;

  useEffect(() => {
    if (draftHydrated && !scheduledFor) {
      const next = new Date();
      next.setMinutes(next.getMinutes() + 10);
      next.setSeconds(0, 0);
      setScheduledFor(formatDateTimeLocal(next));
    }
  }, [draftHydrated, scheduledFor]);

  useEffect(() => {
    if (recipeSlugs.length > 0 && !recipeSlugs.some((item) => item.slug === queueRecipeSlug)) {
      setQueueRecipeSlug(recipeSlugs[0].slug);
    }
  }, [recipeSlugs, queueRecipeSlug]);

  useEffect(() => {
    if (guideSlugs.length > 0 && !guideSlugs.some((item) => item.slug === queueGuideSlug)) {
      setQueueGuideSlug(guideSlugs[0].slug);
    }
  }, [guideSlugs, queueGuideSlug]);

  useEffect(() => {
    if (storeSlugs.length > 0 && !storeSlugs.some((item) => item.slug === queueStoreSlug)) {
      setQueueStoreSlug(storeSlugs[0].slug);
    }
  }, [storeSlugs, queueStoreSlug]);

  const selectedSlugItem = useMemo(() => {
    if (queueGroup === "recipe") {
      return recipeSlugs.find((item) => item.slug === queueRecipeSlug) ?? null;
    }

    if (queueGroup === "guide") {
      return guideSlugs.find((item) => item.slug === queueGuideSlug) ?? null;
    }

    return storeSlugs.find((item) => item.slug === queueStoreSlug) ?? null;
  }, [queueGroup, recipeSlugs, guideSlugs, storeSlugs, queueRecipeSlug, queueGuideSlug, queueStoreSlug]);

  const selectedQueueSlug =
    queueGroup === "recipe"
      ? queueRecipeSlug
      : queueGroup === "guide"
        ? queueGuideSlug
        : queueStoreSlug;

  const queuedItems = useMemo(
    () => queueItems.filter((item) => item.status === "queued"),
    [queueItems]
  );
  const visibleQueued = queuedItems.filter(item => !awaitingOnly || item.requiresApproval);
  const selectedQueued = visibleQueued.filter(item => selectedIds.has(item.id));
  const pendingApproval = queuedItems.filter(item => item.requiresApproval);
  const selectedPending = selectedQueued.filter(item => item.requiresApproval);

  const failedItems = useMemo(
    () => queueItems.filter((item) => item.status === "failed"),
    [queueItems]
  );

  const postedItems = useMemo(
    () => queueItems.filter((item) => item.status === "posted"),
    [queueItems]
  );
  const visiblePosted = postedItems.filter(item => Boolean(item.hiddenFromHistory) === showHiddenPosts);
  const hiddenPostCount = postedItems.filter(item => item.hiddenFromHistory).length;
  const selectedFailed = failedItems.filter(item => selectedIds.has(item.id));
  const selectedPosted = visiblePosted.filter(item => selectedIds.has(item.id));

  const upcomingItems = useMemo(
    () => queuedItems
      .filter((item) => new Date(item.scheduledFor).getTime() >= Date.now())
      .sort((left, right) => left.scheduledFor.localeCompare(right.scheduledFor))
      .slice(0, 7),
    [queuedItems]
  );

  const queueBlockers = useMemo(() => {
    const blockers: string[] = [];
    if (!selectedQueueSlug) blockers.push("Choose content");
    const scheduleTime = new Date(scheduledFor).getTime();
    if (!scheduledFor || Number.isNaN(scheduleTime)) blockers.push("Choose a valid publishing time");
    else if (scheduleTime <= Date.now()) blockers.push("Publishing time must be in the future");
    if (queuePlatform === "pinterest" && !board) blockers.push("Choose a Pinterest board");
    if (queuePlatform === "tiktok" && !queueCaption.trim()) blockers.push("Review the TikTok caption");
    if (queuePlatform === "youtube" && platformHealth.youtube?.configured === false) blockers.push("Reconnect YouTube");
    if (queuePlatform === "tiktok" && platformHealth.tiktok?.configured === false) blockers.push("Reconnect TikTok");
    if (queuePlatform === "instagram" && metaHealth.instagramConfigured === false) blockers.push("Reconnect Instagram");
    if (queuePlatform === "facebook" && metaHealth.facebookConfigured === false) blockers.push("Reconnect Facebook");
    return blockers;
  }, [board, metaHealth, platformHealth, queueCaption, queuePlatform, scheduledFor, selectedQueueSlug]);

  const weekPlanReadiness = useMemo(() => {
    const platforms = new Set<QueuePlatform>(weekPlan.map((item) => item.platform));
    const blockers: string[] = [];
    const advisories: string[] = [];

    if (platforms.has("instagram") && metaHealth.instagramConfigured === false) {
      blockers.push("Instagram is not ready to publish");
    }
    if (platforms.has("facebook") && metaHealth.facebookConfigured === false) {
      blockers.push("Facebook is not ready to publish");
    }
    if (platforms.has("pinterest") && (!board || boards.length === 0)) {
      blockers.push("Pinterest needs a connected board");
    }
    if (!platforms.has("facebook")) {
      advisories.push("Facebook is not included in this seven-day template");
    }
    if (!platforms.has("youtube")) {
      advisories.push("YouTube is not included in this seven-day template");
    }
    if (platformHealth.tiktok?.privacyLevel === "SELF_ONLY") {
      advisories.push("TikTok is private-only while app approval is pending, so it is not included");
    } else if (platformHealth.tiktok?.configured === false) {
      advisories.push("TikTok is not fully configured, so it is not included");
    }

    return { blockers, advisories };
  }, [weekPlan, metaHealth, board, boards.length, platformHealth]);

  async function loadQueue() {
    try {
      const res = await fetch("/api/admin/social/queue", {
        cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok || !Array.isArray(data.items)) throw new Error("Queue unavailable");
      setQueueItems(data.items);
      setQueueReadFailed(false);
    } catch {
      setQueueReadFailed(true);
    }
  }

  async function loadSlugs() {
    try {
      setSlugsLoading(true);

      const res = await fetch("/api/admin/social/slugs", {
        cache: "no-store",
      });

      const data = await res.json();

      setAvailableSlugs(
        Array.isArray(data.slugs)
          ? data.slugs.map(normalizeSlugOption)
          : []
      );
    } catch {
      setAvailableSlugs([]);
    } finally {
      setSlugsLoading(false);
    }
  }

  async function loadBoards() {
    try {
      setBoardsLoading(true);

      const res = await fetch("/api/pinterest/boards", {
        cache: "no-store",
      });

      const data = await res.json();

      if (data.ok) {
        setBoards(Array.isArray(data.items) ? data.items : []);
      } else {
        setBoards([]);
      }
    } catch {
      setBoards([]);
    } finally {
      setBoardsLoading(false);
    }
  }

  async function loadPlatformHealth() {
    try {
      const [platformRes, metaRes] = await Promise.all([
        fetch("/api/admin/social/platform-health", { cache: "no-store" }),
        fetch("/api/admin/social/meta-health", { cache: "no-store" }),
      ]);
      const [platformData, metaData] = await Promise.all([
        platformRes.json().catch(() => ({})),
        metaRes.json().catch(() => ({})),
      ]);
      setPlatformHealth(platformData?.ok ? platformData : {});
      setMetaHealth(metaData || {});
    } catch {
      setPlatformHealth({});
      setMetaHealth({});
    }
  }

  async function loadHomepagePicks() {
    setHomepagePicksBusy(true);
    setHomepagePicksError("");
    setHomepagePicksMessage("");
    try {
      const res = await fetch("/api/admin/social/kitchen-picks", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok || !Array.isArray(data.picks) || !Array.isArray(data.eligible)) {
        throw new Error(data.error || "Could not load homepage picks.");
      }
      setHomepagePicks(data);
    } catch {
      setHomepagePicksError("Could not load homepage picks. Try again.");
    } finally {
      setHomepagePicksBusy(false);
    }
  }

  async function updateHomepagePick(action: "feature" | "remove", slug: string, id?: string) {
    setHomepagePicksBusy(true);
    setHomepagePicksError("");
    setHomepagePicksMessage("");
    try {
      const res = await fetch("/api/admin/social/kitchen-picks", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, slug, id }),
      });
      const data = await res.json();
      if (!res.ok || !Array.isArray(data.picks)) {
        throw new Error(data.error || "Could not confirm the homepage update.");
      }
      setHomepagePicks(current => current && { ...current, picks: data.picks });
      setHomepagePicksMessage(action === "feature" ? "Recipe featured on the homepage." : "Recipe removed from the homepage showcase.");
    } catch (error) {
      setHomepagePicksError(error instanceof Error ? error.message : "Could not confirm the homepage update.");
    } finally {
      setHomepagePicksBusy(false);
    }
  }

  async function refresh() {
    await Promise.all([loadQueue(), loadSlugs(), loadBoards(), loadPlatformHealth(), loadHomepagePicks()]);
  }

  useEffect(() => {
    void refresh();
  }, []);

  function setQuickSchedule(fn: () => Date) {
    setScheduledFor(formatDateTimeLocal(fn()));
  }

  function queueSummaryText(data: any) {
    return [
      data?.message || "Queued",
      data?.item?.contentType ? `Content: ${data.item.contentType}` : "",
      data?.item?.kind ? `Kind: ${data.item.kind}` : "",
      data?.item?.assetType ? `Asset: ${data.item.assetType}` : "",
      data?.item?.imageUrl ? `Image: ${data.item.imageUrl}` : "",
      data?.item?.videoUrl ? `Video: ${data.item.videoUrl}` : "",
    ]
      .filter(Boolean)
      .join("\n");
  }

  async function queuePost() {
    if (!selectedQueueSlug) {
      setLog("Select content first");
      return;
    }

    if (!scheduledFor) {
      setLog("Select schedule time");
      return;
    }

    if (queuePlatform === "pinterest" && !board) {
      setLog("Select board");
      return;
    }

    if (queuePlatform === "tiktok" && !queueCaption.trim()) {
      setLog("Review and enter the TikTok caption first");
      return;
    }

    if (queueGroup === "store" && queueAssetType === "video") {
      setLog("Store promos currently support image only");
      return;
    }

    setQueueLoading(true);
    setDebugResponse("");

    try {
      const body =
        queueGroup === "store"
          ? {
              slug: selectedQueueSlug,
              platform: queuePlatform,
              scheduledFor: new Date(scheduledFor).toISOString(),
              board: queuePlatform === "pinterest" ? board : null,
              assetType: "image",
              contentType: "store",
              kind: "ebook",
            }
          : {
              slug: selectedQueueSlug,
              platform: queuePlatform,
              scheduledFor: new Date(scheduledFor).toISOString(),
              board: queuePlatform === "pinterest" ? board : null,
              assetType: queueAssetType,
              caption: queuePlatform === "tiktok" ? queueCaption.trim() : undefined,
            };

      const res = await fetch("/api/admin/social/queue", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });

      const data = await res.json();
      setDebugResponse(JSON.stringify(data, null, 2));

      if (!res.ok) {
        setLog(data.error || "Failed");
        setShowDebug(true);
        return;
      }

      setLog(queueSummaryText(data));
      await loadQueue();
    } catch (err: any) {
      setLog(err?.message || "Failed");
      setDebugResponse(
        JSON.stringify(
          {
            error: err?.message || "Unknown client error while queueing",
          },
          null,
          2
        )
      );
      setShowDebug(true);
    } finally {
      setQueueLoading(false);
    }
  }

  async function runQueue() {
    setQueueLoading(true);
    setDebugResponse("");

    try {
      const res = await fetch("/api/admin/social/queue/run-now", {
        method: "POST",
      });

      const data = await res.json();
      setDebugResponse(JSON.stringify(data, null, 2));

      if (!res.ok) {
        setLog(data.error || "Failed");
        setShowDebug(true);
        await loadQueue();
        return;
      }

      const failed = data?.failed ?? 0;
      const retrying = data?.retrying ?? 0;
      const attempted = data?.attempted ?? 0;
      const count = data?.count ?? 0;

      setLog(`Processed ${attempted}\nPosted: ${count}\nRetrying automatically: ${retrying}\nFailed: ${failed}`);

      if (failed > 0) {
        setShowDebug(true);
      }

      await loadQueue();
    } catch (err: any) {
      setLog(err?.message || "Failed");
      setDebugResponse(
        JSON.stringify(
          {
            error: err?.message || "Unknown client error while running queue",
          },
          null,
          2
        )
      );
      setShowDebug(true);
    } finally {
      setQueueLoading(false);
    }
  }

  async function clearQueue() {
    if (!confirm("Clear queue?")) return;

    setQueueLoading(true);
    setDebugResponse("");

    try {
      const res = await fetch("/api/admin/social/queue", {
        method: "DELETE",
      });

      const data = await res.json().catch(() => ({}));
      setDebugResponse(JSON.stringify(data, null, 2));

      setLog("Queue cleared");
      await loadQueue();
    } catch {
      setLog("Failed");
      setDebugResponse(
        JSON.stringify(
          {
            error: "Unknown client error while clearing queue",
          },
          null,
          2
        )
      );
      setShowDebug(true);
    } finally {
      setQueueLoading(false);
    }
  }

  async function regenerateQueueItem(item: QueueItem, maxAttempts = 3) {
    let lastError = "Regeneration failed";

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const res = await fetch("/api/admin/social/queue", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: item.id, action: "regenerate" }),
        });
        const data = await res.json().catch(() => ({}));

        if (res.ok) {
          return { id: item.id, slug: item.slug, ok: true as const };
        }

        lastError = data.error || "Regeneration failed";
        if (res.status < 500 || attempt === maxAttempts) break;
      } catch (error: any) {
        lastError = error?.message || "Connection lost during regeneration";
        if (attempt === maxAttempts) break;
      }

      setLog(`Connection interrupted. Retrying ${item.title} (${attempt + 1} of ${maxAttempts})…`);
      await new Promise((resolve) => window.setTimeout(resolve, attempt * 1500));
    }

    return { id: item.id, slug: item.slug, ok: false as const, error: lastError };
  }

  async function regenerateItems(items: QueueItem[], label: string) {
    setQueueLoading(true);
    setDebugResponse("");
    const results: Array<{ id: string; slug: string; ok: boolean; error?: string }> = [];

    try {
      for (let index = 0; index < items.length; index += 1) {
        const item = items[index];
        setLog(`${label} ${index + 1} of ${items.length}\n${item.title}`);
        results.push(await regenerateQueueItem(item));
      }

      const failed = results.filter((result) => !result.ok);
      setFailedRegenerationIds(failed.map((result) => result.id));
      setLog(
        failed.length
          ? `Regenerated ${results.length - failed.length} of ${results.length}\nFailed after automatic retries: ${failed.length}`
          : `Regenerated and checked all ${results.length} selected posts. Schedules preserved.`
      );
      setDebugResponse(JSON.stringify({ ok: failed.length === 0, results }, null, 2));
      setShowDebug(failed.length > 0);
      await loadQueue();
    } finally {
      setQueueLoading(false);
    }
  }

  async function regenerateQueuedItems() {
    if (!queuedItems.length) {
      setLog("There are no queued posts to regenerate.");
      return;
    }

    if (!confirm(`Regenerate all ${queuedItems.length} queued posts? Their schedules will be preserved.`)) {
      return;
    }

    setFailedRegenerationIds([]);
    await regenerateItems(queuedItems, "Regenerating");
  }

  async function retryFailedRegenerations() {
    const items = queuedItems.filter((item) => failedRegenerationIds.includes(item.id));
    if (!items.length) return;
    await regenerateItems(items, "Retrying");
  }

  async function build30() {
    if (!board) {
      setLog("Select board");
      return;
    }

    setQueueLoading(true);
    setDebugResponse("");

    try {
      const res = await fetch("/api/admin/social/auto", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          days: 30,
          platform: "pinterest",
          board,
        }),
      });

      const data = await res.json();
      setDebugResponse(JSON.stringify(data, null, 2));
      setLog(`Created ${data.count || 0}`);
      await loadQueue();
    } catch {
      setLog("Failed");
      setDebugResponse(
        JSON.stringify(
          {
            error: "Unknown client error while building 30-day queue",
          },
          null,
          2
        )
      );
      setShowDebug(true);
    } finally {
      setQueueLoading(false);
    }
  }

  async function previewNext7Days() {
    if (!board) {
      setLog("Select board first");
      return;
    }

    setAutoQueueLoading(true);
    setDebugResponse("");

    try {
      const res = await fetch("/api/admin/social/queue/auto-week", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          pinterestBoardId: board,
          startDate: scheduledFor ? scheduledFor.slice(0, 10) : undefined,
          videoPlatform: "instagram",
          dryRun: true,
        }),
      });

      const data = await res.json().catch(() => ({}));
      setDebugResponse(JSON.stringify(data, null, 2));

      if (!res.ok || !data?.ok) {
        setLog(data?.error || "Failed to queue 7-day plan");
        setShowDebug(true);
        return;
      }

      setWeekPlan(Array.isArray(data.plan) ? data.plan : []);
      setWeekPlanStartDate(data.startDate || "");
      setLog(`Review ${data.count || 0} planned posts before confirming`);
    } catch (err: any) {
      setLog(err?.message || "Failed to queue 7-day plan");
      setDebugResponse(
        JSON.stringify(
          {
            error:
              err?.message || "Unknown client error while queueing weekly plan",
          },
          null,
          2
        )
      );
      setShowDebug(true);
    } finally {
      setAutoQueueLoading(false);
    }
  }

  async function confirmNext7Days() {
    if (!board || weekPlan.length === 0) return;

    setAutoQueueLoading(true);
    setDebugResponse("");

    try {
      const res = await fetch("/api/admin/social/queue/auto-week", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pinterestBoardId: board,
          startDate: weekPlanStartDate,
          videoPlatform: "instagram",
          dryRun: false,
        }),
      });
      const data = await res.json().catch(() => ({}));
      setDebugResponse(JSON.stringify(data, null, 2));

      if (!res.ok || !data?.ok) {
        setLog(data?.error || "Failed to queue 7-day plan");
        setShowDebug(true);
        return;
      }

      setWeekPlan([]);
      setWeekPlanStartDate("");
      setLog(`Queued ${data.count || 0} items for the next 7 days`);
      await loadQueue();
    } catch (err: any) {
      setLog(err?.message || "Failed to queue 7-day plan");
      setShowDebug(true);
    } finally {
      setAutoQueueLoading(false);
    }
  }

  async function saveSchedule(item: QueueItem) {
    setScheduleError("");
    const date = new Date(newSchedule);
    if (!Number.isFinite(date.getTime()) || date.getTime() <= Date.now()) {
      setScheduleError("Choose a date and time in the future.");
      return;
    }
    setItemActionLoadingId(item.id);
    try {
      const response = await fetch("/api/admin/social/queue", {
        method: "PATCH",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({id: item.id, action: "reschedule", scheduledFor: date.toISOString()}),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Could not reschedule the post.");
      setRescheduleId("");
      await loadQueue();
    } catch (error) {
      setScheduleError((error as Error).message);
    } finally {
      setItemActionLoadingId(null);
    }
  }

  function toggleSelection(id: string, checked: boolean) {
    setSelectedIds(previous => {
      const next = new Set(previous);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function toggleSectionSelection(items: QueueItem[], checked: boolean) {
    setSelectedIds(previous => {
      const next = new Set(previous);
      for (const { id } of items) {
        if (checked) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  async function runBatch(action: QueueBatchAction, items: QueueItem[]) {
    if (!items.length || batchBusy || queueReadFailed) return;
    const count = items.length;
    const section = items[0].status;
    const posts = `${count} ${section} post${count === 1 ? "" : "s"}`;
    const overdue = action === "approve" ? items.filter(item => Date.parse(item.scheduledFor) <= Date.now()).length : 0;
    const confirmation = {
      approve: overdue
        ? `Approve ${posts}? ${overdue} ${overdue === 1 ? "is" : "are"} overdue and may publish on the next queue run. You can change the dates first.`
        : `Approve ${posts} to publish at their scheduled times?`,
      remove: `Remove ${posts}? This will delete their entries from the queue.`,
      retry: `Return ${posts} to the approval queue? Review their dates before approving them again.`,
      hide: `Hide ${posts} from Posted Recently? The published posts and reporting history will be kept.`,
      restore: "",
    }[action];
    if (confirmation && !confirm(confirmation)) return;

    setBatchBusy(true);
    setBatchStatus({ section, message: "Updating the queue…" });
    try {
      const response = await fetch("/api/admin/social/queue", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: `${action}-batch`,
          targets: items.map(({ id, scheduledFor, status }) => ({ id, scheduledFor, status })),
          allowOverdue: overdue > 0,
        }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !Array.isArray(result?.changed)) {
        throw new Error(result?.error || "Could not update the selected posts.");
      }
      const changed = new Set<string>(result.changed);
      setSelectedIds(previous => new Set([...previous].filter(id => !changed.has(id))));
      const verb = { approve: "Approved", remove: "Removed", retry: "Returned to approval:", hide: "Hidden", restore: "Restored" }[action];
      const resultText = `${verb} ${changed.size} of ${count} posts.`;
      setBatchStatus({ section, message: result.skipped ? `${resultText} Some posts have changed or are in use. Check the refreshed queue before retrying.` : resultText });
    } catch (error) {
      setBatchStatus({ section, message: `${(error as Error).message} Check the refreshed queue before retrying.` });
    } finally {
      await loadQueue();
      setBatchBusy(false);
    }
  }

  async function itemAction(
    id: string,
    action: "post-now" | "retry" | "delete" | "approve" | "hold"
  ) {
    setItemActionLoadingId(id);
    setDebugResponse("");

    try {
      if (action === "approve" || action === "hold") {
        const item = queueItems.find(post => post.id === id);
        if (action === "approve" && item && new Date(item.scheduledFor).getTime() <= Date.now()
          && !confirm("The scheduled time has passed. Approving makes this post eligible to publish on the next queue run. Approve it now?")) return;
        const res = await fetch("/api/admin/social/queue", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id, action }),
        });
        const data = await res.json().catch(() => ({}));
        setDebugResponse(JSON.stringify(data, null, 2));
        if (!res.ok) {
          setLog(data?.error || "Failed to update approval");
          setShowDebug(true);
        } else {
          setLog(data?.message || (action === "approve" ? "Post approved" : "Post held for review"));
        }
        await loadQueue();
        return;
      }

      if (action === "delete") {
        const res = await fetch("/api/admin/social/queue", {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            id,
            action: "delete",
          }),
        });

        const data = await res.json().catch(() => ({}));
        setDebugResponse(JSON.stringify(data, null, 2));

        if (!res.ok) {
          setLog(data?.error || "Failed to remove queue item");
          setShowDebug(true);
          await loadQueue();
          return;
        }

        setLog("Queue item removed");
        await loadQueue();
        return;
      }

      if (action === "retry") {
        const res = await fetch("/api/admin/social/queue", {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            id,
            action: "retry",
          }),
        });

        const data = await res.json().catch(() => ({}));
        setDebugResponse(JSON.stringify(data, null, 2));

        if (!res.ok) {
          setLog(data?.error || "Failed to retry queue item");
          setShowDebug(true);
          await loadQueue();
          return;
        }

        setLog("Failed item moved back to queued");
        await loadQueue();
        return;
      }

      if (action === "post-now") {
        const selectedItem = queueItems.find((item) => item.id === id);
        if (selectedItem?.platform === "tiktok") {
          const approved = confirm(
            `Approve this private TikTok post now?\n\n${selectedItem.caption}\n\nIt will be published as SELF_ONLY.`
          );
          if (!approved) return;
        }
        const runRes = await fetch("/api/admin/social/queue/run-now", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            itemId: id,
            confirmTikTok: selectedItem?.platform === "tiktok",
          }),
        });

        const runData = await runRes.json().catch(() => ({}));
        setDebugResponse(JSON.stringify(runData, null, 2));

        if (!runRes.ok) {
          setLog(runData?.error || "Failed to run queue after post now");
          setShowDebug(true);
          await loadQueue();
          return;
        }

        const failed = runData?.failed ?? 0;
        const retrying = runData?.retrying ?? 0;
        const attempted = runData?.attempted ?? 0;
        const count = runData?.count ?? 0;

        setLog(`Processed ${attempted}\nPosted: ${count}\nRetrying automatically: ${retrying}\nFailed: ${failed}`);

        if (failed > 0) {
          setShowDebug(true);
        }

        await loadQueue();
        return;
      }
    } catch (err: any) {
      setLog(err?.message || "Action failed");
      setDebugResponse(
        JSON.stringify(
          {
            error:
              err?.message || "Unknown client error while updating queue item",
          },
          null,
          2
        )
      );
      setShowDebug(true);
      await loadQueue();
    } finally {
      setItemActionLoadingId(null);
    }
  }

  function boardName(id?: string) {
    if (!id) return "";
    return boards.find((b) => b.id === id)?.name || id;
  }

  function renderAssetPreview(item: QueueItem) {
    if (item.carouselImageUrls && item.carouselImageUrls.length > 1) {
      return (
        <div className="grid grid-cols-2 gap-1 overflow-hidden rounded-xl border border-[var(--border)] bg-black/20 p-1">
          {item.carouselImageUrls.slice(0, 4).map((url, index) => (
            <a key={url} href={withCacheBust(url)} target="_blank" rel="noreferrer">
              <img src={withCacheBust(url)} alt={`${item.title} slide ${index + 1}`} className="aspect-square w-full rounded-md object-cover" />
            </a>
          ))}
        </div>
      );
    }

    if (item.assetType === "video") {
      return (
        <div className="space-y-2">
          {item.imageUrl ? (
            <a
              href={withCacheBust(item.imageUrl)}
              target="_blank"
              rel="noreferrer"
              className="block overflow-hidden rounded-xl border border-[var(--border)] bg-black/20"
            >
              <img
                src={withCacheBust(item.imageUrl)}
                alt={item.title || item.slug}
                className="h-32 w-full object-cover"
              />
            </a>
          ) : (
            <div className="rounded-xl border border-[var(--border)] bg-black/20 px-3 py-6 text-center text-xs text-[var(--text-soft)]">
              No thumbnail
            </div>
          )}

          {item.videoUrl ? (
            <a
              href={withCacheBust(item.videoUrl)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex rounded-lg border border-[var(--border)] px-3 py-2 text-xs text-[var(--brand-gold)]"
            >
              Open video
            </a>
          ) : null}
        </div>
      );
    }

    if (item.imageUrl) {
      return (
        <a
          href={withCacheBust(item.imageUrl)}
          target="_blank"
          rel="noreferrer"
          className="block overflow-hidden rounded-xl border border-[var(--border)] bg-black/20"
        >
          <img
            src={withCacheBust(item.imageUrl)}
            alt={item.title || item.slug}
            className="h-32 w-full object-cover"
          />
        </a>
      );
    }

    return (
      <div className="rounded-xl border border-[var(--border)] bg-black/20 px-3 py-6 text-center text-xs text-[var(--text-soft)]">
        No asset preview
      </div>
    );
  }

  function renderItemCard(item: QueueItem) {
    const busy = batchBusy || itemActionLoadingId === item.id;
    const publishedPostHref = publishedPostUrl(item);
    const canFeature = isRecipePost(item) && (item.status === "queued" || item.status === "posted")
      && homepagePicks?.eligible.some(recipe => recipe.slug === item.slug);
    const isFeatured = homepagePicks?.picks.includes(item.slug);

    return (
      <div
        key={item.id}
        className="rounded-2xl border border-[var(--border)] bg-black/20 p-4"
      >
        <div className="grid gap-4 lg:grid-cols-[160px_minmax(0,1fr)]">
          <div>{renderAssetPreview(item)}</div>

          <div>
            <label className="mb-3 inline-flex items-center gap-2 text-sm font-semibold text-white">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-[var(--brand-gold)]"
                  checked={selectedIds.has(item.id)}
                  disabled={busy || queueReadFailed}
                  onChange={event => toggleSelection(item.id, event.currentTarget.checked)}
                />
                <span>Select post<span className="sr-only"> {item.title || item.slug} on {item.platform}</span></span>
            </label>
            <div className="flex flex-wrap gap-2">
              <span
                className={`rounded-full border px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] ${platformClasses(
                  item.platform
                )}`}
              >
                {item.platform}
              </span>

              <span
                className={`rounded-full border px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] ${statusClasses(
                  item.status
                )}`}
              >
                {item.status}
              </span>

              {item.contentType ? (
                <span
                  className={`rounded-full border px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] ${contentTypeClasses(
                    item.contentType
                  )}`}
                >
                  {item.contentType}
                </span>
              ) : null}

              {item.kind && item.kind !== "standard" ? (
                <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-amber-300">
                  {item.kind}
                </span>
              ) : null}

              {item.assetType ? (
                <span
                  className={`rounded-full border px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] ${assetClasses(
                    item.assetType
                  )}`}
                >
                  {item.assetType}
                </span>
              ) : null}

              {item.status === "queued" && item.requiresApproval ? (
                <span className="rounded-full border border-orange-400/50 bg-orange-500/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-orange-200">
                  review required
                </span>
              ) : null}
            </div>

            <div className="mt-3 text-lg font-bold text-[var(--brand-gold)]">
              {item.title || item.slug}
            </div>

            <div className="mt-1 text-xs text-[var(--text-soft)]">
              {item.slug}
            </div>

            <div className="mt-3 grid gap-2 text-xs text-white/80 md:grid-cols-2">
              <div>
                <span className="font-semibold text-white">Scheduled:</span>{" "}
                {new Date(item.scheduledFor).toLocaleString()}
              </div>

              <div>
                <span className="font-semibold text-white">Created:</span>{" "}
                {new Date(item.createdAt).toLocaleString()}
              </div>

              {item.board ? (
                <div>
                  <span className="font-semibold text-white">Board:</span>{" "}
                  {boardName(item.board)}
                </div>
              ) : null}

              {item.postedAt ? (
                <div>
                  <span className="font-semibold text-white">Posted:</span>{" "}
                  {new Date(item.postedAt).toLocaleString()}
                </div>
              ) : null}
            </div>

            <div className="mt-3 rounded-xl border border-white/10 bg-black/30 p-3 text-xs text-white/80">
              <div className="mb-1 font-semibold text-white">Caption preview</div>
              {truncate(item.caption, 220)}
            </div>

            {item.url ? (
              <a
                href={item.url}
                target="_blank"
                rel="noreferrer"
                className="mt-3 block break-all text-xs text-sky-300"
              >
                {item.url}
              </a>
            ) : null}

            {item.imageUrl ? (
              <a
                href={withCacheBust(item.imageUrl)}
                target="_blank"
                rel="noreferrer"
                className="mt-2 block break-all text-xs text-sky-300"
              >
                Image: {withCacheBust(item.imageUrl)}
              </a>
            ) : null}

            {item.publishImageUrl ? (
              <a
                href={withCacheBust(item.publishImageUrl)}
                target="_blank"
                rel="noreferrer"
                className="mt-1 block break-all text-xs text-sky-300"
              >
                Publish image: {withCacheBust(item.publishImageUrl)}
              </a>
            ) : null}

            {item.videoUrl ? (
              <a
                href={withCacheBust(item.videoUrl)}
                target="_blank"
                rel="noreferrer"
                className="mt-1 block break-all text-xs text-sky-300"
              >
                Video: {withCacheBust(item.videoUrl)}
              </a>
            ) : null}

            {item.error ? (
              <div className={`mt-3 rounded-xl border p-3 text-xs ${item.status === "queued" && item.retryable ? "border-yellow-500/30 bg-yellow-500/10 text-yellow-200" : "border-red-500/30 bg-red-500/10 text-red-300"}`}>
                {item.status === "queued" && item.retryable ? (
                  <div className="mb-1 font-bold">
                    Temporary problem · automatic retry {Math.min((item.attemptCount || 0) + 1, 3)} of 3 at {new Date(item.scheduledFor).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                  </div>
                ) : null}
                {item.error}
              </div>
            ) : null}

            <div className="mt-4 flex flex-wrap gap-2">
              {canFeature && (
                <button
                  type="button"
                  disabled={busy || queueReadFailed || homepagePicksBusy || Boolean(homepagePicksError) || isFeatured}
                  onClick={() => void updateHomepagePick("feature", item.slug, item.id)}
                  className="rounded-lg border border-[var(--brand-gold)]/40 px-3 py-2 text-xs font-semibold text-[var(--brand-gold)] disabled:opacity-60"
                >
                  {isFeatured ? "Featured on homepage" : "Feature on homepage"}
                </button>
              )}
              {item.status === "queued" && <button type="button" disabled={busy} className="rounded-lg border border-white/20 px-3 py-2 text-xs font-semibold text-white" onClick={() => {
                setRescheduleId(item.id);
                setNewSchedule(formatDateTimeLocal(new Date(Math.max(Date.parse(item.scheduledFor), Date.now() + 3600000))));
                setScheduleError("");
              }}>Change date and time</button>}
              {item.status === "queued" && item.requiresApproval ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => itemAction(item.id, "approve")}
                  className="rounded-lg bg-[var(--brand-gold)] px-3 py-2 text-xs font-bold text-black disabled:opacity-50"
                >
                  {busy ? "Working..." : new Date(item.scheduledFor).getTime() <= Date.now() ? "Approve overdue post" : "Approve scheduled post"}
                </button>
              ) : null}

              {item.status === "queued" && !item.requiresApproval ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => itemAction(item.id, "hold")}
                  className="rounded-lg border border-orange-400/50 px-3 py-2 text-xs font-semibold text-orange-200 disabled:opacity-50"
                >
                  {busy ? "Working..." : "Return to review"}
                </button>
              ) : null}

              {item.status === "posted" && publishedPostHref ? (
                <a
                  href={publishedPostHref}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded-lg bg-[var(--brand-gold)] px-3 py-2 text-xs font-bold text-black"
                >
                  Open published post
                </a>
              ) : null}

              {(item.status === "queued" || item.status === "failed") && !item.requiresApproval && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => itemAction(item.id, "post-now")}
                  className="rounded-lg border border-[var(--border)] px-3 py-2 text-xs font-semibold text-[var(--brand-gold)] disabled:opacity-50"
                >
                  {busy ? "Working..." : "Post now"}
                </button>
              )}

              {item.status === "queued" && (
                <button
                  type="button"
                  disabled={queueLoading}
                  onClick={() => regenerateItems([item], "Regenerating")}
                  className="rounded-lg border border-sky-500/40 px-3 py-2 text-xs font-semibold text-sky-300 disabled:opacity-50"
                >
                  {queueLoading ? "Working..." : "Regenerate artwork"}
                </button>
              )}

              {item.status === "failed" && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => itemAction(item.id, "retry")}
                  className="rounded-lg border border-yellow-500/40 px-3 py-2 text-xs font-semibold text-yellow-300 disabled:opacity-50"
                >
                  {busy ? "Working..." : "Retry failed"}
                </button>
              )}

              {item.status !== "posted" && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => itemAction(item.id, "delete")}
                  className="rounded-lg border border-red-500/40 px-3 py-2 text-xs font-semibold text-red-300 disabled:opacity-50"
                >
                  {busy ? "Working..." : "Delete"}
                </button>
              )}
            </div>
            {rescheduleId === item.id && (
              <form className="mt-4 flex flex-wrap items-end gap-3 rounded-lg border border-white/15 p-3" onSubmit={event => {event.preventDefault(); void saveSchedule(item);}}>
                <label className="grid gap-1 text-sm text-white">
                  New date and time (local time)
                  <input type="datetime-local" required value={newSchedule} onChange={event => setNewSchedule(event.target.value)} className="rounded border border-white/20 bg-black/35 p-2 [color-scheme:dark]" />
                </label>
                <button type="submit" disabled={busy} className="rounded bg-[var(--brand-gold)] px-3 py-2 text-sm font-bold text-black">Save date</button>
                <button type="button" disabled={busy} onClick={() => setRescheduleId("")} className="px-3 py-2 text-sm text-white">Cancel</button>
                {scheduleError && <p role="alert" className="w-full text-sm text-red-300">{scheduleError}</p>}
              </form>
            )}
          </div>
        </div>
      </div>
    );
  }

  const nextHour = () => {
    const d = new Date();
    d.setHours(d.getHours() + 1, 0, 0, 0);
    return d;
  };

  const inTenMins = () => {
    const d = new Date();
    d.setMinutes(d.getMinutes() + 10, 0, 0);
    return d;
  };

  const tomorrowNine = () => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    d.setHours(9, 0, 0, 0);
    return d;
  };

  const tomorrowSix = () => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    d.setHours(18, 0, 0, 0);
    return d;
  };

  return (
    <main className="mx-auto max-w-7xl px-6 py-10">
      {queueReadFailed && <div role="alert" className="mb-5 rounded-xl border border-amber-400/40 p-4 text-amber-200">
        The live queue could not be loaded. Any posts shown may be out of date.
        <button type="button" onClick={() => void refresh()} className="ml-3 font-bold underline">Try again</button>
      </div>}
      <div className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-8">
        <div className="text-xs uppercase tracking-[0.2em] text-[var(--brand-gold)]/70">
          Admin
        </div>

        <div className="mt-2 flex flex-wrap items-center justify-between gap-4">
          <h1 className="text-3xl font-extrabold text-[var(--brand-gold)]">
            Social Queue
          </h1>

          <div className="flex flex-wrap gap-2">
            <div className="rounded-xl border border-[var(--border)] bg-black/20 px-4 py-2 text-sm text-white">
              Queued:{" "}
              <span className="font-bold text-[var(--brand-gold)]">
                {queuedItems.length}
              </span>
            </div>
            <div className="rounded-xl border border-[var(--border)] bg-black/20 px-4 py-2 text-sm text-white">
              Failed:{" "}
              <span className="font-bold text-red-300">{failedItems.length}</span>
            </div>
            <div className="rounded-xl border border-[var(--border)] bg-black/20 px-4 py-2 text-sm text-white">
              Posted:{" "}
              <span className="font-bold text-emerald-300">
                {postedItems.length}
              </span>
            </div>
          </div>
        </div>
      </div>

      <section className="mt-6 grid gap-4 md:grid-cols-2">
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="font-bold text-white">YouTube automation</div>
              <div className="mt-1 text-sm text-[var(--text-soft)]">
                {platformHealth.youtube?.configured
                  ? `Connected · posts ${platformHealth.youtube.privacyStatus}`
                  : "Waiting for account authorisation"}
              </div>
            </div>
            {!platformHealth.youtube?.configured && (
              <a href="/api/youtube/connect" className="rounded-xl bg-red-600 px-4 py-2 text-sm font-bold text-white">
                Connect
              </a>
            )}
          </div>
        </div>

        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="font-bold text-white">TikTok automation</div>
              <div className="mt-1 text-sm text-[var(--text-soft)]">
                {platformHealth.tiktok?.configured
                  ? `Connected · ${platformHealth.tiktok.privacyLevel}`
                  : "Waiting for app approval and account authorisation"}
              </div>
            </div>
            {!platformHealth.tiktok?.configured && (
              <a href="/api/tiktok/connect" className="rounded-xl bg-cyan-500 px-4 py-2 text-sm font-bold text-black">
                Connect
              </a>
            )}
          </div>
        </div>
      </section>

      <section className="mt-6 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6" aria-labelledby="homepage-picks-heading">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="homepage-picks-heading" className="text-xl font-bold text-[var(--brand-gold)]">Homepage picks</h2>
            <p className="mt-1 text-sm text-[var(--text-soft)]">Feature a post for a public recipe with a cooking video. New picks appear first and replace the last card when all three slots are filled.</p>
          </div>
          <a href="/#latest-from-craigs-kitchen" className="text-sm font-bold text-[var(--brand-gold)]">View homepage showcase →</a>
        </div>
        {homepagePicks && homepagePicks.picks.length > 0 ? (
          <ol className="mt-4 grid gap-2 sm:grid-cols-3">
            {homepagePicks.picks.map(slug => {
              const title = homepagePicks.eligible.find(recipe => recipe.slug === slug)?.title;
              return (
                <li key={slug} className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-black/20 px-3 py-2">
                  <span className="break-words text-sm font-semibold text-white">{title || slug}{!title && " (unavailable)"}</span>
                  <button
                    type="button"
                    aria-label={`Remove ${title || slug} from the homepage showcase`}
                    disabled={homepagePicksBusy || Boolean(homepagePicksError)}
                    onClick={() => void updateHomepagePick("remove", slug)}
                    className="min-h-9 text-xs font-bold text-[var(--brand-gold)] hover:underline disabled:opacity-50"
                  >Remove</button>
                </li>
              );
            })}
          </ol>
        ) : homepagePicks ? (
          <p className="mt-3 text-sm text-[var(--text-soft)]">No recipes are featured.</p>
        ) : null}
        {homepagePicksError && (
          <p role="alert" className="mt-3 text-sm text-orange-200">
            {homepagePicksError}{" "}
            <button type="button" onClick={() => void loadHomepagePicks()} disabled={homepagePicksBusy} className="font-bold underline">Refresh picks</button>
          </p>
        )}
        <p role="status" className="mt-1 text-sm text-[var(--text-soft)]">
          {homepagePicksBusy ? "Updating homepage picks…" : homepagePicksMessage}
        </p>
      </section>

      <section className="mt-6 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold text-[var(--brand-gold)]">Upcoming publishing calendar</h2>
            <p className="mt-1 text-sm text-[var(--text-soft)]">The next seven scheduled items across every connected platform.</p>
          </div>
          <a href="#publishing-queue" className="text-sm font-bold text-[var(--brand-gold)]">Review full queue ↓</a>
        </div>
        <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {upcomingItems.length ? upcomingItems.map((item) => (
            <article key={item.id} className="min-w-0 rounded-2xl border border-white/10 bg-black/20 p-4">
              <div className="flex items-center justify-between gap-2 text-[11px] font-bold uppercase tracking-wide">
                <span className="text-[var(--brand-gold)]">{new Date(item.scheduledFor).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}</span>
                <span className="capitalize text-white/40">{item.platform}</span>
              </div>
              <p className="mt-3 truncate font-bold text-white/80">{item.title || item.slug}</p>
              <p className="mt-1 text-xs text-white/35">{new Date(item.scheduledFor).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })} · {item.requiresApproval ? "Awaiting approval" : "Approved"}</p>
            </article>
          )) : <p className="col-span-full rounded-2xl border border-dashed border-white/10 p-8 text-center text-sm text-white/40">{queueReadFailed ? "Schedule unavailable." : "Nothing is currently scheduled."}</p>}
        </div>
      </section>

      <section className="mt-8 grid gap-8 xl:grid-cols-[420px_minmax(0,1fr)]">
        <div className="space-y-8">
          <div className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-8">
            <h2 className="text-xl font-bold text-[var(--brand-gold)]">
              Schedule Post
            </h2>

            <div className="mt-6 space-y-5">
              <div>
                <label className="text-sm font-bold text-[var(--brand-gold)]">
                  Content group
                </label>

                <div className="mt-2 grid grid-cols-3 gap-2">
                  {(["recipe", "guide", "store"] as const).map((group) => (
                    <button
                      key={group}
                      type="button"
                      onClick={() => {
                        setQueueGroup(group);
                        if (group === "store") {
                          setQueueAssetType("image");
                        }
                      }}
                      className={`rounded-xl px-4 py-3 text-sm font-bold ${
                        queueGroup === group
                          ? "bg-[var(--brand-gold)] text-black"
                          : "border border-[var(--border)] bg-black/30 text-white"
                      }`}
                    >
                      {group === "recipe" ? "Recipes" : group === "guide" ? "Guides" : "Store"}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="text-sm font-bold text-[var(--brand-gold)]">
                  Content
                </label>

                {queueGroup === "recipe" ? (
                  <select
                    value={queueRecipeSlug}
                    onChange={(e) => setQueueRecipeSlug(e.target.value)}
                    className="mt-2 w-full rounded-xl border border-[var(--border)] bg-black/30 px-4 py-3 text-white"
                  >
                    <option value="">{slugsLoading ? "Loading" : "Select recipe"}</option>

                    {recipeSlugs.map((item) => (
                      <option key={item.slug} value={item.slug}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                ) : null}

                {queueGroup === "guide" ? (
                  <select
                    value={queueGuideSlug}
                    onChange={(e) => setQueueGuideSlug(e.target.value)}
                    className="mt-2 w-full rounded-xl border border-[var(--border)] bg-black/30 px-4 py-3 text-white"
                  >
                    <option value="">{slugsLoading ? "Loading" : "Select guide"}</option>

                    {guideSlugs.map((item) => (
                      <option key={item.slug} value={item.slug}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                ) : null}

                {queueGroup === "store" ? (
                  <select
                    value={queueStoreSlug}
                    onChange={(e) => setQueueStoreSlug(e.target.value)}
                    className="mt-2 w-full rounded-xl border border-[var(--border)] bg-black/30 px-4 py-3 text-white"
                  >
                    <option value="">Select store product</option>

                    {storeSlugs.map((item) => (
                      <option key={item.slug} value={item.slug}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                ) : null}
              </div>

              <div>
                <label className="text-sm font-bold text-[var(--brand-gold)]">
                  Platform
                </label>

                <div className="mt-2 grid grid-cols-3 gap-2">
                  {(["instagram", "pinterest", "facebook", "tiktok", "youtube"] as const).map(
                    (platform) => (
                      <button
                        key={platform}
                        type="button"
                        onClick={() => {
                          setQueuePlatform(platform);
                          if (platform === "pinterest" || queueGroup === "store") {
                            setQueueAssetType("image");
                          } else if (platform === "tiktok" || platform === "youtube") {
                            setQueueAssetType("video");
                          }
                        }}
                        className={`rounded-xl px-4 py-3 text-sm font-bold capitalize ${
                          queuePlatform === platform
                            ? "bg-[var(--brand-gold)] text-black"
                            : "border border-[var(--border)] bg-black/30 text-white"
                        }`}
                      >
                        {platform}
                      </button>
                    )
                  )}
                </div>
              </div>

              <div>
                <label className="text-sm font-bold text-[var(--brand-gold)]">
                  Asset Type
                </label>

                <div className="mt-2 grid grid-cols-2 gap-2">
                  {(["image", "video"] as const).map((asset) => {
                    const disabled =
                      (queuePlatform === "pinterest" && asset === "video") ||
                      ((queuePlatform === "tiktok" || queuePlatform === "youtube") &&
                        asset === "image") ||
                      (queueGroup === "store" && asset === "video");

                    return (
                      <button
                        key={asset}
                        type="button"
                        disabled={disabled}
                        onClick={() => setQueueAssetType(asset)}
                        className={`rounded-xl px-4 py-3 text-sm font-bold capitalize ${
                          queueAssetType === asset
                            ? "bg-[var(--brand-gold)] text-black"
                            : "border border-[var(--border)] bg-black/30 text-white"
                        } disabled:cursor-not-allowed disabled:opacity-40`}
                      >
                        {asset}
                      </button>
                    );
                  })}
                </div>
              </div>

              {queuePlatform === "pinterest" ? (
                <div>
                  <label className="text-sm font-bold text-[var(--brand-gold)]">
                    Pinterest Board
                  </label>

                  <select
                    value={board}
                    onChange={(e) => setBoard(e.target.value)}
                    className="mt-2 w-full rounded-xl border border-[var(--border)] bg-black/30 px-4 py-3 text-white"
                  >
                    <option value="">
                      {boardsLoading ? "Loading" : "Select board"}
                    </option>

                    {boards.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}

              {queuePlatform === "tiktok" ? (
                <div>
                  <label className="text-sm font-bold text-[var(--brand-gold)]">
                    TikTok caption (review required)
                  </label>
                  <textarea
                    value={queueCaption}
                    onChange={(e) => setQueueCaption(e.target.value)}
                    placeholder="Write and review the exact caption that will appear on TikTok"
                    rows={5}
                    className="mt-2 w-full rounded-xl border border-[var(--border)] bg-black/30 px-4 py-3 text-white"
                  />
                  <p className="mt-2 text-xs text-[var(--text-soft)]">
                    TikTok items await your approval and are never sent by the automatic queue.
                  </p>
                </div>
              ) : null}

              <div>
                <label className="text-sm font-bold text-[var(--brand-gold)]">
                  Schedule
                </label>

                <input
                  type="datetime-local"
                  value={scheduledFor}
                  onChange={(e) => setScheduledFor(e.target.value)}
                  className="mt-2 w-full rounded-xl border border-[var(--border)] bg-black/30 px-4 py-3 text-white"
                />

                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setQuickSchedule(inTenMins)}
                    className="rounded-lg border border-[var(--border)] px-3 py-2 text-xs font-semibold text-white"
                  >
                    +10 mins
                  </button>
                  <button
                    type="button"
                    onClick={() => setQuickSchedule(nextHour)}
                    className="rounded-lg border border-[var(--border)] px-3 py-2 text-xs font-semibold text-white"
                  >
                    Next hour
                  </button>
                  <button
                    type="button"
                    onClick={() => setQuickSchedule(tomorrowNine)}
                    className="rounded-lg border border-[var(--border)] px-3 py-2 text-xs font-semibold text-white"
                  >
                    Tomorrow 9am
                  </button>
                  <button
                    type="button"
                    onClick={() => setQuickSchedule(tomorrowSix)}
                    className="rounded-lg border border-[var(--border)] px-3 py-2 text-xs font-semibold text-white"
                  >
                    Tomorrow 6pm
                  </button>
                </div>
              </div>

              {selectedSlugItem ? (
                <div className="rounded-2xl border border-[var(--border)] bg-black/20 p-4 text-sm">
                  <div className="font-bold text-[var(--brand-gold)]">Selected</div>
                  <div className="mt-2 text-white">{selectedSlugItem.label}</div>
                  <div className="mt-1 text-xs text-[var(--text-soft)]">
                    Group: {queueGroup}
                  </div>
                  <div className="mt-1 text-xs text-[var(--text-soft)]">
                    Platform: {queuePlatform}
                  </div>
                  <div className="mt-1 text-xs text-[var(--text-soft)]">
                    Asset: {queueGroup === "store" ? "image" : queueAssetType}
                  </div>
                  {queueGroup === "store" ? (
                    <div className="mt-1 text-xs text-[var(--text-soft)]">
                      Kind: ebook
                    </div>
                  ) : null}
                </div>
              ) : null}

              <div className={`rounded-2xl border p-4 text-sm ${queueBlockers.length ? "border-amber-500/30 bg-amber-500/5" : "border-emerald-500/30 bg-emerald-500/5"}`}>
                <div className={`font-bold ${queueBlockers.length ? "text-amber-200" : "text-emerald-300"}`}>{queueBlockers.length ? "Preflight needs attention" : "Ready to create a reviewable draft"}</div>
                <p className="mt-2 text-xs leading-5 text-[var(--text-soft)]">{queueBlockers.length ? queueBlockers.join(" · ") : "The server will generate the asset, verify its public URL and validate the platform requirements before adding it to the queue."}</p>
              </div>

              <div className="flex flex-wrap gap-3">
                <button
                  onClick={() => queuePost()}
                  disabled={queueLoading || queueBlockers.length > 0}
                  className="rounded-xl bg-[var(--brand-red)] px-6 py-3 font-bold text-white disabled:opacity-50"
                >
                  Queue post
                </button>

                <button
                  onClick={() => runQueue()}
                  disabled={queueLoading}
                  className="rounded-xl border border-[var(--border)] px-6 py-3 font-bold text-[var(--brand-gold)] disabled:opacity-50"
                >
                  Run queue
                </button>
              </div>
            </div>
          </div>

          <div className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-8">
            <h2 className="text-xl font-bold text-[var(--brand-gold)]">
              Quick Actions
            </h2>

            <div className="mt-5 flex flex-wrap gap-3">
              <button
                onClick={() => previewNext7Days()}
                disabled={queueLoading || autoQueueLoading || !board}
                className="rounded-xl bg-[var(--brand-gold)] px-6 py-3 font-bold text-black disabled:opacity-50"
              >
                {autoQueueLoading ? "Building preview..." : "Preview next 7 days"}
              </button>

              <button
                onClick={() => build30()}
                disabled={queueLoading || !board}
                className="rounded-xl bg-[var(--brand-gold)] px-6 py-3 font-bold text-black disabled:opacity-50"
              >
                Build 30 days Pinterest
              </button>

              <button
                onClick={() => regenerateQueuedItems()}
                disabled={queueLoading || queuedItems.length === 0}
                className="rounded-xl border border-[var(--brand-gold)] px-6 py-3 font-bold text-[var(--brand-gold)] disabled:opacity-50"
              >
                {queueLoading ? "Working..." : `Regenerate all queued (${queuedItems.length})`}
              </button>

              {failedRegenerationIds.length > 0 ? (
                <button
                  onClick={() => retryFailedRegenerations()}
                  disabled={queueLoading}
                  className="rounded-xl border border-yellow-500 px-6 py-3 font-bold text-yellow-300 disabled:opacity-50"
                >
                  {queueLoading ? "Retrying..." : `Retry failed regenerations (${failedRegenerationIds.length})`}
                </button>
              ) : null}

              <button
                onClick={() => clearQueue()}
                disabled={queueLoading}
                className="rounded-xl border border-red-500 px-6 py-3 font-bold text-red-400 disabled:opacity-50"
              >
                Clear queue
              </button>

              <button
                type="button"
                onClick={() => setShowDebug((v) => !v)}
                className="rounded-xl border border-[var(--border)] px-6 py-3 font-bold text-white"
              >
                {showDebug ? "Hide debug" : "Show debug"}
              </button>
            </div>

            <pre className="mt-5 min-h-[160px] rounded-xl bg-black/30 p-5 text-xs whitespace-pre-wrap">
              {log}
            </pre>
          </div>

          {showDebug ? (
            <div className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-8">
              <h2 className="text-xl font-bold text-[var(--brand-gold)]">
                Raw API Debug
              </h2>

              <pre className="mt-4 min-h-[240px] overflow-auto rounded-xl bg-black/30 p-5 text-xs whitespace-pre-wrap text-left">
                {debugResponse || "No response captured yet."}
              </pre>
            </div>
          ) : null}
        </div>

        <div className="space-y-8">
          <section id="publishing-queue" className="scroll-mt-32 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-8">
            <div className="flex items-center justify-between gap-4">
              <h2 className="text-xl font-bold text-[var(--brand-gold)]">
                {awaitingOnly ? "Awaiting approval" : "Queued"}
              </h2>
              <span className="rounded-full border border-yellow-500/40 bg-yellow-500/10 px-3 py-1 text-xs font-semibold uppercase tracking-[0.14em] text-yellow-300">
                {visibleQueued.length}
              </span>
            </div>

            <button type="button" aria-pressed={awaitingOnly} disabled={batchBusy} onClick={() => {
              setAwaitingOnly(value => !value);
              setSelectedIds(new Set());
            }} className="mt-3 rounded-lg border border-white/15 px-3 py-2 text-sm font-bold text-[var(--brand-gold)]">
              {awaitingOnly ? "Show all queued posts" : "Show posts awaiting approval"}
            </button>
            <div className="mt-4 flex flex-wrap items-center gap-2" role="group" aria-label="Queued post actions">
              <span className="w-full text-sm text-[var(--text-soft)]">{selectedQueued.length} selected</span>
              <button type="button" disabled={batchBusy || queueReadFailed || !selectedPending.length} onClick={() => void runBatch("approve", selectedPending)} className="rounded-lg bg-[var(--brand-gold)] px-3 py-2 text-sm font-bold text-black disabled:opacity-50">
                Approve selected
              </button>
              <button type="button" disabled={batchBusy || queueReadFailed || !pendingApproval.length} onClick={() => void runBatch("approve", pendingApproval)} className="rounded-lg border border-[var(--brand-gold)]/50 px-3 py-2 text-sm font-bold text-[var(--brand-gold)] disabled:opacity-50">
                Approve all ({pendingApproval.length})
              </button>
              <button type="button" disabled={batchBusy || queueReadFailed || !selectedQueued.length} onClick={() => void runBatch("remove", selectedQueued)} className="rounded-lg border border-red-500/50 px-3 py-2 text-sm font-bold text-red-200 disabled:opacity-50">
                Remove selected
              </button>
            </div>
            <p className="mt-2 text-sm text-[var(--text-soft)]" role="status">
              {batchStatus?.section === "queued" ? batchStatus.message : ""}
            </p>
            <div className="mt-5 space-y-4">
              {visibleQueued.length ? (
                visibleQueued.map((item) => renderItemCard(item))
              ) : (
                <div className="rounded-xl border border-[var(--border)] bg-black/20 px-4 py-10 text-center text-sm text-[var(--text-soft)]">
                  {queueReadFailed ? "Queue unavailable." : awaitingOnly ? "No posts awaiting approval." : "No queued items."}
                </div>
              )}
            </div>
          </section>

          <section className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-8">
            <div className="flex items-center justify-between gap-4">
              <h2 className="text-xl font-bold text-[var(--brand-gold)]">
                Failed
              </h2>
              <span className="rounded-full border border-red-500/40 bg-red-500/10 px-3 py-1 text-xs font-semibold uppercase tracking-[0.14em] text-red-300">
                {failedItems.length}
              </span>
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-2" role="group" aria-label="Failed post actions">
              <SelectAllPosts
                label="Select all failed posts"
                total={failedItems.length}
                selected={selectedFailed.length}
                disabled={batchBusy || queueReadFailed}
                onChange={(checked) => toggleSectionSelection(failedItems, checked)}
              />
              <button type="button" disabled={batchBusy || queueReadFailed || !selectedFailed.length} onClick={() => void runBatch("retry", selectedFailed)} className="rounded-lg bg-[var(--brand-gold)] px-3 py-2 text-sm font-bold text-black disabled:opacity-50">
                Retry selected
              </button>
              <button type="button" disabled={batchBusy || queueReadFailed || !failedItems.length} onClick={() => void runBatch("retry", failedItems)} className="rounded-lg border border-[var(--brand-gold)]/50 px-3 py-2 text-sm font-bold text-[var(--brand-gold)] disabled:opacity-50">
                Retry all ({failedItems.length})
              </button>
              <button type="button" disabled={batchBusy || queueReadFailed || !selectedFailed.length} onClick={() => void runBatch("remove", selectedFailed)} className="rounded-lg border border-red-500/50 px-3 py-2 text-sm font-bold text-red-200 disabled:opacity-50">
                Remove selected
              </button>
            </div>
            <p className="mt-2 text-sm text-[var(--text-soft)]" role="status">
              {batchStatus?.section === "failed" ? batchStatus.message : "Bulk retries go back to Awaiting approval."}
            </p>
            <div className="mt-5 space-y-4">
              {failedItems.length ? (
                failedItems.map((item) => renderItemCard(item))
              ) : (
                <div className="rounded-xl border border-[var(--border)] bg-black/20 px-4 py-10 text-center text-sm text-[var(--text-soft)]">
                  No failed items.
                </div>
              )}
            </div>
          </section>

          <section className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-8">
            <div className="flex items-center justify-between gap-4">
              <h2 className="text-xl font-bold text-[var(--brand-gold)]">
                {showHiddenPosts ? "Hidden posted items" : "Posted Recently"}
              </h2>
              <span className="rounded-full border border-emerald-500/40 bg-emerald-500/10 px-3 py-1 text-xs font-semibold uppercase tracking-[0.14em] text-emerald-300">
                {visiblePosted.length}
              </span>
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-2" role="group" aria-label="Posted item actions">
              <SelectAllPosts
                label={showHiddenPosts ? "Select all hidden posted items" : "Select all recently posted items"}
                total={visiblePosted.length}
                selected={selectedPosted.length}
                disabled={batchBusy || queueReadFailed}
                onChange={(checked) => toggleSectionSelection(visiblePosted, checked)}
              />
              <button type="button" disabled={batchBusy || queueReadFailed || !selectedPosted.length} onClick={() => void runBatch(showHiddenPosts ? "restore" : "hide", selectedPosted)} className="rounded-lg bg-[var(--brand-gold)] px-3 py-2 text-sm font-bold text-black disabled:opacity-50">
                {showHiddenPosts ? "Restore selected" : "Hide selected"}
              </button>
              <button type="button" disabled={batchBusy || queueReadFailed || !visiblePosted.length} onClick={() => void runBatch(showHiddenPosts ? "restore" : "hide", visiblePosted)} className="rounded-lg border border-[var(--brand-gold)]/50 px-3 py-2 text-sm font-bold text-[var(--brand-gold)] disabled:opacity-50">
                {showHiddenPosts ? "Restore all" : "Hide all"} ({visiblePosted.length})
              </button>
              {(showHiddenPosts || hiddenPostCount > 0) && <button type="button" disabled={batchBusy} onClick={() => {
                setSelectedIds(previous => new Set([...previous].filter(id => !postedItems.some(item => item.id === id))));
                setShowHiddenPosts(value => !value);
              }} className="rounded-lg border border-white/15 px-3 py-2 text-sm font-bold text-white disabled:opacity-50">
                {showHiddenPosts ? "Show recent posts" : `Show hidden (${hiddenPostCount})`}
              </button>}
            </div>
            <p className="mt-2 text-sm text-[var(--text-soft)]" role="status">
              {batchStatus?.section === "posted" ? batchStatus.message : "Hiding items only changes this list."}
            </p>
            <div className="mt-5 space-y-4">
              {visiblePosted.length ? (
                visiblePosted.map((item) => renderItemCard(item))
              ) : (
                <div className="rounded-xl border border-[var(--border)] bg-black/20 px-4 py-10 text-center text-sm text-[var(--text-soft)]">
                  {showHiddenPosts ? "No hidden posted items." : "No visible posted items."}
                </div>
              )}
            </div>
          </section>
        </div>
      </section>

      {weekPlan.length > 0 ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" role="dialog" aria-modal="true" aria-labelledby="week-plan-title">
          <div className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl">
            <div className="border-b border-[var(--border)] p-6 sm:p-8">
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-[var(--brand-gold)]">Review before queueing</p>
              <h2 id="week-plan-title" className="mt-2 text-2xl font-bold text-white">Next 7 days · {weekPlan.length} posts</h2>
              <p className="mt-2 text-sm text-[var(--text-soft)]">Nothing has been queued yet. Check the recipes, platforms and publishing times below.</p>
            </div>

            <div className="overflow-y-auto p-4 sm:p-6">
              <div className={`mb-5 rounded-2xl border p-4 ${weekPlanReadiness.blockers.length ? "border-red-500/30 bg-red-500/10" : "border-emerald-500/30 bg-emerald-500/10"}`}>
                <div className={`font-bold ${weekPlanReadiness.blockers.length ? "text-red-200" : "text-emerald-200"}`}>
                  {weekPlanReadiness.blockers.length ? "Resolve before queueing" : "Planned platforms are ready"}
                </div>
                {weekPlanReadiness.blockers.length ? (
                  <ul className="mt-2 space-y-1 text-sm text-red-100">{weekPlanReadiness.blockers.map((message) => <li key={message}>• {message}</li>)}</ul>
                ) : null}
                {weekPlanReadiness.advisories.length ? (
                  <div className="mt-3 border-t border-white/10 pt-3 text-sm text-[var(--text-soft)]">
                    {weekPlanReadiness.advisories.map((message) => <div key={message}>• {message}</div>)}
                  </div>
                ) : null}
              </div>
              <div className="space-y-2">
                {weekPlan.map((item) => (
                  <div key={`${item.day}-${item.platform}-${item.scheduledFor}-${item.slug}`} className="grid gap-2 rounded-xl border border-[var(--border)] bg-black/20 p-4 text-sm sm:grid-cols-[4rem_1fr_8rem_10rem] sm:items-center">
                    <span className="font-bold text-[var(--brand-gold)]">Day {item.day}</span>
                    <span className="min-w-0">
                      <span className="block truncate font-semibold text-white">{item.title}</span>
                      <span className="block truncate text-xs text-[var(--text-soft)]">{item.slug}</span>
                    </span>
                    <span className={`w-fit rounded-full border px-2 py-1 text-[10px] font-bold uppercase tracking-wider ${platformClasses(item.platform)}`}>{item.platform}</span>
                    <span className="text-white">{new Date(item.scheduledFor).toLocaleString("en-GB", { weekday: "short", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-col-reverse gap-3 border-t border-[var(--border)] p-6 sm:flex-row sm:justify-end">
              <button type="button" onClick={() => { setWeekPlan([]); setWeekPlanStartDate(""); setLog("7-day plan cancelled. Nothing was queued."); }} disabled={autoQueueLoading} className="rounded-xl border border-[var(--border)] px-6 py-3 font-bold text-white disabled:opacity-50">Cancel</button>
              <button type="button" onClick={() => confirmNext7Days()} disabled={autoQueueLoading || weekPlanReadiness.blockers.length > 0} className="rounded-xl bg-[var(--brand-gold)] px-6 py-3 font-bold text-black disabled:opacity-50">
                {autoQueueLoading ? "Queueing posts..." : `Confirm and queue ${weekPlan.length} posts`}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
}
