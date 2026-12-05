import { NextResponse } from "next/server";

import { getWebsiteRecipes } from "@/lib/publisher/website";
import { getTrendingSlugs } from "@/lib/trending";

export async function GET() {
  const valid = new Set((await getWebsiteRecipes()).map(r=>r.slug));
  const slugs = (await getTrendingSlugs(8).catch(() => [])).filter((slug) => valid.has(slug));

  return NextResponse.json(
    { ok: true, slugs },
    { headers: { "Cache-Control": "no-store" } }
  );
}
