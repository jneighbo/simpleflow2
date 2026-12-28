'use strict';

// Paths retain all three keys. A filtered diagram can then show actual
// relationships on both sides of a service shared by multiple devices.
const sankeyColumns={device:'Devices',service:'Services',network:'Internet networks'};
const sankeyOther={device:'Other devices',service:'Other services',network:'Other networks'};
const sankeyModes={all:'Both directions',Ingress:'Downloads',Egress:'Uploads'};

function demoSankey(data,direction,start,end){
 const deviceNames={},networkNames={},rows=[];
 for(const flow of data.flows){
  if(flow.bytes<=0||!['Ingress','Egress'].includes(flow.direction))continue;
  if(direction!=='all'&&direction!==flow.direction)continue;
  if(start!=null&&end!=null&&(flow.received<start||flow.received>=end))continue;
  const incoming=flow.direction==='Ingress';
  const device=incoming?flow.dst:flow.src,peer=incoming?flow.src:flow.dst;
  const origins=[...(data.enrichment[peer]?.asns||[])].sort((a,b)=>a.asn-b.asn);
  const network=origins.map(a=>'AS'+a.asn).join(' / ')||peer;
  const holder=[...new Set(origins.map(a=>a.holder).filter(Boolean))].join(' / ');
  if(holder)networkNames[network]=holder;
  if(data.enrichment[device]?.hostname)deviceNames[device]=data.enrichment[device].hostname;
  rows.push({device,service:flow.application,network,bytes:flow.bytes});
 }
 const keys=Object.keys(sankeyColumns);
 const top=keys.map(key=>new Set(sankeyGroups(rows,key).slice(0,5).map(group=>group.value)));
 const grouped=new Map();
 for(const row of rows){
  const [device,service,network]=keys.map((key,i)=>top[i].has(row[key])?row[key]:null);
  const id=JSON.stringify([device,service,network]);
  if(!grouped.has(id))grouped.set(id,{device,service,network,bytes:0});
  grouped.get(id).bytes+=row.bytes;
 }
 return {paths:[...grouped.values()].sort((a,b)=>b.bytes-a.bytes),deviceNames,networkNames};
}

function sankeyGroups(paths,key){
 const totals=new Map();
 for(const path of paths)totals.set(path[key],(totals.get(path[key])||0)+path.bytes);
 return [...totals].map(([value,bytes])=>({key,value,bytes})).sort((a,b)=>
  (a.value===null)-(b.value===null)||b.bytes-a.bytes||String(a.value).localeCompare(String(b.value)));
}

function sankeyLayout(paths,direction,allPaths=paths){
 const total=paths.reduce((sum,path)=>sum+path.bytes,0);
 const keys=Object.keys(sankeyColumns);
 if(direction==='Ingress')keys.reverse();
 const columns=keys.map(key=>sankeyGroups(paths,key));
 // All columns use the same byte scale. Empty space separates the labels,
 // so even a tiny group gets a readable label without inflating its band.
 const flowHeight=168,height=flowHeight+44*Math.max(...columns.map(c=>c.length));
 if(!total)return {total,columns,height,links:[[],[]]};
 // A service keeps its color when selecting a single device or network.
 const services=paths===allPaths?columns[1]:sankeyGroups(allPaths,'service');
 const colors=new Map(services.map((s,i)=>[s.value,s.value===null?'var(--muted)':`var(--sankey-${i+1})`]));
 for(const column of columns){
  const gap=(height-flowHeight)/column.length;
  let y=gap/2;
  for(const node of column){
   node.y=y;
   node.height=flowHeight*node.bytes/total;
   node.color=node.key==='service'?colors.get(node.value):'var(--volume-bar)';
   y+=node.height+gap;
  }
 }
 const links=[0,1].map(i=>{
  const left=columns[i],right=columns[i+1],edges=[];
  const nextY=right.map(node=>node.y);
  for(const from of left){
   let y=from.y;
   right.forEach((to,j)=>{
    const volume=paths.reduce((v,p)=>p[from.key]===from.value&&p[to.key]===to.value?v+p.bytes:v,0);
    if(!volume)return;
    const thickness=flowHeight*volume/total;
    edges.push({from,to,bytes:volume,y1:y,y2:nextY[j],thickness,color:i===0?to.color:from.color});
    y+=thickness;
    nextY[j]+=thickness;
   });
  }
  return edges;
 });
 return {total,columns,height,links};
}

function sankeyLabel(data,key,value){
 if(value===null)return sankeyOther[key];
 const name=key==='device'?data.deviceNames[value]:key==='network'?data.networkNames[value]:null;
 return name||value;
}

function sankeyDiagram(data,layout,focus){
 const {total,height,columns,links}=layout;
 const label=node=>sankeyLabel(data,node.key,node.value);
 const title=node=>{
  const name=label(node);
  return node.value&&node.value!==name?`${name} (${node.value})`:name;
 };
 const percent=y=>100*y/height+'%';
 function column(nodes){
  const buttons=nodes.map(node=>{
   const selected=focus?.key===node.key&&focus.value===node.value;
   const id=encodeURIComponent(JSON.stringify(node.value));
   const name=label(node);
   const code=node.value&&name!==node.value?`<span class="sankey-id">${escapeHtml(node.value)}</span>`:'';
   const description=`${title(node)} · ${bytes(node.bytes)} · ${pct(node.bytes,total)}%`;
   return `<div class="sankey-node" style="top:${percent(node.y)};height:${percent(node.height)};--node-color:${node.color}">
    <button id="sk-${node.key}-${id}" data-sankey-key="${node.key}" data-sankey-value="${id}"
      title="${escapeHtml(description)}" aria-label="${escapeHtml(description)}" aria-pressed="${selected}">
     <strong>${escapeHtml(name)}</strong>${code}
     <span>${bytes(node.bytes)} · ${pct(node.bytes,total)}%</span>
    </button>
   </div>`;
  }).join('');
  return `<div class="sankey-column sankey-${nodes[0].key}">${buttons}</div>`;
 }
 function ribbons(edges){
  const bands=edges.map(({from,to,bytes:volume,y1,y2,thickness:h,color})=>{
   const d=`M0 ${y1} C46 ${y1} 54 ${y2} 100 ${y2} v${h} C54 ${y2+h} 46 ${y1+h} 0 ${y1+h}Z`;
   const tooltip=`${title(from)} — ${title(to)} · ${bytes(volume)} · ${pct(volume,total)}%`;
   return `<path fill="${color}" d="${d}"><title>${escapeHtml(tooltip)}</title></path>`;
  }).join('');
  return `<svg class="sankey-links" viewBox="0 0 100 ${height}" preserveAspectRatio="none" aria-hidden="true">${bands}</svg>`;
 }
 const key=columns[1].map(node=>
  `<span style="--service-color:${node.color}">${escapeHtml(label(node))}</span>`).join('');
 return `<div class="sankey-legend" role="group" aria-label="Service color key">
  <strong>Band color by service</strong>${key}
 </div>
 <div class="sankey-hint">Scroll sideways to see all three columns.</div>
 <div class="sankey-scroll" tabindex="0" role="region" aria-label="Traffic Sankey diagram">
  <div class="sankey-grid" style="--plot-height:${height/16}rem">
   ${columns.map(group=>`<h3>${sankeyColumns[group[0].key]}</h3>`).join('')}
   ${column(columns[0])}${ribbons(links[0])}${column(columns[1])}${ribbons(links[1])}${column(columns[2])}
  </div>
 </div>`;
}

function sankeyTable(data,paths,columns,total){
 const keys=columns.map(group=>group[0].key);
 const rows=paths.map(path=>`<tr>${keys.map(key=>{
  const name=sankeyLabel(data,key,path[key]);
  const id=path[key]&&name!==path[key]?`<small>${escapeHtml(path[key])}</small>`:'';
  return `<td>${escapeHtml(name)}${id}</td>`;
 }).join('')}<td class="mono">${bytes(path.bytes)}</td><td class="mono">${pct(path.bytes,total)}%</td></tr>`).join('');
 return `<div class="table-wrap sankey-table" id="sankey-table"><table aria-label="Traffic path totals">
  <thead><tr>${keys.map(key=>`<th>${sankeyColumns[key]}</th>`).join('')}<th>Traffic</th><th>Share</th></tr></thead>
  <tbody>${rows}</tbody></table></div>`;
}

function selectedSankeyPaths(data,focus){
 return focus?data.paths.filter(p=>p[focus.key]===focus.value):data.paths;
}

function downloadSankeyCSV(){
 const data=state.sankey;
 const paths=data&&!state.viewError?selectedSankeyPaths(data,state.sankeyFocus):[];
 if(!paths.length){showToast('No traffic paths to export.');return;}
 const rows=paths.map(p=>({
  direction:sankeyModes[state.sankeyDirection],
  device:p.device??sankeyOther.device,deviceName:data.deviceNames[p.device]||'',
  service:p.service??sankeyOther.service,
  network:p.network??sankeyOther.network,networkName:data.networkNames[p.network]||'',
  bytes:p.bytes
 }));
 downloadCSV(Object.keys(rows[0]),rows,state.demo?'demo-sankey':'sankey');
 showToast(`Exported ${rows.length} traffic ${rows.length===1?'path':'paths'}.`);
}

function sankeyView(){
 const data=state.sankey;
 if(state.viewError)return investigationError();
 if(!data)return state.connection==='disconnected'?'':empty('Loading diagram','Grouping internet traffic…');
 const focus=state.sankeyFocus;
 const paths=selectedSankeyPaths(data,focus);
 const layout=sankeyLayout(paths,state.sankeyDirection,data.paths);
 const modes=Object.entries(sankeyModes).map(([id,label])=>{
  const active=state.sankeyDirection===id;
  return `<button id="sk-mode-${id}" data-sankey-mode="${id}" aria-pressed="${active}" class="${active?'active':''}">${label}</button>`;
 }).join('');
 const reset=focus?`<button class="panel-link" data-action="sankey-reset">Clear selection ${icon('close')}</button>`:'';
 const chart=layout.total?sankeyDiagram(data,layout,focus):empty('No internet traffic',
  focus?'Clear the selection to see other traffic.':'Try a longer time range or another direction.');
 return `<section class="panel sankey-panel">
  <div class="panel-head">
   <div class="sankey-total"><h2>${bytes(layout.total)}</h2><span>${focus?'Selected traffic':'Internet traffic'}</span>${reset}</div>
   <div class="segmented" role="group" aria-label="Traffic direction">${modes}</div>
  </div>
  ${chart}
  <div class="table-foot"><span>Top five per column, with the rest grouped together. Services are estimated from ports. Networks use BGP data when available.</span>
   ${layout.total?`<button id="sk-details" class="panel-link" data-action="sankey-table" aria-expanded="${state.sankeyTable}">${state.sankeyTable?'Hide':'Show'} paths (${paths.length}) ${icon('down')}</button>`:''}
  </div>
  ${layout.total&&state.sankeyTable?sankeyTable(data,paths,layout.columns,layout.total):''}
 </section>`;
}
