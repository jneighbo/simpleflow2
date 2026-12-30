/* Investigation tools. Shares the application state with app.js. */
const filterDefaults={
 search:'',protocol:'all',direction:'all',application:'all',cidr:'',asn:'',port:'',flags:'',
 flowEndpoint:'',destinationOrigin:'',sort:'bytes',order:-1
};
const rangeDefaults={minutes:60,start:null,end:null};
const investigationKeys=[...Object.keys(filterDefaults),...Object.keys(rangeDefaults),'compare'];
let requestSerial=0, pendingRequest=null, filterTimer, brushStart=null;
function investigationDefaults(){
 return {...filterDefaults,...rangeDefaults,compare:false,ignoreUnknownLocal:true,endpoint:'',conversationId:null,
  flowResult:null,endpointResult:null,endpointList:null,conversation:null,history:null,historyOffset:0,viewError:null,pageSize:50,anchor:null,savedName:'',
  mapData:null,sankey:null,sankeyDirection:'all',sankeyFocus:null,sankeyTable:false};
}
function windowParams(){return {minutes:state.minutes,...(state.start!=null&&state.end!=null?{start:state.start,end:state.end}:{})};}
// Keep drill-down queries and CSV on the window used to draw the data.
function resultWindow(){
 if(state.start!=null||state.data?.start==null)return windowParams();
 return {start:state.data.start,end:state.data.end};
}
function flowScope(){
 return {...resultWindow(),q:state.search,protocol:state.protocol,direction:state.direction,application:state.application,
  cidr:state.cidr,asn:state.asn,port:state.port,flags:state.flags,endpoint:state.flowEndpoint,destinationOrigin:state.destinationOrigin};
}
function flowParams(scope=flowScope()){
 // maxId belongs to the matching rows, not the whole table. An edited filter
 // must not inherit the previous result's ceiling, even before Apply is clicked.
 const bounds=state.anchor?.key===paramsString(scope)?state.anchor.bounds:null;
 return {...scope,sort:state.sort,order:state.order<0?'desc':'asc',
  limit:state.pageSize,offset:state.page*state.pageSize,...bounds};
}
function paramsString(params){return new URLSearchParams(Object.entries(params).filter(([,v])=>v!==''&&v!=null)).toString();}
async function api(path,params={}){
 const r=await fetch(`/api/${path}?${paramsString(params)}`,{cache:'no-store',signal:AbortSignal.timeout(20000)});
 if((path==='snapshot'||params.includeContext)&&(r.status===404||(r.ok&&!r.redirected&&r.headers.get('content-type')?.startsWith('text/html')))){
  // A missing page API alone isn't proof this is a static demo site.
  if(params.includeContext){
   const probe=await api('snapshot',{minutes:1});
   if(probe.mode==='demo')return probe;
   throw new Error('Page API unavailable');
  }
  const error=new Error('Collector API unavailable');
  error.noCollectorAPI=true;
  throw error;
 }
 const data=await r.json();
 if(!r.ok)throw new Error(data.error||'Collector request failed');
 // An older running collector serves the new JS but ignores this filter.
 if(path==='flows'&&params.destinationOrigin&&data.destinationOrigin!==params.destinationOrigin){
  throw new Error('Restart SimpleFlow to filter flows by destination network.');
 }
 return data;
}
function diagramView(){return state.view==='map'||state.view==='sankey';}
function usesSnapshot(){return !diagramView()&&state.view!=='history'&&state.view!=='interfaces';}
// Only configured installations use the companion. Keep other API clients same-origin.
let retryReportsAt=0;
async function reportPage(path,params){
 const config=document.querySelector?.('meta[name="simpleflow-reports"]');
 const port=config?.content;
 if(config?.dataset?.dashboardPort && config.dataset.dashboardPort!==location.port)return api(path,params);
 if(location.protocol==='http:'&&/^\d{1,5}$/.test(port)&&Date.now()>=retryReportsAt){
  try{
   const url=new URL('/api/'+path,location.origin);
   url.port=port;
   url.search=paramsString(params);
   const response=await fetch(url.href,{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(5000)});
   if(response.ok&&response.headers.get('X-SimpleFlow-Engine')==='rust'){
    const data=await response.json();
    if(data.end>data.start&&(path==='snapshot'
     ? data.mode==='live'&&data.totals&&data.exporter&&Array.isArray(data.series)&&(!Number(params.compare)||data.previous)
     : data.context?.exporter&&Array.isArray(path==='sankey'?data.paths:data.rows)))return data;
   }
  }catch{ /* Retry on the collector below. */ }
  retryReportsAt=Date.now()+30000;
 }
 return api(path,params);
}
function requestPage(params){
 if(state.view==='map')return reportPage('constellations',{...params,includePeers:1,includeContext:1});
 if(state.view==='sankey')return reportPage('sankey',{...params,direction:state.sankeyDirection,includeContext:1});
 if(state.view==='history')return api('history',{days:30,offsetDays:state.historyOffset,includeContext:1});
 if(state.view==='interfaces')return api('interfaces',{...params,includeContext:1});
 if(state.view==='overview')return reportPage('snapshot',{...params,includeInterfaces:0,compare:state.compare?'1':'0'});
 return api('snapshot',{...params,includeInterfaces:0,compare:'0'});
}
function acceptPage(result){
 if(usesSnapshot()){
  if(result.mode!=='live'||!result.totals)throw new Error('Invalid collector response');
  return result;
 }
 const {start,end,context}=result;
 if(state.view==='history'){
  if((result.offsetDays??0)!==state.historyOffset)throw new Error('This collector cannot serve older history.');
  if(!context?.exporter||!Number.isFinite(context.now)||!Array.isArray(result.buckets)||!result.buckets.length){
   throw new Error('Invalid history response');
  }
  state.history=result;
  // Historical buckets must never become the raw-flow window for another page.
  return {mode:'live',now:context.now,exporter:context.exporter};
 }
 if(!context?.exporter||!(end>start))throw new Error('Invalid page response');
 const data={mode:'live',start,end,now:end*1000,minutes:(end-start)/60,exporter:context.exporter};
 if(state.view==='interfaces'){
  if(!Array.isArray(result.interfaces))throw new Error('Invalid interfaces response');
  return {...data,interfaces:result.interfaces};
 }
 const map=state.view==='map';
 if(!Array.isArray(map?result.rows:result.paths))throw new Error('Invalid diagram response');
 if(map)state.mapData={...result,hasTransit:context.hasTransit};
 else state.sankey=result;
 return data;
}
function mergeIntel(data){state.data.enrichment={...state.data.enrichment,...(data.enrichment||{})};}
function resetInvestigation(){
 clearTimeout(filterTimer);
 brushStart=null;
 ++requestSerial;
 state.page=0;
 state.mapData=state.anchor=state.flowResult=state.viewError=state.sankey=state.sankeyFocus=null;
 state.endpointResult=state.endpointList=state.conversation=state.history=null;
}
function savedViews(){
 try{
  const views=JSON.parse(localStorage.getItem('simpleflow-views')||'[]');
  return Array.isArray(views)?views.filter(v=>typeof v?.name==='string'&&v.values&&typeof v.values==='object'):[];
 }catch{return [];}
}
function updateRoute(){
 const p={};
 const keys=state.view==='flows'?investigationKeys:Object.keys(rangeDefaults);
 for(const k of keys){
  const v=state[k];
  if(v!=null&&v!==''&&v!==false&&!(v==='all'&&filterDefaults[k]==='all'))p[k]=v;
 }
 if(state.view==='sankey'&&state.sankeyDirection!=='all')p.sankeyDirection=state.sankeyDirection;
 if(state.view==='history'&&state.historyOffset)p.offsetDays=state.historyOffset;
 if(state.view==='overview'&&state.compare)p.compare=true;
 if(state.view==='endpoint')p.endpoint=state.endpoint;
 if(state.view==='conversation'&&state.conversationId)p.id=state.conversationId;
 history.replaceState(null,'',`#${state.view}?${paramsString(p)}`);
}
function restoreInvestigation(values){
 Object.assign(state,filterDefaults,rangeDefaults,{compare:false});
 for(const k of investigationKeys){
  const v=values[k];
  if(v==null)continue;
  if(k==='minutes'){if(Number(v)>=1&&Number(v)<=43200)state.minutes=Number(v);}
  else if(k==='start'||k==='end')state[k]=Number(v);
  else if(k==='order')state.order=Number(v)===1?1:-1;
  else if(k==='compare')state.compare=String(v)==='true';
  else if(k==='sort')state.sort=['received','bytes','packets'].includes(v)?v:'bytes';
  else if(typeof v==='string')state[k]=v;
 }
 if(!(state.start!=null&&state.start>=0&&state.end>state.start&&state.end<=Date.now()/1000+60&&state.end-state.start<=31*86400)){
  state.start=state.end=null;
 }
}
function readRoute(){
 const [requested,query]=location.hash.slice(1).split('?');
 const view=['landscape','constellations'].includes(requested)?'map':requested;
 if(['overview','sankey','map','flows','endpoints','endpoint','conversation','history','interfaces','exporter','diagnostics'].includes(view))state.view=view;
 const p=new URLSearchParams(query||'');
 const offset=Number(p.get('offsetDays'));
 state.historyOffset=view==='history'&&offset>=0&&offset<=360&&offset%30===0?offset:0;
 restoreInvestigation(Object.fromEntries(p));
 const direction=p.get('sankeyDirection');
 state.sankeyDirection=['Ingress','Egress'].includes(direction)?direction:'all';
 state.endpoint=p.get('endpoint')||'';
 state.conversationId=p.get('id');
}
function clearFilters(){
 const {sort,order}=state;
 Object.assign(state,filterDefaults,{sort,order});
 resetInvestigation();
}
function exploreFlows(filters){
 clearFilters();
 Object.assign(state,filters);
 navigate('flows');
}
function destinationGroup(ip){
 const origins=[...(endpointInfo(ip).asns||[])].sort((a,b)=>a.asn-b.asn);
 return origins.map(a=>'AS'+a.asn).join(' / ')||'Unknown / local';
}
function demoMatch(r){
 if(state.flowEndpoint&&r.src!==state.flowEndpoint&&r.dst!==state.flowEndpoint)return false;
 if(state.destinationOrigin&&destinationGroup(r.dst)!==state.destinationOrigin)return false;
 if(state.start!=null&&state.end!=null&&(r.received<state.start||r.received>=state.end))return false;
 if(state.port&&r.srcPort!==Number(state.port)&&r.dstPort!==Number(state.port))return false;
 if(state.asn&&![r.src,r.dst].some(ip=>(endpointInfo(ip).asns||[]).some(a=>a.asn===Number(state.asn.toUpperCase().replace('AS','')))))return false;
 if(state.cidr){const parts=state.cidr.split('/'),prefix=Number(parts[1]??32);if(!/^\d+\.\d+\.\d+\.\d+$/.test(parts[0])||parts.length>2||parts[1]===''||parts[0].split('.').some(x=>Number(x)>255)||!Number.isInteger(prefix)||prefix<0||prefix>32)throw new Error('Demo CIDR filtering supports IPv4; live collection also supports IPv6.');const n=ip=>ip.split('.').reduce((a,v)=>(a*256+Number(v))>>>0,0),mask=prefix?(-1<<(32-prefix))>>>0:0;if(![r.src,r.dst].some(ip=>(n(ip)&mask)===(n(parts[0])&mask)))return false;}
 if(state.flags){const bits={FIN:1,SYN:2,RST:4,PSH:8,ACK:16,URG:32,ECE:64,CWR:128};let mask=0;for(const f of state.flags.toUpperCase().split(',')){if(!bits[f.trim()])throw new Error('Unknown TCP flag');mask|=bits[f.trim()];}if(r.protocol!=='TCP'||(r.flags&mask)!==mask)return false;}
 return true;
}
function demoEndpointList(){
 const map={};
 for(const r of state.data.flows){
  for(const [ip,key] of [[r.src,'sent'],[r.dst,'receivedBytes']]){
   const x=map[ip]??={ip,sent:0,receivedBytes:0,packets:0,directions:0,firstSeen:r.received,lastSeen:r.received};
   x[key]+=r.bytes;
   if(key==='sent'||r.src!==r.dst){x.directions++;x.packets+=r.packets;}
   x.firstSeen=Math.min(x.firstSeen,r.received);
   x.lastSeen=Math.max(x.lastSeen,r.received);
  }
 }
 return Object.values(map).sort((a,b)=>b.sent+b.receivedBytes-a.sent-a.receivedBytes);
}
function demoEndpoint(ip){const flows=state.data.flows.filter(r=>r.src===ip||r.dst===ip),peers={},services={};for(const r of flows){for(const [map,key]of[[peers,r.src===ip?r.dst:r.src],[services,r.application]]){const v=map[key]??={name:key,bytes:0,flows:0};v.bytes+=r.bytes;v.flows++;}}const series=state.data.series.map(r=>({time:r.time,ingress:0,egress:0,internal:0,flows:0}));const width=chartBinSeconds(state.data);for(const r of flows){const i=Math.max(0,Math.min(47,Math.floor((r.received-series[0].time/1000)/width)));series[i][r.direction==='Transit'?'internal':r.direction.toLowerCase()]+=r.bytes*8/width;series[i].flows++;}return {...state.data,series,ip,flows:flows.slice(0,50),endpoint:demoEndpointList().find(r=>r.ip===ip)||{},peers:Object.values(peers).sort((a,b)=>b.bytes-a.bytes),applications:Object.values(services).sort((a,b)=>b.bytes-a.bytes),totals:{...state.data.totals,flows:flows.length,bytes:flows.reduce((s,r)=>s+r.bytes,0)}};}
function demoAsns(){const map={};for(const r of state.data.flows){const asns=endpointInfo(r.dst).asns||[],name=destinationGroup(r.dst);const x=map[name]??={name,holder:asns.map(a=>a.holder).join(' / '),bytes:0,flows:0};x.bytes+=r.bytes;x.flows++;}return Object.values(map).sort((a,b)=>b.bytes-a.bytes);}
async function loadInvestigation(serial=requestSerial){
 const read=async(path,params)=>{const result=await api(path,params);if(serial!==requestSerial)throw new Error('Request superseded');return result;};
 state.viewError=null;
 if(state.demo){
  state.data.destinationAsns=demoAsns();
  if(state.view==='sankey')state.sankey=demoSankey(state.data,state.sankeyDirection,state.start,state.end);
  if(state.compare)state.data.previous={totals:{...state.data.totals,bytes:state.data.totals.bytes*.82},series:state.data.series.map(r=>({...r,ingress:r.ingress*.82,egress:r.egress*.82,internal:r.internal*.82,flows:r.flows*.82}))};
  if(state.view==='flows'){const rows=filteredFlows().filter(demoMatch);state.flowResult={flows:rows.slice(state.page*state.pageSize,(state.page+1)*state.pageSize),total:rows.length,bytes:rows.reduce((s,r)=>s+r.bytes,0)};}
  if(state.view==='endpoints'){const all=demoEndpointList();state.endpointList={endpoints:all.slice(state.page*state.pageSize,(state.page+1)*state.pageSize),total:all.length};}
  if(state.view==='endpoint')state.endpointResult=demoEndpoint(state.endpoint);
  if(state.view==='conversation'){const r=state.data.flows.find(r=>r.id===Number(state.conversationId));state.conversation=r?{records:state.data.flows.filter(x=>x.id===r.id||(r.flowRecordId&&r.flowRecordId===x.flowRecordId)),paired:!!r.flowRecordId}:null;}
  if(state.view==='history'){
   state.historyOffset=0;
   const hour=Math.floor(Date.now()/3600000)*3600;
   state.history={days:30,buckets:Array.from({length:720},(_,i)=>{
    const bytes=Math.round(6e9*(.7+.3*Math.sin(i/24)));
    return {time:hour-(719-i)*3600,bytes,packets:Math.round(bytes/900),flows:6000+i*40,observed:true};
   })};
  }
  return;
 }
 if(state.view==='flows'){
  const scope=flowScope();
  const result=await read('flows',flowParams(scope));
  state.flowResult=result;
  state.anchor={key:paramsString(scope),bounds:{start:result.start,end:result.end,maxId:result.maxId}};
  mergeIntel(result);
 }
 if(state.view==='endpoints'){state.endpointList=await read('endpoints',{...resultWindow(),offset:state.page*state.pageSize,limit:state.pageSize});mergeIntel(state.endpointList);}
 if(state.view==='endpoint'){state.endpointResult=await read('endpoint',{...resultWindow(),ip:state.endpoint,includeInterfaces:0});mergeIntel(state.endpointResult);}
 if(state.view==='conversation'){state.conversation=await read('conversation',{id:state.conversationId});mergeIntel(state.conversation);}
}
async function refreshInvestigation(){
 if(state.view==='history'&&!state.demo)return loadData();
 // Switching direction must use the exact window of the displayed Sankey.
 if(diagramView()&&!state.demo)return loadData(false,false,resultWindow());
 const serial=pendingRequest=++requestSerial;
 try{
  await loadInvestigation(serial);
 }catch(e){
  if(serial===requestSerial)state.viewError=e.message;
 }finally{
  if(pendingRequest===serial)pendingRequest=null;
 }
 if(serial===requestSerial){updateRoute();render();}
}
function filterInput(id,label,value,placeholder=''){return `<label class="filter-field"><span>${label}</span><input id="${id}" value="${escapeHtml(value)}" placeholder="${placeholder}" aria-label="${label}"></label>`;}
function paging(total){const pages=Math.max(1,Math.ceil(total/state.pageSize));return `<div class="table-foot"><span>${total?state.page*state.pageSize+1:0}–${Math.min(total,(state.page+1)*state.pageSize)} of ${total.toLocaleString()} records</span><div class="page-controls"><button data-page="-1" aria-label="Previous page" ${state.page===0?'disabled':''}>${icon('chevron','rotate')}</button><span>Page ${state.page+1} / ${pages}</span><button data-page="1" aria-label="Next page" ${state.page+1>=pages?'disabled':''}>${icon('chevron')}</button></div></div>`;}
function investigationError(){return state.viewError?`<div class="notice warning" role="alert">${escapeHtml(state.viewError)}</div>`:'';}
function flowContext(){
 const scope=[state.flowEndpoint&&'Endpoint '+state.flowEndpoint,state.destinationOrigin&&'Destination '+state.destinationOrigin].filter(Boolean);
 return scope.length?`<div class="notice">${escapeHtml(scope.join(' · '))} <button class="panel-link" data-action="clear-context">Clear selection</button></div>`:'';
}
function enhancedFlowExplorer(){const result=state.flowResult||{flows:[],total:0,bytes:0};return `${statusStrip()}${enrichmentNotice()}${investigationError()}<section class="panel"><div class="panel-head"><div><h2>All retained flows <span class="flow-count">/ ${result.total.toLocaleString()}</span></h2><p>${bytes(result.bytes)} matching · current cached DNS and BGP metadata</p></div><button class="panel-link" data-action="clear-filters">Reset filters</button></div><div class="toolbar"><label class="search-box">${icon('search')}<input id="flow-search" aria-label="Search flows" placeholder="IP, hostname, ASN, organization…" value="${escapeHtml(state.search)}"></label><select id="protocol-filter" aria-label="Protocol filter">${options(['all',...new Set(['TCP','UDP','ICMP','ICMPv6','GRE','ESP',...state.data.protocols.map(r=>r.name)])],state.protocol,'All protocols')}</select><select id="direction-filter" aria-label="Direction filter">${options(['all','Ingress','Egress','Internal','Transit'],state.direction,'All directions')}</select><select id="application-filter" aria-label="Application filter">${options(['all',...new Set(['HTTPS','HTTP','DNS','QUIC','SSH','NTP','SMB','RDP','Other',...state.data.applications.map(r=>r.name)])],state.application,'All services')}</select></div><div class="advanced-filters">${filterInput('cidr-filter','Endpoint CIDR',state.cidr,'10.0.0.0/8')}${filterInput('asn-filter','Origin ASN',state.asn,'AS15169')}${filterInput('port-filter','Either port',state.port,'443')}${filterInput('flags-filter','TCP flags (all)',state.flags,'SYN,ACK')}<label class="filter-field"><span>Sort by</span><select id="flow-sort" aria-label="Flow sort">${options(['received','bytes','packets'],state.sort,'')}</select></label><button class="btn" data-action="apply-filters">Apply filters</button></div><div class="saved-views">${filterInput('saved-name','View name',state.savedName,'e.g. HTTPS egress')}<button class="btn" data-action="save-view">Save view</button><select id="saved-view" aria-label="Saved views"><option value="">Load saved view…</option>${savedViews().map((v,i)=>`<option value="${i}">${escapeHtml(v.name)}</option>`).join('')}</select><button class="btn" data-action="share-view">Copy view link</button><button class="btn" data-action="fresh-flows">Refresh window</button></div>${flowContext()}${flowTable(result.flows,true)}${paging(result.total)}</section>`;}
function endpointsView(){const data=state.endpointList||{endpoints:[],total:0};return `${investigationError()}<section class="panel"><div class="panel-head"><div><h2>Endpoints</h2><p>Sent and received bytes across the selected retained window.</p></div></div><div class="toolbar">${filterInput('endpoint-address','Inspect IP address',state.endpoint,'10.0.0.7')}<button class="btn primary" data-action="open-endpoint">Inspect endpoint</button></div><div class="table-wrap"><table><thead><tr><th>ENDPOINT</th><th>SENT</th><th>RECEIVED</th><th>DIRECTIONS</th><th>FIRST / LAST SEEN</th></tr></thead><tbody>${data.endpoints.map(r=>`<tr class="clickable" tabindex="0" role="button" data-endpoint="${escapeHtml(r.ip)}" aria-label="Inspect endpoint ${escapeHtml(r.ip)}"><td>${endpointCell(r.ip,'—')}</td><td class="mono">${bytes(r.sent)}</td><td class="mono">${bytes(r.receivedBytes)}</td><td>${fmt(r.directions)}</td><td>${timeLabel(r.firstSeen*1000)} / ${timeLabel(r.lastSeen*1000)}</td></tr>`).join('')}</tbody></table></div>${paging(data.total)}</section>`;}
function rankedList(title, rows, kind, {controls='', emptyMessage='No retained observations.'}={}) {
 const items = rows.slice(0,10).map(row => {
  const holder = (row.holder || '').split(' / ').filter(Boolean).join(' / ');
  const secondary = holder ? `<small>${escapeHtml(row.name)}</small>` : '';
  return `<button class="ranked-item" data-${kind}="${escapeHtml(row.name)}">
   <span>${escapeHtml(holder || row.name)}${secondary}</span>
   <strong>${bytes(row.bytes)}</strong>
   <i style="width:${pct(row.bytes,rows[0].bytes)}%"></i>
  </button>`;
 }).join('');
 return `<section class="panel">
  <div class="panel-head">
   <div><h2>${escapeHtml(title)}</h2><p>Ranked by observed bytes in the selected window.</p></div>
   ${controls}
  </div>
  <div class="ranked-list">${items || `<p class="muted">${escapeHtml(emptyMessage)}</p>`}</div>
 </section>`;
}
function miniTimeline(rows,key='bytes'){const max=Math.max(1,...rows.map(r=>r[key]||0));return `<div class="history-bars" role="img" aria-label="Traffic volume timeline">${rows.map(r=>`<span title="${escapeHtml(new Date((r.time||0)*(r.time<1e12?1000:1)).toLocaleString())}: ${r.observed===false?'No recorded summary':bytes(r[key])}" style="height:${Math.max(1,(r[key]||0)/max*100)}%"></span>`).join('')}</div>`;}
function endpointView(){const d=state.endpointResult;if(!d)return investigationError()||empty('Loading endpoint','Retrieving retained observations…');const e=d.endpoint||{};return `${investigationError()}<div class="endpoint-heading"><div><h2 class="mono">${escapeHtml(d.ip)}</h2>${endpointMeta(d.ip)}</div><button class="btn primary" data-endpoint-flows="${escapeHtml(d.ip)}">View all endpoint flows</button></div><div class="metrics">${metric('Sent',bytes(e.sent).split(' ')[0],bytes(e.sent).split(' ')[1],'arrowUp','Source endpoint counters',0)}${metric('Received',bytes(e.receivedBytes).split(' ')[0],bytes(e.receivedBytes).split(' ')[1],'arrowDown','Destination endpoint counters',1)}${metric('Flow directions',fmt(d.totals.flows),'','flows','Within the selected window',2,d.series.map(p=>p.flows))}<article class="metric"><div class="metric-label">Observed in retained window</div><p>${e.firstSeen?new Date(e.firstSeen*1000).toLocaleString():'No observations'}</p><p>${e.lastSeen?new Date(e.lastSeen*1000).toLocaleString():''}</p></article></div><section class="panel"><div class="panel-head"><h2>Endpoint traffic over time</h2></div>${miniTimeline(d.series.map(r=>({time:r.time,bytes:(r.ingress+r.egress+r.internal)*(d.minutes*60/48)/8})))}</section><div class="detail-grid investigation-grid">${rankedList('Peer endpoints',d.peers,'endpoint')}${rankedList('Services (port inferred)',d.applications,'application')}</div><section class="panel"><div class="panel-head"><h2>Endpoint intelligence</h2></div><div class="info-list">${endpointDetails('Selected',d.ip)}</div></section><section class="panel investigation-grid"><div class="panel-head"><h2>Recent endpoint flows</h2></div>${flowTable(d.flows,false)}</section>`;}
function conversationView(){const d=state.conversation;if(!d)return investigationError()||empty('Conversation unavailable','This record may have expired from raw retention.');const rows=d.records,total=rows.reduce((s,r)=>s+r.bytes,0);return `${investigationError()}<div class="notice">${d.paired?(rows.length>1?'Paired directions from one bidirectional export.':'Only one direction of this bidirectional export remains retained.'):'One unidirectional export record.'} Periodic exports remain separate observations.</div><div class="detail-grid">${rows.map(r=>`<section class="panel"><div class="panel-head"><h2>${escapeHtml(r.biflowLeg||'Observed')} direction</h2><button class="panel-link" data-record-details="${r.id}">All fields</button></div><div class="info-list"><div class="flow-route"><button class="panel-link" data-endpoint="${escapeHtml(r.src)}">${escapeHtml(r.src)}<small>PORT ${r.srcPort}</small></button>${icon('arrow')}<button class="panel-link" data-endpoint="${escapeHtml(r.dst)}">${escapeHtml(r.dst)}<small>PORT ${r.dstPort}</small></button></div>${infoRow('Bytes',bytes(r.bytes))}${infoRow('Packets',fmt(r.packets))}${infoRow('Share of exported conversation',pct(r.bytes,total)+'%')}${infoRow('TCP flags',flagLabel(r.flags))}${infoRow('Protocol / service',r.protocol+' / '+r.application)}${infoRow('Exported duration',r.duration==null?'Not exported':r.duration+'s'+(r.durationScope?' · '+r.durationScope:''))}${infoRow('Received',new Date(r.received*1000).toLocaleString())}</div></section>`).join('')}</div>`;}
// Lay out each local day by clock hour, with both fall-back hours in the same cell.
function historyCalendar(buckets){
 const days=new Map();
 const dayLabel=new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric'});
 const hourLabel=new Intl.DateTimeFormat('en-US',{dateStyle:'medium',timeStyle:'long'});
 const peak=Math.max(1,...buckets.map(r=>r.bytes));
 const previous=document.querySelector('.history-hour:checked');
 const selected=buckets.find(r=>String(r.time)===previous?.value&&!previous.hasAttribute('data-latest'))||buckets.at(-1);
 let reading='',longestTime='';
 for(const r of buckets){
  const date=new Date(r.time*1000),day=dayLabel.format(date);
  if(!days.has(day))days.set(day,Array(24).fill(''));
  const hours=days.get(day),hour=date.getHours();
  const summary=r.observed===false?'No recorded summary':r.bytes.toLocaleString('en-US')+' bytes';
  const stamp=hourLabel.format(date);
  if(stamp.length>longestTime.length)longestTime=stamp;
  const title=escapeHtml(stamp+' · '+summary);
  if(r===selected)reading=title;
  const fill=r.observed===false?'class="history-hour missing"':`class="history-hour" style="--intensity:${Math.sqrt(r.bytes/peak)*100}%"`;
  hours[hour]+=`<input type="radio" name="history-hour" id="history-${r.time}" value="${r.time}" ${fill} aria-label="${title}" title="${title}"${r===selected?' checked':''}${r===buckets.at(-1)?' data-latest':''}>`;
 }
 const labels=[0,6,12,18].map(hour=>`<span style="grid-column:span 6">${String(hour).padStart(2,'0')}</span>`).join('');
 const rows=[...days].map(([date,hours])=>`<div class="history-row"><span>${date}</span>${hours.map(cell=>`<div>${cell}</div>`).join('')}</div>`).join('');
 return `<div class="history-calendar">
  <div class="history-key"><span>Low</span><i></i><span>High</span><i class="missing"></i><span>No summary</span></div>
  <div class="history-row history-clock" aria-hidden="true"><span>Hour</span>${labels}</div>
  <div role="radiogroup" aria-label="Hourly traffic by local date and time">${rows}</div>
  <div class="history-readout">
   <span aria-hidden="true">${escapeHtml(longestTime)} · ${peak.toLocaleString('en-US')} bytes</span>
   <span aria-hidden="true">${escapeHtml(longestTime)} · No recorded summary</span>
   <output id="history-reading">${reading}</output>
  </div>
 </div>`;
}
function attachHistoryEvents(){
 function readHour(event){
  if(!event.target.matches('.history-hour'))return;
  const cell=event.type==='pointerout'?document.querySelector('.history-hour:checked'):event.target;
  if(cell)document.getElementById('history-reading').textContent=cell.title;
 }
 document.addEventListener('input',readHour);
 document.addEventListener('pointerover',readHour);
 document.addEventListener('pointerout',readHour);
}
function historyView(){
 const h=state.history;
 if(state.viewError)return investigationError();
 if(!h)return empty('Loading history','Reading hourly summary counters…');
 const total=h.buckets.reduce((sum,row)=>sum+row.bytes,0);
 const observed=h.buckets.filter(row=>row.observed!==false).length;
 const offset=h.offsetDays||0;
 const stamp=b=>new Date(b.time*1000).toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric'});
 const controls=h.hasEarlier||offset?`<div class="history-key">
  <button id="history-older" class="btn" data-history-offset="${offset+30}" ${h.hasEarlier?'':'disabled'}>Older</button>
  <button id="history-newer" class="btn" data-history-offset="${Math.max(0,offset-30)}" ${offset?'':'disabled'}>Newer</button>
  <button id="history-latest" class="btn" data-history-offset="0" ${offset?'':'disabled'}>Latest</button>
  <span>${stamp(h.buckets[0])} – ${stamp(h.buckets.at(-1))}</span>
 </div>`:'';
 return `<section class="panel history-panel">
  <div class="panel-head"><div><h2>Traffic history</h2><p>Select an hour or use the arrow keys to see its total in local time.</p></div>
   <strong title="${total.toLocaleString('en-US')} bytes">${bytes(total)}</strong>
  </div>
  ${controls?`<div class="history-calendar">${controls}</div>`:''}
  ${historyCalendar(h.buckets)}
  <div class="table-foot"><span>${observed} of ${h.buckets.length} hours recorded</span><span>${state.demo?'Simulated history':'Hourly totals'}</span></div>
 </section><div class="notice">Export history saves the hours shown. Individual flow details are available only while the raw records are retained.</div>`;
}
function alertsPanel(){const alerts=state.data.exporter.alerts||[];return alerts.length?`<div class="alert-stack">${alerts.map(a=>`<div class="notice warning" role="alert">${icon('bell')}<strong>${escapeHtml(a.id)}</strong> ${escapeHtml(a.message)}</div>`).join('')}</div>`:'';}
function comparisonPanel(){const p=state.data.previous;const controls=`<div class="investigation-controls"><label><input id="compare-period" type="checkbox" ${state.compare?'checked':''}> Compare previous period</label><span>Drag on the chart to select a range.</span><button class="panel-link" data-action="select-interval">Choose interval</button>${headingActions()}</div>`;if(!p)return controls;const current=state.data.totals.bytes,previous=p.totals.bytes,delta=previous?(current/previous-1)*100:null;return `${controls}<div class="notice"><strong>${bytes(current)}</strong> this period · <strong>${bytes(previous)}</strong> previous period · ${delta==null?'No previous baseline':`${delta>=0?'+':''}${delta.toFixed(1)}%`} ${state.demo?'(simulated comparison)':''}</div>`;}
function asnPanel() {
 const networks = state.data.destinationAsns || [];
 const rows = state.ignoreUnknownLocal
  ? networks.filter(network => network.name !== 'Unknown / local')
  : networks;
 const controls = `<label class="asn-filter-toggle">
  <input type="checkbox" id="ignore-unknown-local" ${state.ignoreUnknownLocal ? 'checked' : ''}>
  Ignore unknown/local
 </label>`;
 const emptyMessage = networks.length ? 'All destination traffic is unknown or local.' : 'No retained observations.';
 return rankedList('Traffic by destination BGP AS', rows, 'origin', {controls, emptyMessage});
}
function enhancedDiagnostics(){const e=state.data.exporter,recent=e.recent||{};return `${alertsPanel()}<div class="notice">Sequence accounting: <strong>${escapeHtml(e.sequenceMode||'standard')}</strong> · Recent counters cover the last five minutes. Sequence gaps are estimates, not confirmed losses.</div>${diagnosticsView()}<div class="status-grid">${[['Recent missing records',recent.sequence_missing_records||0],['Recent unknown template sets',recent.unknown_template_sets||0],['Storage write errors',e.stats.storage_errors||0],['Queue drops',e.stats.queue_dropped_datagrams||0],['Startup / uncached template sets',e.stats.unknown_template_startup||0],['Sequence resynchronizations',e.stats.sequence_resynchronizations||0]].map(([name,value])=>`<section class="diagnostic-stat"><span>${name}</span><strong class="mono">${fmt(value)}</strong><small>${name.startsWith('Recent')?'Last five minutes':'Since collector startup'}</small></section>`).join('')}</div><div class="notice">Alerts appear here and are recorded as opened/resolved events in the local alert log. Health endpoint: <code>/api/health</code>. Kernel-level UDP drops are not measured.</div>`;}
async function exportAllFlows(){
 try{
  if(state.view==='conversation'){
   downloadFlowRows(state.viewError?[]:state.conversation?.records||[]);
   return;
  }
  if(state.view==='history'){
   const buckets=state.history?.buckets;
   if(state.viewError||!buckets?.length){showToast('No history to export.');return;}
   const rows=buckets.map(b=>({...b,time:new Date(b.time*1000).toISOString(),observed:b.observed!==false}));
   downloadCSV(['time','observed','bytes','packets','flows'],rows,state.demo?'demo-history':'history');
   showToast(`Exported ${rows.length} hourly summaries.`);
   return;
  }
  if(state.demo){downloadDemoCSV();return;}
  // Export all matches, independent of the visible page.
  const {limit,offset,...params}=state.view==='flows'?flowParams():{...resultWindow(),...(state.view==='endpoint'?{endpoint:state.endpoint}:{})};
  const result=await api('flows',{...params,limit:1,offset:0});
  if(!result.total){showToast('No matching flow records to export.');return;}
  const a=document.createElement('a');
  a.href='/api/flows.csv?'+paramsString({...params,start:result.start,end:result.end,maxId:result.maxId});
  a.download='simpleflow-flows.csv';
  a.click();
  showToast(`Downloading all ${result.total.toLocaleString()} matching records.`);
 }catch(e){showToast(e.message);}
}
function openEndpoint(ip){
 if(!ip){showToast('Enter an IP address.');return;}
 state.endpoint=ip;
 navigate('endpoint');
}
function showFlow(id){state.conversationId=id;state.conversation=null;navigate('conversation');}
function showIntervalDialog(){const end=state.end||Date.now()/1000,start=state.start||end-state.minutes*60;const local=seconds=>{const d=new Date(seconds*1000);return new Date(d-d.getTimezoneOffset()*60000).toISOString().slice(0,16);};openOverlay(`<div class="modal-backdrop"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="interval-title"><div class="drawer-head"><h2 id="interval-title">Inspect a time interval</h2><button class="icon-btn" data-action="close" aria-label="Close interval">${icon('close')}</button></div><div class="modal-body"><label class="filter-field">Start (local time)<input type="datetime-local" id="interval-start" value="${local(start)}"></label><label class="filter-field">End (local time)<input type="datetime-local" id="interval-end" value="${local(end)}"></label><button class="btn primary" data-action="apply-interval">Inspect flows</button></div></section></div>`);}
function attachInvestigationEvents(){
 attachHistoryEvents();
 document.addEventListener('click',async e=>{
  const t=e.target.closest('button,[data-endpoint],[data-record-details],[data-endpoint-flows]');if(!t)return;
  if(t.dataset.historyOffset!==undefined&&state.view==='history'){
   state.historyOffset=Number(t.dataset.historyOffset);
   state.history=null;
   await refreshInvestigation();
   return;
  }
  if(t.dataset.endpoint){openEndpoint(t.dataset.endpoint);return;}
  if(t.dataset.endpointFlows){exploreFlows({flowEndpoint:t.dataset.endpointFlows});return;}
  if(t.dataset.recordDetails){inspectFlow(t.dataset.recordDetails);return;}
  if(t.dataset.origin){exploreFlows({destinationOrigin:t.dataset.origin});return;}
  switch(t.dataset.action){
   case 'clear-context':state.flowEndpoint=state.destinationOrigin='';resetInvestigation();await refreshInvestigation();break;
   case 'apply-filters':resetInvestigation();await refreshInvestigation();break;
   case 'fresh-flows':resetInvestigation();await loadData();break;
   case 'open-endpoint':openEndpoint(document.getElementById('endpoint-address').value.trim());break;
   case 'save-view':{const name=document.getElementById('saved-name').value.trim();if(!name){showToast('Enter a name for this view.');return;}const values=Object.fromEntries(investigationKeys.map(k=>[k,state[k]]));try{localStorage.setItem('simpleflow-views',JSON.stringify([...savedViews().filter(v=>v.name!==name),{name,values}].slice(-20)));showToast('View saved in this browser.');render();}catch{showToast('Browser storage unavailable.');}break;}
   case 'share-view':updateRoute();try{await navigator.clipboard.writeText(location.href);showToast('View link copied.');}catch{showToast('Copy the URL from your address bar.');}break;
   case 'clear-range':state.start=state.end=null;resetInvestigation();await loadData();break;
   case 'select-interval':showIntervalDialog();break;
   case 'apply-interval':{const start=new Date(document.getElementById('interval-start').value).getTime()/1000,end=new Date(document.getElementById('interval-end').value).getTime()/1000;if(!Number.isFinite(start)||!Number.isFinite(end)||start<0||end>Date.now()/1000+60||start>=end||end-start>31*86400){showToast('Choose a past interval of at most 31 days.');return;}closeOverlay();clearFilters();state.start=start;state.end=end;resetInvestigation();navigate('flows');break;}
  }
 });
 document.addEventListener('input',e=>{const id=e.target.id;if(['cidr-filter','asn-filter','port-filter','flags-filter'].includes(id))state[id.split('-')[0]]=e.target.value;if(id==='saved-name')state.savedName=e.target.value;});
 document.addEventListener('change', async e => {
  if (e.target.id === 'ignore-unknown-local') {
   state.ignoreUnknownLocal = e.target.checked;
   render();
  }
  if (e.target.id === 'compare-period') {
   state.compare = e.target.checked;
   await loadData();
  }
  if (e.target.id === 'flow-sort') {
   state.sort = e.target.value;
   resetInvestigation();
   await refreshInvestigation();
  }
  if (e.target.id === 'saved-view' && e.target.value !== '') {
   const view=savedViews()[Number(e.target.value)];
   if(!view){showToast('This saved view is no longer available.');return;}
   restoreInvestigation(view.values);
   resetInvestigation();
   await loadData();
  }
 });
 document.addEventListener('pointerdown',e=>{
  if(e.button!==0||e.isPrimary===false)return;
  const chart=e.target.closest('#traffic-chart');
  if(!chart)return;
  const point=chartPoint(chart,e.clientX);
  if(!point)return;
  chart.setPointerCapture?.(e.pointerId);
  brushStart={chart,pointerId:e.pointerId,x:e.clientX,index:point.index,data:state.data};
 });
 function cancelBrush(e){
  if(brushStart?.pointerId===e.pointerId)brushStart=null;
 }
 document.addEventListener('pointercancel',cancelBrush);
 document.addEventListener('lostpointercapture',cancelBrush);
 window.addEventListener('blur',()=>{brushStart=null;});
 document.addEventListener('pointerup',e=>{
  const b=brushStart;
  if(!b||b.pointerId!==e.pointerId)return;
  brushStart=null;
  if(state.view!=='overview'||!b.chart.isConnected||state.data!==b.data||Math.abs(e.clientX-b.x)<8)return;
  const point=chartPoint(b.chart,e.clientX);
  if(!point)return;
  const lo=Math.min(b.index,point.index),hi=Math.max(b.index,point.index);
  const {series,end}=b.data;
  clearFilters();
  state.start=series[lo].time/1000;
  state.end=series[hi+1]?series[hi+1].time/1000:(end??series[hi].time/1000+chartBinSeconds(b.data));
  navigate('flows');
 });
}
