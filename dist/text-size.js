'use strict';
// Restore text size before the first paint, independently of the color theme.
(() => {
 const key='simpleflow-text-size';
 const sizes=[100,115,125,150,175,200];
 const valid=value=>sizes.includes(Number(value))?Number(value):100;
 let preference=100;
 try{preference=valid(localStorage.getItem(key));}catch{/* Storage may be unavailable. */}
 function apply(){
  document.documentElement.dataset.textSize=String(preference);
  document.documentElement.style.fontSize=`${preference}%`;
  const select=document.getElementById('text-size-select');
  if(select)select.value=String(preference);
  window.dispatchEvent(new Event('simpleflow:text-size'));
 }
 window.SimpleFlowTextSize={sizes,setPreference(value){
  preference=valid(value);
  try{localStorage.setItem(key,String(preference));}catch{/* Keep the selection for this visit. */}
  apply();
 }};
 window.addEventListener('storage',event=>{
  if(event.key===key||event.key===null){preference=valid(event.newValue);apply();}
 });
 apply();
})();
