import { kv } from '@vercel/kv';
import { unstable_cache, revalidateTag, revalidatePath } from 'next/cache';
import { cache } from 'react';
import { connection } from 'next/server';
import { createHash } from 'node:crypto';
import { getAllRecipes, getRecipeBySlug, type Recipe } from '@/lib/recipes';
import type { Content } from './content';

export const CATALOGUE_KEY = 'publisher:v1:catalogue';
export const CATALOGUE_TAG = 'publisher:catalogue:v1';
export type RecipeState = 'draft' | 'live' | 'removed';
export type NewRecipe = { description: string; prepMinutes: number; cookMinutes: number; servings: number; seed: Content };
export type CatalogueEntry = { origin: 'source' | 'new'; state: RecipeState; metadata?: NewRecipe };
export type Catalogue = { revision: string; entries: Record<string, CatalogueEntry> };
export const emptyCatalogue = (): Catalogue => ({ revision: '', entries: {} });
export function validRecipeSlug(slug: unknown): slug is string {
  return typeof slug === 'string' && slug.length <= 100 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)
    && !['collections', 'vegan-indian-curry-recipes', 'vegan-indian-dal-recipes'].includes(slug);
}
export function checkNewMetadata(value: unknown): NewRecipe {
  const v = value as NewRecipe;
  if (!v || typeof v.description !== 'string' || !v.description.trim() || v.description.length > 2000) throw Error('Enter a description (maximum 2,000 characters)');
  for (const field of ['prepMinutes', 'cookMinutes', 'servings'] as const) {
    if (!Number.isInteger(v[field]) || v[field] < (field === 'servings' ? 1 : 0) || v[field] > 1440) throw Error('Check cooking times and servings');
  }
  const seed = v.seed;
  if (!seed || typeof seed.title !== 'string' || !seed.title.trim() || seed.title.length > 180 || typeof seed.image !== 'string' || typeof seed.video !== 'string'
    || !Array.isArray(seed.ingredients) || !Array.isArray(seed.instructions)
    || [seed.ingredients, seed.instructions].some(rows => !rows.length || rows.length > 150 || rows.some(row => typeof row !== 'string' || !row.trim() || row.length > 4000))) throw Error('Invalid new recipe content');
  return { description: v.description.trim(), prepMinutes: v.prepMinutes, cookMinutes: v.cookMinutes, servings: v.servings, seed };
}
export function checkedCatalogue(value: unknown): Catalogue {
  if (value === null) return emptyCatalogue();
  const v = value as Catalogue;
  if (!v || typeof v.revision !== 'string' || !v.revision || !v.entries || typeof v.entries !== 'object' || Array.isArray(v.entries)) throw Error('Invalid recipe catalogue');
  const entries: Record<string, CatalogueEntry> = {};
  for (const [slug, entry] of Object.entries(v.entries)) {
    if (!validRecipeSlug(slug) || !entry || !['source', 'new'].includes(entry.origin) || !['draft', 'live', 'removed'].includes(entry.state)
      || (entry.origin === 'source' && entry.state !== 'removed')) throw Error('Invalid recipe catalogue entry');
    entries[slug] = { origin: entry.origin, state: entry.state, ...(entry.origin === 'new' ? { metadata: checkNewMetadata(entry.metadata) } : {}) };
  }
  return { revision: v.revision, entries };
}
export async function readCatalogueFresh(): Promise<Catalogue> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const values = await Promise.race([
      kv.mget<unknown[]>(CATALOGUE_KEY),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Error('Recipe catalogue storage timed out')), 5000); }),
    ]);
    if (!Array.isArray(values) || values.length !== 1) throw Error('Invalid recipe catalogue response');
    return checkedCatalogue(values[0]);
  } finally { if (timer !== undefined) clearTimeout(timer); }
}
const cachedCatalogue = unstable_cache(readCatalogueFresh,
  ['publisher-catalogue-v1', createHash('sha256').update(process.env.KV_REST_API_URL || '').digest('hex')],
  { revalidate: 60, tags: [CATALOGUE_TAG] });
export const publicCatalogue = cache(async () => {
  await connection();
  if (!process.env.KV_REST_API_URL || !process.env.KV_REST_API_TOKEN) throw Error('Recipe catalogue storage is not configured');
  // Never substitute an empty manifest after a read failure: removed recipes
  // must not reappear. Next retains a successful snapshot on failed refreshes.
  return cachedCatalogue();
});
export function newRecipeBase(slug: string, entry: CatalogueEntry): Recipe {
  if (entry.origin !== 'new' || !entry.metadata) throw Error('Missing new recipe');
  const {seed,...metadata}=entry.metadata;
  return { slug, ...metadata, ...seed, raw: '', content: '', indexable: true, publisherManaged: true, diet: ['vegan'] };
}
export function adminRecipe(slug: string, catalogue: Catalogue): Recipe | null {
  const entry = catalogue.entries[slug];
  return entry?.origin === 'new' ? newRecipeBase(slug, entry) : getRecipeBySlug(slug);
}
export function adminRecipes(catalogue: Catalogue): Recipe[] {
  return [...getAllRecipes(), ...Object.entries(catalogue.entries).filter(([, e]) => e.origin === 'new').map(([slug, e]) => newRecipeBase(slug, e))];
}
export function refreshCatalogue() {
  // Expire immediately rather than deliberately serving a removed recipe once.
  revalidateTag(CATALOGUE_TAG, { expire: 0 });
  revalidatePath('/', 'layout');
}
