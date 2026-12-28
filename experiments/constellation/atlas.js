import {outline} from './outline.js';
import {Vector3,OrthographicCamera,CubicBezierCurve3} from 'three';
import {sample,location} from './sky.js';
import {background,flare,glow} from './stars.js';
const clamp=(n,lo,hi)=>Math.max(lo,Math.min(hi,n));
const tau=Math.PI*2;
const aqua='#47ffed',gold='#ffb25d';
const origin=new Vector3();
const cartesian=(r,t)=>new Vector3(r*Math.cos(t),-r*Math.sin(t),0);
function stroke(c,path,color,width){
 c.beginPath();
 for(const point of path)c.lineTo(point.x,point.y);
 c.strokeStyle=color;c.lineWidth=width;c.stroke();
}

export function atlas(groups,tags,select,root=document,live=false){
 const canvas=root.getElementById('space'),tip=root.getElementById('tooltip');
 const c=canvas.getContext('2d'),camera=new OrthographicCamera(-1,1,1,-1,.1,900);
 const tmp=new Vector3();
 let w,h,ratio,cx,cy,scale,sky,tilt=.77,yaw=0,zoom=1,dirty=true,drag,stars=[],hover;
 let onRedraw=()=>{};
 function resize(){
  w=canvas.clientWidth;h=canvas.clientHeight;
  if(!w||!h)return;
  ratio=Math.min(2,window.devicePixelRatio||1);
  canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio);
  c.setTransform(ratio,0,0,ratio,0,0);
  sky=background(w,h,ratio);
  dirty=true;onRedraw();
 }
 function project(point){
  tmp.copy(point).project(camera);
  return {x:cx+scale*tmp.x,y:cy-scale*tmp.y,z:tmp.z};
 }
 function align(){
  const mobile=w<510;
  cx=w/2;cy=h/2+(mobile?12:3);
  const theta=clamp(tilt-(mobile?.4:0),0,1.18);
  // Orbit a tilted camera about the normal to the latency grid.
  const axis=new Vector3(0,0,1);
  camera.position.set(0,-360*Math.sin(theta),360*Math.cos(theta)).applyAxisAngle(axis,yaw);
  camera.up.set(0,Math.cos(theta),Math.sin(theta)).applyAxisAngle(axis,yaw);camera.lookAt(0,0,0);
  camera.updateMatrixWorld();
  const rx=1,ry=Math.cos(theta);
  scale=zoom*Math.min((w-(mobile?22:58))/(200*rx),(h-(mobile?72:44))/(200*ry));
  dirty=false;
 }
 function grid(){
  c.save();
  for(let a=0;a<24;a++){
   const angle=a*tau/24;
   stroke(c,[project(cartesian(6,angle)),project(cartesian(100,angle))],'#89b9ff18',.7);
  }
  for(let i=1;i<=5;i++){
   const radius=20*i;
   const line=Array.from({length:181},(_,k)=>project(cartesian(radius,tau*k/180)));
   c.setLineDash(i===5?[]:[2,4]);
   stroke(c,line,i===5?'#8fbaff4d':'#b1d5ff54',i===5?1:.85);
  }
  c.setLineDash([]);
  for(let k=0;k<120;k++){
   const t=k*tau/120;
   stroke(c,[project(cartesian(100,t)),project(cartesian(k%5?99:97.8,t))],k%5?'#9dbce342':'#c1dcff8e',.9);
  }
  if(!live)for(const radius of [20,40,60,80,100]){
   const p=project(cartesian(radius,-tau/4));
   c.font=(w<510?9:10)+'px ui-monospace,monospace';c.textAlign='center';
   c.fillStyle='#07132bd9';c.fillRect(p.x-12,p.y-7,24,14);
   c.fillStyle='#acc2e4';c.fillText(radius,p.x,p.y+3);
  }
  c.restore();
 }
 function flow(node,up,t,active){
  const rate=up?node.up:node.down;
  if(rate<=0||(!live&&rate<.12))return;
  const dest=node.point;
  const side=new Vector3(dest.y,-dest.x,0).normalize().multiplyScalar((up?-1:1)*dest.length()*.145);
  const a=dest.clone().multiplyScalar(.28).add(side);
  const b=dest.clone().multiplyScalar(.78).addScaledVector(side,.7);
  a.z+=dest.length()*.25;b.z+=dest.length()*.1;
  const curve=new CubicBezierCurve3(origin,a,b,dest);
  const track=curve.getPoints(35).map(project);
  const color=up?gold:aqua;
  const thickness=live?.65+Math.min(5,Math.log1p(rate*25)*.62):.42+Math.sqrt(rate)*.53;
  c.save();c.globalCompositeOperation='lighter';c.lineCap='round';
  const intensity=Math.min(1,live?.35+thickness*.17:.22+Math.sqrt(rate)*.17)*(active?1:.79);
  c.globalAlpha=intensity*.085;stroke(c,track,color,thickness*5);
  c.globalAlpha=intensity*.16;stroke(c,track,color,thickness*2.5);
  c.globalAlpha=intensity*.72;stroke(c,track,color,thickness);
  // A travelling highlight encodes stream direction, not individual packets.
  const offset=(t/17+node.star.id*.21+(node.group.slot??node.group.asn)*.371)%1;
  const v=up?offset:1-offset;
  const head=project(curve.getPoint(v));
  c.globalAlpha=intensity;
  const trail=Array.from({length:12},(_,k)=>project(curve.getPoint(clamp(v+(up?-1:1)*.013*k,0,1))));
  const grad=c.createLinearGradient(head.x,head.y,trail.at(-1).x,trail.at(-1).y);
  grad.addColorStop(0,'#ffffff');grad.addColorStop(1,color+'00');
  stroke(c,trail,grad,thickness*1.3);
  glow(c,head.x,head.y,thickness*4,color,.82);
  c.restore();
 }
 function drawTags(groups,solo){
  const compact=w<510;
  const boxes=groups.map(({group,points,active})=>{
   const tag=tags.get(group);
   const x=points.reduce((s,p)=>s+p.x,0)/points.length;
   const side=x<cx?-1:1,tw=tag.offsetWidth,th=tag.offsetHeight;
   // Keep the tag tied to a single star during latency changes.
   const outer=points[group.anchor];
   const edge=side>0?Math.max(...points.map(p=>p.x)):Math.min(...points.map(p=>p.x));
   const left=clamp(edge+(side>0?21:-tw-21),5,w-tw-5);
   return {tag,outer,side,tw,th,active,left,top:clamp(outer.y-th/2,compact?48:55,h-th-28)};
  });
  for(const side of [-1,1]){
   const column=boxes.filter(b=>b.side===side).sort((a,b)=>a.top-b.top);
   let next=compact?46:52;
   for(const b of column){b.top=Math.max(next,b.top);next=b.top+b.th+4}
   next=h-29;
   for(const b of column.reverse()){b.top=Math.min(b.top,next-b.th);next=b.top-4}
  }
  for(const {tag,outer,tw,th,side,left,top,active} of boxes){
   tag.style.transform='translate('+Math.round(left)+'px,'+Math.round(top)+'px)';
   tag.style.opacity=(solo&&!active)?.34:1;
   const landing={x:side===1?left:left+tw,y:top+th/2};
   stroke(c,[outer,{x:landing.x-side*7,y:landing.y},landing],active?'#79fff4aa':'#bbdbff64',.85);
  }
 }
 function draw(time,chosen,selected,solo){
  if(!sky)return;
  if(dirty)align();
  c.drawImage(sky,0,0,w,h);grid();stars=[];
  const clusters=groups.filter(g=>g.angle!==null).map(group=>{
   const active=chosen===group;
   const points=group.stars.map(star=>{
    const d=live?star.current:sample(star,time);
    const point=new Vector3(...(live?star.position:location(star,d.rtt)));
    return {...project(point),point,...d,star,group};
   });
   stars.push(...points);
   return {points,group,active};
  });
  for(const {group,points,active} of clusters){
   c.save();c.globalAlpha=solo&&!active?.09:1;
   outline(c,points,clamp(scale*4.5,7,16),active);
   for(const [i,j] of group.edges){
    stroke(c,[points[i],points[j]],active?'#c1fffdd4':'#c1d6ff97',active?1.6:1.2);
   }
   if(!solo||active){
    const byVolume=points.slice().sort((a,b)=>(b.down+b.up)-(a.down+a.up));
    for(const node of byVolume.slice(0,active?6:2)){
     if(node.down>node.up||active)flow(node,false,time,active);
     if(node.up>=node.down||active)flow(node,true,time,active);
    }
   }
   c.restore();
  }
  // A live refresh creates new objects. Retain hover by peer identity, never by rank.
  if(live&&hover){
   const next=stars.find(p=>p.star.key===hover.key);
   if(next)hover=next.star;else leave();
  }
  for(const p of stars.sort((a,b)=>b.z-a.z)){
   const isChosen=p.group===chosen,focused=p.star===selected||p.star===hover;
   const r=(w<510?.77:1)*(2.55+Math.min(4,live?.62*Math.log1p((p.up+p.down)*10):.58*Math.sqrt(p.up+p.down)));
   c.globalAlpha=solo&&!isChosen?.21:1;
   flare(c,p.x,p.y,r,isChosen?'#85fff0':'#94baff',true);
   if(focused){
    c.beginPath();c.arc(p.x,p.y,r+6,0,tau);c.strokeStyle='#fff';c.lineWidth=1.2;c.stroke();
   }
   c.globalAlpha=1;
  }
  glow(c,cx,cy,44,'#6daadf',.72);
  for(const r of [10,15]){
   c.beginPath();c.arc(cx,cy,r,0,tau);c.lineWidth=1;c.strokeStyle='#deefffa4';c.stroke();
  }
  flare(c,cx,cy,7,'#bcdeff');
  c.font='600 12px -apple-system,sans-serif';c.fillStyle='#fff';c.textAlign='center';
  c.shadowColor='#000';c.shadowBlur=3;c.fillText('Home',cx,cy+30);c.shadowBlur=0;
  drawTags(clusters,solo);
  if(hover){
   const p=stars.find(s=>s.star===hover);
   if(!p){leave();return}
   const lines=[p.group.name+' · '+p.star.name];
   if(live)lines.push(p.star.ip,p.star.hostname,p.star.caption);
   else lines.push(Math.round(p.rtt)+' ms   '+(p.down+p.up).toFixed(1)+' Mbps');
   const text=lines.filter(Boolean).join('\n');
   if(tip.textContent!==text)tip.textContent=text;
   const tw=tip.offsetWidth,th=tip.offsetHeight;
   const left=p.x+tw+18>w?p.x-tw-13:p.x+13;
   const top=p.y-th-12>5?p.y-th-12:p.y+12;
   tip.style.left=clamp(left,5,w-tw-5)+'px';
   tip.style.top=clamp(top,5,h-th-5)+'px';
  }
 }
 const hit=e=>stars.filter(p=>Math.hypot(p.x-e.offsetX,p.y-e.offsetY)<15)
  .sort((a,b)=>Math.hypot(a.x-e.offsetX,a.y-e.offsetY)-Math.hypot(b.x-e.offsetX,b.y-e.offsetY))[0];
 function leave(){hover=null;tip.hidden=true;canvas.style.cursor='grab'}
 canvas.onpointerdown=e=>{
  leave();drag={x:e.clientX,y:e.clientY,yaw,tilt};
  canvas.setPointerCapture(e.pointerId);canvas.style.cursor='grabbing';
 };
 canvas.onpointermove=e=>{
  if(!drag){
   hover=hit(e)?.star;tip.hidden=!hover;canvas.style.cursor=hover?'pointer':'grab';onRedraw();return;
  }
  yaw=drag.yaw+(e.clientX-drag.x)*.005;
  tilt=clamp(drag.tilt+(e.clientY-drag.y)*.005,0,1.18);
  dirty=true;onRedraw();
 };
 canvas.onpointerleave=()=>{leave();onRedraw()};
 canvas.onpointercancel=()=>{drag=null;leave()};
 canvas.onpointerup=e=>{
  if(drag&&Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<6){
   const point=hit(e);if(point)select(point.group,point.star);
  }
  drag=null;leave();onRedraw();
 };
 function zoomTo(n){zoom=clamp(n,.7,2.2);dirty=true;onRedraw()}
 canvas.onwheel=e=>{e.preventDefault();zoomTo(zoom*Math.exp(-e.deltaY*.001))};
 root.getElementById('plus').onclick=()=>zoomTo(zoom*1.15);
 root.getElementById('minus').onclick=()=>zoomTo(zoom/1.15);
 root.getElementById('reset').onclick=()=>{tilt=.77;yaw=0;zoomTo(1)};
 const observer=new ResizeObserver(resize);observer.observe(canvas);
 return {draw,clearHover:leave,redraw(fn){onRedraw=fn},destroy(){observer.disconnect()}};
}
