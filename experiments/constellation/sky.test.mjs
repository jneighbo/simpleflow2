import assert from 'node:assert/strict';
import test from 'node:test';
import {makeSky,location,median,rolling,sample,frames,duration,sumSeries} from './sky.js';
const sky=makeSky();
test('RTT is the true radius, including between samples. Unknown is never zero',()=>{
 for(const group of sky)for(const star of group.stars)for(let i=0;i<=duration;i+=2.5){
  const {rtt}=sample(star,i),pos=location(star,rtt);
  if(group.angle===null){assert.equal(rtt,null);assert.equal(pos,null)}
  else {assert(rtt>0);assert(Math.abs(Math.hypot(...pos)-rtt)<1e-9)}
 }
});
test('median suppresses single spikes and allows sustained drift',()=>{
 assert.deepEqual(rolling([10,10,10,10,10,65,10,55,55,55]),[10,10,10,10,10,10,10,10,55,55]);
 assert.equal(median([]),null);
 assert.equal(rolling([10,12,13,null])[3],null);
});
test('full replay has all stars and conserves directional rates',()=>{
 const stars=sky.flatMap(g=>g.stars),a=sumSeries(sky),b=sumSeries(stars);
 assert.equal(stars.length,41);
 assert.equal(stars.filter(s=>s.series[0].rtt==null).length,6);
 assert.equal(new Set(sky.map(g=>g.asn)).size,sky.length);
 for(let k=0;k<frames;k++)for(const key of ['up','down']){
  assert(Math.abs(a[k][key]-b[k][key])<1e-8);
 }
 for(const group of sky)for(const [i,j] of group.edges){
  assert(group.stars[i]&&group.stars[j]);
 }
});

import {hull} from './outline.js';
test('projected boundaries contain the stars through rotation, collapse and replay',()=>{
 for(const group of sky.filter(g=>g.angle!==null))for(let t=0;t<duration;t+=15){
  const angle=t*.015;
  const points=group.stars.map(s=>{
   const [x,y,z]=location(s,sample(s,t).rtt);
   return {x:x*Math.cos(angle)-z*Math.sin(angle),y};
  });
  const ring=hull(points);
  for(let i=0;i<ring.length;i++){
   const a=ring[i],b=ring[(i+1)%ring.length];
   for(const p of points)assert((b.x-a.x)*(p.y-a.y)-(b.y-a.y)*(p.x-a.x)>=-1e-8);
  }
 }
 assert.equal(hull([{x:2,y:0},{x:1,y:0},{x:4,y:0}]).length,2);
 assert.equal(hull([{x:0,y:0},{x:0,y:0}]).length,1);
});

import {liveGroups} from './live.js';
test('live groups preserve identity on refresh, retain byte shares and never invent RTT',()=>{
 const sample=(down,up)=>({bytes:down+up,bins:Array.from({length:60},(_,i)=>i===7?{down,up}:{down:0,up:0})});
 const row=(key,holders)=>({key,holders,...sample(1500000,750000),peerCount:3,
  stars:[{id:'a',ip:'2001:db8::1',hostname:'peer.example',...sample(1000000,50000)},{id:'b',...sample(300000,100000)}]});
 const data={start:1000,end:1060,rows:[row('AS1',[[1,'Amazon.com, Inc.']]),row('Unresolved',[]),
  row('AS2 / AS3',[[2,'Amazon Incorporated, LLC'],[3,'']]),row('AS4',[[4,'Amazon']])]};
 const groups=liveGroups(data);
 assert.deepEqual(groups.map(g=>g.label),['Amazon · AS1','Unresolved','Amazon + AS3','Amazon · AS4']);
 assert.deepEqual(groups[0].series[7],{bytes:2250000,down:12,up:6});
 assert.deepEqual(groups[0].average,{bytes:2250000,down:.2,up:.1});
 assert.equal(groups[0].stars[0].series[7].down,8);
 assert.equal(groups[0].stars[0].series[7].up,.4);
 assert.equal(groups[0].stars[0].series[0].bytes,0);
 data.rows.reverse();
 for(const row of data.rows)row.stars.reverse();
 const revised=liveGroups(data,groups);
 for(const g of revised){
  const original=groups.find(old=>old.key===g.key);
  assert.equal(g.slot,original.slot);
  for(const star of g.stars){
   assert(!('rtt' in star.series[7]));
   assert.equal(star.hostname,star.key==='a'?'peer.example':undefined);
   assert.equal(star.ip,star.key==='a'?'2001:db8::1':undefined);
   assert.deepEqual(star.position,original.stars.find(old=>old.key===star.key).position);
  }
 }
 assert.deepEqual(liveGroups({...data,rows:[]},revised),[]);
});
