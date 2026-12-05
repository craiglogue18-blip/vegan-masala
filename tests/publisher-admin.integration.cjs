// Run after npm run build. Uses a loopback-only, disposable Redis REST simulator.
// No production credentials, real recipe writes, uploads or deployment requests.
const assert = require('node:assert/strict');
const http = require('node:http');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: pause } = require('node:timers/promises');

async function main() {
  const records = new Map();
  const slug = 'chana-masala';
  const key = stage => `publisher:v1:${slug}:${stage}`;
  let mode = 'ok', batches = 0;
  const provider = http.createServer(async (req, res) => {
    let body = ''; for await (const chunk of req) body += chunk;
    const payload = JSON.parse(body);
    const command = args => {
      if (args[0].toLowerCase() === 'mget') {
        batches++;
        if (mode === 'error') return { error: 'Simulated storage failure' };
        return { result: args.slice(1).map(k => records.has(k) ? JSON.stringify(records.get(k)) : null) };
      }
      if (args[0].toLowerCase() === 'eval') {
        const count = Number(args[2]);
        const keys = args.slice(3, 3 + count), values = args.slice(3 + count);
        const previous = records.get(keys[0]);
        if ((previous?.revision || '') !== values[0]) return { result: 0 };
        if(count===2 && keys[1]==='publisher:v1:catalogue') {
          if((records.get(keys[1])?.revision||'')!==values[2])return {result:0};
          if(values[1])records.set(keys[0],JSON.parse(values[1]));else records.delete(keys[0]);
          records.set(keys[1],JSON.parse(values[3]));return {result:1};
        }
        if(count===3) {
          if(args[1].includes('EXISTS')) {
            if(records.has(keys[1])||records.has(keys[2]))return {result:0};
            records.set(keys[0],JSON.parse(values[1]));records.set(keys[1],JSON.parse(values[2]));return {result:1};
          }
          const draft=records.get(keys[1]);if(!draft||draft.revision!==values[1])return {result:0};
          records.set(keys[2],draft);records.set(keys[0],JSON.parse(values[2]));return {result:1};
        }
        if(count===2 && !previous)return {result:0};
        if (count === 2 && records.get(keys[1])?.archived) return { result: -1 };
        if (count === 1 && !values[1]) records.delete(keys[0]);
        else records.set(count === 1 ? keys[0] : keys[1], count === 1 ? JSON.parse(values[1]) : previous);
        return { result: 1 };
      }
      throw new Error(`Unexpected command: ${args[0]}`);
    };
    if (mode === 'hang') return; // Closed explicitly in finally.
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(Array.isArray(payload[0]) ? payload.map(command) : command(payload)));
  });
  provider.listen(0, '127.0.0.1'); await once(provider, 'listening');
  const probe = http.createServer(); probe.listen(0, '127.0.0.1'); await once(probe, 'listening');
  const port = probe.address().port; await new Promise(resolve => probe.close(resolve));
  const origin = `http://localhost:${port}`;
  const mediaOrigin = 'https://local-test.public.blob.vercel-storage.com';
  // Use a small allowlist, rather than inheriting secrets from the caller.
  const env = Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'LANG'].filter(k => process.env[k]).map(k => [k, process.env[k]]));
  Object.assign(env, { NEXT_TELEMETRY_DISABLED: '1', KV_REST_API_URL: `http://127.0.0.1:${provider.address().port}`,
    KV_REST_API_TOKEN: 'local-test-only', ADMIN_PASSWORD: 'local-test-only', CRON_SECRET: 'local-cron-only',
    PUBLISHER_MEDIA_ORIGIN: mediaOrigin });
  const app = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', String(port)],
    { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = ''; app.stdout.on('data', d => output += d); app.stderr.on('data', d => output += d);
  const auth = 'Basic ' + Buffer.from('vegan-masala:local-test-only').toString('base64');
  const get = path => fetch(origin + path, { headers: { Authorization: auth }, signal: AbortSignal.timeout(12000) });
  const post = body => fetch(origin + '/api/admin/publisher', { method: 'POST', headers: {
    Authorization: auth, Origin: origin, 'Content-Type': 'application/json',
  }, body: JSON.stringify({ slug, ...body }) });
  try {
    for (let i = 0; i < 100 && !output.includes('Ready in'); i++) {
      if (app.exitCode !== null) throw new Error(output);
      await pause(100);
    }
    assert.match(output, /Ready in/);
    for (const path of ['/admin/publisher', '/admin/publisher/new', '/api/admin/publisher/catalogue', '/api/admin/publisher', '/api/admin/publisher/video-coverage', '/api/publisher/upload']) {
      assert.equal((await fetch(origin + path)).status, 401);
    }
    assert.equal((await fetch(origin + '/api/admin/publisher', { headers: { Authorization: 'Bearer local-cron-only' } })).status, 401);
    assert.equal((await get('/admin/publisher')).status, 200);
    const newForm=await get('/admin/publisher/new');assert.equal(newForm.status,200);assert.match(await newForm.text(),/Create private draft/);
    const before = batches;
    const listResponse = await get('/api/admin/publisher'); assert.equal(listResponse.status, 200);
    assert.ok((await listResponse.json()).recipes.some(r => r.slug === slug));
    assert.equal(batches - before, 2);
    const detailResponse = await get(`/api/admin/publisher?slug=${slug}`); assert.equal(detailResponse.status, 200);
    const detail = await detailResponse.json(); assert.equal(detail.draft, null); assert.equal(detail.published, null);
    const content = { ...detail.initial, title: 'Disposable local publisher check', video: `${mediaOrigin}/publisher/${slug}/video.mp4` };
    const savedResponse = await post({ action: 'draft', revision: '', content }); assert.equal(savedResponse.status, 200);
    const saved = await savedResponse.json();
    assert.equal(records.has(key('published')), false);
    const loaded = await (await get(`/api/admin/publisher?slug=${slug}`)).json();
    assert.equal(loaded.draft.revision, saved.revision); assert.equal(loaded.draft.content.title, content.title);
    assert.equal((await post({ action: 'draft', revision: '', content })).status, 409);
    assert.equal((await post({ action: 'publish', revision: 'stale' })).status, 409);
    const coverageBefore = await (await get('/api/admin/publisher/video-coverage')).json();
    assert.equal(coverageBefore.recipes.find(r => r.slug === slug).hasVideo, false);
    assert.equal((await post({ action: 'publish', revision: saved.revision })).status, 200);
    const coverageAfter = await (await get('/api/admin/publisher/video-coverage')).json();
    assert.equal(coverageAfter.withVideos, coverageBefore.withVideos + 1);
    assert.equal(coverageAfter.total, coverageBefore.total);
    assert.equal(coverageAfter.recipes.find(r => r.slug === slug).title, content.title);
    console.log('PASS authenticated admin access, batched loading, save/reload, stale conflicts and published-only video coverage');
    const managedSlug='publisher-disposable-test';
    const manage=async body=>fetch(origin+(body.action==='create'?'/api/admin/publisher/catalogue':'/api/admin/publisher'),{method:'POST',headers:{Authorization:auth,Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({catalogueRevision:records.get('publisher:v1:catalogue')?.revision||'',confirmation:body.slug,publishedRevision:records.get(`publisher:v1:${body.slug}:published`)?.revision||'',...body,action:body.action==='remove'?'archive':body.action})});
    const create=await manage({action:'create',slug:managedSlug,content:{...content,title:'Disposable Potato Curry',video:''},metadata:{description:'A temporary local test recipe',prepMinutes:5,cookMinutes:10,servings:2}});
    assert.equal(create.status,200,await create.clone().text());const managedDraft=await create.json();
    assert.equal((await fetch(origin+'/recipes/'+managedSlug)).status,404);
    assert.ok(!(await (await fetch(origin+'/recipes')).text()).includes('Disposable Potato Curry'));
    const newPublish=await fetch(origin+'/api/admin/publisher',{method:'POST',headers:{Authorization:auth,Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({action:'publish',slug:managedSlug,revision:managedDraft.revision})});
    assert.equal(newPublish.status,200,await newPublish.clone().text());
    const livePage=await fetch(origin+'/recipes/'+managedSlug);assert.equal(livePage.status,200);assert.ok((await livePage.text()).includes('Disposable Potato Curry'));
    for(const path of ['/recipes','/sitemap.xml','/meal-planner/recipes'])assert.ok((await(await fetch(origin+path)).text()).includes(managedSlug),path+' must include the published recipe');
    const afterCreate=await(await get('/api/admin/publisher/video-coverage')).json();assert.equal(afterCreate.total,coverageAfter.total+1);
    assert.equal((await manage({action:'remove',slug:managedSlug})).status,200);
    assert.equal((await fetch(origin+'/recipes/'+managedSlug)).status,404);
    assert.equal((await fetch(origin+'/meal-planner/cook/'+managedSlug)).status,404);
    for(const path of ['/recipes','/sitemap.xml','/meal-planner/recipes'])assert.ok(!(await(await fetch(origin+path)).text()).includes(managedSlug),path+' must omit removed recipe');
    const beforeRestore=records.get(`publisher:v1:${managedSlug}:published`);
    assert.equal((await manage({action:'restore',slug:managedSlug})).status,200);
    assert.equal((await fetch(origin+'/recipes/'+managedSlug)).status,200);
    assert.deepEqual(records.get(`publisher:v1:${managedSlug}:published`).content,beforeRestore.content);
    // Source recipe removal must also block direct pages and restore existing content.
    assert.equal((await manage({action:'remove',slug})).status,200);
    assert.equal((await fetch(origin+'/recipes/'+slug)).status,404);
    assert.equal((await manage({action:'restore',slug})).status,200);
    assert.equal((await fetch(origin+'/recipes/'+slug)).status,200);
    console.log('PASS private creation, publication, catalogue/sitemap/planner consistency, new/source removal, direct 404 and restoration preserving publication');


    const currentPublishedRevision=records.get(key('published')).revision;
    mode = 'error';
    for (const path of ['/api/admin/publisher', `/api/admin/publisher?slug=${slug}`, '/api/admin/publisher/video-coverage']) {
      const response = await get(path); assert.equal(response.status, 503);
      assert.match(response.headers.get('cache-control'), /no-store/);
      const data = await response.json(); assert.ok(data.error); assert.equal(data.recipes, undefined);
    }
    mode = 'ok';
    const realDraft = records.get(key('draft'));
    records.set(key('draft'), { content: null });
    assert.equal((await get(`/api/admin/publisher?slug=${slug}`)).status, 503);
    records.set(key('draft'), realDraft);
    mode = 'hang';
    const started = Date.now();
    const stalled = await get(`/api/admin/publisher?slug=${slug}`);
    assert.equal(stalled.status, 503);
    assert.ok(Date.now() - started < 8000, 'Admin read must stop waiting near its five-second deadline');
    mode = 'ok';
    const recovered = await (await get(`/api/admin/publisher?slug=${slug}`)).json();
    assert.equal(recovered.draft.revision, saved.revision);
    assert.equal(recovered.published.revision, currentPublishedRevision);
    console.log('PASS provider failure, malformed draft, five-second timeout and recovery without changing saved revisions');

    for (const path of ['/admin/social', '/admin/social/generate', '/admin/social/video', '/admin/social/campaigns', '/admin/social/queue?view=review', '/admin/social/automation', '/admin/social/inbox', '/admin/social/production', '/admin/social/launch-pack', '/admin/newsletters', '/admin/import']) {
      assert.equal((await get(path)).status, 200, path);
    }
    const publicPage = () => fetch(origin + '/recipes/' + slug, {signal:AbortSignal.timeout(12000)});
    assert.match(await (await publicPage()).text(), /Disposable local publisher check/);
    const archived = await post({ action: 'archive', publishedRevision: currentPublishedRevision });
    assert.equal(archived.status, 200);
    const archivedData = await archived.json();
    assert.equal((await publicPage()).status, 404, 'archived recipe must disappear at its existing URL');
    const catalogue = await (await fetch(origin + '/recipes')).text();
    const catalogueDOM=require('cheerio').load(catalogue);
    assert.equal(catalogueDOM(`a[href="/recipes/${slug}"]`).length,0);
    assert.equal((await post({ action: 'publish', revision: saved.revision })).status, 409);
    const restored = await post({ action: 'restore', publishedRevision: archivedData.publishedRevision });
    assert.equal(restored.status, 200);
    assert.match(await (await publicPage()).text(), /Disposable local publisher check/);
    assert.equal(records.get(key('draft')).revision, saved.revision);
    console.log('PASS admin route smoke check and archive/restore through the public recipe page and catalogue');
  } catch (error) {
    throw new Error(error.message + '\n' + output, { cause: error });
  } finally {
    // Close deliberately stalled provider sockets before stopping Next.
    provider.closeAllConnections();
    if (app.exitCode === null) { app.kill('SIGTERM'); await once(app, 'exit'); }
    await new Promise(resolve => provider.close(resolve));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
