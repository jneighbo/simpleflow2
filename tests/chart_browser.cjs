// Optional layout checks. Run with Node and Playwright installed. No collector required.
const assert=require('node:assert/strict');
const path=require('node:path');

async function checkCharts(page){
 const origin='http://charts.invalid';
 const serve=route=>{
  const url=new URL(route.request().url());
  if(url.origin!==origin||!/^\/[a-z0-9._-]*$/.test(url.pathname))return route.abort();
  return route.fulfill({path:path.join(__dirname,'../dist',url.pathname==='/'?'index.html':url.pathname)});
 };
 await page.route('**/*',serve);
 try{
  const settle=()=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
  const chart=page.locator('#traffic-chart'),tip=page.locator('#chart-tip');
  await page.goto(origin+'/?demo=1#overview?minutes=43200');
  await chart.waitFor();
  await page.locator('[data-action=pause]').click();
  for(const [width,size] of [[1440,100],[1440,115],[960,150],[390,115],[320,200]]){
   await page.setViewportSize({width,height:1000});
   await page.locator('#text-size-select').selectOption(String(size));
   for(const mode of ['bandwidth','flows']){
    await page.locator('[data-chart='+mode+']').click();
    await page.mouse.move(0,0);
    await settle();
    await chart.scrollIntoViewIfNeeded();
    const box=await chart.boundingBox();
    await page.mouse.move(box.x+box.width-1,box.y+box.height/2);
    await settle();
    for(const refresh of [false,true]){
     if(refresh){
      // Use the real poll callback path without moving the cursor or waiting five seconds.
      await page.evaluate(()=>loadData(false,true));
      await settle();
     }
     const tag=[width,size,mode,refresh].join('/');
     assert(await tip.isVisible(),tag);
     assert.equal(await tip.getAttribute('data-index'),'47',tag);
     const reading=await tip.boundingBox(),current=await chart.boundingBox();
     assert(reading.y+reading.height<=current.y,tag+' obscured the plot');
     assert(Math.abs(current.y-box.y)<1,tag+' moved the plot');
     const problems=await tip.evaluate(el=>{
      const errors=[];
      const bounds=el.getBoundingClientRect();
      const text=Array.from(el.querySelectorAll('strong,small'),e=>{
       const range=document.createRange();
       range.selectNodeContents(e);
       return range.getBoundingClientRect();
      });
      for(const [i,a] of text.entries()){
       if(a.left<bounds.left||a.right>bounds.right||a.top<bounds.top||a.bottom>bounds.bottom)errors.push('clipped');
       if(text.slice(i+1).some(b=>a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top))errors.push('overlap');
      }
      return errors;
     });
     assert.deepEqual(problems,[],tag);
    }
   }
  }
  console.log('Browser chart checks passed across desktop and mobile, including stationary refresh.');
 }finally{
  await page.goto('about:blank');
  await page.unroute('**/*',serve);
 }
}
module.exports=checkCharts;
if(require.main===module){
 (async()=>{
  const browser=await require('playwright').chromium.launch({channel:'chrome'});
  try{await checkCharts(await browser.newPage({reducedMotion:'reduce'}));}
  finally{await browser.close();}
 })().catch(e=>{console.error(e);process.exitCode=1;});
}
