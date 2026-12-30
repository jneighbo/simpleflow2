'use strict';
const paths = {
 wave:'M2 14h4V6h5v12h5V9h6', grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
 flows:'M4 5h16M4 12h16M4 19h16M7 3v4M17 10v4M10 17v4', network:'M12 3v7M5 17v-4h14v4M3 17h4v4H3zM10 3h4v4h-4zM17 17h4v4h-4z',
 server:'M4 3h16v7H4zM4 14h16v7H4zM7 6.5h.01M7 17.5h.01M15 6.5h2M15 17.5h2', activity:'M2 12h5l3-8 4 16 3-8h5',
 settings:'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M9 3h6l1 3 3 1 2 5-2 5-3 1-1 3H9l-1-3-3-1-2-5 2-5 3-1z',
 help:'M9.2 8a3 3 0 1 1 5 2.2c-1.5.8-2.2 1.3-2.2 3M12 17h.01M22 12A10 10 0 1 1 2 12a10 10 0 0 1 20 0',
 chevron:'m9 5 7 7-7 7', down:'m6 9 6 6 6-6', arrow:'M4 12h16m-5-5 5 5-5 5', download:'M12 3v12m-5-5 5 5 5-5M4 15v6h16v-6',
 clock:'M12 7v5l3 2M22 12A10 10 0 1 1 2 12a10 10 0 0 1 20 0', pause:'M8 5v14M16 5v14', play:'m8 4 12 8-12 8z', search:'M21 21l-5-5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0',
 globe:'M22 12A10 10 0 1 1 2 12a10 10 0 0 1 20 0M2 12h20M12 2c6 5 6 15 0 20-6-5-6-15 0-20', shield:'m12 2 9 4v6c0 5-9 10-9 10S3 17 3 12V6zm-4 10 3 3 5-6',
 arrowUp:'m7 14 5-5 5 5M12 9v10', folder:'M3 5h6l2 3h10v12H3z', arrowDown:'M12 3v14m-5-5 5 5 5-5', check:'m5 12 4 4L19 6', close:'m6 6 12 12M6 18 18 6',
 code:'m8 7-5 5 5 5m8-10 5 5-5 5m-3-13-2 20', copy:'M8 8h13v13H8zM16 8V3H3v13h5', bell:'M18 8a6 6 0 0 0-12 0c0 8-3 8-3 9h18c0-1-3-1-3-9M10 21h4', filter:'M3 5h18l-7 8v7l-4-2v-5z', external:'M14 3h7v7M21 3l-11 11M10 3H3v18h18v-7', sort:'m8 3-4 4m4-4v18m8 0 4-4m-4 4V3', info:'M12 11v6M12 7h.01M22 12A10 10 0 1 1 2 12a10 10 0 0 1 20 0', refresh:'M20 5v5h-5M4 19v-5h5M5 7a8 8 0 0 1 13-2l2 5M4 14l2 5a8 8 0 0 0 13-2', link:'M10 13a5 5 0 0 0 7 0l4-4a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-4 4a5 5 0 0 0 7 7l2-2'
};
const icon = (name,cls='') => `<svg class="icon ${cls}" viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[name]||paths.grid}"/></svg>`;
const escapeHtml = value => String(value ?? '—').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt = n => new Intl.NumberFormat('en-US',{maximumFractionDigits:n>0&&n<1?3:1,notation:n>=10000?'compact':'standard'}).format(n||0);
function unit(n,base,units){let i=0;while(n>=base&&i<units.length-1){n/=base;i++;}return {value:n===0?'0':n.toFixed(n>=100?0:n>=10?1:2),unit:units[i]};}
const bytes = n => {const v=unit(n||0,1000,['B','KB','MB','GB','TB']);return `${v.value} ${v.unit}`;};
const rate = n => {const v=unit(n||0,1000,['bps','Kbps','Mbps','Gbps']);return `${v.value} ${v.unit}`;};
const decimalUnit = (n,label) => `${new Intl.NumberFormat('en-US',{maximumSignificantDigits:4}).format(n||0)} ${label}`;
const megabits = n => decimalUnit(n/1e6,'Mbps');
const megabytes = n => decimalUnit(n/1e6,'MB');
const chartMagnitude = new Intl.NumberFormat('en-US',{minimumFractionDigits:1,maximumFractionDigits:1});
const chartBinSeconds = d => d.minutes*60/Math.max(1,d.series.length);
const timeLabel = t => new Date(t).toLocaleTimeString('en-US',{hour:'2-digit',minute:'2-digit',hour12:false});
const chartDate = new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric'});
const pct = (n,total) => total ? (n/total*100).toFixed(1) : '0.0';
const palette=Array.from({length:5},(_,i)=>`var(--series-${i+1})`);
const state={view:'overview',paused:false,chart:'bandwidth',page:0,data:null,demo:false,connection:'connecting',mobile:false,sidebarCollapsed:false,...investigationDefaults()};
const sidebarKey='simpleflow-sidebar-collapsed';
try{state.sidebarCollapsed=localStorage.getItem(sidebarKey)==='true';}catch{/* Storage may be unavailable. */}
let timer,toastTimer,lastFocus,focusedBeforeOverlay;

const endpointInfo = ip => state.data.enrichment?.[ip] || {};
const originNames = e => (e.asns||[]).map(a=>`AS${a.asn}${a.holder?' · '+a.holder:''}`).join(' / ');
const lookupLabel = status => ({pending:'Resolving…',not_found:'No PTR record',not_applicable:'Not a public unicast address',not_routed:'No route found',disabled:'Disabled',error:'Lookup unavailable',resolved:'Resolved'}[status] || 'Not looked up');
function endpointMeta(ip){const e=endpointInfo(ip),origin=originNames(e);return `${e.hostname?`<span class="endpoint-name" title="${escapeHtml(e.hostname)}">${escapeHtml(e.hostname)}</span>`:''}${origin?`<span class="endpoint-as" title="${escapeHtml(origin+' · '+(e.prefix||'')+(e.bgpStale||e.bgpStatus==='error'?' · cached; refresh pending':''))}">${escapeHtml(origin)}</span>`:''}`;}
function endpointCell(ip,port){return `<div class="endpoint-stack"><span class="endpoint"><span class="ip-cell">${escapeHtml(ip)}</span><small>:${port}</small></span>${endpointMeta(ip)}</div>`;}
function endpointSearch(ip){const e=endpointInfo(ip);return [e.hostname,e.prefix,originNames(e)].filter(Boolean).join(' ');}
function endpointDetails(label,ip){const e=endpointInfo(ip);return `<h3>${label} endpoint</h3>${infoRow('IP address',ip)}${infoRow('Reverse DNS',e.hostname||lookupLabel(e.dnsStatus))}${infoRow('BGP origin AS',originNames(e)||lookupLabel(e.bgpStatus))}${infoRow('Routed prefix',e.prefix||'—')}${infoRow('Routing source',e.source||'—')}${e.bgpUpdated?infoRow('Routing lookup',new Date(e.bgpUpdated*1000).toLocaleString()):''}${e.dnsStale||e.bgpStale||e.dnsStatus==='error'||e.bgpStatus==='error'?infoRow('Cache status','Cached values retained; lookup retry pending'):''}`;}
function enrichmentNotice(){const e=state.data.enrichmentStatus;if(!e)return '';return `<div class="notice enrichment-notice">${icon('globe')}<div><strong>Endpoint intelligence</strong><span>Reverse DNS ${e.rdns?'on':'off'} · BGP origin ${e.asn?'on':'off'}${e.pending?` · ${fmt(e.pending)} lookups queued`:''}${e.errors?` · ${fmt(e.errors)} errors since start`:''}. ${state.demo?'Illustrative names and autonomous systems.':'Names resolve in the background. BGP data describes current origin networks, not the transit path.'}</span></div></div>`;}

function demoData(minutes,start=null,end=null){
 let seed=87;const rand=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;};
 const now=Math.floor(Date.now()/5000)*5000;
 const hosts=['10.10.0.24','10.10.0.12','10.10.0.8','10.10.1.42','10.10.0.16','10.10.2.7','10.10.1.19','10.10.2.33'];
 const destinations=['198.51.100.42','203.0.113.18','192.0.2.80','203.0.113.53','198.51.100.22','192.0.2.15'];
 const services=[['HTTPS',443,'TCP'],['HTTPS',443,'TCP'],['HTTPS',443,'TCP'],['HTTPS',443,'TCP'],['QUIC',443,'UDP'],['DNS',53,'UDP'],['SSH',22,'TCP'],['HTTP',80,'TCP'],['NTP',123,'UDP'],['Other',0,'ICMP']];
 let records=[];
 for(let i=0;i<2400;i++){
  const bin=Math.floor(i/2)%48,phase=bin/48;const s=services[Math.floor(rand()*services.length)];
  const incoming=rand()<.64,host=hosts[Math.floor(Math.pow(rand(),1.85)*hosts.length)],remote=destinations[Math.floor(rand()*destinations.length)];
  const volume=(.55+.24*Math.sin(phase*12)+.35*Math.exp(-Math.pow((phase-.66)*8,2)))* (incoming?1.7:.7);
  const b=Math.round((14e6+rand()*170e6)*volume*(s[0]==='DNS'?.32:s[0]==='NTP'?.1:1)*(minutes/60));
  const received=(now-minutes*60000+(bin+rand())*minutes*60000/48)/1000;
  // Keep the seeded counter samples stable. Both directions belong to one IPFIX
  // export, so only the forward leg defines the endpoints, timing and service.
  const ephemeral=49152+Math.floor(rand()*12000),packets=Math.round(b/(780+rand()*400));
  const duration=Math.round((1+rand()*180)*100)/100;
  const flags=s[2]==='TCP'?[16,18,24,17][Math.floor(rand()*4)]:0,dscp=rand()>.94?46:0;
  const leg={id:i+1,bytes:b,packets,dscp,tos:dscp<<2};
  if(i%2===1){
   const a=records[i-1];
   records.push({...a,...leg,biflowLeg:'reverse',direction:a.direction==='Ingress'?'Egress':'Ingress',
    src:a.dst,dst:a.src,srcPort:a.dstPort,dstPort:a.srcPort,srcMask:a.dstMask,dstMask:a.srcMask,
    srcAs:a.dstAs,dstAs:a.srcAs,input:a.output,output:a.input,flags:a.protocol==='TCP'?flags:0});
   continue;
  }
  const remoteAs=64500+destinations.indexOf(remote);
  records.push({...leg,flowRecordId:'demo-'+i,biflowLeg:'forward',direction:incoming?'Ingress':'Egress',
   src:incoming?remote:host,dst:incoming?host:remote,srcPort:incoming?s[1]:ephemeral,dstPort:incoming?ephemeral:s[1],
   srcAs:incoming?remoteAs:64512,dstAs:incoming?64512:remoteAs,srcMask:24,dstMask:24,input:incoming?1:2,output:incoming?2:1,
   protocol:s[2],protocolNumber:s[2]==='TCP'?6:s[2]==='UDP'?17:1,application:s[0],flags,
   duration,durationScope:'shared conversation',nextHop:'10.10.0.1',version:10,domain:0,sampling:1,received,exportTime:received-.5});
 }
 if(start!=null&&end!=null){
  records=records.filter(r=>r.received>=start&&r.received<end);
  minutes=(end-start)/60;
 }
 const rangeStart=start==null?now-minutes*60000:start*1000;
 const series=Array.from({length:48},(_,i)=>({time:rangeStart+i*minutes*60000/48,ingress:0,egress:0,internal:0,flows:0}));
 const protocols={},apps={},talkers={},devices={},interfaces={};let totalBytes=0,packets=0;
 for(const r of records){
  totalBytes+=r.bytes;packets+=r.packets;
  const incoming=r.direction==='Ingress',ip=incoming?r.dst:r.src;
  const device=devices[ip]??={ip,downloadBytes:0,uploadBytes:0,bytes:0};
  device[incoming?'downloadBytes':'uploadBytes']+=r.bytes;
  device.bytes+=r.bytes;
  const index=Math.max(0,Math.min(47,Math.floor((r.received*1000-rangeStart)/(minutes*60000/48))));
  series[index][r.direction.toLowerCase()]+=r.bytes*8/(minutes*60/48);series[index].flows++;
  for(const [map,key] of [[protocols,r.protocol],[apps,r.application],[talkers,r.src]]){map[key]??={name:key,bytes:0,packets:0,flows:0};map[key].bytes+=r.bytes;map[key].packets+=r.packets;map[key].flows++;}
  for(const [id,dir] of [[r.input,'ingress'],[r.output,'egress']]){
   const entry=interfaces[id]??={id,name:id===1?'GigabitEthernet0/0':'GigabitEthernet0/1',ingress:0,egress:0,observedBps:0,flows:0};
   entry[dir]+=r.bytes*8/(minutes*60);
   if(dir==='ingress'||r.input!==r.output){
    entry.observedBps+=r.bytes*8/(minutes*60);
    entry.flows++;
   }
  }
 }
 const sorted=o=>Object.values(o).sort((a,b)=>b.bytes-a.bytes);
 const enrichment={};
 hosts.forEach((ip,i)=>enrichment[ip]={hostname:`workstation-${i+1}.example`,dnsStatus:'resolved',bgpStatus:'not_applicable',asns:[],prefix:null});
 destinations.forEach((ip,i)=>enrichment[ip]={hostname:`edge-${i+1}.service.example`,dnsStatus:'resolved',bgpStatus:'resolved',asns:[{asn:64500+i,holder:['Example Cloud','Example Network','Example Transit'][i%3]}],prefix:ip.split('.').slice(0,3).join('.')+'.0/24',source:'Simulated data',bgpUpdated:now/1000});
 return {mode:'demo',now,minutes,start:rangeStart/1000,end:end??now/1000,enrichment,enrichmentStatus:{rdns:true,asn:true,pending:0,errors:0},totals:{bytes:totalBytes,packets,flows:records.length,exportRecords:records.length/2,sources:Object.keys(talkers).length,bps:totalBytes*8/(minutes*60),pps:packets/(minutes*60)},series,protocols:sorted(protocols),applications:sorted(apps),talkers:sorted(talkers),topDevices:sorted(devices).slice(0,5),interfaces:Object.values(interfaces),flows:records.sort((a,b)=>b.received-a.received),flowLimit:2400,flowTruncated:false,exporter:{name:'edge-router-01',ip:'10.10.0.1',port:2055,lastSeen:now/1000,versions:[10],status:'healthy',uptime:1284576,retentionHours:24,networks:['10.10.0.0/16'],stats:{datagrams:82416,records:2184602,malformed_datagrams:0,rejected_exporter_datagrams:0,sequence_missing_packets:0,unknown_template_sets:0,options_records:1284},templates:[{id:256,version:10,domain:0,fields:19,options:false,age:17},{id:257,version:10,domain:0,fields:5,options:true,age:17}],lastError:null}};
}

async function loadData(initial=false,automatic=false,params=windowParams()){
 const previousStatus=state.data?.exporter.status;
 // Key the snapshot by the selected range, including explicit start/end times.
 // A diagram can also request fixed bounds for the current rolling range.
 const selection=paramsString(windowParams());
 if(!state.demo&&state.data&&state.snapshotRange!==selection){
  // Never leave the previous chart under a new range while waiting or offline.
  state.data={mode:'live',minutes:state.minutes,now:state.data.now,exporter:state.data.exporter};
  render();
 }
 const serial=pendingRequest=++requestSerial;
 try{
  const response=state.demo?{mode:'demo'}:await requestPage(params);
  if(serial!==requestSerial)return;
  if(response.mode==='demo'){
   state.demo=true;
   state.data=demoData(state.minutes,state.start,state.end);
  }else state.data=acceptPage(response);
  state.snapshotRange=selection;
  state.connection='connected';
  state.viewError=null;
  if(state.demo||usesSnapshot()){
   try{await loadInvestigation(serial);}catch(e){if(serial===requestSerial)state.viewError=e.message;}
  }
 }catch(error){
  if(serial!==requestSerial)return;
  if(initial&&error.noCollectorAPI&&!['localhost','127.0.0.1','[::1]'].includes(location.hostname)){
   state.demo=true;
   return loadData();
  }
  state.connection='disconnected';
  state.data??={now:Date.now(),minutes:state.minutes,mode:'live',enrichment:{},destinationAsns:[],
   totals:{bytes:0,packets:0,flows:0,sources:0,bps:0,pps:0},series:[],flows:[],protocols:[],applications:[],talkers:[],topDevices:[],interfaces:[],
   exporter:{name:'Local collector',ip:'—',port:2055,status:'idle',stats:{},templates:[],networks:[],versions:[]}};
 }finally{
  if(pendingRequest===serial)pendingRequest=null;
 }
 if(serial!==requestSerial||document.querySelector('.drawer,.modal'))return;
 // Keep the canvas mounted during polling so dragging and keyboard focus survive.
 if(automatic&&state.view==='map'&&starMap?.element.isConnected&&
    state.connection==='connected'&&!state.viewError&&previousStatus===state.data.exporter.status&&
    !document.querySelector('.notice.warning')){
  starMap.update(state.mapData);
  document.querySelector('.updated').textContent='UPDATED '+timeLabel(state.data.now);
  return;
 }
 updateRoute();render();
}
function themeSelector(){
 const preference=document.documentElement.dataset.themePreference||'light';
 const choices=window.SimpleFlowTheme.options.map(({id,label})=>`<option value="${id}" ${id===preference?'selected':''}>${label}</option>`).join('');
 return `<label class="theme-control"><span>Theme</span><select id="theme-select" aria-label="Theme">${choices}</select></label>`;
}
function textSizeSelector(){const size=document.documentElement.dataset.textSize||'100';return `<label class="text-size-control"><span>Text size</span><select id="text-size-select" aria-label="Text size">${window.SimpleFlowTextSize.sizes.map(value=>`<option value="${value}" ${String(value)===size?'selected':''}>${value}%</option>`).join('')}</select></label>`;}
// Draw in CSS pixels so the SVG never squashes text to fit a different aspect ratio.
function chartGeometry(box={}){
 const scale=typeof getComputedStyle==='function'?parseFloat(getComputedStyle(document.documentElement).fontSize)/16:Number(document.documentElement.dataset.textSize||100)/100;
 const width=box.width||720,height=box.height||219*scale;
 const compact=width<350*scale;
 const left=(state.chart==='flows'||compact?63:104)*scale;
 return {width,height,left,right:10*scale,top:14*scale,bottom:36*scale,scale,compact};
}
// The graph plots the first and last samples at opposite ends of the axis.
// Resolve both the crosshair and the drag endpoints to the nearest sample.
function chartPoint(chart,clientX){
 const box=chart.getBoundingClientRect(),{width,left,right}=chartGeometry(box);
 const last=state.data.series.length-1,span=width-left-right;
 if(last<0||span<=0)return null;
 const index=Math.max(0,Math.min(last,Math.round((clientX-box.left-left)/span*last)));
 return {index,x:left+index/Math.max(1,last)*span};
}
let chartObserver,chartPointer;
function watchTrafficChart(){
 chartObserver?.disconnect();
 // Re-rendering replaces the element that owns pointer capture.
 brushStart=null;
 if(state.view!=='overview'||typeof ResizeObserver==='undefined'){chartPointer=null;return;}
 const chart=document.getElementById('traffic-chart');
 if(!chart){chartPointer=null;return;} // Overview may still be waiting for its first snapshot.
 chartObserver??=new ResizeObserver(entries=>{
  for(const {target,contentRect} of entries){
   if(!target.isConnected||!contentRect.width||!contentRect.height)continue;
   const svg=target.querySelector('svg');
   const {width,height}=svg.viewBox.baseVal;
   if(Math.abs(width-contentRect.width)>=.01||Math.abs(height-contentRect.height)>=.01){
    svg.outerHTML=trafficPlot(chartGeometry(contentRect));
   }
   // Polling replaces the SVG even if the mouse has not moved.
   if(chartPointer){
    const {x,y}=chartPointer;
    if(document.elementFromPoint(x,y)?.closest('#traffic-chart')===target)updateChartReading(target,x);
    else hideChartReading();
   }
  }
 });
 chartObserver.observe(chart);
}
function sidebarIcon(id){
 return `<svg class="sidebar-icon" aria-hidden="true" focusable="false"><use href="sidebar-icons.svg?v=2#${id}" width="100%" height="100%"></use></svg>`;
}
function navItem(id,label,count=''){
 return `<button id="nav-${id}" class="nav-item ${state.view===id?'active':''}" data-nav="${id}" aria-label="${label}" title="${label}" ${state.view===id?'aria-current="page"':''}>
  ${sidebarIcon(id)}<span class="nav-text">${label}</span>${count?`<span class="count">${count}</span>`:''}
 </button>`;
}
function sidebar(){
 const e=state.data.exporter,collapsed=state.sidebarCollapsed&&!state.mobile;
 const action=collapsed?'Expand sidebar':'Collapse sidebar';
 return `<aside id="sidebar" class="sidebar ${state.mobile?'open':collapsed?'collapsed':''}" aria-label="Main navigation">
  <div class="sidebar-heading">
   <a href="#overview" id="sidebar-home" class="brand" data-nav="overview" aria-label="SimpleFlow home" title="SimpleFlow home">
    <span class="brand-mark">${icon('wave')}</span><span class="brand-name">SimpleFlow<span class="brand-dot">.</span></span>
   </a>
   <button id="sidebar-toggle" class="sidebar-toggle" data-action="toggle-sidebar" aria-controls="sidebar" aria-expanded="${!collapsed}" title="${action}" aria-label="${action}">${sidebarIcon(collapsed?'expand':'collapse')}</button>
  </div>
  <div class="workspace"><div class="workspace-icon">${sidebarIcon('workspace')}</div><div><strong>Network observatory</strong><small>Single-exporter workspace</small></div></div>
  <div class="nav-label">OBSERVE</div>
  ${navItem('overview','Overview')}
  ${navItem('sankey','Sankey')}
  ${navItem('map','Map')}
  ${navItem('flows','Flow explorer')}
  ${navItem('endpoints','Endpoints')}
  ${navItem('history','History')}
  ${navItem('interfaces','Interfaces')}
  <div class="nav-label spaced">COLLECT</div>
  ${navItem('exporter','Exporter','1')}
  ${navItem('diagnostics','Diagnostics')}
  <div class="sidebar-bottom"><button id="nav-guide" class="nav-item" data-action="guide" aria-label="Collector guide" title="Collector guide">${sidebarIcon('guide')}<span class="nav-text">Collector guide</span></button><div class="collector-state"><div class="eyebrow"><span class="pulse"></span>${state.demo?'DEMO WORKSPACE':state.connection==='disconnected'?'COLLECTOR OFFLINE':'LOCAL COLLECTOR'}</div><p>${state.demo?'A little clarity. A lot of insight.':e.status==='healthy'?'Your exporter is connected.':'Waiting for export packets.'}</p><small>${state.demo?'Explore with sample traffic':'UDP / '+e.port+' · one exporter'}</small></div><div class="side-footer"><div class="avatar">OP</div><div><strong>Network operator</strong><small>SimpleFlow / v2.1</small></div></div></div>
 </aside>`;
}
function headingActions(){
 const pinned=state.start!=null&&state.end!=null;
 const scoped=state.view==='conversation'||state.view==='history';
 const interval=pinned?'<option selected disabled>Selected interval</option>':'';
 return `<div class="heading-actions"><button class="btn" data-action="pause" aria-label="${state.paused?'Resume':'Pause'} automatic refresh">${icon(state.paused?'play':'pause')}${state.paused?'Resume':'Pause'}</button>${scoped?'':`<select class="range-select" id="time-range" aria-label="Time range">${interval}${[[15,'Last 15 minutes'],[60,'Last 1 hour'],[360,'Last 6 hours'],[1440,'Last 24 hours'],[10080,'Last 7 days'],[43200,'Last 30 days']].map(([v,t])=>`<option value="${v}" ${!pinned&&state.minutes===v?'selected':''}>${t}</option>`).join('')}</select>`}${state.view==='map'?'':`<button class="btn primary" data-action="export">${icon('download')}Export${state.view==='sankey'?' paths':scoped?' '+state.view:''}</button>`}</div>`;
}
function pageHeading(){
 if(state.view==='overview')return '<h1 class="visually-hidden">Overview</h1>';
 if(state.view==='map')return `<div class="page-heading"><div><h1>Map</h1><p>${state.demo?'15-minute simulation · traffic and latency are illustrative.':'Each star represents a remote endpoint. Select a network to explore its traffic.'}</p></div>${state.demo?'':headingActions()}</div>`;
 if(state.view==='sankey')return `<div class="page-heading"><div><h1>Traffic Sankey</h1><p>Wider bands carry more data. Select a label to trace its traffic.</p></div>${headingActions()}</div>`;
 return `<div class="page-heading"><div><h1>${{flows:'Every flow. Full context.',interfaces:'Follow the traffic.',exporter:'One exporter. Complete visibility.',diagnostics:'Under the hood.',endpoints:'Know your endpoints.',endpoint:'An endpoint, in context.',conversation:'Both sides of the conversation.',history:'The bigger picture.'}[state.view]}</h1><p>${{flows:'Inspect conversations, trace endpoints, and find the details that matter.',interfaces:'Understand ingress and egress across your exporter’s interfaces.',exporter:'Your source of truth for flow telemetry.',diagnostics:'Collector health, export integrity, and template visibility.',endpoints:'Devices, destinations, and the traffic between them.',endpoint:'Traffic history, peers, and endpoint intelligence.',conversation:'Inspect paired export directions and their individual counters.',history:'Longer-term traffic summaries, stored locally.'}[state.view]}</p></div>${headingActions()}</div>`;
}
let starMap;
async function mountMap(){
 const host=document.getElementById('map-host');
 if(state.viewError){starMap?.stop();starMap=null;return;}
 if(!state.demo&&!state.mapData){
  host.textContent='Waiting for traffic data…';
  return;
 }
 try{
  if(!starMap){
   const {createConstellations}=await import('./constellations.js?v=3');
   if(!host.isConnected)return;
   starMap=createConstellations(state.demo);
  }
  host.append(starMap.element);
  starMap.update(state.mapData);
 }catch(error){
  host.textContent='The map could not load. Please refresh SimpleFlow.';
  console.error(error);
 }
}
function render(){
 const sidebarScroll=document.querySelector('.sidebar')?.scrollTop||0;
 const chartScroll=document.querySelector('.sankey-scroll')?.scrollLeft||0;
 const pathScroll=document.querySelector('.sankey-table')?.scrollTop||0;
 const active=document.activeElement;
 const focus=active?.id&&active.matches('input,select,.device-row,.sidebar button,.sidebar a,.sankey-panel button,.history-panel button')?{id:active.id,start:active.selectionStart,end:active.selectionEnd}:null;
 const data=state.data,e=data.exporter;const titles={overview:'Overview',sankey:'Sankey',map:'Map',flows:'Flow explorer',interfaces:'Interfaces',exporter:'Exporter',diagnostics:'Diagnostics',endpoints:'Endpoints',endpoint:'Endpoint',conversation:'Conversation',history:'History'};
 const pageData=state.view==='history'?state.history:state.view==='interfaces'?data.interfaces:data.totals;
 const awaitingSnapshot=!diagramView()&&(!pageData||(!state.snapshotRange&&state.connection==='disconnected'));
 const hasSnapshot=state.view==='map'?state.mapData:state.view==='sankey'?state.sankey:!awaitingSnapshot;
 document.title=`${titles[state.view]} · SimpleFlow`;
 document.getElementById('app').innerHTML=`
 ${sidebar()}
 <div class="main-shell"><header class="topbar"><div class="breadcrumbs"><button class="icon-btn mobile-menu" data-action="menu" aria-label="Toggle navigation" aria-controls="sidebar" aria-expanded="${state.mobile}">${sidebarIcon('menu')}</button><span>Workspace</span>${icon('chevron')}<strong>${titles[state.view]}</strong></div><div class="topbar-right">${themeSelector()}${textSizeSelector()}<span class="updated">${state.paused?'REFRESH PAUSED':'UPDATED '+timeLabel(data.now)}</span><span class="tag ${state.demo?'amber':state.connection==='disconnected'?'amber':'green'}"><span class="${state.demo?'demo-dot':'pulse'}"></span>${state.demo?'Demo data':state.connection==='disconnected'?'Disconnected':'Live collector'}</span><div class="top-separator"></div><button class="icon-btn" data-action="guide" aria-label="Open help">${icon('help')}</button><div class="user-avatar" aria-label="Network operator">OP</div></div></header>
 <main class="page">${pageHeading()}
 ${awaitingSnapshot&&state.view==='overview'?headingActions():''}
 ${state.start!=null&&!(state.demo&&state.view==='map')&&!['history','conversation'].includes(state.view)?`<div class="notice">Selected interval · ${new Date(state.start*1000).toLocaleString()} – ${new Date(state.end*1000).toLocaleString()} <button class="panel-link" data-action="clear-range">Clear interval</button></div>`:''}
 ${state.connection==='disconnected'?`<div class="notice warning" role="alert">${icon('info')}The collector is unreachable. ${hasSnapshot?'Showing the last successful snapshot.':'No snapshot is available for this range.'} <button class="panel-link" data-action="retry">Retry</button></div>`:''}
 ${awaitingSnapshot?(state.connection==='disconnected'?'':empty('Loading '+titles[state.view],'Reading the selected interval…')):
   state.view==='overview'?alertsPanel()+comparisonPanel()+overview():state.view==='map'?investigationError()+'<div id="map-host"></div>':state.view==='sankey'?sankeyView():state.view==='flows'?enhancedFlowExplorer():state.view==='endpoints'?endpointsView():state.view==='endpoint'?endpointView():state.view==='conversation'?conversationView():state.view==='history'?historyView():state.view==='interfaces'?interfaceView():state.view==='exporter'?exporterView():enhancedDiagnostics()}
 <footer class="page-footer"><span>${icon('shield')}${state.demo?'Demonstration workspace · all traffic is simulated':'Stored locally · raw, unscaled export counters'}</span><span>Made for the details. Built for clarity. <span class="mono">SIMPLEFLOW</span></span></footer></main></div>`;
 watchTrafficChart();
 if(state.view==='map')mountMap();
 else if(starMap){starMap.stop();starMap=null;}
 document.querySelector('.sidebar').scrollTop=sidebarScroll;
 const diagram=document.querySelector('.sankey-scroll'),table=document.querySelector('.sankey-table');
 if(diagram)diagram.scrollLeft=chartScroll;
 if(table)table.scrollTop=pathScroll;
 if(focus){const el=document.getElementById(focus.id);el?.focus();if(focus.start!=null)el?.setSelectionRange(focus.start,focus.end);}
}
function statusStrip(){
 const e=state.data.exporter,offline=state.connection==='disconnected';
 const label=state.demo?'Simulated exporter':offline?'Disconnected':e.status==='degraded'?'Collector warning':e.status==='healthy'?'Receiving flows':'Awaiting flows';
 return `<div class="status-strip"><span class="tag ${offline||e.status==='degraded'?'amber':'green'}"><span class="pulse"></span>${label}</span><strong>${escapeHtml(e.name)}</strong><span class="mono">${escapeHtml(e.ip)}</span><span class="separator"></span><span class="export-version">${versionName(e.versions)}</span><span class="right">${icon('refresh')}Auto-refresh ${state.paused?'paused':'every 5s'}<span class="separator"></span><span class="mono">UDP ${e.port}</span></span></div>`;
}
const versionName = versions => (versions||[]).map(v=>v===10?'IPFIX':`NetFlow v${v}`).join(' + ')||'No exports yet';
function metric(label,value,u,ico,foot,idx,series=[]){
 const data=series.slice(-18),peak=Math.max(1,...data);
 const points=data.map((v,i)=>`${i*4},${25-v/peak*20}`).join(' ');
 return `<article class="metric"><div class="metric-label">${label}${icon(ico)}</div><div class="metric-value">${value}<span>${u}</span></div><div class="metric-foot">${foot}</div>${points?`<svg class="spark" viewBox="0 0 72 28" aria-hidden="true"><polyline fill="none" stroke="${palette[idx]}" stroke-width="1.4" points="${points}"/></svg>`:''}</article>`;
}
function overview(){
 const d=state.data,t=d.totals,b=unit(t.bps,1000,['bps','Kbps','Mbps','Gbps']),volume=unit(t.bytes,1000,['B','KB','MB','GB','TB']);
 const rates=d.series.map(p=>p.ingress+p.egress+p.internal);
 let cumulative=0;
 const volumes=rates.map(r=>cumulative+=r*chartBinSeconds(d)/8);
 return `${statusStrip()}<section class="metrics" aria-label="Traffic metrics">${metric('Average throughput',b.value,b.unit,'activity',`<span class="change">${icon('arrowUp')}${rate(Math.max(0,...rates))}</span> peak`,0,rates)}${metric('Flow directions',fmt(t.flows),'flows','flows',`${fmt(t.exportRecords??t.flows)} exported records`,1,d.series.map(p=>p.flows))}${metric('Data transferred',volume.value,volume.unit,'folder',`${fmt(t.packets)} packets observed`,2,volumes)}${metric('Unique sources',fmt(t.sources),'hosts','globe','Distinct source addresses',3)}</section>
 <div class="grid-primary"><section class="panel"><div class="panel-head"><div><h2>Traffic over time</h2><p>${state.chart==='flows'?'Flow directions per second · hover for the interval rate.':'Bandwidth in Mbps · hover for MB transferred per interval.'}</p></div><div class="segmented" aria-label="Chart metric"><button data-chart="bandwidth" class="${state.chart==='bandwidth'?'active':''}">Bandwidth</button><button data-chart="flows" class="${state.chart==='flows'?'active':''}">Flow rate</button></div></div>${trafficChart()}<div class="chart-bottom"><span>AVERAGE <strong>${megabits(t.bps)}</strong></span><span>VOLUME <strong>${megabytes(t.bytes)}</strong></span><span class="right">${icon('clock')}By receipt time</span></div></section>${devicesPanel()}</div>
 <div class="grid-secondary"><section class="panel top-talkers"><div class="panel-head"><div><h2>Top talkers</h2><p>Source addresses moving the most data.</p></div><button class="panel-link" data-nav="flows">Explore flows ${icon('arrow')}</button></div>${talkersTable()}<div class="table-foot"><span>Ranked by bytes · selected time range</span><span class="mono">${t.sources} sources</span></div></section>${asnPanel()}</div>
 <section class="panel flow-panel"><div class="panel-head"><div><h2>Recent flows <span class="flow-count">/ ${fmt(t.flows)}</span></h2><p>A closer look at the conversations behind the charts.</p></div><button class="panel-link" data-nav="flows">View all flows ${icon('arrow')}</button></div>${flowTable(d.flows.slice(0,5),false)}<div class="table-foot"><span>Click any flow to inspect its full record</span><span>Raw export counters ${icon('info')}</span></div></section>
 ${applicationsPanel()}`;
}
function smoothPath(points){if(!points.length)return '';let p=`M${points[0][0]},${points[0][1]}`;for(let i=1;i<points.length;i++){const a=points[i-1],b=points[i];p+=` C${(a[0]+b[0])/2},${a[1]} ${(a[0]+b[0])/2},${b[1]} ${b[0]},${b[1]}`;}return p;}
function trafficPlot({width,height,left,right,top,bottom,scale,compact}){
 const d=state.data,base=height-bottom;
 const flowMode=state.chart==='flows',binSeconds=chartBinSeconds(d);
 const keys=flowMode?['flows']:['ingress','egress','internal'];
 const get=(p,k)=>flowMode?p.flows/binSeconds:p[k];
 const peak=Math.max(1,...[...d.series,...(d.previous?.series||[])].flatMap(p=>keys.map(k=>get(p,k))));
 // Keep four distinct 0.1 Mbps steps even when the network is quiet.
 const max=Math.max(peak*1.22,flowMode?0:400_000);
 const ticks=new Intl.NumberFormat('en-US',{minimumFractionDigits:1,maximumFractionDigits:1,notation:flowMode&&max>=1000?'compact':'standard'});
 const axis=Array.from({length:5},(_,i)=>{
  const value=max*i/4,y=base-(base-top)*i/4;
  const label=flowMode?ticks.format(value):ticks.format(value/1e6)+(compact?'':' Mbps');
  return `<line class="chart-grid" x1="${left}" y1="${y}" x2="${width-right}" y2="${y}"/><text class="chart-axis" x="${left-9*scale}" y="${y}" dy=".35em" text-anchor="end">${label}</text>`;
 }).join('');
 // Show fewer timestamps when the chart is narrow or text is enlarged.
 const last=d.series.length-1,span=width-left-right;
 const multiDay=d.minutes>1440;
 // The last gap is one sample shorter. Even that gap should span a day
 // when the axis uses dates, including for a custom multi-day interval.
 const step=[8,12,16,24].find(n=>span*n/48>=76*scale&&(!multiDay||(n-1)*binSeconds>=86400))||48;
 const timeAxis=d.series.map((p,i)=>{
  if(i!==last&&i%step!==0)return '';
  const x=left+span*i/Math.max(1,last);
  const anchor=i===last&&i>0?'end':i===0&&span>=94*scale?'start':'middle';
  const label=multiDay?chartDate.format(p.time):timeLabel(p.time);
  return `<text class="chart-axis" x="${x}" y="${height-10*scale}" text-anchor="${anchor}">${label}</text>`;
 }).join('');
 const colors=flowMode?['var(--flow-rate)']:['var(--down)','var(--up)','var(--internal)'];
 const graph=keys.map((k,idx)=>{const pts=d.series.map((p,i)=>[left+(width-left-right)*i/Math.max(1,d.series.length-1),base-(base-top)*get(p,k)/max]);const path=smoothPath(pts);return path?`<path d="${path} L${width-right},${base} L${left},${base} Z" fill="url(#area${idx})"/><path d="${path}" stroke="${colors[idx]}" stroke-width="2" fill="none"/>`:'';}).join('');
 return `<svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" role="img" aria-label="${flowMode?'Flow directions per second':'Ingress, egress, and internal/transit traffic bandwidth in Mbps'} over the selected time range"><defs>${colors.map((c,i)=>`<linearGradient id="area${i}" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stop-color="${c}" stop-opacity=".23"/><stop offset="100%" stop-color="${c}" stop-opacity=".015"/></linearGradient>`).join('')}</defs>${axis}${graph}${d.previous?keys.map((k,idx)=>`<path d="${smoothPath(d.previous.series.map((p,i)=>[left+(width-left-right)*i/47,base-(base-top)*get(p,k)/max]))}" stroke="${colors[idx]}" stroke-width="1.5" stroke-dasharray="5 5" opacity=".65" fill="none"/>`).join(''):''}${timeAxis}<line id="chart-crosshair" x1="0" x2="0" y1="${top}" y2="${base}" stroke="var(--crosshair)" stroke-dasharray="3 4" visibility="hidden"/></svg>`;
}
function trafficChart(){
 const mode=state.chart==='flows'?'rate':'bandwidth';
 return `<div class="chart-readout ${mode}">
  <div id="chart-tip" class="chart-reading" hidden></div>
  <div class="chart-reading">${chartTooltip()}</div>
 </div>
 <div class="traffic-chart" id="traffic-chart">${trafficPlot(chartGeometry())}</div>`;
}
// Both states use the same grid. Moving between buckets never repositions the readout.
function chartTooltip(row=null){
 const d=state.data,seconds=chartBinSeconds(d);
 const cell=(label,value,color='')=>`<div><small>${color?`<i class="legend-dot" style="--c:var(--${color})"></i>`:''}${label}</small><strong>${value}</strong></div>`;
 const interval=seconds>=3600?decimalUnit(seconds/3600,'h'):decimalUnit(seconds,'s');
 const context=row?cell(d.minutes>=1440?chartDate.format(row.time)+' · '+interval:interval+' interval',new Date(row.time).toLocaleTimeString('en-US',{hour12:false,hour:'2-digit',minute:'2-digit',second:'2-digit'}))
  :cell('Full range','Average');
 if(state.chart==='flows'){
  const rate=row?row.flows/seconds:d.totals.flows/(d.minutes*60);
  return context+cell('Flow directions',fmt(rate)+' records/s','flow-rate');
 }
 // The series stores bits/s. A hovered interval shows transferred MB, not Mbps.
 const value=key=>row?(row[key]||0)*seconds/8:d.series.reduce((sum,p)=>sum+p[key],0)/Math.max(1,d.series.length);
 const format=n=>chartMagnitude.format(n/1e6)+(row?' MB':' Mbps');
 const down=value('ingress'),up=value('egress'),other=value('internal');
 return context+cell('Ingress',format(down),'down')+cell('Egress',format(up),'up')+
  cell('Internal / transit',format(other),'internal')+cell('Total',format(down+up+other));
}
function devicesPanel(){
 const devices=state.data.topDevices||[];
 const rows=devices.map(({ip,downloadBytes,uploadBytes,bytes:total})=>{
  const hostname=endpointInfo(ip).hostname;
  const name=escapeHtml(hostname||ip),label=hostname?`${name} (${escapeHtml(ip)})`:name;
  const download=bytes(downloadBytes),upload=bytes(uploadBytes);
  return `<button class="device-row" id="device-${escapeHtml(ip)}" data-endpoint="${escapeHtml(ip)}" title="${label} · ${bytes(total)} total"
    aria-label="View traffic for ${label}, ${download} downloaded, ${upload} uploaded">
   <span class="device-name">${name}</span>
   <span class="device-split" aria-hidden="true" style="--download:${pct(downloadBytes,total)}%"></span>
   <span class="device-download">${download}</span><span>${upload}</span><strong class="device-total">${bytes(total)}</strong>
  </button>`;
 }).join('');
 return `<section class="panel device-panel">
  <div class="panel-head"><div><h2>Who’s using the internet?</h2><p>Top devices by total data used.</p></div></div>
  <div class="device-list">${rows?`
   <div class="device-labels">
    <span>Device</span><span class="device-share">Download / upload split</span>
    <span class="device-download"><i class="legend-dot" style="--c:var(--down)"></i>Download</span>
    <span><i class="legend-dot" style="--c:var(--up)"></i>Upload</span><span class="device-total">Total</span>
   </div>${rows}`:'<p class="device-empty">No internet traffic from local devices in this time range.</p>'}
  </div>
 </section>`;
}
function talkersTable(){
 const d=state.data;return `<div class="table-wrap"><table><thead><tr><th>SOURCE ADDRESS</th><th>TRAFFIC</th><th>FLOWS</th><th>SHARE</th></tr></thead><tbody>${d.talkers.slice(0,5).map((r,i)=>`<tr class="clickable" tabindex="0" role="button" aria-label="Explore source ${r.name}" data-endpoint="${escapeHtml(r.name)}"><td class="ip-cell"><span class="rank">0${i+1}</span>${escapeHtml(r.name)}${endpointMeta(r.name)}</td><td class="traffic-cell"><div><div class="bar-track"><div class="bar-fill" style="width:${pct(r.bytes,d.talkers[0].bytes)}%"></div></div><span class="mono">${bytes(r.bytes)}</span></div></td><td class="mono">${fmt(r.flows)}</td><td class="mono">${pct(r.bytes,d.totals.bytes)}%</td></tr>`).join('')}</tbody></table>${!d.talkers.length?empty('No talkers yet','Source addresses will appear when your exporter sends flows.'):''}</div>`;
}
function applicationsPanel(){const d=state.data;return `<section class="panel"><div class="panel-head"><div><h2>Traffic by application</h2><p>Know what your bandwidth is working for.</p></div><span class="tag">Port-based</span></div><div class="app-bars">${d.applications.slice(0,5).map((r,i)=>`<button class="app-row" data-application="${escapeHtml(r.name)}"><div class="app-bar-label"><span class="protocol-mini">${['↗','⌁','◇','↔','·'][i]}</span><strong>${escapeHtml(r.name)}</strong><span class="mono">${bytes(r.bytes)}</span><small>${pct(r.bytes,d.totals.bytes)}%</small></div><div class="app-track"><div class="app-fill" style="width:${pct(r.bytes,d.applications[0].bytes)}%;background:${palette[i]}"></div></div></button>`).join('')||'<p class="muted">Waiting for application traffic.</p>'}</div><div class="apps-note">${icon('info')}Service labels inferred from ports; not deep packet inspection.</div></section>`;}
function flagLabel(flags){return [[1,'FIN'],[2,'SYN'],[4,'RST'],[8,'PSH'],[16,'ACK'],[32,'URG'],[64,'ECE'],[128,'CWR']].filter(([b])=>flags&b).map(([,s])=>s).join(' · ')||'—';}
function flowTable(rows,full){return `<div class="table-wrap"><table><thead><tr>${full?'<th>RECEIVED</th>':''}<th>SOURCE</th><th>DESTINATION</th><th>PROTOCOL</th><th>APPLICATION</th><th>${full?`<button class="sort-btn" data-sort="bytes">BYTES ${icon('sort')}</button>`:'BYTES'}</th><th>TCP FLAGS</th>${full?'<th>DIRECTION</th>':''}<th></th></tr></thead><tbody>${rows.map(r=>`<tr class="clickable" tabindex="0" role="button" data-flow="${r.id}" aria-label="Inspect flow ${r.src} to ${r.dst}">${full?`<td class="mono muted">${timeLabel(r.received*1000)}</td>`:''}<td>${endpointCell(r.src,r.srcPort)}</td><td>${endpointCell(r.dst,r.dstPort)}</td><td><span class="tag ${r.protocol==='TCP'?'green':r.protocol==='UDP'?'blue':'purple'}">${escapeHtml(r.protocol)}</span>${r.biflowLeg?`<span class="biflow-leg">${r.biflowLeg} leg</span>`:''}</td><td>${escapeHtml(r.application)}</td><td class="mono">${bytes(r.bytes)}</td><td class="tcp-flags">${flagLabel(r.flags)}</td>${full?`<td><span class="tag">${r.direction}</span></td>`:''}<td>${icon('chevron')}</td></tr>`).join('')}</tbody></table>${rows.length?'':empty('No matching flows','Adjust your filters or wait for new export records.')}</div>`;}
function empty(title,body){return `<div class="empty">${icon('flows')}<h3>${title}</h3><p>${body}</p></div>`;}
function filteredFlows(){const query=state.search.toLowerCase().trim();return state.data.flows.filter(r=>(!query||[r.src,r.dst,r.srcPort,r.dstPort,r.application,r.protocol,`AS${r.srcAs}`,`AS${r.dstAs}`,endpointSearch(r.src),endpointSearch(r.dst)].some(v=>String(v).toLowerCase().includes(query)))&&(state.protocol==='all'||r.protocol===state.protocol)&&(state.direction==='all'||r.direction===state.direction)&&(state.application==='all'||r.application===state.application)).sort((a,b)=>(a[state.sort]-b[state.sort])*state.order);}
function options(values,current,all){return values.map(v=>`<option value="${escapeHtml(v)}" ${v===current?'selected':''}>${escapeHtml(v==='all'?all:v)}</option>`).join('');}
function interfaceView(){
 const d=state.data;
 const observed=r=>r.observedBps??(r.ingress+r.egress);
 const max=Math.max(1,...d.interfaces.map(r=>observed(r)));
 return `${statusStrip()}<div class="notice">${icon('info')}Interfaces are identified by exported SNMP ifIndex. Rates use the selected time window. When input and output share an interface, both rates include that traffic.${d.interfaces.every(r=>r.observedBps!=null)?' The total counts each observation once.':' Restart SimpleFlow to avoid double-counting shared interfaces.'}</div><div class="interface-grid">${d.interfaces.map(r=>`<section class="panel"><div class="panel-head"><div><h2>${escapeHtml(r.name)}</h2><p>IFINDEX ${r.id} · ${r.id===0?'Unspecified interface':'Observed in flow records'}</p></div>${icon('network')}</div><div class="interface-body"><div class="speed">${rate(observed(r)).split(' ')[0]} <span>${rate(observed(r)).split(' ')[1]}</span></div><div class="app-track"><div class="app-fill" style="width:${pct(observed(r),max)}%;background:var(--volume-bar)"></div></div><div class="interface-split"><span>Ingress<strong>${rate(r.ingress)}</strong></span><span>Egress<strong>${rate(r.egress)}</strong></span><span>Records<strong>${fmt(r.flows)}</strong></span></div></div></section>`).join('')||empty('Waiting for interface data','Your exporter’s input and output interface indexes will appear here.')}</div>`;
}
function infoRow(label,value){return `<div class="info-row"><span>${escapeHtml(label)}</span><span>${escapeHtml(value)}</span></div>`;}
function collectorCommand(){
 // Keep example values separate from the user's network configuration.
 return 'python3 collector.py --exporter 10.10.0.1 --name edge-router-01 --networks 10.10.0.0/16 --udp-port '+state.data.exporter.port;
}
function collectorSetup(){
 const port=state.data.exporter.port;
 const dashboard=state.demo?'http://127.0.0.1:8080':location.origin;
 return `<h3>Export destination</h3>
  <p>Send NetFlow v5, v9, or IPFIX to the collector host’s LAN address on <strong>UDP ${escapeHtml(port)}</strong>. Enable periodic template refresh for v9 and IPFIX.</p>
  <h3>${state.demo?'Default dashboard':'Current dashboard'}</h3><pre class="setup-code">${escapeHtml(dashboard)}</pre>
  <h3>Example for a new collector</h3>
  <p>Replace the example exporter address and internal network with your own. This command starts a local-only dashboard.</p>
  <pre class="setup-code">${escapeHtml(collectorCommand())}</pre>
  <button class="btn" data-action="copy-command">${icon('copy')}Copy example command</button>`;
}
function exporterView(){const e=state.data.exporter;return `${statusStrip()}<div class="detail-grid"><section class="panel"><div class="panel-head"><div><h2>Exporter identity</h2><p>One source. An intentionally simple setup.</p></div>${icon('server')}</div><div class="info-list">${infoRow('Display name',e.name)}${infoRow('Allowed source address',e.ip)}${infoRow('UDP listener',`${e.udpHost||'0.0.0.0'}:${e.port}`)}${infoRow('Export protocol',versionName(e.versions))}${infoRow('Last valid datagram',e.lastSeen?new Date(e.lastSeen*1000).toLocaleString():'None received')}${infoRow('Internal networks',(e.networks||[]).join(', ')||'Not configured')}${infoRow('Raw flow retention',`${e.retentionHours||24} hours or ${(e.maxRecords||250000).toLocaleString()} records`)}${infoRow('Summary retention',e.hourlyRetentionMonths?`5 min for ${e.fiveMinuteRetentionMonths} months · Hourly for ${e.hourlyRetentionMonths} months`:state.demo?'Simulated history':`${e.summaryRetentionDays||30} days`)}${infoRow('Sampling policy','Raw counters; no extrapolation')}${infoRow('Collection mode',state.demo?'Demonstration':'Local UDP')}</div></section><section class="panel"><div class="panel-head"><div><h2>Connect your exporter</h2><p>Run the collector on a host your router can reach.</p></div>${icon('link')}</div><div class="setup-body">${collectorSetup()}</div></section></div><div class="notice" style="margin-top:20px">${icon('shield')}${state.demo?'This hosted preview uses simulated data. Live UDP collection runs in the included local Python service.':'Only datagrams from the configured exporter IP are accepted. Configure the source IP at service startup.'}</div>`;}
function diagnosticsView(){const e=state.data.exporter,s=e.stats;const stats=[['Accepted datagrams',s.datagrams||0,'Valid and malformed packets from allowed IP'],['Decoded flow directions',s.records||0,'Since collector process start'],['Malformed datagrams',s.malformed_datagrams||0,e.lastError||'Rejected by the protocol decoder'],['Sequence gap · packets',s.sequence_missing_packets||0,'NetFlow v9 · estimated missing exports'],['Sequence gap · records',s.sequence_missing_records||0,'NetFlow v5 / IPFIX · estimated missing records'],['Unknown template sets',s.unknown_template_sets||0,'Data sets skipped without a cached template']];return `${enrichmentNotice()}${state.demo?`<div class="notice warning">${icon('info')}These diagnostic counters are simulated. Connect the local collector to inspect your exporter.</div>`:''}<div class="status-grid">${stats.map(([label,value,sub])=>`<section class="diagnostic-stat"><span>${label}</span><strong class="mono">${fmt(value)}</strong><small>${escapeHtml(sub)}</small></section>`).join('')}</div><div class="detail-grid"><section class="panel"><div class="panel-head"><div><h2>Template cache</h2><p>Scoped by exporter transport session and observation domain.</p></div><span class="tag">30-minute expiry</span></div><div class="table-wrap"><table><thead><tr><th>ID</th><th>PROTOCOL</th><th>DOMAIN</th><th>FIELDS</th><th>TYPE</th><th>AGE</th></tr></thead><tbody>${e.templates.map(t=>`<tr><td class="mono">${t.id}</td><td>${t.version===10?'IPFIX':'v'+t.version}</td><td class="mono">${t.domain}</td><td class="mono">${t.fields}${t.reverseFields?`<span class="host-label">${t.reverseFields} reverse</span>`:''}</td><td>${t.options?'Options':'Data'}</td><td class="mono">${t.age}s</td></tr>`).join('')}</tbody></table>${e.templates.length?'':empty('No cached templates','NetFlow v5 does not need templates. v9/IPFIX templates appear when received.')}</div></section><section class="panel"><div class="panel-head"><div><h2>Collection integrity</h2><p>Understand the limits of the telemetry.</p></div>${icon('shield')}</div><div class="info-list">${infoRow('Exported flow records',s.wire_flow_records??s.records??0)}${infoRow('Bidirectional export records',s.biflow_records||0)}${infoRow('Reverse directions decoded',s.reverse_directions||0)}${infoRow('Rejected exporter datagrams',s.rejected_exporter_datagrams||0)}${infoRow('Sequence resets / reordering',s.sequence_resets_or_reordering||0)}${infoRow('Restarts / uptime reordering',s.exporter_restarts_or_reordering||0)}${infoRow('Options records received',s.options_records||0)}${infoRow('Records without IP endpoints',s.non_flow_records||0)}${infoRow('Collector uptime',e.uptime?`${Math.floor(e.uptime/86400)}d ${Math.floor(e.uptime%86400/3600)}h ${Math.floor(e.uptime%3600/60)}m`:'—')}</div></section></div><div class="notice" style="margin-top:20px">${icon('info')}Sequence gaps are estimates; UDP reordering and exporter restarts can affect them. Options records are counted but sampling options are not applied. RFC 5103 reverse fields are decoded; other enterprise fields are skipped. Charts use collector receipt time, not packet arrival time.</div>`;}

function navigate(view){state.historyOffset=0;state.view=view;state.mobile=false;resetInvestigation();updateRoute();render();window.scrollTo({top:0,behavior:'instant'});loadData();}
function showToast(message){clearTimeout(toastTimer);const el=document.getElementById('toast');el.textContent=message;el.classList.add('visible');toastTimer=setTimeout(()=>el.classList.remove('visible'),3000);}
function openOverlay(html){
 const overlay=document.getElementById('overlay');
 if(!overlay.firstChild)focusedBeforeOverlay=document.activeElement;
 overlay.innerHTML=html;
 document.body.style.overflow='hidden';
 overlay.querySelector('button')?.focus();
}
function closeOverlay(){
 document.getElementById('overlay').innerHTML='';
 document.body.style.overflow='';
 focusedBeforeOverlay?.focus();
 focusedBeforeOverlay=null;
}
function inspectFlow(id){const records=state.conversation?.records??state.flowResult?.flows??state.data.flows;const r=records.find(r=>r.id===Number(id));if(!r)return;openOverlay(`<div class="drawer-backdrop" data-action="close"></div><section class="drawer" role="dialog" aria-modal="true" aria-labelledby="flow-title"><div class="drawer-head"><div><div class="eyebrow muted">FLOW RECORD / ${r.id}</div><h2 id="flow-title" style="margin-top:7px">Inside the conversation</h2></div><button class="icon-btn" data-action="close" aria-label="Close flow details">${icon('close')}</button></div><div class="drawer-body"><div class="flow-route"><div>${escapeHtml(r.src)}<small>PORT ${r.srcPort}</small></div>${icon('arrow')}<div>${escapeHtml(r.dst)}<small>PORT ${r.dstPort}</small></div></div>${endpointDetails('Source',r.src)}${endpointDetails('Destination',r.dst)}${r.biflowLeg?`<h3>Bidirectional conversation</h3>${infoRow('Direction in export',r.biflowLeg)}${infoRow('Paired record ID',r.flowRecordId)}${records.some(f=>f.id!==r.id&&f.flowRecordId===r.flowRecordId)?`<button class="btn paired-flow" data-record-details="${records.find(f=>f.id!==r.id&&f.flowRecordId===r.flowRecordId).id}">${icon('arrow')}Inspect opposite direction</button>`:''}`:''}<h3>Traffic & timing</h3>${infoRow('Transferred',`${bytes(r.bytes)} · ${r.bytes.toLocaleString()} bytes`)}${infoRow('Packets',r.packets.toLocaleString())}${infoRow('Mean packet size',r.packets?`${Math.round(r.bytes/r.packets)} bytes`:'—')}${infoRow(r.durationScope==='shared conversation'?'Shared conversation duration':'Exported flow duration',r.duration==null?'Not exported':`${r.duration.toFixed(3)} seconds`)}${infoRow('Received at collector',new Date(r.received*1000).toLocaleString())}${infoRow('Exporter timestamp',r.exportTime?new Date(r.exportTime*1000).toLocaleString():'Not exported')}<h3>Protocol & classification</h3>${infoRow('IP protocol',`${r.protocol} (${r.protocolNumber})`)}${infoRow('Inferred service',r.application)}${infoRow('TCP control bits',`${flagLabel(r.flags)} / 0x${r.flags.toString(16).padStart(2,'0')}`)}${infoRow('DSCP / ToS',`${r.dscp} / 0x${r.tos.toString(16).padStart(2,'0')}`)}${infoRow('Direction',r.direction)}<h3>Routing & export metadata</h3>${infoRow('Input → output ifIndex',`${r.input} → ${r.output}`)}${infoRow('Exporter source → destination AS',`AS${r.srcAs} → AS${r.dstAs}`)}${infoRow('Source / destination prefix',`${r.srcMask??'—'} / ${r.dstMask??'—'}`)}${infoRow('Next hop',r.nextHop)}${infoRow('Template ID',r.templateId??'Fixed record')}${infoRow('Observation domain / engine',r.domain)}${infoRow('Export version',r.version===10?'IPFIX':`NetFlow v${r.version}`)}${infoRow('Sampling interval',r.sampling==null?'Not decoded':`1:${r.sampling} (raw counters)`)}<div class="notice" style="margin-top:23px">${icon('info')}${state.demo?'This is a simulated flow record.':'Missing scalar fields display as zero. They may be absent from the exporter template.'}</div></div></section>`);}
function showGuide(){openOverlay(`<div class="modal-backdrop" data-backdrop="close"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="guide-title"><div class="drawer-head"><h2 id="guide-title">A clearer view starts here.</h2><button class="icon-btn" data-action="close" aria-label="Close guide">${icon('close')}</button></div><div class="modal-body"><h3>Your network, one exporter at a time</h3><p>SimpleFlow receives UDP NetFlow v5, v9, and IPFIX exports from one allowed source address. The Python collector stores flow records locally in SQLite and serves this dashboard.</p>${collectorSetup()}<h3>Read the details correctly</h3><p>Charts use receipt time and raw exported counters. Port-based service labels are estimates. Sampled traffic is not extrapolated. The flow explorer queries all retained records and exports all matches. Dashed comparison lines show the previous period. Raw flows expire after 24 hours or 250,000 records by default. Five-minute summaries last six months and hourly totals last one year.</p><h3>Export format references</h3><p><a href="https://www.cisco.com/c/en/us/td/docs/net_mgmt/netflow_collection_engine/5-0-3/user/guide/format.html" target="_blank" rel="noopener">Cisco NetFlow formats</a> · <a href="https://www.rfc-editor.org/rfc/rfc7011.html" target="_blank" rel="noopener">IPFIX / RFC 7011</a></p></div><div class="modal-footer">${icon('info')}${state.demo?'The hosted preview uses demo traffic.':'Dashboard totals use the collector’s receipt time.'}</div></section></div>`);}
function downloadDemoCSV(){
 const records=state.view==='flows'?filteredFlows().filter(demoMatch):state.view==='endpoint'?state.data.flows.filter(r=>r.src===state.endpoint||r.dst===state.endpoint):state.data.flows;
 downloadFlowRows(records);
}
function downloadFlowRows(records){
 const rows=records.map(r=>{const src=endpointInfo(r.src),dst=endpointInfo(r.dst);return {...r,srcHostname:src.hostname,dstHostname:dst.hostname,srcOriginAsns:(src.asns||[]).map(a=>'AS'+a.asn).join(';'),dstOriginAsns:(dst.asns||[]).map(a=>'AS'+a.asn).join(';'),srcOriginNames:(src.asns||[]).map(a=>a.holder||'').join(';'),dstOriginNames:(dst.asns||[]).map(a=>a.holder||'').join(';'),srcBgpPrefix:src.prefix,dstBgpPrefix:dst.prefix,srcDnsStatus:src.dnsStatus,dstDnsStatus:dst.dnsStatus,srcBgpStatus:src.bgpStatus,dstBgpStatus:dst.bgpStatus};});
 if(!rows.length){showToast('No flow records to export in this range.');return;}
 const fields=['id','src','srcPort','dst','dstPort','protocol','application','bytes','packets','duration','flags','dscp','input','output','srcAs','dstAs','direction','version','domain','received','sampling','flowRecordId','biflowLeg','durationScope','srcHostname','dstHostname','srcOriginAsns','dstOriginAsns','srcOriginNames','dstOriginNames','srcBgpPrefix','dstBgpPrefix','srcDnsStatus','dstDnsStatus','srcBgpStatus','dstBgpStatus'];
 downloadCSV(fields,rows,state.demo?'demo':'live');
 showToast(`Exported ${rows.length.toLocaleString()} ${state.demo?'demo ':''}flow records.`);
}
function downloadCSV(fields,rows,name){
 const csv=[fields.join(','),...rows.map(r=>fields.map(f=>{let v=String(r[f]??'');if(/^\s*[=+\-@]/.test(v))v="'"+v;return '"'+v.replaceAll('"','""')+'"';}).join(','))].join('\r\n');
 const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8;'}));const a=document.createElement('a');a.href=url;a.download=`simpleflow-${name}-${new Date().toISOString().slice(0,10)}.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(url),5000);
}
document.addEventListener('click',async event=>{
 const target=event.target.closest('button,[data-action],[data-source],[data-flow],[data-nav],[data-backdrop]');if(!target)return;
 if(target.dataset.backdrop&&event.target===target){closeOverlay();return;}
 if(target.dataset.nav){event.preventDefault();navigate(target.dataset.nav);return;}
 if(target.dataset.flow){showFlow(target.dataset.flow);return;}
 if(target.dataset.source){state.search=target.dataset.source;state.protocol=state.direction=state.application='all';navigate('flows');return;}
 if(target.dataset.application){
  exploreFlows({application:target.dataset.application,flowEndpoint:state.view==='endpoint'?state.endpointResult.ip:''});
  return;
 }
 if(target.dataset.sankeyMode){
  if(state.sankeyDirection!==target.dataset.sankeyMode){
   state.sankeyDirection=target.dataset.sankeyMode;
   state.sankey=null;
   state.sankeyFocus=null;
   await refreshInvestigation();
  }
  return;
 }
 if(target.dataset.sankeyKey){
  const key=target.dataset.sankeyKey,value=JSON.parse(decodeURIComponent(target.dataset.sankeyValue));
  state.sankeyFocus=state.sankeyFocus?.key===key&&state.sankeyFocus.value===value?null:{key,value};
  render();
  return;
 }
 if(target.dataset.chart){state.chart=target.dataset.chart;render();return;}
 if(target.dataset.page){state.page+=Number(target.dataset.page);await refreshInvestigation();return;}
 if(target.dataset.sort){state.order*=-1;state.sort=target.dataset.sort;resetInvestigation();await refreshInvestigation();return;}
 switch(target.dataset.action){
  case 'retry':await loadData();break;
  case 'sankey-reset':state.sankeyFocus=null;render();break;
  case 'sankey-table':state.sankeyTable=!state.sankeyTable;render();break;
  case 'pause':state.paused=!state.paused;if(!state.paused)await loadData();render();showToast(state.paused?'Automatic refresh paused.':'Automatic refresh resumed.');break;
  case 'export':if(state.view==='sankey')downloadSankeyCSV();else exportAllFlows();break;
  case 'guide':showGuide();break;
  case 'close':closeOverlay();break;
  case 'menu':state.mobile=!state.mobile;render();break;
  case 'toggle-sidebar':
   state.sidebarCollapsed=target.getAttribute('aria-expanded')==='true';
   state.mobile=false;
   try{localStorage.setItem(sidebarKey,String(state.sidebarCollapsed));}catch{/* Keep this choice for the current tab. */}
   render();
   break;
  case 'clear-filters':clearFilters();await refreshInvestigation();break;
  case 'copy-command':try{await navigator.clipboard.writeText(collectorCommand());showToast('Collector command copied. Replace the exporter IP before running.');}catch{showToast('Clipboard unavailable. Select and copy the command above.');}break;
 }
});
document.addEventListener('input',event=>{if(event.target.id==='flow-search'){state.search=event.target.value;resetInvestigation();clearTimeout(filterTimer);filterTimer=setTimeout(refreshInvestigation,350);}});
document.addEventListener('change',async event=>{const target=event.target;if(target.id==='theme-select'){window.SimpleFlowTheme.setPreference(target.value);}else if(target.id==='text-size-select'){window.SimpleFlowTextSize.setPreference(target.value);}else if(target.id==='time-range'){state.minutes=Number(target.value);state.start=state.end=null;resetInvestigation();await loadData();}else if(['protocol-filter','direction-filter','application-filter'].includes(target.id)){state[target.id.split('-')[0]]=target.value;resetInvestigation();await refreshInvestigation();}});
window.addEventListener('simpleflow:text-size',()=>{if(state.data)render();});
document.addEventListener('keydown',event=>{
 if(event.key==='Escape'){closeOverlay();if(state.mobile){state.mobile=false;render();}}
 if((event.key==='Enter'||event.key===' ')&&event.target.matches('tr[data-flow],tr[data-source],tr[data-endpoint]')){event.preventDefault();event.target.click();}
 if(event.key==='Tab'&&document.querySelector('.drawer,.modal')){const nodes=[...document.querySelectorAll('#overlay button,#overlay a,[role="dialog"] input')];const first=nodes[0],last=nodes.at(-1);if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}}
});
function showChartReading(event){
 const chart=event.target.closest('#traffic-chart');if(!chart)return;
 chartPointer={x:event.clientX,y:event.clientY};
 updateChartReading(chart,event.clientX);
}
function updateChartReading(chart,clientX){
 const point=chartPoint(chart,clientX);
 if(!point){hideChartReading();return}
 const {index:i,x}=point;
 const tip=document.getElementById('chart-tip');
 if(tip.hidden||Number(tip.dataset.index)!==i){
  tip.innerHTML=chartTooltip(state.data.series[i]);
  tip.dataset.index=i;
  tip.hidden=false;
 }
 const cross=document.getElementById('chart-crosshair');
 cross.setAttribute('x1',x);cross.setAttribute('x2',x);cross.setAttribute('visibility','visible');
}
function hideChartReading(){
 chartPointer=null;
 const tip=document.getElementById('chart-tip');if(tip)tip.hidden=true;
 document.getElementById('chart-crosshair')?.setAttribute('visibility','hidden');
}
document.addEventListener('pointermove',showChartReading);
document.addEventListener('pointerdown',showChartReading);
document.addEventListener('pointerout',event=>{
 if(event.target.closest('#traffic-chart')&&!event.relatedTarget?.closest?.('#traffic-chart'))hideChartReading();
});
document.addEventListener('pointercancel',hideChartReading);
window.addEventListener('hashchange',()=>{readRoute();resetInvestigation();loadData();});
(async () => {
 readRoute();
 state.demo = new URLSearchParams(location.search).get('demo') === '1';
 attachInvestigationEvents();
 await loadData(true);
 timer = setInterval(() => {
  const editing = document.activeElement?.matches('input:not([type="checkbox"]), select');
  if (pendingRequest!==null || brushStart || state.paused || document.hidden || editing || document.querySelector('.drawer,.modal') || state.page !== 0) return;
  if (state.view === 'flows') state.anchor = null;
  loadData(false,true);
 }, 5000);
})();
