
const aliases=new Map([
 ['FASTLY - FASTLY','Fastly'],['AMAZON-AES - AMAZON.COM','Amazon'],['CLOUDFLARENET - CLOUDFLARE','Cloudflare'],
 ['MICROSOFT-CORP-MSN-AS-BLOCK - MICROSOFT','Microsoft'],['ANTHROPIC - ANTHROPIC, PBC','Anthropic'],['ANTHROPIC, PBC','Anthropic'],['GOOGLE - GOOGLE','Google'],
 ['AMAZON.COM','Amazon'],['AMAZON-02 - AMAZON.COM','Amazon'],['AMAZON-02','Amazon'],['AMAZON-AES','Amazon'],['CLOUDFLARENET','Cloudflare'],
 ['MICROSOFT-CORP-MSN-AS-BLOCK','Microsoft'],['GOOGLE','Google'],['NETFLIX-ASN','Netflix']
]);
const suffix=/[\s,;:|/–—-]+(?:incorporated|corporation|limited|inc|corp|l\.?l\.?c|l\.?l\.?p|ltd|gmbh|plc)[.,;\s]*$/i;
export function friendly(raw){
 let label=typeof raw==='string'?raw.trim().replace(/\s+/g,' '):'';
 while(suffix.test(label)){
  const next=label.replace(suffix,'').trim();
  if(!next)break;
  label=next;
 }
 return aliases.get(label.toUpperCase())||label;
}
export function origins(entry){
 const byId=new Map();
 for(const x of Array.isArray(entry?.asns)?entry.asns:[]){
  if(!Number.isInteger(x?.asn)||x.asn<1||x.asn>4294967295)continue;
  const holder=typeof x.holder==='string'?x.holder.trim():'';
  if(!byId.has(x.asn)||holder&&!byId.get(x.asn))byId.set(x.asn,holder);
 }
 return [...byId].sort(([a],[b])=>a-b);
}
export function demoGroups({start,end,flows,enrichment}){
 const groups=new Map();
 for(const row of flows){
  if(!Number.isFinite(row.received)||!Number.isFinite(row.bytes)||typeof row.src!=='string'||typeof row.dst!=='string'||typeof row.direction!=='string')throw Error('Invalid flow');
  if(row.received<start||row.received>=end||row.bytes<=0||!['Ingress','Egress'].includes(row.direction))continue;
  const download=row.direction==='Ingress';
  const entries=origins(enrichment?.[download?row.src:row.dst]);
  const key=entries.map(([asn])=>'AS'+asn).join(' / ')||'Unresolved';
  if(!groups.has(key))groups.set(key,{key,holders:new Map(entries),bytes:0,records:0,bins:Array.from({length:15},()=>({down:0,up:0}))});
  const g=groups.get(key);
  for(const [asn,holder] of entries)if(holder&&!g.holders.get(asn))g.holders.set(asn,holder);
  g.bytes+=row.bytes;
  g.records++;
  g.bins[Math.min(14,Math.floor((row.received-start)*15/(end-start)))][download?'down':'up']+=row.bytes;
 }
 const all=[...groups.values()].sort((a,b)=>b.bytes-a.bytes||a.key.localeCompare(b.key));
 return all;
}
export function nameGroups(all){
 const counts=new Map();
 for(const g of all){
  g.name=[...new Set([...g.holders].map(([id,name])=>friendly(name)||'AS'+id))].join(' + ')||'Unresolved';
  counts.set(g.name.toLowerCase(),(counts.get(g.name.toLowerCase())||0)+1);
 }
 for(const g of all)g.label=counts.get(g.name.toLowerCase())>1?g.name+' · '+g.key:g.name;
 return all;
}
