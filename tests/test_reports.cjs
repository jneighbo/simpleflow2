const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const src=fs.readFileSync(__dirname+'/../dist/workspace.js','utf8');
const code=src.slice(src.indexOf('let retryReportsAt='),src.indexOf('function acceptPage'));
const test=require('node:test');
function setup(view,port='8767',fail=''){
 const calls=[], ctx={state:{view},location:new URL('http://test.lan:8765'),URL,AbortSignal,
 document:{querySelector:()=>({content:port})},paramsString:p=>new URLSearchParams(p).toString(),
 api:path=>'python:'+path, fetch:async url=>{
 calls.push(new URL(url));
 if(fail==='timeout')throw new Error('timeout');
 return {ok:fail!=='503',headers:{get:()=>fail==='marker'?null:'rust'},
 json:async()=>fail==='invalid'?{}:{start:1,end:2,mode:'live',series:[],totals:{},exporter:{},context:{exporter:{}},paths:[],rows:[]}}}};
 vm.runInNewContext(code,ctx);
 return {calls,run:()=>ctx.requestPage({minutes:60})};
}
for(const [view,path] of Object.entries({overview:'snapshot',map:'constellations',sankey:'sankey'})){
 test(view+' uses configured host and query',async()=>{
 const {run,calls}=setup(view);
 assert.equal((await run()).mode,'live');
 assert.equal(calls[0].origin,'http://test.lan:8767');
 assert.equal(calls[0].pathname,'/api/'+path);
 assert.equal(calls[0].searchParams.get('minutes'),'60');
 });
}
for(const failure of ['timeout','503','invalid','marker']){
 test(failure+' falls back and suspends retries',async()=>{
 const {run,calls}=setup('overview','8767',failure);
 assert.equal(await run(),'python:snapshot');
 assert.equal(await run(),'python:snapshot');
 assert.equal(calls.length,1);
 });
}
test('disabled and unrelated reports stay on collector',async()=>{
 assert.equal(await setup('overview','').run(),'python:snapshot');
 assert.equal(await setup('history').run(),'python:history');
 assert.equal(await setup('interfaces').run(),'python:interfaces');
});
