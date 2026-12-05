import { kv } from '@vercel/kv';
import { randomUUID } from 'node:crypto';
import { authorize } from '@/lib/publisher/auth';
import { configured, key, validate, type Revision } from '@/lib/publisher/content';
import { CATALOGUE_KEY, adminRecipe, checkNewMetadata, readCatalogueFresh, refreshCatalogue, validRecipeSlug } from '@/lib/publisher/catalogue';
export const dynamic = 'force-dynamic';
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
export async function GET(req: Request) {
  const denied = authorize(req); if (denied) return denied;
  if (!configured()) return reply({ error: 'Connect persistent storage first' }, 503);
  try { const catalogue = await readCatalogueFresh(); return reply({ revision: catalogue.revision }); }
  catch { return reply({ error: 'Unable to read the recipe catalogue. Retry shortly.' }, 503); }
}
export async function POST(req: Request) {
  const denied = authorize(req, true); if (denied) return denied;
  if (!configured()) return reply({ error: 'Connect persistent storage first' }, 503);
  if (Number(req.headers.get('content-length') || 0) > 750000) return reply({ error: 'Request too large' }, 413);
  try {
    const body = await req.json();
    const { action, slug, catalogueRevision } = body;
    if (!validRecipeSlug(slug)) return reply({ error: 'Use a unique recipe URL containing lowercase letters, numbers and hyphens (up to 100 characters).' }, 400);
    const catalogue = await readCatalogueFresh();
    if (catalogueRevision !== catalogue.revision) return reply({ error: 'The recipe catalogue changed elsewhere. Reload before continuing.' }, 409);
    if (action === 'create') {
      if (adminRecipe(slug, catalogue) || catalogue.entries[slug]) return reply({ error: 'That recipe URL is already in use. Choose another.' }, 409);
      const content = validate(body.content);
      const metadata = checkNewMetadata({ ...body.metadata, seed: content });
      const draft: Revision = { revision: randomUUID(), content, updatedAt: new Date().toISOString() };
      const next = { revision: randomUUID(), entries: { ...catalogue.entries, [slug]: { origin: 'new', state: 'draft', metadata } } };
      if (Object.keys(next.entries).length > 2000 || Buffer.byteLength(JSON.stringify(next)) > 750000) return reply({ error: 'Recipe catalogue limit reached' }, 400);
      // Reserve the slug and create its first private draft together.
      const ok = await kv.eval(`local old=redis.call('GET',KEYS[1]); if old then if cjson.decode(old).revision~=ARGV[1] then return 0 end elseif ARGV[1]~='' then return 0 end; if redis.call('EXISTS',KEYS[2])==1 or redis.call('EXISTS',KEYS[3])==1 then return 0 end; redis.call('SET',KEYS[1],ARGV[2]); redis.call('SET',KEYS[2],ARGV[3]); return 1`,
        [CATALOGUE_KEY, key(slug, 'draft'), key(slug, 'published')], [catalogue.revision, JSON.stringify(next), JSON.stringify(draft)]);
      if (!ok) return reply({ error: 'That URL or catalogue changed elsewhere. Reload and try again.' }, 409);
      refreshCatalogue();
      return reply({ slug, revision: draft.revision, state: 'draft' });
    }
    return reply({error:'Unknown action'},400);
  } catch {
    return reply({ error: 'The operation could not be confirmed. Reload the catalogue before retrying. Check recipe fields and storage.' }, 503);
  }
}
