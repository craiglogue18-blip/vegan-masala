import { kv } from '@vercel/kv';
import { revalidateTag } from 'next/cache';
import { randomUUID } from 'node:crypto';
import { getAllRecipeSlugs, getRecipeBySlug } from '@/lib/recipes';
import { authorize } from '@/lib/publisher/auth';
import { readAdminRevisions } from '@/lib/publisher/adminStorage';
import { configured, initialContent, key, validate, PUBLISHED_RECIPES_TAG, type Revision } from '@/lib/publisher/content';
export const dynamic = 'force-dynamic';
export async function GET(req: Request) {
  const denied = authorize(req); if (denied) return denied;
  if (!configured()) return Response.json({error:'Connect persistent KV storage first'}, {status:503});
  try {
    const slug = new URL(req.url).searchParams.get('slug');
    if (!slug) {
      const slugs = getAllRecipeSlugs();
      const published = await readAdminRevisions(slugs.map(slug=>({slug,stage:'published'})));
      return Response.json({recipes:slugs.map((slug,i)=>({
        slug,
        title:published[i]?.content.title || getRecipeBySlug(slug)?.title,
        ...(published[i]?.archived ? { archived: true } : {}),
      }))}, {headers:{'Cache-Control':'no-store'}});
    }
    if (!getRecipeBySlug(slug)) return Response.json({error:'Unknown recipe'}, {status:404});
    const [draft,published] = await readAdminRevisions([{slug,stage:'draft'},{slug,stage:'published'}]);
    const initial = initialContent(slug);
    const withTitle = (item: Revision | null) => item ? { ...item, content: { ...item.content, title: item.content.title || initial.title } } : null;
    return Response.json({draft:withTitle(draft),published:withTitle(published),initial}, {headers:{'Cache-Control':'no-store'}});
  } catch {
    return Response.json({error:'Unable to load saved recipes from storage. Your recipes have not changed. Retry loading shortly.'}, {status:503,headers:{'Cache-Control':'no-store'}});
  }
}
export async function POST(req: Request) {
  const denied = authorize(req,true); if (denied) return denied;
  if (!configured()) return Response.json({error:'Connect persistent KV storage first'}, {status:503});
  if (Number(req.headers.get('content-length') || 0)>1000000) return Response.json({error:'Request too large'},{status:413});
  try {
    const {slug,action,content,revision,publishedRevision} = await req.json();
    if (typeof slug !== 'string' || !getRecipeBySlug(slug)) return Response.json({error:'Unknown recipe'}, {status:404});
    if (action === 'draft') {
      const next: Revision = {revision:randomUUID(),content:validate(content,initialContent(slug)),updatedAt:new Date().toISOString()};
      // Compare and swap prevents two browser tabs overwriting each other's drafts.
      const ok = await kv.eval(`local old=redis.call('GET',KEYS[1]); if old then if cjson.decode(old).revision~=ARGV[1] then return 0 end elseif ARGV[1]~='' then return 0 end; redis.call('SET',KEYS[1],ARGV[2]); return 1`,[key(slug,'draft')],[revision || '',JSON.stringify(next)]);
      if (!ok) return Response.json({error:'Draft changed elsewhere. Reload before saving.'},{status:409});
      return Response.json(next);
    }
    if (action === 'archive' || action === 'restore') {
      const [current] = await readAdminRevisions([{slug,stage:'published'}]);
      const archived = current?.archived === true;
      if (typeof publishedRevision !== 'string' || publishedRevision !== (current?.revision || '') || archived === (action === 'archive')) {
        return Response.json({error:'Recipe visibility changed elsewhere. Reload before trying again.'},{status:409});
      }
      const next: Revision = {
        revision: randomUUID(),
        content: current?.content || initialContent(slug),
        updatedAt: current?.updatedAt || new Date().toISOString(),
        ...(action === 'archive' ? { archived: true, ...(!current ? { archivedFromSource: true } : {}) } : {}),
      };
      const payload = action === 'restore' && current?.archivedFromSource ? '' : JSON.stringify(next);
      const ok = await kv.eval(`
        local old = redis.call('GET', KEYS[1])
        local revision = old and cjson.decode(old).revision or ''
        if revision ~= ARGV[1] then return 0 end
        if ARGV[2] == '' then
          redis.call('DEL', KEYS[1])
        else
          redis.call('SET', KEYS[1], ARGV[2])
        end
        return 1
      `,[key(slug,'published')],[publishedRevision,payload]);
      if (!ok) return Response.json({error:'Recipe changed elsewhere. Reload before trying again.'},{status:409});
      try {
        revalidateTag(PUBLISHED_RECIPES_TAG, {expire:0});
      } catch {
        console.error('[publisher] Recipe visibility saved but the public cache could not be refreshed');
      }
      return Response.json({ok:true,archived:action === 'archive',publishedRevision:payload ? next.revision : ''});
    }
    if (action === 'publish') {
      const ok = await kv.eval(`local p=redis.call('GET',KEYS[2]); if p and cjson.decode(p).archived==true then return -1 end; local d=redis.call('GET',KEYS[1]); if not d or cjson.decode(d).revision~=ARGV[1] then return 0 end; redis.call('SET',KEYS[2],d); return 1`,[key(slug,'draft'),key(slug,'published')],[revision || '']);
      if (ok === -1) return Response.json({error:'Restore this recipe before publishing an update.'},{status:409});
      if (ok) {
        try {
          // Keep the last good snapshot available while the next visit refreshes it.
          revalidateTag(PUBLISHED_RECIPES_TAG, 'max');
        } catch {
          // The publish is already committed. Time-based refresh remains active.
          console.error('[publisher] Public cache refresh could not be requested');
        }
      }
      return ok ? Response.json({ok:true,url:`/recipes/${slug}`}) : Response.json({error:'Save and reload the latest draft before publishing'},{status:409});
    }
    return Response.json({error:'Unknown action'}, {status:400});
  } catch { return Response.json({error:'Unable to save. Check content and storage configuration.'},{status:400}); }
}
