/* Investigation tools. Shares the application state with app.js. */
const investigationKeys=['search','protocol','direction','application','cidr','asn','port','flags','minutes','start','end','compare','endpoint','sort','order'];
let requestSerial=0, filterTimer, brushStart=null;
function investigationDefaults(){return {cidr:'',asn:'',port:'',flags:'',start:null,end:null,compare:false,ignoreUnknownLocal:true,endpoint:'',conversationId:null,flowResult:null,endpointResult:null,endpointList:null,history:null,viewError:null,pageSize:50,anchor:null,savedName:''};}
function windowParams(){return {minutes:state.minutes,...(state.start&&state.end?{start:state.start,end:state.end}:{})};}
function flowParams(){const p={...windowParams(),q:state.search,protocol:state.protocol,direction:state.direction,application:state.application,cidr:state.cidr,asn:state.asn,port:state.port,flags:state.flags,sort:state.sort,order:state.order<0?'desc':'asc',limit:state.pageSize,offset:state.page*state.pageSize};if(state.anchor)Object.assign(p,state.anchor);return p;}
function paramsString(params){return new URLSearchParams(Object.entries(params).filter(([,v])=>v!==''&&v!=null)).toString();}
async function api(path,params={}){const r=await fetch(`/api/${path}?${paramsString(params)}`,{cache:'no-store',signal:AbortSignal.timeout(20000)});const data=await r.json();if(!r.ok)throw new Error(data.error||'Collector request failed');return data;}
function mergeIntel(data){state.data.enrichment={...state.data.enrichment,...(data.enrichment||{})};}
function resetInvestigation(){state.page=0;state.anchor=null;state.flowResult=null;state.viewError=null;}
function savedViews(){try{return JSON.parse(localStorage.getItem('simpleflow-views')||'[]');}catch{return [];}}
function updateRoute(){const p={};for(const k of investigationKeys){const v=state[k];if(v!=null&&v!==''&&v!=='all'&&v!==false)p[k]=v;}if(state.conversationId)p.id=state.conversationId;history.replaceState(null,'',`#${state.view}?${paramsString(p)}`);}
function readRoute(){const [view,query]=location.hash.slice(1).split('?');if(['overview','flows','endpoints','endpoint','conversation','history','interfaces','exporter','diagnostics'].includes(view))state.view=view;const p=new URLSearchParams(query||'');for(const k of investigationKeys){if(!p.has(k))continue;const v=p.get(k);state[k]=['minutes','start','end','order'].includes(k)?Number(v):k==='compare'?v==='true':v;}state.conversationId=p.get('id');}
function clearFilters(){state.search=state.cidr=state.asn=state.port=state.flags='';state.protocol=state.direction=state.application='all';resetInvestigation();}
function demoMatch(r){
 if(state.start&&state.end&&(r.received<state.start||r.received>=state.end))return false;
 if(state.port&&r.srcPort!==Number(state.port)&&r.dstPort!==Number(state.port))return false;
 if(state.asn&&![r.src,r.dst].some(ip=>(endpointInfo(ip).asns||[]).some(a=>a.asn===Number(state.asn.toUpperCase().replace('AS','')))))return false;
 if(state.cidr){const parts=state.cidr.split('/'),prefix=Number(parts[1]??32);if(!/^\d+\.\d+\.\d+\.\d+$/.test(parts[0])||prefix<0||prefix>32)throw new Error('Demo CIDR filtering supports IPv4; live collection also supports IPv6.');const n=ip=>ip.split('.').reduce((a,v)=>(a*256+Number(v))>>>0,0),mask=prefix?(-1<<(32-prefix))>>>0:0;if(![r.src,r.dst].some(ip=>(n(ip)&mask)===(n(parts[0])&mask)))return false;}
 if(state.flags){const bits={FIN:1,SYN:2,RST:4,PSH:8,ACK:16,URG:32,ECE:64,CWR:128};let mask=0;for(const f of state.flags.toUpperCase().split(',')){if(!bits[f.trim()])throw new Error('Unknown TCP flag');mask|=bits[f.trim()];}if(r.protocol!=='TCP'||(r.flags&mask)!==mask)return false;}
 return true;
}
function demoEndpointList(){const map={};for(const r of state.data.flows){for(const [ip,key]of[[r.src,'sent'],[r.dst,'receivedBytes']]){const x=map[ip]??={ip,sent:0,receivedBytes:0,packets:0,directions:0,firstSeen:r.received,lastSeen:r.received};x[key]+=r.bytes;x.packets+=r.packets;x.directions++;x.firstSeen=Math.min(x.firstSeen,r.received);x.lastSeen=Math.max(x.lastSeen,r.received);}}return Object.values(map).sort((a,b)=>b.sent+b.receivedBytes-a.sent-a.receivedBytes);}
function demoEndpoint(ip){const flows=state.data.flows.filter(r=>r.src===ip||r.dst===ip),peers={},services={};for(const r of flows){for(const [map,key]of[[peers,r.src===ip?r.dst:r.src],[services,r.application]]){const v=map[key]??={name:key,bytes:0,flows:0};v.bytes+=r.bytes;v.flows++;}}const series=state.data.series.map(r=>({time:r.time,ingress:0,egress:0,internal:0,flows:0}));const width=state.minutes*60/48;for(const r of flows){const i=Math.max(0,Math.min(47,Math.floor((r.received-series[0].time/1000)/width)));series[i][r.direction.toLowerCase()]+=r.bytes*8/width;series[i].flows++;}return {...state.data,series,ip,flows:flows.slice(0,50),endpoint:demoEndpointList().find(r=>r.ip===ip)||{},peers:Object.values(peers).sort((a,b)=>b.bytes-a.bytes),applications:Object.values(services).sort((a,b)=>b.bytes-a.bytes),totals:{...state.data.totals,flows:flows.length,bytes:flows.reduce((s,r)=>s+r.bytes,0)}};}
function demoAsns(){const map={};for(const r of state.data.flows){const asns=endpointInfo(r.dst).asns||[],name=asns.map(a=>'AS'+a.asn).join(' / ')||'Unknown / local';const x=map[name]??={name,holder:asns.map(a=>a.holder).join(' / '),bytes:0,flows:0};x.bytes+=r.bytes;x.flows++;}return Object.values(map).sort((a,b)=>b.bytes-a.bytes);}
async function loadInvestigation(serial=requestSerial){
 const read=async(path,params)=>{const result=await api(path,params);if(serial!==requestSerial)throw new Error('Request superseded');return result;};
 state.viewError=null;
 if(state.demo){
  state.data.destinationAsns=demoAsns();
  if(state.compare)state.data.previous={totals:{...state.data.totals,bytes:state.data.totals.bytes*.82},series:state.data.series.map(r=>({...r,ingress:r.ingress*.82,egress:r.egress*.82,internal:r.internal*.82,flows:r.flows*.82}))};
  if(state.view==='flows'){const rows=filteredFlows().filter(demoMatch);state.flowResult={flows:rows.slice(state.page*state.pageSize,(state.page+1)*state.pageSize),total:rows.length,bytes:rows.reduce((s,r)=>s+r.bytes,0)};}
  if(state.view==='endpoints'){const all=demoEndpointList();state.endpointList={endpoints:all.slice(state.page*state.pageSize,(state.page+1)*state.pageSize),total:all.length};}
  if(state.view==='endpoint')state.endpointResult=demoEndpoint(state.endpoint);
  if(state.view==='conversation'){const r=state.data.flows.find(r=>r.id===Number(state.conversationId));state.conversation=r?{records:state.data.flows.filter(x=>x.id===r.id||(r.flowRecordId&&r.flowRecordId===x.flowRecordId)),paired:!!r.flowRecordId}:null;}
  if(state.view==='history')state.history={days:30,buckets:Array.from({length:720},(_,i)=>({time:Date.now()/1000-(719-i)*3600,bytes:6e9*(.7+.3*Math.sin(i/24)),flows:6000+i*40,observed:true}))};
  return;
 }
 if(state.view==='flows'){const result=await read('flows',flowParams());state.flowResult=result;state.anchor={start:result.start,end:result.end,maxId:result.maxId};mergeIntel(result);}
 if(state.view==='endpoints'){state.endpointList=await read('endpoints',{...windowParams(),offset:state.page*state.pageSize,limit:state.pageSize});mergeIntel(state.endpointList);}
 if(state.view==='endpoint'){state.endpointResult=await read('endpoint',{...windowParams(),ip:state.endpoint});mergeIntel(state.endpointResult);}
 if(state.view==='conversation'){state.conversation=await read('conversation',{id:state.conversationId});mergeIntel(state.conversation);}
 if(state.view==='history')state.history=await read('history',{days:30});
}
async function refreshInvestigation(){const serial=++requestSerial;try{await loadInvestigation();if(serial!==requestSerial)return;state.viewError=null;}catch(e){if(serial!==requestSerial)return;state.viewError=e.message;}updateRoute();render();}
function filterInput(id,label,value,placeholder=''){return `<label class="filter-field"><span>${label}</span><input id="${id}" value="${escapeHtml(value)}" placeholder="${placeholder}" aria-label="${label}"></label>`;}
function paging(total){const pages=Math.max(1,Math.ceil(total/state.pageSize));return `<div class="table-foot"><span>${total?state.page*state.pageSize+1:0}–${Math.min(total,(state.page+1)*state.pageSize)} of ${total.toLocaleString()} records</span><div class="page-controls"><button data-page="-1" aria-label="Previous page" ${state.page===0?'disabled':''}>${icon('chevron','rotate')}</button><span>Page ${state.page+1} / ${pages}</span><button data-page="1" aria-label="Next page" ${state.page+1>=pages?'disabled':''}>${icon('chevron')}</button></div></div>`;}
function investigationError(){return state.viewError?`<div class="notice warning" role="alert">${escapeHtml(state.viewError)}</div>`:'';}
function enhancedFlowExplorer(){const result=state.flowResult||{flows:[],total:0,bytes:0};return `${statusStrip()}${enrichmentNotice()}${investigationError()}<section class="panel"><div class="panel-head"><div><h2>All retained flows <span class="flow-count">/ ${result.total.toLocaleString()}</span></h2><p>${bytes(result.bytes)} matching · current cached DNS and BGP metadata</p></div><button class="panel-link" data-action="clear-filters">Reset filters</button></div><div class="toolbar"><label class="search-box">${icon('search')}<input id="flow-search" aria-label="Search flows" placeholder="IP, hostname, ASN, organization…" value="${escapeHtml(state.search)}"></label><select id="protocol-filter" aria-label="Protocol filter">${options(['all',...new Set(['TCP','UDP','ICMP','ICMPv6','GRE','ESP',...state.data.protocols.map(r=>r.name)])],state.protocol,'All protocols')}</select><select id="direction-filter" aria-label="Direction filter">${options(['all','Ingress','Egress','Internal','Transit'],state.direction,'All directions')}</select><select id="application-filter" aria-label="Application filter">${options(['all',...new Set(['HTTPS','HTTP','DNS','QUIC','SSH','NTP','SMB','RDP','Other',...state.data.applications.map(r=>r.name)])],state.application,'All services')}</select></div><div class="advanced-filters">${filterInput('cidr-filter','Endpoint CIDR',state.cidr,'10.0.0.0/8')}${filterInput('asn-filter','Origin ASN',state.asn,'AS15169')}${filterInput('port-filter','Either port',state.port,'443')}${filterInput('flags-filter','TCP flags (all)',state.flags,'SYN,ACK')}<label class="filter-field"><span>Sort by</span><select id="flow-sort" aria-label="Flow sort">${options(['received','bytes','packets'],state.sort,'')}</select></label><button class="btn" data-action="apply-filters">Apply filters</button></div><div class="saved-views">${filterInput('saved-name','View name',state.savedName,'e.g. HTTPS egress')}<button class="btn" data-action="save-view">Save view</button><select id="saved-view" aria-label="Saved views"><option value="">Load saved view…</option>${savedViews().map((v,i)=>`<option value="${i}">${escapeHtml(v.name)}</option>`).join('')}</select><button class="btn" data-action="share-view">Copy view link</button><button class="btn" data-action="fresh-flows">Refresh window</button></div>${state.start?`<div class="notice">Selected interval: ${new Date(state.start*1000).toLocaleString()} – ${new Date(state.end*1000).toLocaleString()} <button class="panel-link" data-action="clear-range">Clear interval</button></div>`:''}${flowTable(result.flows,true)}${paging(result.total)}</section>`;}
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
function endpointView(){const d=state.endpointResult;if(!d)return investigationError()||empty('Loading endpoint','Retrieving retained observations…');const e=d.endpoint||{};return `${investigationError()}<div class="endpoint-heading"><div><h2 class="mono">${escapeHtml(d.ip)}</h2>${endpointMeta(d.ip)}</div><button class="btn primary" data-endpoint-flows="${escapeHtml(d.ip)}">View all endpoint flows</button></div><div class="metrics">${metric('Sent',bytes(e.sent).split(' ')[0],bytes(e.sent).split(' ')[1],'arrowUp','Source endpoint counters',0)}${metric('Received',bytes(e.receivedBytes).split(' ')[0],bytes(e.receivedBytes).split(' ')[1],'arrowDown','Destination endpoint counters',1)}${metric('Flow directions',fmt(d.totals.flows),'','flows','Within the selected window',2)}<article class="metric"><div class="metric-label">Observed in retained window</div><p>${e.firstSeen?new Date(e.firstSeen*1000).toLocaleString():'No observations'}</p><p>${e.lastSeen?new Date(e.lastSeen*1000).toLocaleString():''}</p></article></div><section class="panel"><div class="panel-head"><h2>Endpoint traffic over time</h2></div>${miniTimeline(d.series.map(r=>({time:r.time,bytes:(r.ingress+r.egress+r.internal)*(d.minutes*60/48)/8})))}</section><div class="detail-grid investigation-grid">${rankedList('Peer endpoints',d.peers,'endpoint')}${rankedList('Services (port inferred)',d.applications,'application')}</div><section class="panel"><div class="panel-head"><h2>Endpoint intelligence</h2></div><div class="info-list">${endpointDetails('Selected',d.ip)}</div></section><section class="panel investigation-grid"><div class="panel-head"><h2>Recent endpoint flows</h2></div>${flowTable(d.flows,false)}</section>`;}
function conversationView(){const d=state.conversation;if(!d)return investigationError()||empty('Conversation unavailable','This record may have expired from raw retention.');const rows=d.records,total=rows.reduce((s,r)=>s+r.bytes,0);return `${investigationError()}<div class="notice">${d.paired?(rows.length>1?'Paired directions from one bidirectional export.':'Only one direction of this bidirectional export remains retained.'):'One unidirectional export record.'} Periodic exports remain separate observations.</div><div class="detail-grid">${rows.map(r=>`<section class="panel"><div class="panel-head"><h2>${escapeHtml(r.biflowLeg||'Observed')} direction</h2><button class="panel-link" data-record-details="${r.id}">All fields</button></div><div class="info-list"><div class="flow-route"><button class="panel-link" data-endpoint="${escapeHtml(r.src)}">${escapeHtml(r.src)}<small>PORT ${r.srcPort}</small></button>${icon('arrow')}<button class="panel-link" data-endpoint="${escapeHtml(r.dst)}">${escapeHtml(r.dst)}<small>PORT ${r.dstPort}</small></button></div>${infoRow('Bytes',bytes(r.bytes))}${infoRow('Packets',fmt(r.packets))}${infoRow('Share of exported conversation',pct(r.bytes,total)+'%')}${infoRow('TCP flags',flagLabel(r.flags))}${infoRow('Protocol / service',r.protocol+' / '+r.application)}${infoRow('Exported duration',r.duration==null?'Not exported':r.duration+'s'+(r.durationScope?' · '+r.durationScope:''))}${infoRow('Received',new Date(r.received*1000).toLocaleString())}</div></section>`).join('')}</div>`;}
function historyView(){const h=state.history;if(!h)return investigationError()||empty('Loading history','Reading hourly summary counters…');return `<section class="panel"><div class="panel-head"><div><h2>30-day traffic history</h2><p>Hourly totals from five-minute summaries. Summary history survives raw-flow expiry.</p></div></div>${miniTimeline(h.buckets)}<div class="table-foot"><span>${h.buckets.filter(r=>r.observed!==false).length} observed hourly buckets · ${bytes(h.buckets.reduce((s,r)=>s+r.bytes,0))}</span><span>${state.demo?'Simulated history':'Recorded since summary storage was enabled'}</span></div></section><div class="notice">Endpoint investigation and CSV require retained raw flows. Summary history cannot reconstruct expired individual records.</div>`;}
function alertsPanel(){const alerts=state.data.exporter.alerts||[];return alerts.length?`<div class="alert-stack">${alerts.map(a=>`<div class="notice warning" role="alert">${icon('bell')}<strong>${escapeHtml(a.id)}</strong> ${escapeHtml(a.message)}</div>`).join('')}</div>`:'';}
function comparisonPanel(){const p=state.data.previous;const controls=`<div class="investigation-controls"><label><input id="compare-period" type="checkbox" ${state.compare?'checked':''}> Compare previous period</label><span>Drag on the traffic chart to inspect an interval.</span><button class="panel-link" data-action="select-interval">Choose interval</button></div>`;if(!p)return controls;const current=state.data.totals.bytes,previous=p.totals.bytes,delta=previous?(current/previous-1)*100:null;return `${controls}<div class="notice"><strong>${bytes(current)}</strong> this period · <strong>${bytes(previous)}</strong> previous period · ${delta==null?'No previous baseline':`${delta>=0?'+':''}${delta.toFixed(1)}%`} ${state.demo?'(simulated comparison)':''}</div>`;}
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
async function exportAllFlows(){if(state.demo){downloadDemoCSV();return;}try{const params=state.view==='flows'?flowParams():{...windowParams(),...(state.view==='endpoint'?{endpoint:state.endpoint}:{})};const result=await api('flows',{...params,limit:1});if(!result.total){showToast('No matching flow records to export.');return;}const a=document.createElement('a');a.href='/api/flows.csv?'+paramsString({...params,start:result.start,end:result.end,maxId:result.maxId});a.download='simpleflow-flows.csv';a.click();showToast(`Downloading all ${result.total.toLocaleString()} matching records.`);}catch(e){showToast(e.message);}}
async function openEndpoint(ip){state.endpoint=ip;state.endpointResult=null;navigate('endpoint');}
function showFlow(id){state.conversationId=id;state.conversation=null;navigate('conversation');}
function showIntervalDialog(){const end=state.end||Date.now()/1000,start=state.start||end-state.minutes*60;const local=seconds=>{const d=new Date(seconds*1000);return new Date(d-d.getTimezoneOffset()*60000).toISOString().slice(0,16);};openOverlay(`<div class="modal-backdrop"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="interval-title"><div class="drawer-head"><h2 id="interval-title">Inspect a time interval</h2><button class="icon-btn" data-action="close" aria-label="Close interval">${icon('close')}</button></div><div class="modal-body"><label class="filter-field">Start (local time)<input type="datetime-local" id="interval-start" value="${local(start)}"></label><label class="filter-field">End (local time)<input type="datetime-local" id="interval-end" value="${local(end)}"></label><button class="btn primary" data-action="apply-interval">Inspect flows</button></div></section></div>`);}
function attachInvestigationEvents(){
 document.addEventListener('click',async e=>{
  const t=e.target.closest('button,[data-endpoint],[data-record-details],[data-endpoint-flows]');if(!t)return;
  if(t.dataset.endpoint){openEndpoint(t.dataset.endpoint);return;}
  if(t.dataset.endpointFlows){clearFilters();state.search=t.dataset.endpointFlows;navigate('flows');return;}
  if(t.dataset.recordDetails){const r=state.conversation?.records.find(r=>r.id===Number(t.dataset.recordDetails));if(r&&!state.data.flows.some(x=>x.id===r.id))state.data.flows.push(r);inspectFlow(t.dataset.recordDetails);return;}
  if(t.dataset.origin){if(!t.dataset.origin.startsWith('AS')){showToast('These destinations have no cached public origin ASN.');return;}clearFilters();state.asn=t.dataset.origin.split(' ')[0];navigate('flows');return;}
  switch(t.dataset.action){
   case 'apply-filters':resetInvestigation();await refreshInvestigation();break;
   case 'fresh-flows':resetInvestigation();await loadData();break;
   case 'open-endpoint':openEndpoint(document.getElementById('endpoint-address').value.trim());break;
   case 'save-view':{const name=document.getElementById('saved-name').value.trim();if(!name){showToast('Enter a name for this view.');return;}const values=Object.fromEntries(investigationKeys.map(k=>[k,state[k]]));try{localStorage.setItem('simpleflow-views',JSON.stringify([...savedViews().filter(v=>v.name!==name),{name,values}].slice(-20)));showToast('View saved in this browser.');render();}catch{showToast('Browser storage unavailable.');}break;}
   case 'share-view':updateRoute();try{await navigator.clipboard.writeText(location.href);showToast('View link copied.');}catch{showToast('Copy the URL from your address bar.');}break;
   case 'clear-range':state.start=state.end=null;resetInvestigation();await loadData();break;
   case 'select-interval':showIntervalDialog();break;
   case 'apply-interval':{const start=new Date(document.getElementById('interval-start').value).getTime()/1000,end=new Date(document.getElementById('interval-end').value).getTime()/1000;if(!Number.isFinite(start)||!Number.isFinite(end)||start>=end||end-start>31*86400){showToast('Choose a valid interval of at most 31 days.');return;}closeOverlay();clearFilters();state.start=start;state.end=end;resetInvestigation();navigate('flows');break;}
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
   Object.assign(state, savedViews()[Number(e.target.value)].values);
   resetInvestigation();
   await loadData();
  }
 });
 document.addEventListener('pointerdown',e=>{const chart=e.target.closest('#traffic-chart');if(!chart)return;const box=chart.getBoundingClientRect();brushStart={x:e.clientX,left:box.left,width:box.width,geometry:chartGeometry()};chart.setPointerCapture?.(e.pointerId);});
 document.addEventListener('pointerup',e=>{if(!brushStart)return;const b=brushStart;brushStart=null;if(Math.abs(e.clientX-b.x)<8)return;const index=x=>Math.max(0,Math.min(47,Math.floor(((x-b.left)/b.width*b.geometry.width-b.geometry.left)/(b.geometry.width-b.geometry.left-b.geometry.right)*48)));const lo=Math.min(index(b.x),index(e.clientX)),hi=Math.max(index(b.x),index(e.clientX));const series=state.data.series;if(!series[lo])return;const width=state.data.minutes*60/48;clearFilters();state.start=series[lo].time/1000;state.end=series[hi].time/1000+width;resetInvestigation();navigate('flows');});
}
