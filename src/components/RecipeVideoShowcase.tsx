"use client";

import Image from "next/image";
import Link from "next/link";
import { recordEngagement } from "@/lib/dinner-plan-tracking";
import type { KitchenShowcaseCard } from "@/lib/kitchen-showcase";

const FACEBOOK_PAGE = "https://www.facebook.com/profile.php?id=61576464682288";

export default function RecipeVideoShowcase({ cards }: { cards: KitchenShowcaseCard[] }) {
  if (cards.length === 0) return null;

  return (
    <section aria-labelledby="latest-from-craigs-kitchen" className="mt-12 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-8">
      <h2 id="latest-from-craigs-kitchen" className="text-2xl font-extrabold text-[var(--brand-gold)] sm:text-3xl">
        Latest from Craig’s Kitchen
      </h2>
      <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map(card => (
          <Link
            key={card.slug}
            href={`/recipes/${card.slug}#recipe-video`}
            onClick={() => recordEngagement("internal_cta_click", {
              placement: "homepage-craigs-kitchen",
              category: "recipe",
              product: card.slug,
            })}
            className="group flex min-w-0 flex-col overflow-hidden rounded-2xl border border-[var(--brand-gold)]/30 bg-black/20 hover:border-[var(--brand-gold)]/65"
          >
            <div className="relative aspect-[16/9] overflow-hidden bg-black/30">
              <Image
                src={card.image}
                alt={card.imageAlt}
                fill
                unoptimized={/^https?:\/\//i.test(card.image)}
                sizes="(min-width: 1024px) 32vw, (min-width: 640px) 48vw, 100vw"
                className="object-cover"
              />
            </div>
            <div className="flex flex-1 flex-col p-4">
              <h3 className="text-lg font-extrabold leading-tight text-[var(--brand-gold)] group-hover:underline">{card.title}</h3>
              <p className="mt-2 flex-1 leading-6 text-[var(--text-soft)]">{card.tip}</p>
              <span className="mt-3 text-sm font-bold text-[var(--brand-gold)]">Watch and get the recipe →</span>
            </div>
          </Link>
        ))}
      </div>
      <a href={FACEBOOK_PAGE} className="mt-5 inline-flex min-h-11 items-center text-sm font-bold text-[var(--brand-gold)] hover:underline">
        Follow Vegan Masala on Facebook →
      </a>
    </section>
  );
}
