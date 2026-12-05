import { getAllRecipes, getRecipeBySlug } from '@/lib/recipes';
import { isRecipeReadyForIndex } from '@/lib/recipeQuality';
import { publicCatalogue, newRecipeBase } from './catalogue';
import { publishedRecipes } from './content';

export async function getWebsiteRecipes() {
  const catalogue = await publicCatalogue();
  const source = getAllRecipes().filter(r => !catalogue.entries[r.slug] && isRecipeReadyForIndex(r));
  const added = Object.entries(catalogue.entries).filter(([, entry]) => entry.origin === 'new' && entry.state === 'live').map(([slug, entry]) => newRecipeBase(slug, entry));
  return publishedRecipes([...source, ...added]);
}
export async function getWebsiteRecipe(slug: string) {
  const catalogue = await publicCatalogue();
  const entry = catalogue.entries[slug];
  if (entry && entry.state !== 'live') return null;
  const base = entry?.origin === 'new' ? newRecipeBase(slug, entry) : getRecipeBySlug(slug);
  if (!base) return null;
  return (await publishedRecipes([base]))[0] ?? null;
}
