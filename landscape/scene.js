import {landscape} from './relief.js';
import {nameGroups,demoGroups} from './networks.js';
import markup from './panel.html';
import style from './panel.css';

export function createLandscape(){
 const element=document.createElement('div');
 const root=element.attachShadow({mode:'open'});
 root.innerHTML='<style>'+style+'</style>'+markup;
 const $=id=>root.getElementById(id);
 let data,groups=[],active=0,minute=14,animation=0,travel=14,playing=false;
 const draw=landscape($('relief'),$('labels'),choose,clockAt,size);
function size(n){
 const u=Math.min(5,Math.floor(Math.log10(Math.max(1,n))/3));
 return Number((n/1000**u).toFixed(1))+' '+['B','KB','MB','GB','TB','PB'][u];
}
function clockAt(i){return clock(i,true)}
const clock=(i,short=false)=>{
 const date=new Date((data.start+i*(data.end-data.start)/15)*1000);
 if(data.end-data.start>86400)return date.toLocaleDateString('en-GB',{day:'2-digit',month:'2-digit'})+(short?'':' '+date.toTimeString().slice(0,5));
 return date.toTimeString().slice(0,short?5:8);
};
function bars(el,b,max){
 for(const [dir,col] of (el.tagName==='EM'?[['down','#31dccc'],['up','#ffaa64']]:[['up','#ffaa64'],['down','#31dccc']])){
  const part=document.createElement('i');
  part.style.background=col;
  part.style[el.tagName==='EM'?'width':'height']=b[dir]/max*100+'%';
  el.append(part);
 }
}
function renderDetails(){
 const g=groups[active],d=$('details');
 [...$('networks').children].forEach((el,i)=>{const b=groups[i].bins[minute];el.querySelector('output').textContent=size(b.down+b.up)});
 $('time').textContent='Slice · '+clock(minute,true);
 $('range').value=minute;
 $('range').setAttribute('aria-valuetext',clock(minute)+' – '+clock(minute+1));
 [...$('track').querySelectorAll('div')].forEach((b,i)=>b.classList.toggle('current',i===minute));
 if(!g){d.textContent='No networks to inspect.';return}
 d.innerHTML='<small id="identity"></small><h2 id="name"></h2><p id="holder"></p><div id="amount"></div><p id="window"></p><div id="spark"></div><div class="spread split"><span class="in"></span><span class="out"></span></div>';
 $('identity').textContent=g.key;
 $('name').textContent=g.name;
 $('holder').textContent=[...g.holders].map(([asn,holder])=>(g.holders.size>1?'AS'+asn+' · ':'')+(holder||'Holder unavailable')).join(' / ')||'No cached origin available. Unresolved records are pooled.';
 const b=g.bins[minute];
 $('amount').textContent=size(b.down+b.up);
 $('window').textContent=clock(minute)+' – '+clock(minute+1)+' · selected slice';
  const band=document.createElement('div');band.className='band';
 const sum=b.down+b.up;
 const splitBar=document.createElement('em');
 band.append(splitBar);bars(splitBar,b,sum||1);
 const pct=n=>sum?Number((100*n/sum).toFixed(1))+'%':'—';
 const shares=document.createElement('div');shares.className='spread split';
 shares.innerHTML='<span class="in">↓ '+pct(b.down)+' download</span><span class="out">↑ '+pct(b.up)+' upload</span>';
 d.append(band,shares);
 const spark=$('spark');
 const peak=Math.max(1,...g.bins.map(x=>x.up+x.down));
 g.bins.forEach((bin,i)=>{
  const column=document.createElement('div');bars(column,bin,peak);
  column.style.opacity=i===minute?'1':'.46';
  spark.append(column);
 });
 d.querySelector('.in').textContent='↓ '+b.down.toLocaleString('en-US')+' B';
 d.querySelector('.out').textContent='↑ '+b.up.toLocaleString('en-US')+' B';
}
function choose(i){
 active=i;
 for(const id of ['labels','networks']){
  [...$(id).children].forEach((b,j)=>{b.classList.toggle('active',i===j);b.setAttribute('aria-pressed',i===j)});
 }
 renderDetails();draw(groups,active,travel);
}
function stop(){
 cancelAnimationFrame(animation);playing=false;$('play').textContent='▶ Play';
}
function seek(i,play=false){
 stop();playing=play;
 if(play)$('play').textContent='Ⅱ Pause';
 minute=i;renderDetails();
 const from=travel,start=performance.now();
 const duration=matchMedia('(prefers-reduced-motion: reduce)').matches?0:Math.min(520,170+Math.abs(i-from)*30);
 function tick(now){
  const f=duration?Math.min(1,(now-start)/duration):1;
  if(travel!==i){travel=f===1?i:from+(i-from)*f*f*(3-2*f);draw(groups,active,travel)}
  if(f<1||playing&&now-start<990)animation=requestAnimationFrame(tick);
  else if(playing&&minute<14)seek(minute+1,true);
  else stop();
 }
 animation=requestAnimationFrame(tick);
}
$('range').oninput=e=>seek(+e.target.value);
$('play').onclick=()=>playing?seek(minute):seek(minute===14?0:minute+1,true);
function update(next,demo){
 if(next===data)return;
 const key=groups[active]?.key;
 const all=demo?demoGroups(next):next.rows.map(g=>({...g,holders:new Map(g.holders)}));
 nameGroups(all);
 const initial=!groups.length||next.end-next.start!==data.end-data.start;
 const focus=root.activeElement;
 data=next;groups=all.slice(0,6);
 active=Math.max(0,groups.findIndex(g=>g.key===key));
 if(initial||!groups.length){
  stop();
  const values=groups[0]?.bins.map(b=>b.down+b.up);
  minute=travel=values?values.indexOf(Math.max(...values)):14;
 }
 $('play').disabled=$('range').disabled=!groups.length;
 const count=demo?all.length:data.count;
 const volume=demo?all.reduce((n,g)=>n+g.bytes,0):data.volume;
 const width=(next.end-next.start)/15;
 $('scope').textContent=(demo?'Simulated traffic':data.used.toLocaleString()+' internet flow directions')+' · '+size(volume)+' total · '+(width<60?Number(width.toFixed(1))+' s':Number((width/60).toFixed(2))+' min')+' per slice. '+(demo?'':'Grouped by cached AS origins.');
 $('shown').textContent=groups.length+' of '+count+' groups';
 $('labels').replaceChildren();$('networks').replaceChildren();
 $('empty').hidden=!!groups.length;
 $('first').textContent=clock(0);$('last').textContent=clock(15);
 groups.forEach((g,i)=>{
  const b=document.createElement('button'),row=document.createElement('button');
  b.textContent=g.label;
  b.dataset.list='labels';row.dataset.list='networks';
  b.dataset.key=row.dataset.key=g.key;

  b.title=row.title=g.label+' · '+g.key;
  row.innerHTML='<div><span></span><em></em></div><b></b><output></output>';

  row.querySelector('span').textContent=g.label;
  row.querySelector('b').textContent=size(g.bytes);
  const down=g.bins.reduce((s,b)=>s+b.down,0);
  bars(row.querySelector('em'),{down,up:g.bytes-down},groups[0].bytes);
  b.onclick=row.onclick=()=>choose(i);
  $('labels').append(b);$('networks').append(row);
 });
 $('scale').textContent=groups.length?'0  —  '+size(groups[0].bytes)+' · full range':'No groups';
 const bins=Array.from({length:15},(_,i)=>groups.reduce((agg,g)=>({down:agg.down+g.bins[i].down,up:agg.up+g.bins[i].up}),{down:0,up:0}));
 const max=Math.max(1,...bins.map(b=>b.down+b.up));
 $('track').querySelectorAll('div').forEach(el=>el.remove());
 for(const b of bins){
  const bar=document.createElement('div');bars(bar,b,max);
  $('track').insertBefore(bar,$('range'));
 }
 choose(active);
 if(focus&&['labels','networks'].includes(focus.dataset.list)){
  const list=$(focus.dataset.list);
  [...list.children].find(el=>el.dataset.key===focus.dataset.key)?.focus({preventScroll:true});
 }
}
return {element,update,stop};
}
