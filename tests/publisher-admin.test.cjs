const { test } = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');
const fs = require('node:fs');
const vm = require('node:vm');

function load(file, stubs, globals = {}) {
  const source = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(source, { exports, require: n => stubs[n] || require(n), process,
    Response, Buffer, URL, setTimeout, clearTimeout, ...globals });
  return exports;
}
const base = { slug: 'dal', title: 'Dal', ingredients: ['Lentils'], instructions: ['Cook'], image: '', video: '' };
const revision = (overrides = {}) => ({ revision: 'saved', updatedAt: '2026-11-28T10:00:00Z', content: { ...base, ...overrides } });
function setup(kv, { recipes = [base], denied = null, timers = {} } = {}) {
  const recipesModule = { getAllRecipeSlugs: () => recipes.map(r => r.slug),
    getRecipeBySlug: slug => recipes.find(r => r.slug === slug) || null,
    // Deliberately omit getAllRecipes: the coverage endpoint must use the public catalogue.
    getPublicRecipes: () => recipes };
  const content = load('src/lib/publisher/content.ts', {
    '@vercel/kv': { kv }, '@/lib/recipes': recipesModule,
    '@/lib/publisher/catalogue': { publicCatalogue: async()=>({entries:{}}), readCatalogueFresh:async()=>({entries:{},revision:''}),CATALOGUE_KEY:'publisher:v1:catalogue',refreshCatalogue:()=>{},adminRecipe:slug=>recipesModule.getRecipeBySlug(slug),adminRecipes:()=>recipes },
    '@/lib/publisher/website': { getWebsiteRecipes:async()=>recipes },
    '@/lib/recipeDepth': { getRecipeDepth: () => null },
    'next/cache': { unstable_cache: fn => fn }, react: { cache: fn => fn },
  });
  const storage = load('src/lib/publisher/adminStorage.ts', {
    '@vercel/kv': { kv }, '@/lib/publisher/content': content,
  }, timers);
  const stubs = { '@vercel/kv': { kv }, '@/lib/recipes': recipesModule,
    '@/lib/publisher/catalogue': { publicCatalogue: async()=>({entries:{}}), readCatalogueFresh:async()=>({entries:{},revision:''}),CATALOGUE_KEY:'publisher:v1:catalogue',refreshCatalogue:()=>{},adminRecipe:slug=>recipesModule.getRecipeBySlug(slug),adminRecipes:()=>recipes },
    '@/lib/publisher/website': { getWebsiteRecipes:async()=>recipes },
    '@/lib/publisher/content': { ...content, configured: () => true },
    '@/lib/publisher/adminStorage': storage,
    '@/lib/publisher/auth': { authorize: () => denied },
    'next/cache': { revalidateTag: () => {} } };
  return { storage, publisher: load('src/app/api/admin/publisher/route.ts', stubs),
    coverage: load('src/app/api/admin/publisher/video-coverage/route.ts', stubs) };
}
const request = (query = '') => new Request(`https://example.com/api/admin/publisher${query}`);

test('admin list batches published reads and draft loading fetches both exact revisions without writes', async () => {
  const calls = [];
  const kv = { mget: async (...keys) => {
    calls.push(keys);
    return keys.map(k => k.endsWith(':draft') ? revision({ title: 'Draft Dal' }) : revision({ title: 'Published Dal' }));
  }, eval: () => assert.fail('GET must not write'), set: () => assert.fail('GET must not write') };
  const { publisher } = setup(kv);
  assert.deepEqual(await (await publisher.GET(request())).json(), { recipes: [{ slug: 'dal', title: 'Published Dal',state:'live' }],catalogueRevision:'' });
  const detail = await (await publisher.GET(request('?slug=dal'))).json();
  assert.equal(detail.draft.content.title, 'Draft Dal');
  assert.equal(detail.published.content.title, 'Published Dal');
  assert.deepEqual(calls, [['publisher:v1:dal:published'], ['publisher:v1:dal:draft', 'publisher:v1:dal:published']]);
  assert.equal((await publisher.GET(request('?slug=missing'))).status, 404);
  assert.equal(calls.length, 2);
});

test('missing keys are empty drafts; legacy revisions retain their media and receive the source title', async () => {
  const legacy = revision({ video: 'https://legacy.example/video.mp4' });
  delete legacy.content.title;
  const { publisher } = setup({ mget: async () => [null, legacy] });
  const response = await publisher.GET(request('?slug=dal'));
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.draft, null);
  assert.equal(data.published.content.title, 'Dal');
  assert.equal(data.published.content.video, 'https://legacy.example/video.mp4');
});

test('provider errors and malformed records return explicit noncacheable 503 instead of source fallback', async () => {
  const cases = [async () => { throw new Error('private provider detail'); }, async () => [],
    async () => [undefined], async () => [{ content: null }],
    async () => [revision({ ingredients: [] })]];
  for (const mget of cases) {
    const { publisher, coverage } = setup({ mget });
    for (const route of [publisher, coverage]) {
      const response = await route.GET(request());
      assert.equal(response.status, 503);
      assert.match(response.headers.get('cache-control'), /no-store/);
      const data = await response.json();
      assert.ok(data.error);
      assert.equal(data.recipes, undefined);
      assert.equal(data.total, undefined);
      assert.ok(!JSON.stringify(data).includes('private provider detail'));
    }
  }
  const { publisher } = setup({ mget: async () => [{ content: null }, revision()] });
  const detail = await publisher.GET(request('?slug=dal'));
  assert.equal(detail.status, 503);
  assert.equal((await detail.json()).initial, undefined);
});

test('a stalled storage request reaches the five-second deadline and clears its timer', async () => {
  let deadline, cleared = false;
  const { publisher } = setup({ mget: () => new Promise(() => {}) }, { timers: {
    setTimeout: (fn, ms) => { deadline = ms; return setTimeout(fn, 10); },
    clearTimeout: timer => { cleared = true; clearTimeout(timer); },
  } });
  assert.equal((await publisher.GET(request())).status, 503);
  assert.equal(deadline, 5000);
  assert.equal(cleared, true);
});

test('video coverage follows the public catalogue and published video removals, ignoring drafts', async () => {
  const recipes = [{ ...base, video: 'https://legacy.example/old.mp4' }, { ...base, slug: 'naan', title: 'Naan' }];
  let keys;
  const { coverage } = setup({ mget: async (...args) => {
    keys = args;
    return [revision({ video: '' }), revision({ title: 'Garlic Naan', video: 'https://legacy.example/new.mp4' })];
  } }, { recipes });
  const data = await (await coverage.GET(request())).json();
  assert.equal(data.total, 2); assert.equal(data.withVideos, 1); assert.equal(data.withoutVideos, 1);
  assert.deepEqual(keys, ['publisher:v1:dal:published', 'publisher:v1:naan:published']);
  assert.equal(data.recipes.find(r => r.slug === 'dal').hasVideo, false);
  assert.equal(data.recipes.find(r => r.slug === 'naan').title, 'Garlic Naan');
});

test('authorization runs before any storage reads and an empty catalogue does not call KV', async () => {
  const kv = { mget: () => assert.fail('Unexpected storage request') };
  const { publisher, coverage } = setup(kv, { denied: Response.json({ error: 'Unauthorized' }, { status: 401 }) });
  assert.equal((await publisher.GET(request())).status, 401);
  assert.equal((await coverage.GET(request())).status, 401);
  const empty = setup(kv, { recipes: [] });
  assert.equal((await (await empty.coverage.GET(request())).json()).total, 0);
  assert.deepEqual((await (await empty.publisher.GET(request())).json()).recipes, []);
});

test('archive and restore retain published content and reject stale visibility commands', async () => {
  const original = revision({ title: 'Published Dal', video: 'https://legacy.example/dal.mp4' });
  delete original.content.slug;
  const draft = revision({ title: 'Unpublished draft' });
  let current = original;
  const { publisher, coverage } = setup({
    mget: async (...keys) => keys.map(key => key.endsWith(':draft') ? draft : current),
    eval: async (script, keys, [expected, payload]) => {
      if (keys.length === 2 && current?.archived && script.includes('archived')) return -1;
      assert.deepEqual(Array.from(keys), ['publisher:v1:dal:published','publisher:v1:catalogue']);
      if ((current?.revision || '') !== expected) return 0;
      current = payload ? JSON.parse(payload) : null;
      return 1;
    },
  });
  const action = (action, publishedRevision) => publisher.POST(new Request(request().url, {
    method: 'POST',
    body: JSON.stringify({ action, slug: base.slug, publishedRevision, revision: draft.revision }),
  }));
  assert.equal((await action('archive', 'stale')).status, 409);
  let result = await (await action('archive', original.revision)).json();
  assert.equal(result.archived, true);
  assert.deepEqual(current.content, original.content);
  assert.equal((await (await coverage.GET(request())).json()).total, 0);
  assert.equal((await action('publish')).status, 409);
  assert.equal((await action('restore', original.revision)).status, 409);
  assert.equal((await (await action('restore', result.publishedRevision)).json()).archived, false);
  assert.deepEqual(current.content, original.content);
  assert.equal((await (await publisher.GET(request('?slug=dal'))).json()).draft.content.title, draft.content.title);

  current = null;
  result = await (await action('archive', '')).json();
  assert.equal(current.archivedFromSource, true);
  assert.equal((await (await action('restore', result.publishedRevision)).json()).archived, false);
  assert.equal(current, null);
});
