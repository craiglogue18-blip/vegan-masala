export const dynamic = "force-dynamic";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { getWebsiteRecipe as publishedRecipe } from "@/lib/publisher/website";

import CookingMode from "./CookingMode";

function extractList(block: string | undefined, numbered: boolean) {
  if (!block) return [];
  const pattern = numbered ? /^\d+\.\s+/ : /^-+\s+/;
  return block.split("\n").map((line) => line.trim()).filter((line) => pattern.test(line)).map((line) => line.replace(pattern, "").trim()).filter(Boolean);
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const recipe = await publishedRecipe(slug);
  return {
    title: recipe ? `Cook ${recipe.title} | Vegan Masala` : "Cooking mode | Vegan Masala",
    robots: { index: false, follow: true },
  };
}

export default async function CookingPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ batch?: string }> }) {
  const { slug } = await params;
  const { batch } = await searchParams;
  const recipe = await publishedRecipe(slug);
  if (!recipe) notFound();

  const ingredients = recipe.ingredients?.length ? recipe.ingredients : extractList(recipe.ingredientsMarkdown, false);
  const steps = recipe.instructions?.length ? recipe.instructions : extractList(recipe.methodMarkdown, true);

  return <CookingMode batchMultiplier={batch === "2" ? 2 : 1} recipe={{ slug: recipe.slug, title: recipe.title, image: recipe.image, ingredients, steps, stepVideos: recipe.stepVideos, totalMinutes: (recipe.prepMinutes ?? 0) + (recipe.cookMinutes ?? 0) }} />;
}
