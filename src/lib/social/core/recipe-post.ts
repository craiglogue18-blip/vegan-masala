import type { QueueItem } from "@/lib/social/core/queue";

const SITE_ORIGIN = "https://www.vegan-masala.com";

export function isRecipePost(item: Pick<QueueItem, "slug" | "url" | "contentType">) {
  if (!item.slug || !item.url || (item.contentType && item.contentType !== "recipe")) return false;
  try {
    const destination = new URL(item.url, SITE_ORIGIN);
    return (
      (destination.origin === SITE_ORIGIN || destination.origin === "https://vegan-masala.com") &&
      !destination.username && !destination.password &&
      destination.pathname.replace(/\/$/, "") === `/recipes/${item.slug}`
    );
  } catch {
    return false;
  }
}
