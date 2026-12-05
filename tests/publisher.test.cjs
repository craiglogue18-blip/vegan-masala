const {test}=require('node:test');
const assert=require('node:assert/strict');
const ts=require('typescript');
const fs=require('node:fs');
const vm=require('node:vm');
function load(file,stubs={},globals={}) {
 const source=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const exports={};vm.runInNewContext(source,{exports,require:n=>stubs[n]||({'@/lib/publisher/catalogue':{publicCatalogue:async()=>({entries:{}}),readCatalogueFresh:async()=>({revision:'',entries:{}}),adminRecipe:slug=>stubs['@/lib/recipes']?.getRecipeBySlug?.(slug)},'next/cache':{unstable_cache:fn=>fn,revalidateTag:()=>{}},react:{cache:fn=>fn}}[n])||require(n),process,Response,Buffer,URL,AbortSignal,setTimeout,clearTimeout,...globals});return exports;
}
const {authorize}=load('src/lib/publisher/auth.ts');
const {validate}=load('src/lib/publisher/content.ts',{'@vercel/kv':{kv:{}},'@/lib/recipes':{},'@/lib/recipeDepth':{}});
test('authentication fails closed locally and in production; rejects cross-origin mutation',()=>{
 process.env.ADMIN_PASSWORD='test-password';
 const request=(origin,password='test-password')=>new Request('https://example.com/api/admin/publisher',{headers:{authorization:'Basic '+Buffer.from('vegan-masala:'+password).toString('base64'),origin}});
 assert.equal(authorize(request('https://example.com')),null);
 assert.equal(authorize(request('https://evil.com'),true).status,403);
 assert.equal(authorize(request('https://example.com','wrong')).status,401);
 delete process.env.ADMIN_PASSWORD;delete process.env.ADMIN_TOKEN;
 assert.equal(authorize(request('https://example.com')).status,401);
});
test('content validation blocks untrusted media and executable schemes; preserves original media',()=>{
 process.env.PUBLISHER_MEDIA_ORIGIN='https://store.public.blob.vercel-storage.com';
 const content={title:'  Delicious Dal  ',ingredients:['  lentils  '],instructions:['Cook until tender'],image:'/images/recipes/dal.webp',video:''};
 assert.equal(validate(content).title,'Delicious Dal');
 assert.throws(()=>validate({...content,title:'   '}),/title/);
 assert.throws(()=>validate({...content,title:'a'.repeat(181)}),/title/);
 assert.throws(()=>validate({...content,title:'Bad\nTitle'}),/title/);
 assert.equal(validate(content).ingredients[0],'lentils');
 for(const image of ['javascript:alert(1)','https://evil.com/photo.jpg','/images/../../secret','https://user:password@store.public.blob.vercel-storage.com/x'])assert.throws(()=>validate({...content,image}));
 assert.throws(()=>validate({...content,ingredients:[]}));
 assert.throws(()=>validate({...content,instructions:['']}));
 assert.equal(validate({...content,video:'https://store.public.blob.vercel-storage.com/publisher/dal/video.mp4'}).video.endsWith('.mp4'),true);
 const original={...content,video:'https://old-store.example/video.mp4'};
 assert.equal(validate(original,original).video,original.video);
});
test('draft stays separate; stale saves and stale publish requests conflict',async()=>{
 const records=new Map();
 const kv={get:async k=>records.get(k)||null,eval:async(_script,keys,args)=>{
   const old=records.get(keys[0]);
   if(keys.length===1){if((old?.revision||'')!==args[0])return 0;records.set(keys[0],JSON.parse(args[1]));return 1;}
   if(!old||old.revision!==args[0])return 0;records.set(keys[1],old);return 1;
 }};
 const base={title:'Dal Curry',ingredients:['Lentils'],instructions:['Cook'],image:'',video:''};
 const content=load('src/lib/publisher/content.ts',{'@vercel/kv':{kv},'@/lib/recipes':{getAllRecipeSlugs:()=>['dal'],getRecipeBySlug:s=>s==='dal'?base:null},'@/lib/recipeDepth':{getRecipeDepth:()=>null}});
 process.env.KV_REST_API_URL='https://test';process.env.KV_REST_API_TOKEN='test';
 const routes=load('src/app/api/admin/publisher/route.ts',{'@/lib/publisher/adminStorage':{},'@vercel/kv':{kv},'@/lib/recipes':{getAllRecipeSlugs:()=>['dal'],getRecipeBySlug:s=>s==='dal'?base:null},'@/lib/publisher/auth':{authorize:()=>null},'@/lib/publisher/content':content});
 const post=body=>routes.POST(new Request('https://test/api/admin/publisher',{method:'POST',body:JSON.stringify(body)}));
 const first=await post({slug:'dal',action:'draft',content:base,revision:''});assert.equal(first.status,200);const saved=await first.json();
 assert.equal(records.has(content.key('dal','published')),false);
 assert.equal((await post({slug:'dal',action:'draft',content:base,revision:''})).status,409);
 assert.equal((await post({slug:'dal',action:'publish',revision:'outdated'})).status,409);
 assert.equal((await post({slug:'dal',action:'publish',revision:saved.revision})).status,200);
 assert.equal(records.get(content.key('dal','published')).revision,saved.revision);
 assert.equal(records.get(content.key('dal','published')).content.title,'Dal Curry');
 assert.equal((await post({slug:'missing',action:'publish',revision:saved.revision})).status,404);
 delete process.env.KV_REST_API_URL;delete process.env.KV_REST_API_TOKEN;
});
test('production verification requires exact revision and successful response',async()=>{
 let status=200,html='<main data-publisher-revision="old"></main>';
 const routes=load('src/app/api/admin/publisher/deploy/route.ts',{
 '@vercel/kv':{kv:{get:async()=>({revision:'saved-123'})}},
 '@/lib/publisher/auth':{authorize:()=>null},
 '@/lib/publisher/content':{configured:()=>true,key:()=>''},
 '@/lib/recipes':{getRecipeBySlug:()=>({})}
 },{fetch:async()=>new Response(html,{status})});
 const check=async()=>{const r=await routes.POST(new Request('https://test/api/admin/publisher/deploy',{method:'POST',body:JSON.stringify({action:'verify',slug:'dal',revision:'saved-123'})}));return r.json();};
 assert.match((await check()).message,/not serving/);
 html='<main data-publisher-revision="saved-123"></main>';
 assert.match((await check()).message,/Your update is live/);
 status=503;assert.match((await check()).message,/not serving/);
});
const uploads=load('src/lib/publisher/uploads.ts');
const recovery=load('src/lib/publisher/recovery.ts');
test('large MP4 exports are accepted up to 10 GB; oversize or invalid files fail before upload',()=>{
 assert.equal(uploads.checkUpload({name:'export.mp4',type:'video/mp4',size:2*1024**3},'video').ext,'mp4');
 assert.equal(uploads.checkUpload({name:'export.MP4',type:'',size:uploads.VIDEO_MAX_BYTES},'video').contentType,'video/mp4');
 assert.throws(()=>uploads.checkUpload({name:'export.mp4',type:'video/mp4',size:uploads.VIDEO_MAX_BYTES+1},'video'),/10 GB/);
 assert.throws(()=>uploads.checkUpload({name:'export.mov',type:'video/quicktime',size:100},'video'),/MP4/);
 assert.throws(()=>uploads.checkUpload({name:'export.mp4',type:'video/mp4',size:0},'video'),/empty/);
 assert.throws(()=>uploads.checkUpload({name:'hero.png',type:'image/png',size:uploads.IMAGE_MAX_BYTES+1},'image'),/10 MB/);
});
test('recovery preserves selected recipe, unsaved edits and interrupted-upload state without accepting corrupt storage',()=>{
 const state={slug:'vegan-roti-chapati',revision:'saved',dirty:true,uploading:true,content:{title:'Vegan Roti',ingredients:['1.5 cups water'],instructions:['Add water'],image:'',video:''}};
 assert.equal(recovery.readRecovery(JSON.stringify(state)).content.ingredients[0],'1.5 cups water');
 assert.equal(recovery.readRecovery(JSON.stringify(state)).uploading,true);
 for(const raw of [null,'{broken','{}',JSON.stringify({...state,slug:'../invalid'}),JSON.stringify({...state,content:{}})])assert.equal(recovery.readRecovery(raw),null);
});
test('upload authorization uses the same large-file limit as browser validation and preserves image constraints',async()=>{
 process.env.ADMIN_PASSWORD='test-password';process.env.BLOB_READ_WRITE_TOKEN='test-token';
 const route=load('src/app/api/publisher/upload/route.ts',{
 '@/lib/publisher/auth':{authorize:()=>null},'@/lib/recipes':{getRecipeBySlug:s=>s==='vegan-roti-chapati'?{}:null},'@/lib/publisher/uploads':uploads,
 '@vercel/blob/client':{handleUpload:async options=>options.onBeforeGenerateToken(options.body.payload.pathname)}
 });
 const request=pathname=>new Request('https://test/api/publisher/upload',{method:'POST',body:JSON.stringify({type:'blob.generate-client-token',payload:{pathname,multipart:true}})});
 const video=await (await route.POST(request('publisher/vegan-roti-chapati/video.mp4'))).json();assert.equal(video.maximumSizeInBytes,uploads.VIDEO_MAX_BYTES);
 const image=await(await route.POST(request('publisher/vegan-roti-chapati/hero.png'))).json();assert.equal(image.maximumSizeInBytes,uploads.IMAGE_MAX_BYTES);
 assert.equal((await route.POST(request('publisher/missing/video.mp4'))).status,400);
 delete process.env.ADMIN_PASSWORD;delete process.env.BLOB_READ_WRITE_TOKEN;
});
test('unauthenticated upload requests are rejected before parsing the request body',async()=>{
 let parsed=false;
 const route=load('src/app/api/publisher/upload/route.ts',{
 '@/lib/publisher/auth':{authorize:()=>Response.json({error:'Unauthorized'},{status:401})},'@/lib/recipes':{},'@/lib/publisher/uploads':uploads,'@vercel/blob/client':{}
 });
 const response=await route.POST({json:async()=>{parsed=true;throw new Error('Untrusted body must not be parsed');}});
 assert.equal(response.status,401);assert.equal(parsed,false);
});
const dates=load('src/lib/publisher/dates.ts');
test('published recipe dates accept both file dates and full revision timestamps',()=>{
 assert.equal(dates.formatRecipeUpdateDate('2026-10-27'),'27 October 2026');
 assert.equal(dates.formatRecipeUpdateDate('2026-10-27T10:26:57.749Z'),'27 October 2026');
 assert.equal(dates.formatRecipeUpdateDate('2026-10-27T23:30:00-02:00'),'28 October 2026');
 for(const value of [undefined,null,'','not-a-date'])assert.equal(dates.formatRecipeUpdateDate(value),null);
});

test('public reads preserve published overrides and fall back without writing or claiming a revision',async()=>{
 const base={slug:'dal',title:'Dal',ingredients:['Lentils'],instructions:['Cook'],image:'',video:''};
 let value=null,fail=false,reads=0;
 const kv={mget:async()=>{reads++;if(fail)throw Error('provider unavailable');return [value];}};
 const messages=[];
 const content=load('src/lib/publisher/content.ts',{'@vercel/kv':{kv},'@/lib/recipes':{getAllRecipeSlugs:()=>['dal'],getRecipeBySlug:s=>s==='dal'?base:null},'@/lib/recipeDepth':{}},{console:{error:(...args)=>messages.push(args)}});
 process.env.KV_REST_API_URL='https://test';process.env.KV_REST_API_TOKEN='test';
 try {
  assert.equal(await content.publishedRecipe('missing'),null);assert.equal(reads,0);
  assert.equal(await content.publishedRecipe('dal'),base);
  value={revision:'published-1',updatedAt:'2026-11-26T10:00:00Z',content:{...base,title:'New Dal',image:'https://legacy.example/hero.webp'}};
  const published=await content.publishedRecipe('dal');assert.equal(published.title,'New Dal');assert.equal(published.publisherRevision,'published-1');
  delete value.content.title;assert.equal((await content.publishedRecipe('dal')).title,'Dal');
  fail=true;assert.equal(await content.publishedRecipe('dal'),base);fail=false;
  for(const invalid of [{revision:'bad'}, {...value,content:{...base,ingredients:[{}]}}, {...value,content:null}]){
   value=invalid;const result=await content.publishedRecipe('dal');assert.equal(result,base);assert.equal(result.publisherRevision,undefined);
  }
  assert.equal(messages.length,4);
 } finally {delete process.env.KV_REST_API_URL;delete process.env.KV_REST_API_TOKEN;}
});
test('public reads stop waiting when storage hangs',async()=>{
 const base={title:'Dal'};
 const content=load('src/lib/publisher/content.ts',{'@vercel/kv':{kv:{mget:()=>new Promise(()=>{})}},'@/lib/recipes':{getAllRecipeSlugs:()=>['dal'],getRecipeBySlug:()=>base},'@/lib/recipeDepth':{}},{console:{error:()=>{}}});
 process.env.KV_REST_API_URL='https://test';process.env.KV_REST_API_TOKEN='test';
 try {assert.equal(await content.publishedRecipe('dal'),base);} finally {delete process.env.KV_REST_API_URL;delete process.env.KV_REST_API_TOKEN;}
});

test('catalogue uses one batch, preserves filtering/order, and isolates malformed records',async()=>{
 const bases=['b','a','c'].map(slug=>({slug,title:slug,ingredients:['base'],instructions:['base'],image:'',video:''}));
 const valid={revision:'new',updatedAt:'2026-11-27T10:00:00Z',content:{title:'Published',ingredients:['new'],instructions:['new'],image:'/images/new.webp',video:''}};
 let keys,reads=0,fail=false;
 const content=load('src/lib/publisher/content.ts',{'@vercel/kv':{kv:{mget:async(...args)=>{reads++;keys=args;if(fail)throw Error('offline');return [valid,{content:null},null,null];}}},'@/lib/recipes':{getAllRecipeSlugs:()=>['c','b','a','private']},'@/lib/recipeDepth':{}},{console:{error:()=>{}}});
 process.env.KV_REST_API_URL='https://test';process.env.KV_REST_API_TOKEN='test';
 try {
  const result=await content.publishedRecipes(bases);
  assert.equal(reads,1);assert.equal(keys.join(','),'publisher:v1:a:published,publisher:v1:b:published,publisher:v1:c:published,publisher:v1:private:published');
  assert.equal(result.map(r=>r.slug).join(','),'b,a,c');assert.equal(result[1].image,'/images/new.webp');assert.equal(result[0],bases[0]);assert.equal(result[2],bases[2]);
  fail=true;assert.equal(await content.publishedRecipes(bases),bases);
  delete process.env.KV_REST_API_TOKEN;assert.equal(await content.publishedRecipes(bases),bases);assert.equal(reads,2);
 } finally {delete process.env.KV_REST_API_URL;delete process.env.KV_REST_API_TOKEN;}
});
test('successful publish requests stale-while-revalidate; conflicts and drafts never invalidate',async()=>{
 let ok=1,invalidations=[],cacheFails=false;
 const base={title:'Dal',ingredients:['Lentils'],instructions:['Cook'],image:'',video:''};
 const routes=load('src/app/api/admin/publisher/route.ts',{'@/lib/publisher/adminStorage':{},'@vercel/kv':{kv:{eval:async()=>ok}},'next/cache':{revalidateTag:(...args)=>{invalidations.push(args);if(cacheFails)throw Error('cache unavailable');}},'@/lib/recipes':{getRecipeBySlug:()=>base},'@/lib/publisher/auth':{authorize:()=>null},'@/lib/publisher/content':{configured:()=>true,key:()=>'',validate:()=>base,initialContent:()=>base,PUBLISHED_RECIPES_TAG:'public-test'}},{console:{error:()=>{}}});
 const post=action=>routes.POST(new Request('https://test/api/admin/publisher',{method:'POST',body:JSON.stringify({slug:'dal',action,content:base,revision:'r'})}));
 assert.equal((await post('draft')).status,200);assert.equal(invalidations.length,0);
 ok=0;assert.equal((await post('publish')).status,409);assert.equal(invalidations.length,0);
 ok=1;assert.equal((await post('publish')).status,200);assert.equal(JSON.stringify(invalidations),JSON.stringify([['public-test','max']]));
 cacheFails=true;assert.equal((await post('publish')).status,200);
});
