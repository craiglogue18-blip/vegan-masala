import "server-only";

import { kv } from "@vercel/kv";
import { unstable_cache } from "next/cache";
import { configured } from "@/lib/publisher/content";
import { getRecipeImage } from "@/lib/recipeimages";
import type { KitchenSocialPost } from "@/lib/kitchen-social-posts";
import type { Recipe } from "@/lib/recipes";

export const KITCHEN_SHOWCASE_TAG = "homepage-kitchen-showcase";
const STORAGE_KEY = "homepage:kitchen-showcase:v1";
const MAX_PICKS = 3;
const DEFAULT_SLUGS = [
  "vegetable-bhuna-north-indian-vegetable-curry",
  "vegan-garlic-naan",
  "vegan-chicken-tikka-masala",
];
const featuredTips: Record<string, string> = {
  "vegetable-bhuna-north-indian-vegetable-curry": "Let the tomato masala turn glossy before you fold the cooked vegetables back in.",
  "vegan-garlic-naan": "Look for bubbles, then lift an edge to check for golden-brown spots before you flip.",
  "vegan-chicken-tikka-masala": "Give the tomato purée a minute in the pan with the onions and spices before adding the liquids.",
};

export type KitchenShowcaseCard = {
  slug: string;
  title: string;
  tip: string;
  image: string;
  imageAlt: string;
  posts: KitchenSocialPost[];
};

function checkSlugs(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > MAX_PICKS || value.some(slug => typeof slug !== "string" || !/^[a-z0-9-]+$/.test(slug))) {
    throw new Error("Invalid homepage picks");
  }
  return [...new Set(value)];
}

export async function readKitchenPicks() {
  if (!configured()) return [...DEFAULT_SLUGS];
  return checkSlugs((await kv.get(STORAGE_KEY)) ?? DEFAULT_SLUGS);
}

const cachedPicks = unstable_cache(readKitchenPicks, ["homepage-kitchen-showcase-v1"], {
  tags: [KITCHEN_SHOWCASE_TAG],
  revalidate: 60,
});

export async function readPublicKitchenPicks() {
  if (!configured()) return [...DEFAULT_SLUGS];
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      cachedPicks(),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("Homepage picks timed out")), 1500); }),
    ]);
  } catch {
    return [...DEFAULT_SLUGS];
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function updateKitchenPick(slug: string, action: "feature" | "remove") {
  const saved = await kv.eval<[string, string, string, number], unknown>(`
    local raw = redis.call('GET', KEYS[1]) or ARGV[1]
    local current = cjson.decode(raw)
    local slug, action, cap = ARGV[2], ARGV[3], tonumber(ARGV[4])
    local next = {}
    if action == 'feature' then table.insert(next, slug) end
    for _, pick in ipairs(current) do
      if pick ~= slug and #next < cap then table.insert(next, pick) end
    end
    local encoded = (#next == 0) and '[]' or cjson.encode(next)
    redis.call('SET', KEYS[1], encoded)
    return encoded
  `, [STORAGE_KEY], [JSON.stringify(DEFAULT_SLUGS), slug, action, MAX_PICKS]);
  return checkSlugs(saved);
}

export function buildKitchenCards(
  slugs: string[],
  publicRecipes: Recipe[],
  socialPosts: Record<string, KitchenSocialPost[]>,
): KitchenShowcaseCard[] {
  const recipes = new Map(publicRecipes.map(recipe => [recipe.slug, recipe]));
  return slugs.flatMap(slug => {
    const recipe = recipes.get(slug);
    if (!recipe?.video) return [];
    const note = recipe.kitchenNote;
    return [{
      slug,
      title: recipe.title,
      tip: featuredTips[slug] || note?.heading || recipe.description || "Cook along with Craig and follow the written steps.",
      image: note?.image || getRecipeImage(slug),
      imageAlt: note?.imageAlt || recipe.title,
      posts: Object.hasOwn(socialPosts, slug) ? socialPosts[slug] : [],
    }];
  });
}
