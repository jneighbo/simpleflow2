import {makeRandom} from './sky.js';
const tau=Math.PI*2;
export function glow(c,x,y,r,color,opacity=1){
 const gradient=c.createRadialGradient(x,y,0,x,y,r);
 gradient.addColorStop(0,color);gradient.addColorStop(.35,color+'55');gradient.addColorStop(1,color+'00');
 c.save();c.globalAlpha*=opacity;c.fillStyle=gradient;c.fillRect(x-r,y-r,r*2,r*2);c.restore();
}
export function flare(c,x,y,r,color,facets=true){
 c.save();c.globalCompositeOperation='lighter';
 glow(c,x,y,r*6,color,.32);
 glow(c,x,y,r*2.3,color,.9);
 if(facets){
  c.beginPath();
  for(let j=0;j<8;j++){
   const a=Math.PI*j/4;
   const s=j%2?.42:j%4?4:2.8;
   c.lineTo(x+Math.cos(a)*s*r,y+Math.sin(a)*s*r);
  }
  c.fillStyle=color+'a0';c.fill();
 }
 c.beginPath();c.arc(x,y,r*.74,0,tau);c.fillStyle='#f8ffff';c.fill();c.restore();
}
function noiseField(rand){
 const pixels=Float32Array.from({length:65536},()=>rand());
 const sm=x=>x*x*(3-2*x);
 const at=(x,y)=>pixels[(x&255)+((y&255)<<8)];
 function noise(x,y){
  const a=Math.floor(x),b=Math.floor(y),dx=sm(x-a),dy=sm(y-b);
  return (at(a,b)*(1-dx)+at(a+1,b)*dx)*(1-dy)+(at(a,b+1)*(1-dx)+at(a+1,b+1)*dx)*dy;
 }
 return (x,y)=>{
  let v=0;
  for(let i=0;i<7;i++){v+=noise(x,y)*.52**i;[x,y]=[1.65*x-1.35*y,1.35*x+1.65*y]}
  return v;
 };
}
// Cache the distant dust and dim stars. Foreground stars use world coordinates.
export function background(width,height,dpr){
 const rand=makeRandom(327),dust=noiseField(rand);
 const result=document.createElement('canvas'),clouds=document.createElement('canvas');
 result.width=width*dpr;result.height=height*dpr;
 const c=result.getContext('2d');c.scale(dpr,dpr);
 const w=clouds.width=Math.min(880,width),h=clouds.height=Math.round(height*w/width);
 const m=clouds.getContext('2d'),image=m.createImageData(w,h),px=image.data;
 for(let j=0;j<h;j++)for(let i=0;i<w;i++){
  const x=i/w-.5,y=j/h-.5,p=4*(i+j*w);
  const f=dust(x*7+9,y*4+7);
  const dist=y+.59*x-.11*Math.sin(10*x)-.32*(f-1);
  const band=Math.exp(-13*dist*dist);
  const g=Math.max(0,dust(14*x+.9*f,10*y+f)-.63);
  const v=(.12+band)*(.08+g*g*.68)*(.74+.44*rand());
  const blue=.5+.5*Math.sin(x*8+y*6+f);
  const base=Math.max(0,1-2.1*(x*x+y*y));
  px[p]=4+base*3+v*(18+27*blue);
  px[p+1]=9+base*7+v*(47-21*blue);
  px[p+2]=22+base*15+v*(77+10*blue);px[p+3]=255;
 }
 m.putImageData(image,0,0);c.drawImage(clouds,0,0,width,height);
 for(let i=0;i<width*height/310;i++){
  const x=rand()*width,y=rand()*height,r=rand()**5;
  c.globalAlpha=.085+rand()*.34;
  c.fillStyle=['#c5dcff','#b9dbfe','#8f99ce','#dce8fc'][i%4];
  c.fillRect(x,y,.4+r*.8,.4+r*.8);
 }
 c.globalAlpha=1;
 const shade=c.createRadialGradient(width/2,height/2,0,width/2,height/2,.62*Math.hypot(width,height));
 shade.addColorStop(0,'#00030e00');shade.addColorStop(.59,'#00030e14');shade.addColorStop(1,'#000410de');
 c.fillStyle=shade;c.fillRect(0,0,width,height);
 return result;
}
