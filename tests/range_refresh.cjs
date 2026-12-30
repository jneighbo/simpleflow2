const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

// Run the production range selector, fetch path, and renderer with synthetic responses.
module.exports=async function rangeRefreshChecks(){
 const app={},element={setAttribute(){},style:{setProperty(){}}};
 const events={};
 const location={hash:'#overview?minutes=60',search:'',hostname:'127.0.0.1'};
 const document={
  addEventListener(type,f){(events[type]??=[]).push(f);},
  documentElement:{dataset:{},style:element.style},
  getElementById:id=>id==='app'?app:element,
  querySelector:q=>['.sidebar','meta[name="theme-color"]'].includes(q)?element:null,
 };
 const load=async url=>{
  const minutes=Number(new URL(url,'http://localhost').searchParams.get('minutes'));
  return Response.json({...page.demoData(minutes),mode:'live'});
 };
 const page=vm.createContext({
  Event,document,location,URLSearchParams,URL,AbortSignal,fetch:load,
  window:{document,dispatchEvent(){},addEventListener(){},matchMedia:()=>({matches:false,addEventListener(){}})},
  localStorage:{getItem(){return null;}},history:{replaceState(a,b,hash){location.hash=hash;}},
  setInterval(){},clearTimeout(){}
 });
 for(const name of ['theme','text-size','workspace','sankey','app']){
  await vm.runInContext(fs.readFileSync('dist/'+name+'.js','utf8'),page,{filename:name+'.js'});
 }
 const state=vm.runInContext('state',page);
 const choose=minutes=>Promise.all(events.change.map(f=>f({target:{id:'time-range',value:String(minutes)}})));
 const fail=async()=>{throw new Error('offline');};
 assert.equal(state.data.minutes,60);
 assert.match(app.innerHTML,/id="traffic-chart"/);
 page.fetch=fail;
 await page.loadData(false,true);
 assert.match(app.innerHTML,/Showing the last successful snapshot/);
 assert.match(app.innerHTML,/id="traffic-chart"/);

 let reject;
 page.fetch=()=>new Promise((_,no)=>{reject=no;});
 const pending=choose(15);
 assert.doesNotMatch(app.innerHTML,/id="traffic-chart"/,'previous chart hidden immediately');
 reject(new Error('offline'));
 await pending;
 assert.match(app.innerHTML,/value="15" selected>Last 15 minutes/);
 assert.match(app.innerHTML,/No snapshot is available for this range/);
 assert.doesNotMatch(app.innerHTML,/id="traffic-chart"|Showing the last successful snapshot/);
 assert.match(app.innerHTML,/data-action="retry"/);
 assert.equal(location.hash,'#overview?minutes=15');

 page.fetch=load;
 const target={dataset:{action:'retry'},closest(){return this;}};
 await Promise.all(events.click.map(f=>f({target})));
 assert.equal(state.data.minutes,15);
 assert.match(app.innerHTML,/id="traffic-chart"/);
 assert.doesNotMatch(app.innerHTML,/Disconnected/);

 // A late failure cannot erase a newer successful selection.
 page.fetch=()=>new Promise((_,no)=>{reject=no;});
 const older=choose(60);
 page.fetch=load;
 await choose(360);
 reject(new Error('late failure'));
 await older;
 assert.equal(state.data.minutes,360);
 assert.equal(state.connection,'connected');
 assert.match(app.innerHTML,/value="360" selected>Last 6 hours/);

 // A fixed interval is a different selection even when the duration is equal.
 page.fetch=fail;
 location.hash='#overview?minutes=360&start=100&end=21700';
 page.readRoute();page.resetInvestigation();await page.loadData();
 assert.match(app.innerHTML,/Selected interval/);
 assert.doesNotMatch(app.innerHTML,/id="traffic-chart"/);

 // History must load and page without consulting the pinned raw-flow window.
 const calls=[];
 const exporter={name:'Test router',ip:'192.0.2.1',port:22055,status:'healthy',versions:[10]};
 page.fetch=async url=>{
  const u=new URL(url,'http://localhost');
  calls.push(u);
  const offsetDays=Number(u.searchParams.get('offsetDays'));
  const time=1700000000-86400*offsetDays;
  return Response.json({offsetDays,buckets:[{time,bytes:2000,observed:true}],
    context:{exporter,now:1700001000000}});
 };
 location.hash='#history?minutes=360&start=100&end=21700&offsetDays=30';
 page.readRoute();page.resetInvestigation();await page.loadData(true);
 assert.equal(state.history?.offsetDays,30);
 assert.match(app.innerHTML,/1 of 1 hours recorded/);
 assert.match(app.innerHTML,/UDP \/ 22055/);
 assert.equal(state.data.now,1700001000000);
 await page.loadData(false,true);
 const latest={dataset:{historyOffset:'0'},closest(){return this;}};
 await Promise.all(events.click.map(f=>f({target:latest})));
 assert.deepEqual(calls.map(u=>u.pathname),Array(3).fill('/api/history'));
 assert.deepEqual(calls.map(u=>u.searchParams.get('offsetDays')),['30','30','0']);
 assert(calls.every(u=>u.searchParams.get('includeContext')==='1'&&!u.searchParams.has('start')));
 assert.equal(state.history.offsetDays,0);
 assert(!location.hash.includes('offsetDays'));
 page.fetch=fail;
 await page.loadData(false,true);
 assert.match(app.innerHTML,/Showing the last successful snapshot/);
 assert.match(app.innerHTML,/1 of 1 hours recorded/);

 // Interfaces fetches its own rates. Overview must not wait for or use those rates.
 page.fetch=async url=>{
  calls.push(new URL(url,'http://localhost'));
  return Response.json({start:100,end:21700,interfaces:[
   {id:2,name:'ifIndex 2',flows:1,observedBps:5000,ingress:5000,egress:5000}
  ],context:{exporter}});
 };
 state.view='interfaces';page.resetInvestigation();page.render();
 assert.match(app.innerHTML,/No snapshot is available for this range/);
 assert.doesNotMatch(app.innerHTML,/hours recorded/);
 await page.loadData();
 await page.loadData(false,true);
 assert.equal(calls.length,5);
 for(const u of calls.slice(3)){
  assert.equal(u.pathname,'/api/interfaces');
  assert.equal(u.searchParams.get('includeContext'),'1');
  assert.equal(u.searchParams.get('start'),'100');
  assert.equal(u.searchParams.get('end'),'21700');
 }
 assert.match(app.innerHTML,/ifIndex 2/);
 assert.match(app.innerHTML,/Test router/);
 assert.equal(page.resultWindow().start,100);
 page.fetch=async url=>{
  calls.push(new URL(url,'http://localhost'));
  const result=page.demoData(360);
  delete result.interfaces;
  return Response.json({...result,mode:'live'});
 };
 state.view='overview';state.compare=true;page.resetInvestigation();page.render();
 assert.match(app.innerHTML,/Loading Overview/);
 await page.loadData();
 assert.equal(calls.length,6);
 assert.equal(calls.at(-1).pathname,'/api/snapshot');
 assert.equal(calls.at(-1).searchParams.get('includeInterfaces'),'0');
 assert.equal(calls.at(-1).searchParams.get('compare'),'1');
 assert.match(app.innerHTML,/id="traffic-chart"/);
 state.view='interfaces';page.resetInvestigation();page.render();
 assert.match(app.innerHTML,/Loading Interfaces/);
};
