import {OrthographicCamera,Vector3} from 'three';
import {fraction,midpoint,crossSection,peakHeight,peakBytes} from './heights.js';

const clamp=(x,lo,hi)=>Math.min(hi,Math.max(lo,x));
const steps=7;
let stride=1.55,spacing=1.87;
const worldX=t=>(t-7)*stride;
const worldZ=i=>(i-2.5)*spacing;
let side,edge;
export function landscape(canvas,labels,choose,clock,format){
 const camera=new OrthographicCamera(-1,1,1,-1,.01,150);
 const tmp=new Vector3();
 const layer=document.createElement('canvas'),back=layer.getContext('2d'),front=canvas.getContext('2d');
 const root=canvas.getRootNode(),$=id=>root.getElementById(id);
 let log=true;
 let w,h,ratio,scale,cx,cy,groups=[],selected=0,time=9,peak=1,dirty=true,hit=[];
 let yaw=.32,tilt=.68,zoom=1,drag=null;
 function raw(x,y,z){return tmp.set(x,y,z).project(camera)}
 function screen(x,y,z){
  const v=raw(x,y,z);
  return [cx+scale*v.x,cy-scale*v.y];
 }
 function point(i,t){
  const section=crossSection(groups[i],t,peak,log);
  return screen(worldX(t),section.height,worldZ(i));
 }
 function path(ctx,pts,stroke,width=1,fill=null){
  ctx.beginPath();ctx.moveTo(...pts[0]);
  for(let i=1;i<pts.length;i++)ctx.lineTo(...pts[i]);
  if(fill){ctx.closePath();ctx.fillStyle=fill;ctx.fill()}
  if(stroke){ctx.lineWidth=width;ctx.strokeStyle=stroke;ctx.stroke()}
 }
 function resize(){
  w=canvas.clientWidth;h=canvas.clientHeight;ratio=Math.min(2,devicePixelRatio||1);
  for(const c of [canvas,layer]){
   c.width=Math.round(w*ratio);c.height=Math.round(h*ratio);
   c.getContext('2d').setTransform(ratio,0,0,ratio,0,0);
  }
  dirty=true;render();
 }
 function align(){
  stride=w<550?1.13:1.55;spacing=w<550?2.75:1.87;
  side=7.5*stride;edge=3*spacing;
  const d=40*Math.cos(tilt);
  camera.position.set(d*Math.sin(yaw),40*Math.sin(tilt),d*Math.cos(yaw));
  camera.lookAt(0,0,0);camera.updateMatrixWorld();
  const xs=[],ys=[];
  function fit(x,y,z){const v=raw(x,y,z);xs.push(v.x);ys.push(-v.y)}
  for(const x of [-side,side])for(const z of [-edge,edge])fit(x,-.5,z);
  groups.forEach((g,i)=>g.bins.forEach((_,t)=>fit(worldX(t),peakHeight*fraction(g.bins[t].up+g.bins[t].down,peak,true),worldZ(i))));
  fit(worldX(0),peakHeight,-edge);
  const left=w<550?66:122,right=w<550?12:35,top=45,bottom=w<550?66:72;
  scale=Math.min((w-left-right)/(Math.max(...xs)-Math.min(...xs)),(h-top-bottom)/(Math.max(...ys)-Math.min(...ys)))*zoom;
  cx=(left+w-right-scale*(Math.max(...xs)+Math.min(...xs)))/2;
  cy=(top+h-bottom-scale*(Math.max(...ys)+Math.min(...ys)))/2;
 }
 function floor(){
  const c=back;c.lineJoin='round';
  c.clearRect(0,0,w,h);
  for(let i=1;i<250;i++){
   c.fillStyle='#87afcd40';c.fillRect(i*72.437%w,i*i*3.421%h,1,1);
  }
  const corners=[[-side,-edge],[side,-edge],[side,edge],[-side,edge]];
  const base=y=>corners.map(([x,z])=>screen(x,y,z));
  const low=base(-.47),high=base(0);
  c.shadowBlur=28;c.shadowColor='#02040d';
  path(c,low,'#4a6c85',1,'#061428');c.shadowBlur=0;
  for(const j of [1,2,3]){
   const k=(j+1)%4;
   path(c,[low[j],high[j],high[k],low[k]],'#28516b',.85,'#0c2035');
  }
  path(c,high,'#66b7c4',1,'#112d41');
  for(let i=0;i<=30;i++){
   const x=worldX(i/2-.5);
   path(c,[screen(x,0,-edge),screen(x,0,edge)],i%2?'#528ca577':'#39607a77',.7);
  }
  for(let i=0;i<=6;i++){
   const z=worldZ(i-.5);
   path(c,[screen(-side,0,z),screen(side,0,z)],'#6198ae',.85);
  }
  for(const t of (w<540?[0,7,14]:[0,3,6,9,12,14])){
   const [x,y]=screen(worldX(t),-.48,edge);
   c.fillStyle='#b3c5df';c.font=(w<550?9:11)+'px ui-monospace,monospace';c.textAlign='center';
   c.fillText(clock(t).slice(0,5),x,y+18);
   path(c,[[x,y],[x,y+5]],'#84a4c5');
  }
 }
 function ridge(g,i){
  const c=back,z=worldZ(i),hot=i===selected;
  const cols=[];
  for(let k=0;k<=14*steps;k++){
   const t=k/steps,x=worldX(t),{height,mix}=crossSection(g,t,peak,log);
   const lower=height*(1-mix);
   const p=(y,depth=0)=>screen(x,y,z-depth);
   cols.push({x,height,lower,base:p(0),seam:p(lower),top:p(height),rear:p(height,.135),mix});
  }
  const crest=cols.map(a=>a.top),base=cols.map(a=>a.base),boundary=cols.map(a=>a.seam);
  hit.push({i,crest,outline:[...crest,...base.slice().reverse()]});
  c.save();c.lineJoin='round';
  path(c,base,'#6096b4',.85);
  const gradient=(a,b)=>{
   const grad=c.createLinearGradient(...screen(0,0,z),...screen(0,peakHeight,z));
   grad.addColorStop(0,a);grad.addColorStop(1,b);return grad
  };
  const cool=gradient(hot?'#066180':'#054369','#19ebdf');
  const warm=gradient(hot?'#ef852e':'#ce621b','#ffcc61');
  // The two closed areas use exactly the same edge, including at zero.
  function area(edge,floor,fill,color){
   c.save();
   path(c,[...edge,...floor.slice().reverse()],null,0,fill);
   c.clip();
   for(let k=1;k<24;k++){
    const h=peakHeight*k/24;
    path(c,[screen(-side,h,z),screen(side,h,z)],color,.68);
   }
   for(let k=0;k<=14;k++){
    const x=worldX(k);
    path(c,[screen(x,0,z),screen(x,peakHeight,z)],'#ebffff45',.75);
   }
   c.restore();
  }
  area(boundary,base,cool,'#7bfff880');
  area(crest,boundary,warm,'#ffefafa8');
  for(let k=1;k<cols.length;k++){
   const a=cols[k-1],b=cols[k];
   if(!a.height&&!b.height)continue;
   // A neutral bevel gives the silhouette depth without enlarging tiny uploads.
   path(c,[a.top,b.top,b.rear,a.rear],null,0,hot?'#a7d6ee75':'#74a4c942');
  }
  c.save();
  path(c,[...boundary,...base.slice().reverse()],null);
  c.closePath();c.clip();
  c.shadowBlur=hot?10:5;c.shadowColor='#24fff5';
  path(c,boundary,hot?'#affffa':'#4affef',hot?3.5:2.6);
  c.restore();
  c.save();
  path(c,[...crest,...boundary.slice().reverse()],null);
  c.closePath();c.clip();
  path(c,crest,hot?'#fff0b6':'#ffcc72',2.8);
  c.restore();
  if(hot)path(c,crest,'#ffffffb0',.75);
  c.restore();
 }
 function placeLabels(){
  const c=back,els=[...labels.children];
  const gap=w<550?22:29;
  const pos=els.map((el,i)=>screen(-side,0,worldZ(i)));
  let last=40;
  const layout=pos.map(([x,y],i)=>{
   const ty=clamp(y,last,h-58-(els.length-i-1)*gap);last=ty+gap;
   const tx=clamp(x-12,w<550?74:125,w-10);
   return [tx,ty];
  });
  els.forEach((el,i)=>{
   const [tx,ty]=layout[i];
   el.style.left=tx+'px';el.style.top=ty+'px';
   path(c,[[tx,ty],pos[i]],i===selected?'#91fcf6':'#789cb8');
  });
 }
 function slice(){
  const c=front,x=worldX(time);c.lineJoin='round';
  const plane=[screen(x,0,-edge),screen(x,peakHeight,-edge),screen(x,peakHeight,edge),screen(x,0,edge)];
  const grad=c.createLinearGradient(...plane[1],...plane[0]);
  grad.addColorStop(0,'#ffbd3312');grad.addColorStop(1,'#ffbc3949');
  path(c,plane,'#ffd255cf',1,grad);
  path(c,[plane[1],plane[2]],'#ffdf75',1.6);
  c.shadowBlur=8;c.shadowColor='#ffba20';
  path(c,[plane[0],plane[3]],'#ffde68',2);c.shadowBlur=0;
  const stamp=clock(Math.round(time)).slice(0,5);
  const sx=clamp(plane[1][0],32,w-32),sy=Math.max(39,plane[1][1]-20);
  c.fillStyle='#211e16';c.strokeStyle='#b99542';c.lineWidth=1;
  c.beginPath();c.roundRect(sx-25,sy-10,50,20,5);c.fill();c.stroke();
  c.font='bold 12px ui-monospace, monospace';c.fillStyle='#ffdc7b';c.textAlign='center';c.fillText(stamp,sx,sy+4);
  c.lineJoin='round';
  groups.forEach((g,i)=>{
   const [x0,y0]=point(i,time),base=screen(x,0,worldZ(i));
   path(c,[base,[x0,y0]],'#ffec99d4',1.3);
   c.beginPath();c.arc(x0,y0,i===selected?5:3,0,Math.PI*2);
   c.shadowBlur=10;c.shadowColor='#ffbc18';c.fillStyle='#fff';c.fill();c.shadowBlur=0;
   c.lineWidth=1.6;c.strokeStyle='#ffba17';c.stroke();
  });
 }
 function render(){
  if(!w||!h)return;
  $('key').textContent=groups.length?'0 B · '+format(midpoint(peak,log))+' · '+format(peak)+' / slice':'No data';
  if(dirty){
   align();floor();hit=[];groups.forEach(ridge);placeLabels();dirty=false;
  }
  front.clearRect(0,0,w,h);front.drawImage(layer,0,0,w,h);
  if(groups.length)slice();
 }
 function refresh(){dirty=true;render()}
 function zoomBy(f){zoom=clamp(zoom*f,.74,1.52);refresh()}
 function angle(){ $('angle').textContent=tilt>1.12&&yaw===0?'Relief':'Compare' }
 $('plus').onclick=()=>zoomBy(1.12);$('minus').onclick=()=>zoomBy(1/1.12);
 $('reset').onclick=()=>{yaw=.32;tilt=.68;zoom=1;angle();refresh()};
 $('angle').onclick=()=>{
  if(tilt>1.12&&yaw===0){$('reset').click();return}
  yaw=0;tilt=1.18;zoom=1;angle();refresh();
 };
 canvas.onwheel=e=>{e.preventDefault();zoomBy(Math.exp(-e.deltaY*.001))};
 canvas.onpointerdown=e=>{
  drag={x:e.clientX,y:e.clientY,yaw,tilt};canvas.setPointerCapture(e.pointerId);
  canvas.style.cursor='grabbing';
 };
 let queued=false;
 canvas.onpointermove=e=>{
  if(!drag)return;
  yaw=clamp(drag.yaw+(e.clientX-drag.x)*.005,0,1.05);
  tilt=clamp(drag.tilt+(e.clientY-drag.y)*.005,.38,1.18);
  if(!queued){queued=true;requestAnimationFrame(()=>{queued=false;angle();refresh()})}
 };
 canvas.onpointercancel=()=>{drag=null;canvas.style.cursor='grab'};
 canvas.onpointerup=e=>{
  const click=drag&&Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<5;
  drag=null;canvas.style.cursor='grab';
  if(!click)return;
  let best=16,index=-1;
  for(const entry of hit){
   for(const [x,y] of entry.crest){
    const d=Math.hypot(x-e.offsetX,y-e.offsetY);
    if(d<best){best=d;index=entry.i}
   }
  }
  if(index<0)for(const entry of [...hit].reverse()){
   const path=new Path2D();entry.outline.forEach(p=>path.lineTo(...p));
   if(front.isPointInPath(path,e.offsetX*ratio,e.offsetY*ratio)){index=entry.i;break}
  }
  if(index>=0)choose(index);
 };

 function mode(on){
  log=on;
  $('log').setAttribute('aria-pressed',on);
  $('linear').setAttribute('aria-pressed',!on);
  $('height').textContent=(on?'Log':'Linear')+' height · 0 / ½ / full';

  refresh();
 }
 $('log').onclick=()=>mode(true);$('linear').onclick=()=>mode(false);
 mode(true);
 new ResizeObserver(resize).observe(canvas);
 return (rows,i,t)=>{
  if(groups!==rows||selected!==i){dirty=true;groups=rows;selected=i;peak=peakBytes(rows)}
  time=t;

  if(!w)resize();else render();
 };
}
