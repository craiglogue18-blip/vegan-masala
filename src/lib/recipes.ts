// src/lib/recipes.ts
import fs from "node:fs";
import path from "node:path";
import matter from "gray-matter";
import { recipeEditorialCopy } from "@/lib/recipeEditorial";
import { applySafeRecipeDefaults } from "@/lib/recipeAppDefaults";
import { isRecipeReadyForIndex } from "@/lib/recipeQuality";

export const RECIPES_DIR = path.join(process.cwd(), "content", "recipes");

type KitchenNote = {
  heading: string;
  body: string;
  image: string;
  imageAlt: string;
  caption: string;
};

export type Recipe = {
  // frontmatter
  title: string;
  slug: string;
  description?: string;
  image?: string;
  imageVersion?: number | string;
  video?: string;
  videoPoster?: string;
  videoDuration?: string;
  cuisine?: string;
  prepMinutes?: number;
  cookMinutes?: number;
  diet?: string[];
  tags?: string[];
  mealTypes?: string[];
  plannerTags?: string[];
  publishedAt?: string;
  updatedAt?: string;
  indexable?: boolean;
  publisherManaged?: boolean;

  // optional extra frontmatter
  serves?: number;
  servings?: number;
  spice?: string;
  spiceLevel?: string;

  // new editorial/frontmatter fields
  introNote?: string;
  kitchenNote?: KitchenNote;
  servingSuggestion?: string;
  socialHook?: string;

  // arrays
  ingredients?: string[];
  instructions?: string[];
  stepVideos?: (string | null)[];
  notes?: string[];

  raw: string;
  content: string;

  // markdown fallbacks
  ingredientsMarkdown?: string;
  methodMarkdown?: string;
  notesMarkdown?: string;
};

export function getPublicRecipes() {
  return getAllRecipes().filter(isRecipeReadyForIndex);
}

function safeNumber(v: unknown): number | undefined {
  if (typeof v === "number" && Number.isFinite(v)) return v;

  if (typeof v === "string") {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }

  return undefined;
}

function safeStringArray(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) return undefined;

  const arr = v
    .map((x) => (typeof x === "string" ? x : String(x)))
    .map((s) => s.trim())
    .filter(Boolean);

  return arr.length ? arr : undefined;
}

function safeOptionalStringArray(v: unknown): (string | null)[] | undefined {
  if (!Array.isArray(v)) return undefined;

  const arr = v.map((item) => {
    if (typeof item !== "string") return null;
    const value = item.trim();
    return value || null;
  });

  return arr.some(Boolean) ? arr : undefined;
}

function readRecipeFile(filePath: string) {
  const raw = fs.readFileSync(filePath, "utf8");

  const { data, content } = matter(raw);

  return {
    raw,
    data: (data ?? {}) as Record<string, unknown>,
    content: content ?? "",
  };
}

/**
 * Extract markdown between headings
 */
function extractSection(body: string, headingNames: string[]) {
  const names = headingNames
    .map((h) => h.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|");

  const startRe = new RegExp(`^#{2,3}\\s*(${names})\\s*$`, "im");
  const startMatch = startRe.exec(body);

  if (!startMatch) return undefined;

  const startIdx = startMatch.index + startMatch[0].length;
  const rest = body.slice(startIdx);
  const nextHeadingRe = /^#{1,3}\s+.+$/im;
  const nextMatch = nextHeadingRe.exec(rest);

  const section = nextMatch ? rest.slice(0, nextMatch.index) : rest;
  const cleaned = section.trim();

  return cleaned.length ? cleaned : undefined;
}

function buildRecipeFromFile(file: string): Recipe | null {
  const filePath = path.join(RECIPES_DIR, file);

  if (!fs.existsSync(filePath)) return null;

  const { raw, data, content } = readRecipeFile(filePath);

  const title = typeof data.title === "string" ? data.title : "";
  const slug =
    typeof data.slug === "string" ? data.slug : file.replace(/\.mdx?$/i, "");

  if (!title || !slug) return null;

  const prepMinutes = safeNumber(data.prepMinutes);
  const cookMinutes = safeNumber(data.cookMinutes);
  const note = typeof data.kitchenNote === "object" && data.kitchenNote
    ? data.kitchenNote as Record<string, unknown>
    : null;
  const kitchenNote = note
    && ["heading", "body", "image", "imageAlt", "caption"].every(
      (field) => {
        const value = note[field];
        return typeof value === "string" && value.trim();
      },
    )
    && typeof note.image === "string"
    && /^\/images\/recipe-notes\/[a-z0-9-]+\.jpg$/.test(note.image)
      ? note as KitchenNote
      : undefined;

  const recipe: Recipe = {
    title,
    slug,

    description:
      typeof data.description === "string" ? data.description : undefined,

    image: typeof data.image === "string" ? data.image : undefined,

    imageVersion:
      typeof data.imageVersion === "number" || typeof data.imageVersion === "string"
        ? data.imageVersion
        : undefined,

    video: typeof data.video === "string" ? data.video : undefined,

    videoPoster:
      typeof data.videoPoster === "string" ? data.videoPoster : undefined,

    videoDuration:
      typeof data.videoDuration === "string" ? data.videoDuration : undefined,

    cuisine: typeof data.cuisine === "string" ? data.cuisine : undefined,

    prepMinutes,
    cookMinutes,
    kitchenNote,

    diet: Array.isArray(data.diet)
      ? (data.diet.filter(Boolean).map(String) as string[])
      : undefined,

    tags: Array.isArray(data.tags)
      ? (data.tags.filter(Boolean).map(String) as string[])
      : undefined,

    mealTypes: safeStringArray(data.mealTypes),
    plannerTags: safeStringArray(data.plannerTags),

    publishedAt:
      typeof data.publishedAt === "string" ? data.publishedAt : undefined,

    updatedAt:
      typeof data.updatedAt === "string" ? data.updatedAt : undefined,

    indexable: data.indexable !== false,

    serves: safeNumber(data.serves),
    servings: safeNumber(data.servings),

    spice: typeof data.spice === "string" ? data.spice : undefined,

    spiceLevel:
      typeof data.spiceLevel === "string" ? data.spiceLevel : undefined,

    introNote:
      typeof data.introNote === "string" ? data.introNote : undefined,

    servingSuggestion:
      typeof data.servingSuggestion === "string"
        ? data.servingSuggestion
        : undefined,

    socialHook:
      typeof data.socialHook === "string" ? data.socialHook : undefined,

    ingredients: safeStringArray(data.ingredients),
    instructions: safeStringArray(data.instructions),
    stepVideos: safeOptionalStringArray(data.stepVideos),
    notes: safeStringArray(data.notes),

    raw,
    content,
  };

  const editorialCopy = recipeEditorialCopy[slug];
  if (editorialCopy) {
    recipe.description = editorialCopy.description;
    if (editorialCopy.introNote) recipe.introNote = editorialCopy.introNote;
  }

  recipe.ingredientsMarkdown = extractSection(content, [
    "Ingredients",
    "ingredients",
  ]);

  recipe.methodMarkdown = extractSection(content, [
    "Method",
    "method",
    "Instructions",
    "instructions",
  ]);

  recipe.notesMarkdown = extractSection(content, [
    "Notes",
    "notes",
    "Tips",
    "tips",
  ]);

  return applySafeRecipeDefaults(recipe);
}

export function getAllRecipeSlugs() {
  if (!fs.existsSync(RECIPES_DIR)) return [];

  return fs
    .readdirSync(RECIPES_DIR)
    .filter((f) => f.endsWith(".mdx") || f.endsWith(".md"))
    .map((f) => {
      const filePath = path.join(RECIPES_DIR, f);
      const { data } = readRecipeFile(filePath);

      const slug =
        typeof data.slug === "string" ? data.slug : f.replace(/\.mdx?$/i, "");

      return slug;
    });
}

export function getAllRecipes(): Recipe[] {
  if (!fs.existsSync(RECIPES_DIR)) return [];

  const files = fs
    .readdirSync(RECIPES_DIR)
    .filter((f) => f.endsWith(".mdx") || f.endsWith(".md"));

  const recipes = files.map((f) => buildRecipeFromFile(f)).filter(Boolean) as Recipe[];

  recipes.sort((a, b) => (b.publishedAt ?? "").localeCompare(a.publishedAt ?? ""));

  return recipes;
}

export function getRecipeBySlug(slug: string): Recipe | null {
  if (!slug) return null;
  if (!fs.existsSync(RECIPES_DIR)) return null;

  const files = fs
    .readdirSync(RECIPES_DIR)
    .filter((f) => f.endsWith(".mdx") || f.endsWith(".md"));

  for (const file of files) {
    const filePath = path.join(RECIPES_DIR, file);
    const { data } = readRecipeFile(filePath);

    const fmSlug =
      typeof data.slug === "string" ? data.slug : file.replace(/\.mdx?$/i, "");

    if (fmSlug === slug) {
      return buildRecipeFromFile(file);
    }
  }

  return null;
}
