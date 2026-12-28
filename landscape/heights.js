// Apply the scale once per total. The boundary splits that height by byte share.
export const peakHeight=4.1;
export function peakBytes(groups){
 return Math.max(1,...groups.flatMap(g=>g.bins.map(b=>b.up+b.down)));
}
export function fraction(bytes,peak,log){
 return log?Math.log1p(bytes/1e5)/Math.log1p(peak/1e5):bytes/peak;
}
export function midpoint(peak,log){
 return log?1e5*Math.expm1(Math.log1p(peak/1e5)/2):peak/2;
}
export function crossSection(g,t,peak,log){
 const a=Math.max(0,Math.min(14,t)),i=Math.floor(a),u=a-i;
 const first=g.bins[i],second=g.bins[Math.min(14,i+1)];
 const v=u*u*(3-2*u);
 const down=first.down+(second.down-first.down)*v;
 const up=first.up+(second.up-first.up)*v;
 const level=b=>fraction(b.down+b.up,peak,log);
 return {height:peakHeight*(level(first)*(1-v)+level(second)*v),mix:up/(down+up||1)};
}
