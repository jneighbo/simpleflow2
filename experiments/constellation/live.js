import {nameGroups} from '../../landscape/networks.js';

// Fixed spatial slots are purely schematic. These coordinates are never RTT values.
const bearings=[-132,-49,4,56,128,177];
const offsets=[
 [[0,66],[-18,56],[14,86],[-8,78],[18,54],[1,44]],
 [[0,74],[-10,55],[20,84],[-24,71],[13,67],[10,43]],
 [[0,57],[-17,38],[15,42],[8,76],[-12,67],[4,30]],
 [[-3,78],[15,68],[-20,59],[3,50],[-16,86],[15,43]],
 [[5,75],[-15,62],[18,60],[-17,89],[-6,43],[17,81]],
 [[4,60],[-18,46],[17,37],[-10,74],[-5,31],[16,79]]
];
function geometry(slot,index){
 const [offset,r]=offsets[slot][index],a=(bearings[slot]+offset)*Math.PI/180;
 return [r*Math.cos(a),-r*Math.sin(a),3*Math.sin(index*5+slot)];
}
function assign(items,previous,field){
 const open=new Set([0,1,2,3,4,5]);
 for(const item of items){
  const existing=previous?.find(old=>old[field]===item[field]);
  if(existing&&open.delete(existing.slot))item.slot=existing.slot;
 }
 for(const item of items)if(item.slot==null){
  item.slot=open.values().next().value;
  open.delete(item.slot);
 }
}
function series(item,seconds){
 const bins=item.bins.map(b=>({
  down:b.down*8*item.bins.length/seconds/1e6,up:b.up*8*item.bins.length/seconds/1e6,
  bytes:b.down+b.up
 }));
 const down=item.bins.reduce((s,b)=>s+b.down,0);
 return {bytes:item.bytes,series:bins,average:{bytes:item.bytes,down:down*8/seconds/1e6,up:(item.bytes-down)*8/seconds/1e6}};
}
export function liveGroups(data,previous=[]){
 const seconds=data.end-data.start;
 const groups=data.rows.map(row=>({
  ...series(row,seconds),key:row.key,holders:new Map(row.holders),peerCount:row.peerCount,
  stars:row.stars.map(star=>({...series(star,seconds),key:star.id,ip:star.ip,hostname:star.hostname}))
 }));
 nameGroups(groups);assign(groups,previous,'key');
 for(const g of groups){
  g.angle=bearings[g.slot];
  assign(g.stars,previous.find(old=>old.key===g.key)?.stars,'key');
  g.stars.sort((a,b)=>a.slot-b.slot);
  g.edges=[];g.anchor=0;
  let maxRadius=0;
  g.stars.forEach((star,i)=>{
   star.id=star.slot;star.name='Star '+(star.slot+1);
   star.position=geometry(g.slot,star.slot);
   const [x,y]=star.position,r=Math.hypot(x,y);
   if(r>maxRadius){maxRadius=r;g.anchor=i}
   if(!i)return;
   let nearest=0,min=Infinity;
   for(let k=0;k<i;k++){
    const [u,v]=g.stars[k].position,d=Math.hypot(x-u,y-v);
    if(d<min){nearest=k;min=d}
   }
   g.edges.push([nearest,i]);
  });
 }
 return groups;
}
export function amount(n){
 const i=Math.min(5,Math.floor(Math.log10(Math.max(1,n))/3));
 return Number((n/1000**i).toFixed(1))+' '+['B','KB','MB','GB','TB','PB'][i];
}
export function rate(mbps){
 if(!mbps)return '0 bps';
 if(mbps<.001)return Math.max(1,Math.round(mbps*1e6))+' bps';
 if(mbps<1)return Number((mbps*1000).toFixed(1))+' Kbps';
 if(mbps>=1000)return Number((mbps/1000).toFixed(2))+' Gbps';
 return Number(mbps.toFixed(2))+' Mbps';
}
