import { NextResponse } from "next/server";
import { configured as publisherConfigured } from "@/lib/publisher/content";
import { readAdminRevisions } from "@/lib/publisher/adminStorage";

import {

allContent,
slugFromFile,
titleFromSlug

} from "@/lib/social/core/content";

export async function GET() {
  try {
    const items = allContent()
      .map((item) => {
        const slug = slugFromFile(item.file);
        const title = titleFromSlug(slug);

        return {
          slug,
          title,
          type: item.type,
          label: title,
        };
      })
      .sort((a, b) => {
        if (a.type !== b.type) {
          return a.type === "recipe" ? -1 : 1;
        }
        return a.label.localeCompare(b.label);
      });

    const recipes = items.filter(item => item.type === "recipe");
    const revisions = publisherConfigured()
      ? await readAdminRevisions(recipes.map(({slug}) => ({slug, stage:"published"})))
      : [];
    const archived = new Set(recipes.filter((_, index) => revisions[index]?.archived).map(item => item.slug));
    return NextResponse.json({
      ok: true,
      slugs: items.filter(item => item.type !== "recipe" || !archived.has(item.slug)),
    });
  } catch (err: any) {
    return NextResponse.json(
      {
        ok: false,
        error: err?.message || "Failed to load slugs",
        slugs: [],
      },
      { status: 500 }
    );
  }
}
