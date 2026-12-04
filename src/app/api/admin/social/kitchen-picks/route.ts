import { revalidatePath, revalidateTag } from "next/cache";
import { authorize } from "@/lib/publisher/auth";
import { configured, publishedRecipes } from "@/lib/publisher/content";
import { getPublicRecipes } from "@/lib/recipes";
import { findQueueItemById } from "@/lib/social/core/queue";
import { isRecipePost } from "@/lib/social/core/recipe-post";
import { KITCHEN_SHOWCASE_TAG, readKitchenPicks, updateKitchenPick } from "@/lib/kitchen-showcase";

const headers = { "Cache-Control": "private, no-store" };

async function eligibleRecipes() {
  const recipes = await publishedRecipes(getPublicRecipes());
  return recipes.filter(recipe => recipe.video).map(({ slug, title }) => ({ slug, title }));
}

export async function GET(req: Request) {
  const denied = authorize(req);
  if (denied) return denied;
  if (!configured()) return Response.json({ error: "Homepage storage is unavailable." }, { status: 503, headers });
  try {
    const [picks, eligible] = await Promise.all([readKitchenPicks(), eligibleRecipes()]);
    return Response.json({ picks, eligible }, { headers });
  } catch {
    return Response.json({ error: "Could not load homepage picks." }, { status: 503, headers });
  }
}

export async function PATCH(req: Request) {
  const denied = authorize(req, true);
  if (denied) return denied;
  if (!configured()) return Response.json({ error: "Homepage storage is unavailable." }, { status: 503, headers });
  const body = await req.json().catch(() => null);
  if (typeof body?.slug !== "string" || !/^[a-z0-9-]{1,200}$/.test(body.slug)
    || (body.action !== "feature" && body.action !== "remove")) {
    return Response.json({ error: "Choose a valid recipe and action." }, { status: 400, headers });
  }
  const { slug, action } = body;
  try {
    if (action === "feature") {
      if (typeof body.id !== "string" || !/^[a-z0-9-]{1,100}$/i.test(body.id)) {
        return Response.json({ error: "Choose a recipe post from the queue." }, { status: 400, headers });
      }
      const [item, eligible] = await Promise.all([findQueueItemById(body.id), eligibleRecipes()]);
      if (!item || item.slug !== slug || !["queued", "posted"].includes(item.status) || !isRecipePost(item)
        || !eligible.some(recipe => recipe.slug === slug)) {
        return Response.json({ error: "Choose a queued or published post that links directly to the public recipe and its cooking video." }, { status: 409, headers });
      }
    }
    const picks = await updateKitchenPick(slug, action);
    revalidateTag(KITCHEN_SHOWCASE_TAG, { expire: 0 });
    revalidatePath("/");
    return Response.json({ picks }, { headers });
  } catch {
    return Response.json({ error: "Could not confirm the homepage update. Refresh the picks before retrying." }, { status: 503, headers });
  }
}
