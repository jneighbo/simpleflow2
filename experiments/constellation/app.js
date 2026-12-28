import {outline} from './outline.js';
import {makeSky,duration,sample,sumSeries,frames,median} from './sky.js';
import {atlas} from './atlas.js';
import {flare} from './stars.js';
export function simulation(root=document){
const groups=makeSky(),total=sumSeries(groups);
const tags=new Map(),list=new Map(),unknown=new Map();
const $=id=>root.getElementById(id);
let seconds=483,chosen=groups[0],selected=null,solo=false,playing=false;
let last=0,frame=0,view;
const mbps=n=>n<.05&&n>0?'<0.1':n.toFixed(1);
const timeLabel=t=>String(Math.floor(t/60)).padStart(2,'0')+':'+String(Math.floor(t%60)).padStart(2,'0');
const pressed=(el,state)=>el.setAttribute('aria-pressed',state);
function glyph(group){
 const points=group.stars.map(star=>{
  const t=star.azimuth,rad=median(star.series.map(x=>x.rtt));
  return rad==null?[star.id*15,star.id===1?12:0]:[rad*Math.cos(t),rad*Math.sin(t)];
 });
 const norm=(v,i,max)=>{
  const vals=points.map(p=>p[i]);
  return 3+(v-Math.min(...vals))*max/(Math.max(...vals)-Math.min(...vals)||1);
 };
 const pts=points.map(([x,y])=>[norm(x,0,21),norm(y,1,13)]);
 return '<svg viewBox="0 0 27 19" width="25" height="18" aria-hidden="true" fill="currentColor">'+
  group.edges.map(([i,j])=>'<path stroke="currentColor" fill="none" stroke-width=".8" d="M'+pts[i].join(' ')+'L'+pts[j].join(' ')+'"/>').join('')+
  pts.map(([x,y])=>'<circle cx="'+x+'" cy="'+y+'" r="1.55"/>').join('')+'</svg>';
}
for(const group of groups){
 const button=document.createElement('button');
 button.innerHTML='<b>'+glyph(group)+group.name+'</b><span></span><em></em>';
 button.title=group.name+' · AS'+group.asn;
 button.onclick=()=>choose(group);
 $('networks').append(button);list.set(group,button);
 const tag=document.createElement('button');
 tag.setAttribute('aria-label','Select '+group.name+' constellation');
 tag.onclick=()=>choose(group);
 if(group.angle!=null){
  tag.innerHTML='<b>'+group.name+'</b><span></span>';
  $('tags').append(tag);tags.set(group,tag);
 }else{
  const strip=document.createElement('canvas');
  tag.append(strip,group.name);$('unmeasured').append(tag);unknown.set(group,strip);
  strip.onclick=event=>{
   event.stopPropagation();
   const x=event.offsetX/strip.clientWidth;
   choose(group,group.stars[x<.3?0:x<.66?1:2]);
  };
 }
}
$('count').textContent=groups.reduce((s,g)=>s+g.stars.length,0)+' stars';
function choose(group,star=null){
 chosen=group;selected=star;
 $('name').textContent=group.name;
 $('asn').textContent='AS'+group.asn;
 const picker=$('picker');
 const focus=picker.contains(root.activeElement);
 picker.replaceChildren();
 for(const item of [null,...group.stars]){
  const b=document.createElement('button');
  b.textContent=item?item.id+1:'All';
  b.title=item?item.name:'All stars in '+group.name;
  b.setAttribute('aria-label',b.title);pressed(b,item===star);
  b.onclick=()=>choose(group,item);
  picker.append(b);
  if(item===star&&focus)b.focus({preventScroll:true});
 }
 for(const g of groups){
  pressed(tags.get(g)||unknown.get(g).parentElement,g===group);
  pressed(list.get(g),g===group);
 }
 const series=(star||group).series;
 $('peak').textContent='Peak '+mbps(Math.max(...series.map(d=>d.down+d.up)))+' Mbps';
 $('latency').previousElementSibling.textContent=star?star.name+' latency':'Median latency';
 $('activity').setAttribute('aria-label',group.name+(star?' '+star.name:'')+' download and upload rates for 15 minutes');
 render();
}
function context(canvas){
 const dpr=Math.min(devicePixelRatio||1,2),w=canvas.clientWidth,h=canvas.clientHeight;
 if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){
  canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);
 }
 const c=canvas.getContext('2d');
 c.setTransform(dpr,0,0,dpr,0,0);c.clearRect(0,0,w,h);
 return {c,w,h};
}
function history(canvas,series,detail){
 const {c,w,h}=context(canvas);
 const max=Math.max(...series.map(d=>d.up+d.down));
 const f=w/frames;
 for(let k=0;k<frames;k++){
  const {down,up}=series[k],a=down/max*(h-3),b=up/max*(h-3);
  c.globalAlpha=k<=seconds/5?.82:.38;
  c.fillStyle='#45e4d4';c.fillRect(f*k,h-a,Math.max(f*.84,1),a);
  c.fillStyle='#ffb25d';c.fillRect(f*k,h-a-b,Math.max(f*.84,1),b);
 }
 c.globalAlpha=1;
 if(detail){
  const x=seconds/duration*w;
  c.fillStyle='#eaf5ff';c.fillRect(x,0,1.5,h);
 }
}
function render(){
 view?.draw(seconds,chosen,selected,solo);
 for(const [group,strip] of unknown){
  const {c,w,h}=context(strip);
  const points=group.name==='Atlas'?[[.14,.62],[.45,.32],[.83,.56]]:[[.14,.34],[.52,.66],[.82,.32]];
  outline(c,points.map(([x,y])=>({x:x*w,y:y*h})),h*.27,group===chosen,true);
  c.beginPath();for(const [x,y] of points)c.lineTo(w*x,h*y);
  c.strokeStyle='#c5b7ffa0';c.stroke();
  group.stars.forEach((s,i)=>{
   const {up,down}=sample(s,seconds);
   const x=points[i][0]*w,y=points[i][1]*h;
   flare(c,x,y,2+Math.sqrt(up+down),'#beaeff');
   if(selected===s){c.beginPath();c.arc(x,y,6,0,2*Math.PI);c.stroke()}
  });
 }
 const story=selected||chosen;
 const {down,up,rtt}=sample(story,seconds),rate=down+up;
 $('time').textContent=timeLabel(seconds);
 $('seek').value=Math.floor(seconds);
 $('seek').setAttribute('aria-valuetext',timeLabel(seconds));
 $('latency').innerHTML=rtt==null?'Unknown':Math.round(rtt)+' <span>ms</span>';
 $('rate').innerHTML=mbps(rate)+' <span>Mbps</span>';
 $('download').textContent='↓ '+mbps(down)+' Mbps';
 $('upload').textContent='↑ '+mbps(up)+' Mbps';
 const parts=root.querySelectorAll('.split i');
 parts[0].style.width=100*down/(rate||1)+'%';
 parts[1].style.width=100*up/(rate||1)+'%';
 for(const g of groups){
  const value=sample(g,seconds);
  const latency=value.rtt==null?'—':Math.round(value.rtt)+' ms';
  const button=list.get(g);
  button.querySelector('span').textContent=latency;
  button.querySelector('em').textContent=mbps(value.down+value.up);
  if(tags.has(g))tags.get(g).querySelector('span').textContent=latency;
 }
 history($('activity'),story.series,true);
 history($('history'),total,false);
}
function tick(now){
 if(!playing)return;
 if(now-last>=1000/30){
  if(last)seconds=(seconds+Math.min(.3,(now-last)/1000)*Number($('speed').value))%duration;
  last=now;render();
 }
 frame=requestAnimationFrame(tick);
}
function play(on){
 playing=on;last=0;cancelAnimationFrame(frame);
 $('play').setAttribute('aria-label',on?'Pause replay':'Play replay');
 $('play').title=on?'Pause replay':'Play replay';
 $('play').innerHTML='<svg width="20" height="20" viewBox="0 0 20 20" fill="currentColor"><path d="'+(on?'M5 4h3.5v12H5zM11.5 4H15v12h-3.5z':'M6 3l11 7L6 17z')+'"/></svg>';
 if(on)frame=requestAnimationFrame(tick);
}
view=atlas(groups,tags,choose,root);view.redraw(render);
$('seek').oninput=e=>{play(false);seconds=+e.target.value;render()};
$('play').onclick=()=>play(!playing);
$('solo').onclick=()=>{
 solo=!solo;pressed($('solo'),solo);$('solo').textContent=solo?'Show all':'Isolate';render();
};
choose(chosen);
play(!matchMedia('(prefers-reduced-motion: reduce)').matches);
return ()=>{cancelAnimationFrame(frame);view.destroy()};
}
