import { getPublicRecipes } from "@/lib/recipes";
import { publishedRecipes } from "@/lib/publisher/content";

import MealPlanner, { type PlannerView } from "./MealPlanner";

export default async function PlannerPage({ view }: { view: PlannerView }) {
  const recipes = (await publishedRecipes(getPublicRecipes())).map((recipe) => ({
    slug: recipe.slug,
    title: recipe.title,
    description: recipe.description,
    image: recipe.image,
    prepMinutes: recipe.prepMinutes,
    cookMinutes: recipe.cookMinutes,
    tags: recipe.tags ?? [],
    mealTypes: recipe.mealTypes ?? [],
    plannerTags: recipe.plannerTags ?? [],
    ingredients: recipe.ingredients ?? [],
    servings: recipe.servings,
    spiceLevel: recipe.spiceLevel ?? recipe.spice,
  }));

  return <MealPlanner recipes={recipes} view={view} />;
}
