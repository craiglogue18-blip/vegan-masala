"use client";

import Image from "next/image";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { SocialPlatformIcon, type SocialPlatform } from "@/components/SocialLinks";
import type { KitchenSocialPost } from "@/lib/kitchen-social-posts";
import { recordEngagement } from "@/lib/dinner-plan-tracking";
import type { KitchenShowcaseCard } from "@/lib/kitchen-showcase";

const FACEBOOK_PAGE = "https://www.facebook.com/profile.php?id=61576464682288";

const socialStyles = {
  Facebook: { icon: "facebook", button: "border-[#438af9]/35 bg-[#162a43] hover:bg-[#1d3658]", mark: "bg-[#1877f2] text-white" },
  Instagram: { icon: "instagram", button: "border-[#de638e]/35 bg-[#362033] hover:bg-[#472740]", mark: "bg-gradient-to-tr from-[#a93a25] via-[#b32567] to-[#762cac] text-white" },
  Pinterest: { icon: "pinterest", button: "border-[#e95a68]/35 bg-[#3b2028] hover:bg-[#4d2530]", mark: "bg-[#bd081c] text-white" },
  TikTok: { icon: "tiktok", button: "border-[#25f4ee]/35 bg-[#162e32] hover:bg-[#1b3c3f]", mark: "bg-[#0a1214] text-white [&>svg]:[filter:drop-shadow(1px_1px_0_#fe2c55)_drop-shadow(-1px_-1px_0_#25f4ee)]" },
  YouTube: { icon: "youtube", button: "border-[#ff5962]/35 bg-[#3e2225] hover:bg-[#512a2e]", mark: "bg-[#cb1424] text-white" },
} satisfies Record<KitchenSocialPost["platform"], { icon: SocialPlatform; button: string; mark: string }>;

function SocialPostLink({ platform, href, label, name }: KitchenSocialPost & { label?: string; name: string }) {
  const brand = socialStyles[platform];
  return (
    <a
      href={href}
      aria-label={name}
      className={`inline-flex min-h-11 items-center gap-1.5 rounded-full border py-1 pr-2 pl-1 text-sm leading-tight font-bold whitespace-nowrap text-white transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-gold)] ${brand.button}`}
    >
      <span className={`grid size-7 shrink-0 place-items-center rounded-full [&>svg]:size-4 ${brand.mark}`}>
        <SocialPlatformIcon platform={brand.icon} />
      </span>
      <span className="px-0.5">{label || platform}</span>
      <ArrowUpRight size={13} className="shrink-0 text-white/65" aria-hidden="true" />
    </a>
  );
}


export default function RecipeVideoShowcase({ cards }: { cards: KitchenShowcaseCard[] }) {
  if (cards.length === 0) return null;

  return (
    <section aria-labelledby="latest-from-craigs-kitchen" className="mt-12 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-8">
      <p className="text-xs font-bold uppercase tracking-[0.16em] text-[var(--brand-gold)]">From our social channels</p>
      <h2 id="latest-from-craigs-kitchen" className="mt-1 scroll-mt-32 text-2xl font-extrabold text-[var(--brand-gold)] sm:text-3xl">
        Latest from Craig’s Kitchen
      </h2>
      <p className="mt-2 text-[var(--text-soft)]">Catch up on Vegan Masala’s social posts or cook along with the full recipes.</p>
      <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map(card => (
          <article
            key={card.slug}
            className="flex min-w-0 flex-col overflow-hidden rounded-2xl border border-[var(--brand-gold)]/30 bg-black/20 hover:border-[var(--brand-gold)]/65"
          >
            <Link
              href={`/recipes/${card.slug}#recipe-video`}
              onClick={() => recordEngagement("internal_cta_click", {
                placement: "homepage-craigs-kitchen",
                category: "recipe",
                product: card.slug,
              })}
              className="group flex flex-1 flex-col"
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
            <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border)] bg-black/15 px-4 py-3">
              {card.posts.length ? card.posts.map(post => (
                <SocialPostLink
                  key={post.platform}
                  {...post}
                  name={`View the ${card.title} post on ${post.platform}`}
                />
              )) : (
                <SocialPostLink
                  platform="Facebook"
                  href={FACEBOOK_PAGE}
                  label="Facebook page"
                  name="Visit the Vegan Masala Facebook page"
                />
              )}
            </div>
          </article>
        ))}
      </div>
      <div className="mt-5">
        <SocialPostLink
          platform="Facebook"
          href={FACEBOOK_PAGE}
          label="Follow on Facebook"
          name="Follow Vegan Masala on Facebook"
        />
      </div>
    </section>
  );
}
