const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const ts=require('typescript');
const registryKey='publisher:v1:catalogue';
const base={slug:'dal',title:'Dal',description:'Original recipe',ingredients:['Lentils'],instructions:['Cook'],image:'',video:'',raw:'',content:''};
const content={title:'New Curry',ingredients:['Chickpeas'],instructions:['Simmer'],image:'',video:''};
function harness() {
  const records=new Map(); let fail=false;const invalidations=[];
  const kv={mget:async(...keys)=>{if(fail)throw Error('provider unavailable');return keys.map(k=>records.get(k)??null);},eval:async(script,keys,args)=>{
    const previous=records.get(keys[0]);
    if((previous?.revision||'')!==args[0])return 0;
    if(keys.length===1){records.set(keys[0],JSON.parse(args[1]));return 1;}
    if(keys.length===2 && keys[1]===registryKey){
      if((records.get(registryKey)?.revision||'')!==args[2])return 0;
      if(args[1])records.set(keys[0],JSON.parse(args[1]));else records.delete(keys[0]);
      records.set(registryKey,JSON.parse(args[3]));return 1;
    }
    if(keys.length===2){if(!previous)return 0;if(records.get(keys[1])?.archived)return -1;records.set(keys[1],previous);return 1;}
    if(script.includes('EXISTS')){
      if(records.has(keys[1])||records.has(keys[2]))return 0;
      records.set(keys[0],JSON.parse(args[1]));records.set(keys[1],JSON.parse(args[2]));return 1;
    }
    const draft=records.get(keys[1]);if(!draft||draft.revision!==args[1])return 0;
    records.set(keys[2],draft);records.set(keys[0],JSON.parse(args[2]));return 1;
  }};
  const fixtures={
    '@vercel/kv':{kv},
    '@/lib/recipes':{getAllRecipes:()=>[base],getAllRecipeSlugs:()=>['dal'],getRecipeBySlug:s=>s==='dal'?base:null},
    '@/lib/recipeDepth':{getRecipeDepth:()=>null},
    '@/lib/recipeQuality':{isRecipeReadyForIndex:r=>r.indexable!==false},
    'next/cache':{unstable_cache:f=>f,revalidateTag:(...args)=>invalidations.push(args),revalidatePath:()=>{}},
    react:{cache:f=>f},
    'next/server':{connection:async()=>{}},
  };
  const env={ADMIN_PASSWORD:'test-password',KV_REST_API_URL:'https://local-test',KV_REST_API_TOKEN:'local-test'};
  const modules=new Map();
  function load(file) {
    const absolute=path.resolve(file);if(modules.has(absolute))return modules.get(absolute);
    const exports={};modules.set(absolute,exports);
    const source=ts.transpileModule(fs.readFileSync(absolute,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
    const requireModule=n=>{
      if(fixtures[n])return fixtures[n];
      if(n.startsWith('@/'))return load('src/'+n.slice(2)+'.ts');
      if(n.startsWith('.'))return load(path.resolve(path.dirname(absolute),n+'.ts'));
      return require(n);
    };
    vm.runInNewContext(source,{exports,require:requireModule,process:{env},Response,Request,Buffer,URL,AbortSignal,setTimeout,clearTimeout,console});return exports;
  }
  const catalogue=load('src/lib/publisher/catalogue.ts');
  const routes=load('src/app/api/admin/publisher/catalogue/route.ts');
  const publisher=load('src/app/api/admin/publisher/route.ts');
  const website=load('src/lib/publisher/website.ts');
  const request=(body,origin='https://test',password='test-password')=>new Request('https://test/api/admin/publisher/catalogue',{method:'POST',headers:{Origin:origin,Authorization:'Basic '+Buffer.from('vegan-masala:'+password).toString('base64')},body:JSON.stringify(body)});
  const change=async(action,slug,extra={})=>(action==='create'?routes:publisher).POST(request({action:action==='remove'?'archive':action,slug,catalogueRevision:records.get(registryKey)?.revision||'',publishedRevision:records.get(`publisher:v1:${slug}:published`)?.revision||'',...extra}));
  return {records,invalidations,catalogue,routes,publisher,website,request,change,setFailure:()=>{fail=true;},removeConfiguration:()=>{delete env.KV_REST_API_TOKEN;}};
}
test('new recipes stay private until their exact saved draft is published',async()=>{
  const h=harness();
  const response=await h.change('create','new-curry',{content,metadata:{description:'A new recipe',prepMinutes:10,cookMinutes:20,servings:2}});
  assert.equal(response.status,200);const created=await response.json();
  assert.equal(h.records.has('publisher:v1:new-curry:published'),false);
  assert.equal(await h.website.getWebsiteRecipe('new-curry'),null);
  assert.equal((await h.website.getWebsiteRecipes()).length,1);
  const get=await h.publisher.GET(new Request('https://test/api/admin/publisher?slug=new-curry',{headers:{Authorization:'Basic '+Buffer.from('vegan-masala:test-password').toString('base64')}}));
  assert.equal((await get.json()).draft.revision,created.revision);
  const publish=rev=>h.publisher.POST(h.request({action:'publish',slug:'new-curry',revision:rev}));
  assert.equal((await publish('old')).status,409);
  assert.equal((await publish(created.revision)).status,200);
  assert.equal((await h.website.getWebsiteRecipes()).length,2);
  const live=await h.website.getWebsiteRecipe('new-curry');assert.equal(live.title,'New Curry');assert.equal(live.description,'A new recipe');assert.equal(live.publisherRevision,created.revision);
});
test('removal and restoration affect public lists and direct lookup while preserving revisions and media',async()=>{
  const h=harness();
  const draft={revision:'draft-original',updatedAt:'2026-12-01T09:00:00Z',content:{...content,video:'https://old-media.example/video.mp4'}};
  h.records.set('publisher:v1:dal:draft',draft);h.records.set('publisher:v1:dal:published',draft);
  assert.equal((await h.change('remove','dal',{publishedRevision:'stale'})).status,409);
  assert.equal((await h.change('remove','dal')).status,200);
  assert.equal(await h.website.getWebsiteRecipe('dal'),null);assert.equal((await h.website.getWebsiteRecipes()).length,0);
  assert.equal(h.records.get('publisher:v1:dal:draft'),draft);assert.deepEqual(h.records.get('publisher:v1:dal:published').content,draft.content);
  assert.equal((await h.change('restore','dal',{publishedRevision:'stale'})).status,409);
  assert.equal((await h.change('restore','dal')).status,200);
  assert.equal((await h.website.getWebsiteRecipe('dal')).video,draft.content.video);
  assert.ok(h.invalidations.some(([tag,profile])=>tag==='publisher:catalogue:v1'&&profile.expire===0));
});
test('restoring an unpublished new recipe returns a private draft and duplicate slugs are rejected',async()=>{
  const h=harness();const metadata={description:'New recipe',prepMinutes:0,cookMinutes:1,servings:1};
  assert.equal((await h.change('create','dal',{content,metadata})).status,409);
  assert.equal((await h.change('create','new-curry',{content,metadata})).status,200);
  assert.equal((await h.change('create','new-curry',{content,metadata})).status,409);
  assert.equal((await h.change('remove','new-curry')).status,200);
  const restored=await h.change('restore','new-curry');assert.equal((await restored.json()).state,'draft');
  assert.equal(await h.website.getWebsiteRecipe('new-curry'),null);
});
test('management endpoints reject anonymous/cross-origin writes and reserved or unsafe recipe URLs',async()=>{
  const h=harness();
  assert.equal((await h.routes.POST(h.request({},'https://test','wrong'))).status,401);
  assert.equal((await h.routes.POST(h.request({},'https://evil.example'))).status,403);
  for(const slug of ['../escape','collections','vegan-indian-curry-recipes','Bad Slug','__proto__'])assert.equal((await h.change('create',slug)).status,400);
  assert.equal(h.records.size,0);
});
test('catalogue storage failures never make removed recipes reappear',async()=>{
  const h=harness();assert.equal((await h.change('remove','dal')).status,200);h.setFailure();
  await assert.rejects(h.website.getWebsiteRecipe('dal'),/provider unavailable/);
  await assert.rejects(h.website.getWebsiteRecipes(),/provider unavailable/);
  assert.equal((await h.change('restore','dal')).status,503);
  assert.equal(h.records.get(registryKey).entries.dal.state,'removed');
});
test('missing runtime storage configuration cannot republish removed source recipes',async()=>{
  const h=harness();await h.change('remove','dal');h.removeConfiguration();
  await assert.rejects(h.website.getWebsiteRecipe('dal'),/not configured/);
});
