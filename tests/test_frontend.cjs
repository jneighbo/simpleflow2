const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const code = fs.readFileSync('dist/app.js', 'utf8').split("document.addEventListener('click'")[0];
let output;
const context = vm.createContext({Intl, Date, URL:{createObjectURL:blob=>{output=blob;return 'blob:test';},revokeObjectURL(){}},Blob,clearTimeout(){},setTimeout(){},document:{createElement(){return {click(){}};},getElementById(){return {textContent:'',classList:{add(){},remove(){}}};}}});
vm.runInContext(fs.readFileSync('dist/workspace.js','utf8'), context);
vm.runInContext(fs.readFileSync('dist/sankey.js','utf8'), context);
vm.runInContext(code, context);
const themeSource=fs.readFileSync('dist/theme.js','utf8');
const dataset={}, listeners={};
let savedTheme='ocean',browserColor;
const system={matches:false,addEventListener(type,callback){listeners[type]=callback;}};
context.window={matchMedia:()=>system,addEventListener(type,callback){listeners[type]=callback;}};
context.document.documentElement={dataset};
context.document.querySelector=()=>({setAttribute(key,value){browserColor=value;}});
context.localStorage={getItem:()=>savedTheme,setItem(key,value){savedTheme=value;}};
vm.runInContext(themeSource,context);
assert.equal(dataset.theme,'ocean');
assert.equal(browserColor,'#f3f6fb');
assert(vm.runInContext('themeSelector()',context).includes('value="ocean" selected>Ocean'));
context.window.SimpleFlowTheme.setPreference('midnight');
assert.equal(savedTheme,'midnight');
assert.equal(browserColor,'#111322');
listeners.storage({key:'simpleflow-theme',newValue:'system'});
assert.equal(dataset.theme,'light');
system.matches=true;
listeners.change();
assert.equal(dataset.theme,'dark');
assert.equal(dataset.themePreference,'system');
context.window.SimpleFlowTheme.setPreference('invalid');
assert.equal(dataset.theme,'light');
const textSizeSource=fs.readFileSync('dist/text-size.js','utf8');
const fontContext=vm.createContext({
 document:{documentElement:{dataset:{},style:{}},getElementById:()=>null},
 localStorage:{getItem:()=>'115'},window:{addEventListener(){},dispatchEvent(){}},Event
});
vm.runInContext(textSizeSource,fontContext);
assert.equal(fontContext.document.documentElement.style.fontSize,'115%');
context.window.SimpleFlowTextSize=fontContext.window.SimpleFlowTextSize;
dataset.textSize='115';
assert(vm.runInContext('textSizeSelector()',context).includes('value="115" selected>115%'));
dataset.textSize='100';
const overviewHeader=vm.runInContext('state.data=demoData(60);pageHeading()+comparisonPanel()',context);
assert(!overviewHeader.includes('Your network, in focus'));
assert(!overviewHeader.includes('A clear view of what'));
assert.equal(overviewHeader.match(/id="time-range"/g).length,1);
assert(overviewHeader.includes('data-action="pause"')&&overviewHeader.includes('data-action="export"'));
const plotFor=width=>vm.runInContext('trafficPlot(chartGeometry({width:'+width+',height:219}))',context);
const timeTicks=width=>plotFor(width).match(/<text class="chart-axis"/g).length-5;
assert.equal(timeTicks(740),7);
assert(timeTicks(300)>=2&&timeTicks(300)<timeTicks(740));
assert(plotFor(300).includes('viewBox="0 0 300 219"'));
dataset.textSize='200';
assert.equal(timeTicks(300),2);
dataset.textSize='100';
function trafficAxis(){
 const chart=vm.runInContext('trafficChart()',context);
 return Array.from(chart.matchAll(/<line class="chart-grid"[^>]*\/><text [^>]*>([^<]+)<\/text>/g),m=>m[1]);
}
vm.runInContext('state.data={minutes:1,totals:{flows:1},series:[{time:0,ingress:1234567,egress:0,internal:0,flows:1}]}',context);
assert.deepEqual(trafficAxis(),['0.0 Mbps','0.4 Mbps','0.8 Mbps','1.1 Mbps','1.5 Mbps']);
assert(vm.runInContext('chartTooltip(state.data.series[0])',context).includes('9.3 MB'));
const chartMarkup=vm.runInContext('trafficChart()',context);
assert(/id="chart-tip"[^>]* hidden/.test(chartMarkup));
assert(chartMarkup.includes('id="chart-tip"')&&chartMarkup.indexOf('id="chart-tip"')<chartMarkup.indexOf('id="traffic-chart"'));
assert(chartMarkup.includes('Average')&&chartMarkup.includes('1.2 Mbps'));
const avg=vm.runInContext('state.data.series[0]={time:0,ingress:1040000,egress:2040000,internal:40000};chartTooltip()',context);
assert.deepEqual(avg.match(/[0-9.]+ Mbps/g),['1.0 Mbps','2.0 Mbps','0.0 Mbps','3.1 Mbps']);
vm.runInContext('Object.assign(state.data.series[0],{egress:0,internal:0,flows:1})',context);
const selectedInterval=vm.runInContext('chartTooltip({time:0,ingress:8000000,egress:4000000,internal:2000000})',context);
assert(selectedInterval.includes('60 s interval'));
for(const [label,value] of [['Ingress',60],['Egress',30],['Internal / transit',15],['Total',105]]){
 assert(selectedInterval.includes(label+'</small><strong>'+value+'.0 MB</strong>'));
}
vm.runInContext('state.data.series[0].ingress=0',context);
assert.deepEqual(trafficAxis(),['0.0 Mbps','0.1 Mbps','0.2 Mbps','0.3 Mbps','0.4 Mbps']);
vm.runInContext("state.chart='flows'",context);
assert.deepEqual(trafficAxis(),['0.0','0.3','0.6','0.9','1.2']);
assert(vm.runInContext('chartTooltip({time:0,flows:300})',context).includes('5 records/s'));
vm.runInContext("state.chart='bandwidth'",context);
vm.runInContext(`state.data={flows:[{id:1,src:'8.8.8.8',dst:'10.0.0.1',srcPort:443,dstPort:12345,bytes:12}],enrichment:{'8.8.8.8':{hostname:'=unsafe.example',asns:[{asn:15169,holder:'<img src=x onerror=evil()>'}],prefix:'8.8.8.0/24',dnsStatus:'resolved',bgpStatus:'resolved'}}};state.view='flows';`, context);
const html = vm.runInContext("endpointCell('8.8.8.8',443)", context);
assert(!html.includes('<img'));
assert(html.includes('&lt;img'));
vm.runInContext("state.search='AS15169'", context);
assert.equal(vm.runInContext('filteredFlows().length', context), 1);
vm.runInContext("state.search='unsafe.example'", context);
assert.equal(vm.runInContext('filteredFlows().length', context), 1);
vm.runInContext("state.search='unmatched'", context);
assert.equal(vm.runInContext('filteredFlows().length', context), 0);
vm.runInContext("state.search='';downloadDemoCSV()", context);
(async()=>{
 const csv=await output.text();
 assert(csv.includes('srcOriginAsns'));
 assert(csv.includes('"AS15169"'));
 assert(csv.includes('"\'=unsafe.example"'));
 assert(csv.includes('flowRecordId,biflowLeg'));
 const demo=vm.runInContext('demoData(60)',context);
 assert.equal(demo.flows.length,2400);
 assert.equal(demo.enrichment['198.51.100.42'].source,'Simulated data');
 assert.equal(demo.totals.exportRecords,1200);
 for(const row of demo.flows){assert(row.flowRecordId);if(row.protocol!=='TCP')assert.equal(row.flags,0);}
 const usage=Object.keys(demo.enrichment).filter(ip=>ip.startsWith('10.10.')).map(ip=>{
  const downloadBytes=demo.flows.reduce((sum,r)=>sum+(r.dst===ip?r.bytes:0),0);
  const uploadBytes=demo.flows.reduce((sum,r)=>sum+(r.src===ip?r.bytes:0),0);
  return {ip,downloadBytes,uploadBytes,bytes:downloadBytes+uploadBytes};
 }).sort((a,b)=>b.bytes-a.bytes);
 assert.deepEqual(Array.from(demo.topDevices,r=>({...r})),usage.slice(0,5));
 const panel=vm.runInContext('state.data=demoData(60);devicesPanel()',context);
 const expanded=vm.runInContext('sidebar()',context);
 assert(expanded.includes('aria-expanded="true"')&&expanded.includes('aria-label="Collapse sidebar"'));
 const compact=vm.runInContext('state.sidebarCollapsed=true;sidebar()',context);
 assert(compact.includes('class="sidebar collapsed"')&&compact.includes('aria-expanded="false"'));
 assert(compact.includes('aria-label="Expand sidebar"'));
 for(const label of ['Overview','Sankey','Map','Flow explorer','Endpoints','History','Interfaces','Exporter','Diagnostics','Collector guide']){
  assert(compact.includes(`aria-label="${label}" title="${label}"`));
 }
 assert(compact.includes('data-nav="flows" aria-label="Flow explorer" title="Flow explorer" aria-current="page"'));
 const mobile=vm.runInContext('state.mobile=true;sidebar()',context);
 assert(mobile.includes('class="sidebar open"'));
 const sprite=fs.readFileSync('dist/sidebar-icons.svg','utf8');
 const symbols=new Set(Array.from(sprite.matchAll(/<symbol id="([^"]+)"/g),m=>m[1]));
 const picks={overview:'Iconoir/regular/home-simple-door',sankey:'Tabler/outline/chart-sankey',
  map:'Phosphor/regular/graph',flows:'Tabler/outline/list-search',endpoints:'Iconoir/regular/ip-address-tag',
  history:'Tabler/outline/history',interfaces:'MDI/lan',exporter:'Iconoir/regular/database-export',
  diagnostics:'Heroicons/outline/wrench-screwdriver',guide:'Tabler/outline/book-2'};
 assert.deepEqual(Object.fromEntries(Array.from(sprite.matchAll(/<symbol id="([^"]+)" data-icon="([^"]+)"/g),m=>[m[1],m[2]])),picks);
 for(const markup of [expanded,compact,mobile]){
  const refs=Array.from(markup.matchAll(/<use href="sidebar-icons\.svg\?v=[\d.]+#([^"]+)"/g),m=>m[1]);
  assert.deepEqual(refs.slice(2),Object.keys(picks));
  assert.equal(refs[1],'workspace');
  assert.equal(new Set(refs).size,refs.length);
  for(const id of refs)assert(symbols.has(id),'Missing sidebar symbol '+id);
  assert(refs.includes(markup===compact?'expand':'collapse'));
 }
 assert(symbols.has('menu'));
 vm.runInContext('state.mobile=false;state.sidebarCollapsed=false;',context);
 const asn=vm.runInContext(`state.data.destinationAsns=[{name:'Unknown / local',bytes:50},{name:'AS64500',holder:'Example network',bytes:10}];asnPanel()`,context);
 assert(!asn.includes('Unknown / local'));
 assert(asn.includes('Example network<small>AS64500</small>'));
 assert(vm.runInContext('state.ignoreUnknownLocal=false;asnPanel()',context).includes('Unknown / local'));
 assert.equal(panel.match(/class="device-row"/g).length,5);
 assert(panel.includes(`data-endpoint="${usage[0].ip}"`));
 assert(panel.includes(demo.enrichment[usage[0].ip].hostname));
 const single=vm.runInContext(`state.data={topDevices:[{ip:'10.0.0.1',downloadBytes:75,uploadBytes:25,bytes:100}]};devicesPanel()`,context);
 assert(single.includes('class="device-name">10.0.0.1</span>'));
 assert(single.includes('--download:75.0%'));
 const escaped=vm.runInContext(`state.data.enrichment={'10.0.0.1':{hostname:'<img src=x>'}};devicesPanel()`,context);
 assert(!escaped.includes('<img'));
 assert(escaped.includes('&lt;img'));
 assert(vm.runInContext('state.data.topDevices=[];devicesPanel()',context).includes('No internet traffic'));
 vm.runInContext('state.data=demoData(60);state.search="";state.cidr="10.10.0.0/16";state.port="443"',context);
 assert(vm.runInContext('filteredFlows().filter(demoMatch).length',context)>0);
 vm.runInContext('state.port="65535"',context);
 assert.equal(vm.runInContext('filteredFlows().filter(demoMatch).length',context),0);
 const sum=rows=>rows.reduce((v,r)=>v+r.bytes,0);
 const legend=html=>html.match(/<div class="sankey-legend"[^>]*>([\s\S]*?)<\/div>/)[1];
 const escapeService=vm.runInContext('escapeHtml',context);
 for(const direction of ['all','Ingress','Egress']){
  const data=context.demoSankey(demo,direction);
  const layout=context.sankeyLayout(data.paths,direction);
  assert.equal(layout.total,sum(demo.flows.filter(f=>direction==='all'||f.direction===direction)));
  assert.equal(layout.columns[0][0].key,direction==='Ingress'?'network':'device');
  for(const nodes of layout.columns){
   assert.equal(sum(nodes),layout.total);
   assert(nodes.length<=6);
  }
  for(const links of layout.links){
   assert.equal(sum(links),layout.total);
   for(const link of links)assert(link.thickness>0&&Number.isFinite(link.y1+link.y2));
  }
  const diagram=context.sankeyDiagram(data,layout,null);
  assert.equal(diagram.match(/class="sankey-links"/g).length,2);
  const key=legend(diagram);
  assert(!key.includes('<button'));
  assert.equal(key.match(/--service-color:/g).length,layout.columns[1].length);
  for(const node of layout.columns[1]){
   assert(key.includes(`--service-color:${node.color}">${escapeService(node.value??'Other services')}</span>`));
  }
  assert(!diagram.includes('NaN'));
  const service=layout.columns[1][1];
  const filtered=context.selectedSankeyPaths(data,service);
  const detail=context.sankeyLayout(filtered,direction,data.paths);
  assert.equal(detail.columns[1][0].color,service.color);
  assert.equal(detail.total,service.bytes);
  const focused=legend(context.sankeyDiagram(data,detail,service));
  assert.equal(focused.match(/--service-color:/g).length,1);
  assert(focused.includes(`--service-color:${service.color}"`));
 }
 const keyPaths=[{device:'one',service:'<img>',network:'AS1',bytes:100},{device:'one',service:null,network:'AS1',bytes:10}];
 const key=legend(context.sankeyDiagram({deviceNames:{},networkNames:{}},context.sankeyLayout(keyPaths,'all'),null));
 assert(key.includes('&lt;img&gt;')&&!key.includes('<img>'));
 assert(key.includes('--service-color:var(--muted)">Other services</span>'));
 const selected=vm.runInContext(`
  state.sankey={deviceNames:{one:'=untrusted'},networkNames:{AS1:'<img src=x>'},paths:[
   {device:'one',service:'HTTPS',network:'AS1',bytes:234},
   {device:'two',service:'HTTPS',network:'AS2',bytes:123}
  ]};
  state.sankeyFocus={key:'device',value:'one'};
  state.sankeyTable=true;
  downloadSankeyCSV();
  sankeyView()`,context);
 assert(!selected.includes('<img')&&selected.includes('&lt;img'));
 assert(!selected.includes('AS2')&&selected.includes('Hide paths (1)'));
 const pathsCSV=await output.text();
 assert(pathsCSV.includes('"\'=untrusted"')&&pathsCSV.includes('"234"')&&!pathsCSV.includes('AS2'));
 const emptySankey=vm.runInContext('state.sankey.paths=[];sankeyView()',context);
 assert(emptySankey.includes('No internet traffic')&&!emptySankey.includes('sankey-legend'));
 context.URLSearchParams=URLSearchParams;
 context.location={hash:'#sankey?minutes=15&sankeyDirection=Ingress'};
 context.history={replaceState(_,__,route){context.location.hash=route;}};
 vm.runInContext('readRoute();updateRoute()',context);
 assert.equal(context.location.hash,'#sankey?minutes=15&sankeyDirection=Ingress');
 for(const route of ['landscape','constellations','map']){
  context.location.hash='#'+route+'?minutes=15';
  vm.runInContext('readRoute();updateRoute()',context);
  assert.equal(context.location.hash,'#map?minutes=15');
 }
 assert(!expanded.includes('nav-landscape'));
 assert(vm.runInContext('pageHeading()',context).includes('<h1>Map</h1>'));
 context.location.hash='#sankey?start=110&end=160';
 assert(vm.runInContext('readRoute();pageHeading()',context).includes('Selected interval'));
 assert.equal(vm.runInContext('state.sankeyDirection',context),'all');
 await investigationChecks();
 await filteredExportChecks();
 require('./demo_pairs.cjs')(context.demoData);
 await require('./range_refresh.cjs')();
 await require('./chart_interactions.cjs')();
 await startupChecks();
 console.log('Frontend checks passed: themes, Overview, escaping, sidebar, AS ranking, device usage, Sankey, demo, scoped exports, filters, and refresh handling.');
})().catch(error=>{console.error(error);process.exitCode=1;});

async function investigationChecks(){
 const run=source=>vm.runInContext(source,context);
 const state=run('state');
 const sample=context.demoData(60);
 state.data={...sample,interfaces:[{id:2,name:'ifIndex 2',ingress:2000,egress:2000,observedBps:2000,flows:5}],
  exporter:{...sample.exporter,status:'degraded',udpHost:'127.0.0.1'}};
 state.demo=false;
 assert(context.interfaceView().includes('class="speed">2.00 <span>Kbps</span>'));
 assert(context.statusStrip().includes('Collector warning'));
 assert(context.exporterView().includes('127.0.0.1:2055'));
 assert.equal(context.demoSankey(sample,'all',0,1).paths.length,0);
 const start=sample.series[0].time/1000,end=sample.series[24].time/1000;
 const slice=context.demoData(60,start,end);
 assert(slice.flows.length>0&&slice.flows.length<sample.flows.length);
 assert(slice.flows.every(r=>start<=r.received&&r.received<end));
 assert.equal(slice.totals.bytes,slice.flows.reduce((n,r)=>n+r.bytes,0));
 assert.equal(slice.totals.flows,slice.series.reduce((n,r)=>n+r.flows,0));
 assert.equal(slice.minutes,30);

 const peer='203.0.113.42',local='10.0.0.1';
 const rows=[
  {id:1,src:local,dst:peer,bytes:15},
  {id:2,src:'10.0.0.12',dst:peer,bytes:60},
  {id:3,src:peer,dst:local,bytes:800},
 ];
 state.data={...sample,flows:rows,enrichment:{[peer]:{asns:[{asn:64501},{asn:64500}]}}};
 state.demo=true;
 context.location.hash='#flows?flowEndpoint=10.0.0.1&destinationOrigin=AS64500+%2F+AS64501&search=all';
 run('readRoute();updateRoute()');
 assert(context.location.hash.includes('search=all'));
 assert.equal(context.flowParams().endpoint,local);
 assert.equal(context.flowParams().destinationOrigin,'AS64500 / AS64501');
 assert.equal(context.flowParams().end,sample.end);
 assert(context.flowContext().includes('Endpoint '+local));
 assert(context.flowContext().includes('Destination AS64500 / AS64501'));
 state.search='';
 await context.loadInvestigation();
 assert.deepEqual(Array.from(state.flowResult.flows,r=>r.id),[1]);
 await context.exportAllFlows();
 assert.equal((await output.text()).split('\r\n').length,2);
 state.destinationOrigin='';
 await context.loadInvestigation();
 assert.equal(state.flowResult.total,2);
 assert.equal(state.flowResult.bytes,815);
 context.location.hash='#flows';
 run('readRoute()');
 assert.equal(context.flowContext(),'');
 assert.equal(context.flowParams().endpoint,'');
 context.restoreInvestigation({minutes:'bad',sort:'bad',start:47,end:22,view:'endpoint',demo:false});
 assert.equal(state.minutes,60);
 assert.equal(state.sort,'bytes');
 assert.equal(state.start,null);
 assert.equal(state.demo,true);
 assert.equal(state.view,'flows');

 state.view='conversation';
 state.conversation={records:[rows[0],rows[2]]};
 await context.exportAllFlows();
 const csv=await output.text();
 assert.equal(csv.split('\r\n').length,3);
 assert(!csv.includes('10.0.0.12'));
 assert(csv.includes('srcDnsStatus')&&csv.includes('dstBgpStatus'));
 // The other direction must change the open drawer, including when these
 // records are outside the latest 50 shown in Overview.
 const forward=sample.flows.find(r=>r.biflowLeg==='forward');
 const reverse=sample.flows.find(r=>r.flowRecordId===forward.flowRecordId&&r.id!==forward.id);
 state.conversation={records:[forward,reverse]};
 const overlay={querySelector(){return null;}};
 const priorGet=context.document.getElementById;
 context.document.getElementById=id=>id==='overlay'?overlay:priorGet(id);
 context.document.body={style:{}};
 let focused=false;
 context.document.activeElement={focus(){focused=true;}};
 context.inspectFlow(forward.id);
 assert(overlay.innerHTML.includes('data-record-details="'+reverse.id+'"'));
 assert(!overlay.innerHTML.includes('data-flow='));
 overlay.firstChild={};
 context.document.activeElement=null;
 context.inspectFlow(reverse.id);
 assert(overlay.innerHTML.includes('FLOW RECORD / '+reverse.id));
 assert(overlay.innerHTML.includes('data-record-details="'+forward.id+'"'));
 context.closeOverlay();
 assert(focused);
 context.document.getElementById=priorGet;
 state.view='history';
 state.history={buckets:[{time:3600,observed:false,bytes:0,packets:0,flows:0}]};
 await context.exportAllFlows();
 const history=await output.text();
 assert(history.startsWith('time,observed,bytes,packets,flows\r\n'));
 assert(history.includes('"false"')&&!history.includes(peer));

 context.AbortSignal=AbortSignal;
 context.render=()=>{};
 context.document.querySelector=()=>null;
 context.location.hostname='dashboard.example';
 state.view='overview';
 state.demo=false;
 state.data=null;
 context.fetch=async()=>Response.json({error:'Temporary database error'},{status:503});
 await context.loadData(true);
 assert.equal(state.connection,'disconnected');
 assert.equal(state.demo,false);
 assert.equal(state.data.totals.flows,0);
 context.fetch=async()=>Response.json({flows:[],total:10});
 await assert.rejects(context.api('flows',{destinationOrigin:'AS64500'}),/Restart SimpleFlow/);
 let release;
 context.fetch=()=>new Promise(resolve=>{release=resolve;});
 const old=context.loadData();
 assert.notEqual(run('pendingRequest'),null);
 context.fetch=async()=>Response.json({...sample,mode:'live'});
 await context.loadData();
 release(Response.json({mode:'demo'}));
 await old;
 assert.equal(state.demo,false);
 assert.equal(state.data.mode,'live');
 assert.equal(state.connection,'connected');
 assert.equal(run('pendingRequest'),null);
 const calls=[];
 const shared={start:100,end:1000,context:{exporter:{status:'healthy',port:22055},hasTransit:true}};
 context.fetch=async url=>{
  const request=new URL(url,'http://localhost');
  calls.push(request);
  return Response.json({...shared,...(request.pathname==='/api/sankey'?{paths:[]}:{rows:[]})});
 };
 context.location.hash='#sankey?minutes=15';
 run('readRoute();resetInvestigation()');
 state.data=null;
 await context.loadData(true);
 assert.equal(state.data.now,1000000);
 assert.equal(state.data.exporter.port,22055);
 assert.equal(state.sankey.start,100);
 state.sankeyDirection='Egress';
 await context.refreshInvestigation();
 assert.equal(calls[0].searchParams.get('minutes'),'15');
 assert.equal(calls[1].searchParams.get('direction'),'Egress');
 assert.equal(calls[1].searchParams.get('start'),'100');
 assert.equal(calls[1].searchParams.get('end'),'1000');
 context.location.hash='#map?start=100&end=1000';
 run('readRoute();resetInvestigation()');
 await context.loadData();
 assert.equal(state.mapData.hasTransit,true);
 assert.equal(calls[2].searchParams.get('includePeers'),'1');
 assert.equal(calls[2].searchParams.get('start'),'100');
 assert.equal(calls[2].searchParams.get('end'),'1000');
 assert.deepEqual(calls.map(r=>r.pathname),['/api/sankey','/api/sankey','/api/constellations']);
 assert(calls.every(r=>r.searchParams.get('includeContext')==='1'));
 context.fetch=async()=>Response.json({error:'Temporary database error'},{status:503});
 await context.loadData(false,true);
 assert.equal(state.connection,'disconnected');
 assert.equal(state.mapData.end,1000);
 assert.equal(state.demo,false);
 context.fetch=async()=>Response.json({...sample,mode:'live'});
 context.location.hash='#overview';
 run('readRoute();resetInvestigation()');
 // Navigation renders the loading state before the Overview chart is mounted.
 context.ResizeObserver=class{observe(element){assert(element);}};
 const getElement=context.document.getElementById;
 context.document.getElementById=()=>null;
 context.watchTrafficChart();
 context.document.getElementById=getElement;
 delete context.ResizeObserver;
 await context.loadData();
 assert.equal(state.data.totals.flows,sample.totals.flows);
 context.fetch=async()=>new Response('Missing',{status:404});
 await context.loadData();
 assert.equal(state.connection,'disconnected');
 assert.equal(state.data.mode,'live');
 await context.loadData(true);
 assert.equal(state.demo,true);
 assert.equal(state.data.mode,'demo');
 state.view='sankey';
 state.demo=false;
 await context.loadData(true);
 assert.equal(state.demo,true);
 assert(state.sankey.paths.length>0);
}

async function filteredExportChecks(){
 const inputs=[],requests=[],downloads=[];
 const state=vm.runInContext('state',context);
 Object.assign(state,context.investigationDefaults(),{
  view:'flows',demo:false,minutes:15,page:0,port:'80',data:{start:100,end:1000,enrichment:{}}
 });
 context.document.addEventListener=(type,listener)=>{if(type==='input')inputs.push(listener);};
 context.attachInvestigationEvents();
 context.document.createElement=()=>({click(){downloads.push(new URL(this.href,'http://localhost'));}});
 context.fetch=async url=>{
  const params=new URL(url,'http://localhost').searchParams;
  requests.push(params);
  // Port 443 only appears after the last matching port 80 row.
  const id=params.get('port')==='80'?10:11;
  const matches=!params.has('maxId')||Number(params.get('maxId'))>=id;
  return Response.json({start:100,end:1000,flows:[],total:matches?1:0,maxId:matches?id:null});
 };
 await context.loadInvestigation();
 state.page=1;
 assert.equal(context.flowParams().maxId,10,'unchanged filters retain the page anchor');
 await context.exportAllFlows();
 assert.equal(requests.at(-1).get('maxId'),'10');
 assert.equal(downloads.length,1);
 const edit=(id,value)=>inputs.forEach(fn=>fn({type:'input',target:{id,value,matches:()=>false}}));
 edit('port-filter','443');
 await context.exportAllFlows(); // No intervening Apply click.
 assert.equal(requests.at(-1).has('maxId'),false);
 assert.equal(downloads.length,2);
 const csv=downloads[1];
 assert.equal(csv.pathname,'/api/flows.csv');
 assert(!csv.searchParams.has('offset')&&!csv.searchParams.has('limit'));
 for(const [key,value] of Object.entries({port:'443',maxId:'11',start:'100',end:'1000'})){
  assert.equal(csv.searchParams.get(key),value);
 }
 await context.loadInvestigation();
 for(const [id,value] of [['flags-filter','ACK'],['cidr-filter','10.0.0.0/8'],['asn-filter','64500']]){
  edit(id,value);
  assert.equal(context.flowParams().maxId,undefined);
  edit(id,'');
  assert.equal(context.flowParams().maxId,11);
 }
}

async function startupChecks(){
 const scripts=['theme','text-size','workspace','sankey','app'].map(name=>new vm.Script(
  fs.readFileSync('dist/'+name+'.js','utf8'),{filename:name+'.js'}));
 const routes=['overview','flows','endpoint?endpoint=10.10.0.24','conversation?id=1','sankey',
               'history','endpoints','exporter','interfaces','diagnostics'];
 for(const simulated of [true,false]){
  for(const route of routes){
   const app={},element={setAttribute(){},style:{setProperty(){}}};
   const document={
    addEventListener(){},documentElement:{dataset:{},style:element.style},
    getElementById:id=>id==='app'?app:element,
    querySelector:q=>['.sidebar','meta[name="theme-color"]'].includes(q)?element:null,
   };
   const location={hash:'#'+route,search:simulated?'?demo=1':'',hostname:'127.0.0.1'};
   let requests=0;
   const page=vm.createContext({
    Event,document,location,URLSearchParams,URL,AbortSignal,
    window:{document,dispatchEvent(){},addEventListener(){},matchMedia:()=>({matches:false,addEventListener(){}})},
    localStorage:{getItem(){return null;}},history:{replaceState(a,b,hash){location.hash=hash;}},
    setInterval(){},clearTimeout(){},fetch(){requests++;throw new Error('Connection failed');},
   });
   for(const script of scripts)await script.runInContext(page);
   assert.equal(requests,simulated?0:1,route);
   assert(app.innerHTML.includes(simulated?'Demo data':'Disconnected'),route);
   assert.doesNotMatch(app.innerHTML,/NaN|undefined|Infinity/,route);
  }
 }
}
