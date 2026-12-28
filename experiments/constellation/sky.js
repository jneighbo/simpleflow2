// A repeatable 15-minute scenario. No collector data or network access.
export const cadence=5, duration=900, frames=duration/cadence;
export const catalog=[
 // name, ASN, azimuth in degrees, [azimuth offset, baseline RTT in ms, elevation], star edges
 ['Amazon',16509,-132,[[-19,57,3],[-9,74,-1],[5,69,3],[16,87,0],[21,56,4],[4,45,-4]],'01 12 23 24 45 50'],
 ['Microsoft',8075,-49,[[-23,67,1],[-8,55,4],[1,73,0],[14,67,2],[22,87,-3],[12,44,-1]],'01 12 23 34 35 51'],
 ['Google',15169,4,[[-22,33,-2],[-10,45,3],[9,36,4],[17,56,1],[6,71,-2],[-8,63,1]],'01 12 23 34 45 51'],
 ['Netflix',2906,56,[[-19,68,3],[-12,83,1],[3,80,-2],[15,64,4],[5,46,1],[-7,55,0]],'01 12 23 34 45 50 25'],
 ['Apple',714,128,[[-21,87,-2],[-8,71,1],[7,77,3],[18,58,-1],[-8,47,-2],[-22,56,2]],'01 12 23 14 45'],
 ['Cloudflare',13335,177,[[-19,44,-3],[-4,31,2],[17,42,-2],[8,61,4],[-9,66,1]],'01 12 23 34 40'],
 ['Atlas',64525,null,[[0,null],[1,null],[2,null]],'01 12'],
 ['Nova',64526,null,[[0,null],[1,null],[2,null]],'01 12']
];
export function median(values){
 const a=values.filter(Number.isFinite).sort((a,b)=>a-b);
 if(!a.length)return null;
 return (a[(a.length-1)>>1]+a[a.length>>1])/2;
}
export function rolling(raw){
 return raw.map((v,k)=>v==null?null:median(raw.slice(Math.max(0,k-4),k+1)));
}
export function makeRandom(seed){
 return ()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296);
}
const bell=(t,x,width)=>Math.exp(-.5*((t-x)/width)**2);
const intensities=[
 t=>5+31*bell(t,185,58)+46*bell(t,545,65)+15*bell(t,825,38),
 t=>2+14*bell(t,245,44)+24*bell(t,480,55)+22*bell(t,765,46),
 t=>6+24*bell(t,100,45)+18*bell(t,475,20)+12*bell(t,690,59),
 t=>4+32*bell(t,401,150)+18*bell(t,727,21),
 t=>1+24*bell(t,321,34)+12*bell(t,542,44)+9*bell(t,794,30),
 t=>3+12*bell(t,172,32)+21*bell(t,624,78),
 t=>1+8*bell(t,284,33), t=>.4+5*bell(t,729,53)
];
export function sumSeries(items){
 return Array.from({length:frames},(_,k)=>{
  let down=0,up=0;
  for(const item of items){down+=item.series[k].down;up+=item.series[k].up}
  return {down,up,rtt:median(items.map(item=>item.series[k].rtt))};
 });
}
export function makeSky(){
 const rand=makeRandom(8706);
 return catalog.map(([name,asn,angle,points,edges],i)=>{
  const stars=points.map(([az,base,elevation],j)=>{
   const phase=rand()*6.28;
   const latency=rolling(Array.from({length:frames},(_,k)=>{
    if(base==null)return null;
    // Deliberate queueing episode and occasional isolated outliers.
    const excursion=i===2?19*bell(k,113,11):i===5?14*bell(k,55,8):0;
    return Math.round(base+excursion+3*Math.sin(k/9+phase)+2*Math.cos(k/6+i)+(rand()-.5)*5+(rand()<.025?48:0));
   }));
   const series=latency.map((rtt,k)=>{
    const t=k*cadence;
    const weight=(.08+Math.pow(.5+.5*Math.cos(t/45+i+j*1.48),3))*(.85+rand()*.3);
    const rate=intensities[i](t)*weight*.56;
    const ratio=[.07,.82,.24,.035,.65,.13,.43,.74][i];
    const up=Math.min(.97,ratio*(1+.17*Math.cos(k/9+phase)));
    return {down:rate*(1-up),up:rate*up,rtt};
   });
   return {name:'Star '+(j+1),asn,id:j,azimuth:(angle+az)*Math.PI/180,elevation:(elevation||0)*Math.PI/180,series};
  });
  const anchor=points.reduce((best,p,k)=>p[1]>points[best][1]?k:best,0);
  return {name,asn,angle,anchor,stars,edges:edges.split(' ').map(pair=>[+pair[0],+pair[1]]),series:sumSeries(stars)};
 });
}
export function sample(item,seconds){
 const f=Math.max(0,Math.min(frames-1,seconds/cadence));
 const k=Math.floor(f),u=f-k,s=u*u*(3-2*u);
 const a=item.series[k],b=item.series[Math.min(k+1,frames-1)];
 const mix=key=>a[key]+(b[key]-a[key])*s;
 return {up:mix('up'),down:mix('down'),rtt:a.rtt==null||b.rtt==null?null:mix('rtt')};
}
// Actual Euclidean radius in scene units equals the smoothed RTT, including after orbit.
export function location(star,rtt){
 if(rtt==null)return null;
 const c=Math.cos(star.elevation)*rtt;
 return [c*Math.cos(star.azimuth),-c*Math.sin(star.azimuth),rtt*Math.sin(star.elevation)];
}
