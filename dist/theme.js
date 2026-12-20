'use strict';
// Apply the saved preference before styles render to avoid a light flash.
(() => {
 const key='simpleflow-theme';
 const system=window.matchMedia('(prefers-color-scheme: dark)');
 const options=[
  {id:'light',label:'Light',color:'#f4f6f4'},
  {id:'dark',label:'Dark',color:'#111b19'},
  {id:'ocean',label:'Ocean',color:'#f3f6fb'},
  {id:'midnight',label:'Midnight',color:'#111322'},
  {id:'system',label:'System'}
 ];
 const valid=value=>options.some(option=>option.id===value)?value:'light';
 let preference='light';
 try{preference=valid(localStorage.getItem(key));}catch{/* Storage may be unavailable. */}
 function apply(){
  const theme=preference==='system'?(system.matches?'dark':'light'):preference;
  document.documentElement.dataset.theme=theme;
  document.documentElement.dataset.themePreference=preference;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content',options.find(option=>option.id===theme).color);
  const select=document.getElementById('theme-select');
  if(select)select.value=preference;
 }
 window.SimpleFlowTheme={options,setPreference(value){
  preference=valid(value);
  try{localStorage.setItem(key,preference);}catch{/* Keep the selection for this visit. */}
  apply();
 }};
 system.addEventListener('change',()=>{if(preference==='system')apply();});
 window.addEventListener('storage',event=>{
  if(event.key===key||event.key===null){preference=valid(event.newValue);apply();}
 });
 apply();
})();
