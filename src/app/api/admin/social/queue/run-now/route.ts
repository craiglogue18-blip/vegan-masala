import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NextResponse } from "next/server";
import { getRecipeBySlug } from "@/lib/recipes";
import { configured as publisherConfigured } from "@/lib/publisher/content";
import { readAdminRevisions } from "@/lib/publisher/adminStorage";

import {
  dueQueueItems,
  claimQueueItemForPublishing,
  findQueueItemById,
  classifyQueueFailure,
  markQueueItemFailedWithMetadata,
  markQueueItemPostedWithMetadata,
  MAX_AUTOMATIC_ATTEMPTS,
} from "@/lib/social/core/queue";

import { generatePinterestBySlug } from "@/lib/social/generatePinterest";
import { postPinterestPin } from "@/lib/social/core/pinterestPost";

import { renderPinterestEbookPromo } from "@/lib/social/ebook/renderPinterest";

import { publishInstagram } from "@/lib/social/publishers/publishInstagram";
import { publishFacebook } from "@/lib/social/publishers/publishFacebook";
import { validateSocialPublishPreflight } from "@/lib/social/core/publishPreflight";
import { publishTikTok } from "@/lib/social/publishers/publishTikTok";
import { publishYouTube } from "@/lib/social/publishers/publishYouTube";

const ROOT = process.cwd();

export const maxDuration = 300;

function getSiteBase() {
  return (
    process.env.NEXT_PUBLIC_SITE_URL ||
    process.env.SITE_URL ||
    "https://www.vegan-masala.com"
  ).replace(/\/+$/, "");
}

function pinterestImagePathForItem(item: any) {
  const candidates = [
    path.join(ROOT, "generated", "pinterest", `${item.slug}.jpg`),
    path.join(ROOT, "generated", "pinterest", `${item.slug}.jpeg`),
    path.join(ROOT, "generated", "pinterest", `${item.slug}.png`),
    path.join(ROOT, "generated", "pinterest", `${item.slug}.webp`),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  return candidates[0];
}

async function downloadPinterestImageToTempFile(imageUrl: string, slug: string) {
  const res = await fetch(imageUrl, { cache: "no-store" });

  if (!res.ok) {
    throw new Error(`Failed to download queued Pinterest image: ${res.status}`);
  }

  const contentType = (res.headers.get("content-type") || "").toLowerCase();

  let ext = ".png";
  if (contentType.includes("jpeg") || contentType.includes("jpg")) ext = ".jpg";
  if (contentType.includes("webp")) ext = ".webp";

  const tempPath = path.join(
    os.tmpdir(),
    `pinterest-${slug}-${Date.now()}${ext}`
  );

  const buffer = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(tempPath, buffer);

  return tempPath;
}

function isAuthError(message: string) {
  const m = String(message || "").toLowerCase();
  return (
    m.includes("access token") ||
    m.includes("oauth") ||
    m.includes("authentication failed") ||
    m.includes("invalid oauth") ||
    m.includes("session has expired") ||
    m.includes("expired") ||
    m.includes("meta_access_token missing") ||
    m.includes("meta_ig_user_id missing")
  );
}

function normalizeError(err: any) {
  const message = err?.message || "Queue run failed";

  if (isAuthError(message)) {
    return `AUTH ERROR: ${message}`;
  }

  return message;
}

function platformResponseIdForResult(platform: string, result: any) {
  if (platform === "pinterest") {
    return String(result?.id || result?.pinId || "") || null;
  }

  if (platform === "instagram") {
    return String(result?.published?.id || result?.containerId || "") || null;
  }

  if (platform === "facebook") {
    return (
      String(result?.photoId || result?.postId || result?.videoId || result?.published?.id || "") ||
      null
    );
  }

  if (platform === "tiktok" || platform === "youtube") {
    return String(result?.id || "") || null;
  }

  return null;
}

function publishedUrlForResult(platform: string, result: any) {
  if (typeof result?.publishedUrl === "string" && result.publishedUrl) {
    return result.publishedUrl;
  }
  const id = platformResponseIdForResult(platform, result);
  if (!id) return null;
  if (platform === "pinterest") return `https://www.pinterest.com/pin/${id}/`;
  if (platform === "youtube") return `https://www.youtube.com/watch?v=${encodeURIComponent(id)}`;
  return null;
}

function isAllowedManualRequest(req: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (secret && req.headers.get("authorization") === `Bearer ${secret}`) {
    return true;
  }

  const origin = req.headers.get("origin");
  if (origin) {
    try {
      return new URL(origin).origin === new URL(req.url).origin;
    } catch {
      return false;
    }
  }

  return process.env.NODE_ENV !== "production";
}

export async function POST(req: Request) {
  if (!isAllowedManualRequest(req)) {
    return NextResponse.json(
      { ok: false, error: "Unauthorized queue runner" },
      { status: 401 }
    );
  }

  try {
    const body = await req.json().catch(() => ({}));
    const itemId = typeof body?.itemId === "string" ? body.itemId.trim() : "";
    const selected = itemId ? await findQueueItemById(itemId) : null;
    if (itemId && (!selected || selected.status !== "queued")) {
      return NextResponse.json({ ok: false, error: "Queued item not found" }, { status: 404 });
    }
    if (selected?.requiresApproval) {
      return NextResponse.json({ok:false,error:"Approve the post before publishing."}, {status:409});
    }
    if (selected?.platform === "tiktok" && body?.confirmTikTok !== true) {
      return NextResponse.json({ ok: false, error: "TikTok publishing requires explicit approval" }, { status: 400 });
    }
    const claimed = selected ? await claimQueueItemForPublishing(selected) : null;
    if (selected && !claimed) {
      return NextResponse.json({ ok: false, error: "Post changed or is already being published. Refresh the queue." }, { status: 409 });
    }
    const due = claimed ? [claimed] : await dueQueueItems();
    let count = 0;

    const results: Array<{
      id: string;
      slug: string;
      platform: string;
      assetType?: string;
      status: "posted" | "failed" | "retrying";
      error?: string;
    }> = [];

    for (const item of due) {
      const attemptedAt = new Date().toISOString();

      try {
        const destination = new URL(item.url || "/", getSiteBase());
        const recipeMatch = destination.pathname.match(/^\/recipes\/([a-z0-9-]+)\/?$/i);
        if (publisherConfigured() && ["vegan-masala.com", "www.vegan-masala.com", new URL(getSiteBase()).hostname].includes(destination.hostname)
          && recipeMatch && getRecipeBySlug(recipeMatch[1])) {
          const [publication] = await readAdminRevisions([{slug:recipeMatch[1],stage:"published"}]);
          if (publication?.archived) throw new Error("Recipe is archived. Restore the recipe or remove this social post.");
        }
        if (item.platform === "pinterest") {
          const sourceUrl = item.publishImageUrl || item.imageUrl || "";
          const preflight = validateSocialPublishPreflight({
            platform: item.platform,
            slug: item.slug,
            stage: "publish",
            assetType: item.assetType || "image",
            imageUrl: sourceUrl,
            publishImageUrl: sourceUrl,
            board: item.board,
            baseUrl: getSiteBase(),
            allowMissingImageUrl: !sourceUrl,
          });

          if (!preflight.ok) {
            throw new Error(preflight.reason);
          }

          if ((item.assetType || "image") === "video") {
            throw new Error("Pinterest only supports image posts in this workflow");
          }

          if (!item.board) {
            throw new Error("Pinterest board missing");
          }

          let imagePath = "";
          let tempImagePath = "";

          try {
            if (sourceUrl) {
              tempImagePath = await downloadPinterestImageToTempFile(sourceUrl, item.slug);
              imagePath = tempImagePath;
            } else {
              if (item.contentType === "store" && item.kind === "ebook") {
                await renderPinterestEbookPromo();
              } else {
                await generatePinterestBySlug(item.slug);
              }

              imagePath = pinterestImagePathForItem(item);
            }

            const result = await postPinterestPin({
              title: item.title || item.slug,
              description: item.caption || "",
              link: item.url || "",
              imagePath,
              boardId: item.board,
            });

            console.log("QUEUE PINTEREST RESULT:", result);

            await markQueueItemPostedWithMetadata(item.id, {
              attemptedAt,
              completedAt: new Date().toISOString(),
              platformResponseId: platformResponseIdForResult(item.platform, result),
              publishedUrl: publishedUrlForResult(item.platform, result),
            });
            count++;
            results.push({
              id: item.id,
              slug: item.slug,
              platform: item.platform,
              assetType: item.assetType,
              status: "posted",
            });
            continue;
          } finally {
            if (tempImagePath && fs.existsSync(tempImagePath)) {
              try {
                fs.unlinkSync(tempImagePath);
              } catch {}
            }
          }
        }

        if (item.platform === "instagram") {
          const publishImageUrl = item.publishImageUrl || item.imageUrl;

          const preflight = validateSocialPublishPreflight({
            platform: item.platform,
            slug: item.slug,
            stage: "publish",
            assetType: item.assetType || "image",
            imageUrl: publishImageUrl,
            publishImageUrl,
            videoUrl: item.videoUrl,
            baseUrl: getSiteBase(),
          });

          if (!preflight.ok) {
            throw new Error(preflight.reason);
          }

          const result = await publishInstagram({
            slug: item.slug,
            caption: item.caption || "",
            assetType: item.assetType || "image",
            imageUrl: preflight.normalized.publishImageUrl || preflight.normalized.imageUrl,
            videoUrl: preflight.normalized.videoUrl || item.videoUrl,
            carouselImageUrls: item.carouselImageUrls,
          });

          console.log("QUEUE INSTAGRAM RESULT:", result);

          await markQueueItemPostedWithMetadata(item.id, {
            attemptedAt,
            completedAt: new Date().toISOString(),
            platformResponseId: platformResponseIdForResult(item.platform, result),
            publishedUrl: publishedUrlForResult(item.platform, result),
          });
          count++;
          results.push({
            id: item.id,
            slug: item.slug,
            platform: item.platform,
            assetType: item.assetType,
            status: "posted",
          });
          continue;
        }

        if (item.platform === "facebook") {
          const publishImageUrl = item.publishImageUrl || item.imageUrl;

          const preflight = validateSocialPublishPreflight({
            platform: item.platform,
            slug: item.slug,
            stage: "publish",
            assetType: item.assetType || "image",
            imageUrl: publishImageUrl,
            publishImageUrl,
            videoUrl: item.videoUrl,
            baseUrl: getSiteBase(),
          });

          if (!preflight.ok) {
            throw new Error(preflight.reason);
          }

          const result = await publishFacebook({
            slug: item.slug,
            caption: item.caption || "",
            assetType: item.assetType || "image",
            imageUrl: preflight.normalized.publishImageUrl || preflight.normalized.imageUrl,
            videoUrl: preflight.normalized.videoUrl || item.videoUrl,
            carouselImageUrls: item.carouselImageUrls,
          });

          console.log("QUEUE FACEBOOK RESULT:", result);

          await markQueueItemPostedWithMetadata(item.id, {
            attemptedAt,
            completedAt: new Date().toISOString(),
            platformResponseId: platformResponseIdForResult(item.platform, result),
            publishedUrl: publishedUrlForResult(item.platform, result),
          });
          count++;
          results.push({
            id: item.id,
            slug: item.slug,
            platform: item.platform,
            assetType: item.assetType,
            status: "posted",
          });
          continue;
        }

        if (item.platform === "tiktok" || item.platform === "youtube") {
          const preflight = validateSocialPublishPreflight({
            platform: item.platform,
            slug: item.slug,
            stage: "publish",
            assetType: item.assetType || "video",
            videoUrl: item.videoUrl,
            baseUrl: getSiteBase(),
          });

          if (!preflight.ok) throw new Error(preflight.reason);

          const result = item.platform === "tiktok"
              ? await publishTikTok({
                caption: item.caption || "",
                videoUrl: preflight.normalized.videoUrl,
                queueItemId: item.id,
              })
            : await publishYouTube({
                title: item.title || item.slug,
                description: item.caption || "",
                videoUrl: preflight.normalized.videoUrl,
              });

          console.log(`QUEUE ${item.platform.toUpperCase()} RESULT:`, result);
          await markQueueItemPostedWithMetadata(item.id, {
            attemptedAt,
            completedAt: new Date().toISOString(),
            platformResponseId: platformResponseIdForResult(item.platform, result),
            publishedUrl: publishedUrlForResult(item.platform, result),
          });
          count++;
          results.push({
            id: item.id,
            slug: item.slug,
            platform: item.platform,
            assetType: item.assetType,
            status: "posted",
          });
          continue;
        }

        const unsupported = `Unsupported platform: ${item.platform}`;
        const unsupportedClassification = classifyQueueFailure(unsupported);

        await markQueueItemFailedWithMetadata(item.id, unsupported, {
          attemptedAt,
          completedAt: new Date().toISOString(),
          ...unsupportedClassification,
        });
        results.push({
          id: item.id,
          slug: item.slug,
          platform: item.platform,
          assetType: item.assetType,
          status: "failed",
          error: unsupported,
        });
      } catch (err: any) {
        const message = normalizeError(err);

        console.error("QUEUE ITEM FAILED:", {
          id: item.id,
          slug: item.slug,
          platform: item.platform,
          contentType: item.contentType,
          kind: item.kind,
          assetType: item.assetType,
          error: message,
        });

        const classification = classifyQueueFailure(message);
        const willRetry =
          classification.retryable &&
          (item.attemptCount || 0) + 1 < MAX_AUTOMATIC_ATTEMPTS;

        await markQueueItemFailedWithMetadata(item.id, message, {
          attemptedAt,
          completedAt: new Date().toISOString(),
          ...classification,
        });
        results.push({
          id: item.id,
          slug: item.slug,
          platform: item.platform,
          assetType: item.assetType,
          status: willRetry ? "retrying" : "failed",
          error: message,
        });
      }
    }

    return NextResponse.json({
      ok: true,
      count,
      attempted: due.length,
      failed: results.filter((r) => r.status === "failed").length,
      retrying: results.filter((r) => r.status === "retrying").length,
      results,
      message: "Due posts processed",
    });
  } catch (err: any) {
    return NextResponse.json(
      {
        ok: false,
        error: err?.message || "Failed to run queue",
      },
      { status: 500 }
    );
  }
}
