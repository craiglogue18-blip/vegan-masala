import "server-only";

import { unstable_cache } from "next/cache";
import { configured } from "@/lib/publisher/content";
import { allQueueItems, type QueueItem } from "@/lib/social/core/queue";
import { isRecipePost } from "@/lib/social/core/recipe-post";

const POST_LINKS = {
  facebook: { name: "Facebook", hosts: ["www.facebook.com", "facebook.com", "m.facebook.com"], path: /^\/(?:reels?\/\d+|[\w.]+\/(?:posts|videos)\/[\w-]+)\/?$/ },
  instagram: { name: "Instagram", hosts: ["www.instagram.com", "instagram.com"], path: /^\/(?:p|reel|tv)\/[\w-]+\/?$/ },
  pinterest: { name: "Pinterest", hosts: ["www.pinterest.com", "pinterest.com", "uk.pinterest.com"], path: /^\/pin\/\d+\/?$/ },
  youtube: { name: "YouTube", hosts: ["www.youtube.com", "youtube.com", "youtu.be"], path: /^\/(?:shorts\/[\w-]{11}|[\w-]{11})\/?$/ },
  tiktok: { name: "TikTok", hosts: ["www.tiktok.com", "tiktok.com"], path: /^\/@[\w.]+\/video\/\d+\/?$/ },
} as const satisfies Record<QueueItem["platform"], { name: string; hosts: readonly string[]; path: RegExp }>;

export type KitchenSocialPost = { platform: (typeof POST_LINKS)[keyof typeof POST_LINKS]["name"]; href: string };

function postLink(item: QueueItem): KitchenSocialPost | null {
  const platform = POST_LINKS[item.platform];
  if (!platform || !item.publishedUrl) return null;
  try {
    const href = item.platform === "facebook"
      ? new URL(item.publishedUrl, "https://www.facebook.com")
      : new URL(item.publishedUrl);
    const hosts: readonly string[] = platform.hosts;
    if (href.protocol !== "https:" || href.username || href.password || href.port || !hosts.includes(href.hostname)) return null;
    const query = new URLSearchParams();
    if (item.platform === "youtube" && /^\/watch\/?$/.test(href.pathname)) {
      const videoId = href.searchParams.get("v");
      if (!videoId || !/^[\w-]{11}$/.test(videoId)) return null;
      query.set("v", videoId);
    } else if (item.platform === "facebook" && /^\/watch\/?$/.test(href.pathname)) {
      const videoId = href.searchParams.get("v");
      if (!videoId || !/^\d+$/.test(videoId)) return null;
      query.set("v", videoId);
    } else if (!platform.path.test(href.pathname)) {
      return null;
    }
    href.search = query.toString();
    href.hash = "";
    return { platform: platform.name, href: href.toString() };
  } catch {
    return null;
  }
}

export function selectKitchenSocialPosts(slugs: string[], queue: QueueItem[]) {
  const allowed = new Set(slugs);
  const newestFirst = queue.filter(item => item.status === "posted" && allowed.has(item.slug) && isRecipePost(item))
    .sort((a, b) => (b.postedAt || b.scheduledFor).localeCompare(a.postedAt || a.scheduledFor));
  const result = new Map<string, KitchenSocialPost[]>();
  for (const item of newestFirst) {
    const link = postLink(item);
    if (!link) continue;
    const links = result.get(item.slug) ?? [];
    if (links.some(post => post.platform === link.platform)) continue;
    links.push(link);
    result.set(item.slug, links);
  }
  return Object.fromEntries(result);
}

const cachedSocialPosts = unstable_cache(async (slugs: string[]) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const queue = await Promise.race([
      allQueueItems(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Social post lookup timed out")), 2000);
      }),
    ]);
    return selectKitchenSocialPosts(slugs, queue);
  } finally {
    if (timer) clearTimeout(timer);
  }
}, ["homepage-kitchen-social-posts-v2"], { revalidate: 300 });

export async function readKitchenSocialPosts(slugs: string[]): Promise<Record<string, KitchenSocialPost[]>> {
  if (!slugs.length || !configured()) return {};
  try {
    return await cachedSocialPosts(slugs);
  } catch {
    return {};
  }
}
