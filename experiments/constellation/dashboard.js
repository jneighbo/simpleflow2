import {simulation} from './app.js';
import {atlas} from './atlas.js';
import {amount,liveGroups,rate} from './live.js';

function button(label){
 const b=document.createElement('button');
 b.type='button';b.textContent=label;return b;
}
function press(el,active){el.setAttribute('aria-pressed',String(active))}
function seriesChart(canvas,series,index){
 const ratio=Math.min(window.devicePixelRatio||1,2);
 const w=canvas.clientWidth,h=canvas.clientHeight;
 canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio);
 const c=canvas.getContext('2d');
 c.scale(ratio,ratio);
 const max=Math.max(1e-12,...series.map(d=>d.up+d.down));
 const step=w/series.length;
 for(let i=0;i<series.length;i++){
  const a=series[i].down/max*(h-3),b=series[i].up/max*(h-3);
  c.globalAlpha=(index==null||index===i) ? .95 : .42;
  c.fillStyle='#51eadb';c.fillRect(i*step,h-a,.84*step,a);
  c.fillStyle='#ffba6e';c.fillRect(i*step,h-a-b,.84*step,b);
 }
 if(index!=null){
  c.globalAlpha=1;c.fillStyle='#fff';
  c.fillRect((index+.5)*step-1,0,2,h);
 }
}
function live(root){
 const $=id=>root.getElementById(id),find=q=>root.querySelector(q);
 const groups=[],tags=new Map(),rows=new Map();
 let data,chosen,selected,solo=false,index=null,timer=null,animation=0,last=0,all=[];
 const motion=matchMedia('(prefers-reduced-motion: reduce)');
 const view=atlas(groups,tags,choose,root,true);
 const range=button('Full range');
 range.id='full';$('speed').replaceWith(range);
 $('unknown').remove();
 find('.hud strong').textContent='Unknown Region';
 find('.hud span').textContent='Latency unavailable · schematic positions';
 $('space').setAttribute('aria-label','Remote endpoints grouped by autonomous system. Positions are schematic. Select a star or use the network list.');
 find('.chartmeta span').textContent='Peak interval';
 find('.columns').innerHTML='<small>Origin</small><small>Volume</small><small>Avg rate</small>';
 $('seek').max=59;
 $('seek').setAttribute('aria-label','Inspect interval');
 $('latency').previousElementSibling.textContent='Volume';
 $('rate').previousElementSibling.textContent='Average rate';
 $('activity').setAttribute('aria-label','Selected download and upload rates by interval');
 const peer=document.createElement('p');peer.id='peer';peer.hidden=true;
 $('picker').after(peer);
 const caption=document.createElement('p');caption.id='scope';find('.roster').append(caption);
 const transit=document.createElement('span');
 transit.id='transit';transit.textContent='Transit excluded';
 transit.title='Neither endpoint matched a local network. Check LAN capture and local network ranges if devices are missing.';
 find('.legend').append(transit);
 const empty=document.createElement('p');empty.id='empty';
 $('sky').append(empty);
 function clock(i){
  const t=new Date(1000*(data.start+(data.end-data.start)*i/60));
  const day=t.toLocaleDateString('en-GB',{day:'2-digit',month:'short'});
  const time=t.toTimeString().slice(0,data.end-data.start<3600?8:5);
  return data.end-data.start>=86400?day+' '+time:time;
 }
 function draw(){
  if(data&&groups.length)view.draw(motion.matches?0:performance.now()/280,chosen,selected,solo);
 }
 function animate(now){
  if(!document.hidden&&now-last>40){last=now;draw()}
  animation=requestAnimationFrame(animate);
 }
 function startMotion(){
  cancelAnimationFrame(animation);
  if(!motion.matches&&groups.length)animation=requestAnimationFrame(animate);
  draw();
 }
 motion.addEventListener('change',startMotion);
 function controls(){
  const playing=timer!==null;
  $('play').innerHTML=playing?'&#10074;&#10074;':'&#9654;';
  $('play').setAttribute('aria-label',playing?'Pause replay':'Play intervals');
  $('play').title=$('play').getAttribute('aria-label');
 }
 function pause(){
  clearInterval(timer);timer=null;controls();
 }
 function choose(group,star=null){
  chosen=group;selected=star;
  const holder=[...group.holders.values()].filter(Boolean).join(' / ');
  $('name').textContent=group.name;
  $('name').title=holder||group.name;
  $('asn').textContent=group.key==='Unresolved'?'No cached ASN':group.key;
  peer.hidden=!star?.ip;
  peer.textContent=star?.ip?[star.ip,star.hostname].filter(Boolean).join('\n'):'';
  const picker=$('picker');
  const focus=picker.contains(root.activeElement);
  picker.replaceChildren();
  for(const item of [null,...group.stars]){
   const b=button(item?String(item.id+1):'All');
   b.title=item?[item.name,item.ip,item.hostname].filter(Boolean).join(' · '):'All '+group.peerCount+' endpoints';
   b.setAttribute('aria-label',b.title);press(b,item===star);
   b.onclick=()=>choose(group,item);
   picker.append(b);
   if(focus&&item===star)b.focus({preventScroll:true});
  }
  for(const g of groups){press(tags.get(g),g===group);press(rows.get(g),g===group)}
  const story=star||group;
  $('peak').textContent=rate(Math.max(...story.series.map(d=>d.down+d.up)));
  $('latency').previousElementSibling.textContent=star?star.name+' volume':'Volume';
  render();
 }
 function render(){
  if(!chosen)return;
  const current=x=>index==null?x.average:x.series[index];
  const interval=index==null?'Full range':clock(index)+' – '+clock(index+1);
  press(range,index==null);
  $('time').textContent=index==null?'':clock(index);
  $('time').title=interval;
  $('seek').value=index??59;
  $('seek').setAttribute('aria-valuetext',interval);
  $('seek').classList.toggle('whole',index==null);
  const story=selected||chosen;
  const {bytes,down,up}=current(story);
  $('latency').textContent=amount(bytes);
  $('latency').title=bytes.toLocaleString()+' bytes';
  $('rate').textContent=rate(down+up);
  $('download').textContent='↓ '+rate(down);$('upload').textContent='↑ '+rate(up);
  const parts=root.querySelectorAll('.split i');
  parts[0].style.width=100*down/(down+up||1)+'%';
  parts[1].style.width=100*up/(down+up||1)+'%';
  for(const g of groups){
   const value=current(g);
   rows.get(g).querySelector('span').textContent=amount(value.bytes);
   rows.get(g).querySelector('em').textContent=rate(value.down+value.up);
   tags.get(g).querySelector('span').textContent=rate(value.down+value.up);
   for(const star of g.stars){
    star.current=current(star);
    star.caption=amount(star.current.bytes)+' · '+rate(star.current.up+star.current.down);
   }
  }
  seriesChart($('history'),all,index);
  seriesChart($('activity'),story.series,index);
  caption.textContent=interval+' · '+chosen.stars.length+' of '+chosen.peerCount+(chosen.peerCount===1?' endpoint':' endpoints')+' shown for '+chosen.name+'. Network totals include all endpoints.';
  draw();
 }
 function update(next){
  if(!next||data===next)return;
  const oldGroup=chosen?.key,oldStar=selected?.key;
  const currentFocus=root.activeElement;
  const focusKey=currentFocus?.dataset.group;
  const focusList=currentFocus?.parentElement?.id;
  if(!data||Math.abs(next.end-next.start-(data.end-data.start))>.1){
   pause();index=null;
  }
  const nextGroups=liveGroups(next,groups);
  data=next;groups.splice(0,groups.length,...nextGroups);
  tags.clear();rows.clear();$('tags').replaceChildren();$('networks').replaceChildren();
  const hasData=!!groups.length;
  transit.hidden=!data.hasTransit;
  empty.textContent=data.hasTransit?'No traffic matched a local network in this range. Check LAN capture and local network ranges.':'No internet traffic in this range. Try a longer time range.';
  empty.hidden=hasData;
  for(const el of [find('.inspection'),find('.transport'),find('.columns'),$('space'),find('.tools'),find('.hint')])el.hidden=!hasData;
  const plotted=groups.reduce((s,g)=>s+g.stars.length,0);
  $('count').textContent=plotted+(plotted===1?' star':' stars');
  find('footer').textContent=groups.length+' of '+data.count+' network groups · '+data.used.toLocaleString()+' internet flow directions · '+amount(data.volume)+' across all groups. The timeline covers the displayed networks in 60 equal receipt-time intervals.'+
   (data.hasTransit?' Transit flows have no identified local endpoint. Check LAN capture and local network ranges if devices are missing.':'');
  if(!hasData){
   view.clearHover();peer.textContent='';peer.hidden=true;
   chosen=null;selected=null;caption.textContent='No matching downloads or uploads.';pause();startMotion();return;
  }
  all=Array.from({length:60},(_,k)=>groups.reduce((v,g)=>({up:v.up+g.series[k].up,down:v.down+g.series[k].down}),{up:0,down:0}));
  [...find('.ticks').children].forEach((el,i)=>el.textContent=clock(i*20));
  for(const g of groups){
   for(const [map,id] of [[tags,'tags'],[rows,'networks']]){
    const b=button('');
    b.innerHTML=id==='tags'?'<b></b><span></span>':'<b></b><span></span><em></em>';
    b.querySelector('b').textContent=g.label;
    b.dataset.group=g.key;b.title=g.name+' · '+g.key;
    b.onclick=()=>choose(g);
    $(id).append(b);map.set(g,b);
    if(focusKey===g.key&&focusList===id)b.focus({preventScroll:true});
   }
  }
  const g=groups.find(group=>group.key===oldGroup)||groups[0];
  choose(g,g.stars.find(star=>star.key===oldStar)||null);
  startMotion();
 }
 view.redraw(render);
 $('seek').oninput=()=>{pause();index=+$('seek').value;render()};
 range.onclick=()=>{pause();index=null;render()};
 $('play').onclick=()=>{
  if(timer!==null){pause();return}
  index=index==null||index===59?0:index+1;render();
  timer=setInterval(()=>{
   if(index===59){pause();return}
   index++;render();
  },1000);
  controls();
 };
 $('solo').onclick=()=>{
  solo=!solo;press($('solo'),solo);$('solo').textContent=solo?'Show all':'Isolate';draw();
 };
 return {update,stop(){
  pause();cancelAnimationFrame(animation);motion.removeEventListener('change',startMotion);view.destroy();
 }};
}

export function createConstellations(demo){
 const element=document.createElement('div');
 const root=element.attachShadow({mode:'open'});
 element.className=demo?'simulation':'measured';
 root.innerHTML='<style>'+STYLE+'</style><div class="shell">'+PANEL+'</div>';
 const controller=demo?{update(){},stop:simulation(root)}:live(root);
 return {element,...controller};
}
