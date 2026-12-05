import { kv } from '@vercel/kv';
import { revalidateTag } from 'next/cache';
import { randomUUID } from 'node:crypto';
import { readCatalogueFresh, adminRecipe, adminRecipes, CATALOGUE_KEY, refreshCatalogue } from '@/lib/publisher/catalogue';
import { authorize } from '@/lib/publisher/auth';
import { readAdminRevisions } from '@/lib/publisher/adminStorage';
import { configured, initialContent, key, validate, PUBLISHED_RECIPES_TAG, type Revision } from '@/lib/publisher/content';
export const dynamic = 'force-dynamic';
export async function GET(req: Request) {
  const denied = authorize(req); if (denied) return denied;
  if (!configured()) return Response.json({error:'Connect persistent KV storage first'}, {status:503});
  try {
    const catalogue = await readCatalogueFresh();
    const slug = new URL(req.url).searchParams.get('slug');
    if (!slug) {
      const bases = adminRecipes(catalogue);
      const slugs = bases.map(r=>r.slug);
      const published = await readAdminRevisions(slugs.map(slug=>({slug,stage:'published'})));
      return Response.json({recipes:slugs.map((slug,i)=>({
        slug,
        title:published[i]?.content.title || bases[i].title,
        ...(published[i]?.archived ? { archived: true } : {}),
        state:catalogue.entries[slug]?.state || 'live',
      })),catalogueRevision:catalogue.revision}, {headers:{'Cache-Control':'no-store'}});
    }
    const base = adminRecipe(slug,catalogue);
    if (!base) return Response.json({error:'Unknown recipe'}, {status:404});
    const [draft,published] = await readAdminRevisions([{slug,stage:'draft'},{slug,stage:'published'}]);
    const initial = initialContent(slug,base);
    const withTitle = (item: Revision | null) => item ? { ...item, content: { ...item.content, title: item.content.title || initial.title } } : null;
    return Response.json({draft:withTitle(draft),published:withTitle(published),initial,state:catalogue.entries[slug]?.state || 'live',catalogueRevision:catalogue.revision}, {headers:{'Cache-Control':'no-store'}});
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
    const catalogue = await readCatalogueFresh().catch(() => null);
    if (!catalogue) return Response.json({error:'Unable to read recipe storage. Reload before retrying.'},{status:503});
    const base = typeof slug==='string' ? adminRecipe(slug,catalogue) : null;
    if (!base) return Response.json({error:'Unknown recipe'}, {status:404});
    if (action === 'draft') {
      const next: Revision = {revision:randomUUID(),content:validate(content,initialContent(slug,base)),updatedAt:new Date().toISOString()};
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
        content: current?.content || initialContent(slug,base),
        updatedAt: current?.updatedAt || new Date().toISOString(),
        ...(action === 'archive' ? { archived: true, ...(!current ? { archivedFromSource: true } : {}) } : {}),
      };
      const payload = action === 'restore' && current?.archivedFromSource ? '' : JSON.stringify(next);
      const entries={...catalogue.entries};
      const entry=entries[slug];
      if(action==='archive')entries[slug]={...(entry||{origin:'source' as const}),state:'removed'};
      else if(entry?.origin==='new')entries[slug]={...entry,state:payload?'live':'draft'};
      else delete entries[slug];
      const nextCatalogue={revision:randomUUID(),entries};
      const ok = await kv.eval(`
        local catalogue = redis.call('GET',KEYS[2])
        if (catalogue and cjson.decode(catalogue).revision or '') ~= ARGV[3] then return 0 end
        local old = redis.call('GET', KEYS[1])
        local revision = old and cjson.decode(old).revision or ''
        if revision ~= ARGV[1] then return 0 end
        if ARGV[2] == '' then
          redis.call('DEL', KEYS[1])
        else
          redis.call('SET', KEYS[1], ARGV[2])
        end
        redis.call('SET',KEYS[2],ARGV[4])
        return 1
      `,[key(slug,'published'),CATALOGUE_KEY],[publishedRevision,payload,catalogue.revision,JSON.stringify(nextCatalogue)]);
      if (!ok) return Response.json({error:'Recipe changed elsewhere. Reload before trying again.'},{status:409});
      try {
        revalidateTag(PUBLISHED_RECIPES_TAG, {expire:0});refreshCatalogue();
      } catch {
        console.error('[publisher] Recipe visibility saved but the public cache could not be refreshed');
      }
      return Response.json({ok:true,archived:action === 'archive',publishedRevision:payload ? next.revision : '',state:nextCatalogue.entries[slug]?.state || 'live'});
    }
    if (action === 'publish') {
      const entry=catalogue.entries[slug];
      if(entry?.state==='removed')return Response.json({error:'Restore this recipe before publishing.'},{status:409});
      if(entry?.origin==='new') {
        const next={...catalogue,revision:randomUUID(),entries:{...catalogue.entries,[slug]:{...entry,state:'live'}}};
        const ok=await kv.eval(`local c=redis.call('GET',KEYS[1]); local d=redis.call('GET',KEYS[2]); if not c or cjson.decode(c).revision~=ARGV[1] or not d or cjson.decode(d).revision~=ARGV[2] then return 0 end; redis.call('SET',KEYS[3],d); redis.call('SET',KEYS[1],ARGV[3]); return 1`,[CATALOGUE_KEY,key(slug,'draft'),key(slug,'published')],[catalogue.revision,revision||'',JSON.stringify(next)]);
        if(!ok)return Response.json({error:'Recipe changed elsewhere. Reload before publishing.'},{status:409});
        revalidateTag(PUBLISHED_RECIPES_TAG,{expire:0});refreshCatalogue();
        return Response.json({ok:true,url:`/recipes/${slug}`});
      }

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
