// Build a boundary after projection so it encloses the group's stars from any angle.
export function hull(points){
 const sorted=[...points].sort((a,b)=>a.x-b.x||a.y-b.y)
  .filter((p,i,a)=>i===0||a[i-1].x!==p.x||a[i-1].y!==p.y);
 if(sorted.length<3)return sorted;
 function half(items){
  const chain=[];
  for(const p of items){
   while(chain.length>=2){
    const a=chain.at(-2),b=chain.at(-1);
    if((b.x-a.x)*(p.y-a.y)>(b.y-a.y)*(p.x-a.x))break;
    chain.pop();
   }
   chain.push(p);
  }
  return chain.slice(0,-1);
 }
 return half(sorted).concat(half(sorted.reverse()));
}

export function outline(c,points,pad,active,small=false){
 const loop=hull(points),n=loop.length;
 if(!n)return;
 c.save();
 c.beginPath();
 if(n===1)c.arc(loop[0].x,loop[0].y,pad,0,2*Math.PI);
 else{
  // Tangent arcs connect parallel offsets of each edge with rounded corners.
  const angles=loop.map((p,i)=>{
   const next=loop[(i+1)%n];
   return Math.atan2(next.y-p.y,next.x-p.x)-Math.PI/2;
  });
  loop.forEach((p,i)=>c.arc(p.x,p.y,pad,angles[(i+n-1)%n],angles[i]));
 }
 c.closePath();
 c.fillStyle=active?'#49e9e30b':'#829fff08';
 c.fill();
 c.strokeStyle=active?'#7ef8ebe8':small?'#c2b4ffb3':'#bbd3ffb8';
 c.lineWidth=small?1:active?1.55:1.3;
 c.lineCap='round';
 c.setLineDash([.25,small?3.6:pad<10?4.4:5.5]);
 c.stroke();
 c.restore();
}
