const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

// Exercise the real document listeners with a 1,000 CSS pixel plotting area.
module.exports=async function chartInteractions(){
 const events={},inputs={},visits=[],alerts=[];
 const on=(type,fn)=>(events[type]??=[]).push(fn);
 const fire=(type,event)=>Promise.all(events[type].map(fn=>fn(event)));
 const tip={hidden:true,dataset:{}},line={setAttribute(k,v){this[k]=v;}};
 const chart={
  closest:q=>q==='#traffic-chart'?chart:null,isConnected:true,
  getBoundingClientRect:()=>({left:32,width:1114,height:219})
 };
 const document={
  addEventListener:on,documentElement:{dataset:{}},
  getElementById:id=>({'chart-tip':tip,'chart-crosshair':line}[id]||inputs[id])
 };
 const page=vm.createContext({
  document,window:{addEventListener:on},clearTimeout(){},localStorage:{getItem:()=>null},
  location:{origin:'http://collector.example:8765'}
 });
 vm.runInContext(fs.readFileSync('dist/workspace.js','utf8'),page);
 vm.runInContext(fs.readFileSync('dist/app.js','utf8').split('(async () => {')[0],page);
 page.attachInvestigationEvents();
 const state=vm.runInContext('state',page);
 page.navigate=v=>visits.push(v);
 page.showToast=message=>alerts.push(message);
 state.data=page.demoData(60);
 const start=state.data.start;
 const pointer=(type,x,id=5,target=chart)=>fire(type,{
  target,pointerId:id,clientX:32+104+x,clientY:100,isPrimary:true,button:0
 });
 for(const [from,to,first,last] of [[15,982,1,46],[982,15,46,1],[-4,1007,0,47]]){
  await pointer('pointerdown',from);
  assert.equal(+tip.dataset.index,first);
  await pointer('pointermove',to);
  assert.equal(+tip.dataset.index,last);
  assert(Math.abs(line.x1-104-1000*last/47)<1e-6);
  await pointer('pointerup',to);
  assert.equal(visits.pop(),'flows');
  assert.equal(state.start,start+Math.min(first,last)*75);
  assert.equal(state.end,start+(Math.max(first,last)+1)*75);
 }
 const outside={closest:()=>null};
 for(const reason of ['pointercancel','lostpointercapture','blur']){
  await pointer('pointerdown',100);
  await pointer(reason,130);
  await pointer('pointerup',300,5,outside);
  assert.deepEqual(visits,[],reason);
 }
 await pointer('pointerdown',100);
 await pointer('pointerup',300,6,outside);
 assert.equal(visits.length,0,'a different pointer cannot finish the drag');
 await pointer('pointerup',105);
 assert.equal(visits.length,0,'a click is not a drag');

 // Eight bins on the 30-day chart used to advance five days at the same time of day.
 for(const minutes of [60,10080,43200]){
  state.data=page.demoData(minutes);
  const svg=page.trafficPlot(page.chartGeometry({width:960,height:219}));
  const ticks=Array.from(svg.matchAll(/<text class="chart-axis"[^>]*>([^<]+)<\/text>/g),m=>m[1]).slice(5);
  assert(ticks.length>2);
  assert.equal(new Set(ticks).size,ticks.length);
  if(minutes===60){assert.match(ticks[0],/^\d\d:\d\d$/);continue;}
  for(const i of [0,8,47]){
   const row=state.data.series[i],date=new Date(row.time).toLocaleDateString('en-US',{month:'short',day:'numeric'});
   assert(ticks.includes(date));
   for(const metric of ['flows','bandwidth']){
    state.chart=metric;
    const reading=page.chartTooltip(row);
    assert(reading.includes(date));
    assert.match(reading,/\d\d:\d\d:\d\d/);
   }
  }
 }

 // The saved entry was removed in another tab before this select changed.
 await fire('change',{target:{id:'saved-view',value:'0'}});
 assert.match(alerts.pop(),/no longer available/);
 inputs['interval-start']={value:new Date(Date.now()-3600000).toISOString()};
 inputs['interval-end']={value:new Date(Date.now()+120000).toISOString()};
 const button={dataset:{action:'apply-interval'},closest(){return this;}};
 await fire('click',{target:button});
 assert.match(alerts.pop(),/past interval/);
 assert.equal(visits.length,0);

 state.demo=false;
 state.data.exporter.port=22055;
 let guide,clipboard;
 page.openOverlay=html=>{guide=html;};
 page.showGuide();
 page.navigator={clipboard:{writeText:s=>{clipboard=s;}}};
 button.dataset.action='copy-command';
 await fire('click',{target:button});
 assert.match(clipboard,/--udp-port 22055/);
 for(const html of [guide,page.exporterView()]){
  assert(html.includes(clipboard));
  assert(html.includes('UDP 22055'));
  assert(html.includes(page.location.origin));
  assert.doesNotMatch(html,/UDP 2055|127\.0\.0\.1:8080/);
 }

 // The optional Unknown / local row should open exactly the group it ranks.
 state.demo=true;
 state.start=state.end=null;
 state.ignoreUnknownLocal=false;
 state.data.destinationAsns=page.demoAsns();
 const unknown=state.data.destinationAsns.find(row=>row.name==='Unknown / local');
 assert(unknown&&page.asnPanel().includes('data-origin="Unknown / local"'));
 button.dataset={origin:unknown.name};
 await fire('click',{target:button});
 assert.equal(visits.pop(),'flows');
 assert.equal(state.destinationOrigin,unknown.name);
 assert.equal(state.data.flows.filter(page.demoMatch).reduce((sum,r)=>sum+r.bytes,0),unknown.bytes);
 console.log('Chart gestures, long ranges, saved views, interval validation and exporter instructions passed.');
};
