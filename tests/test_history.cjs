const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

// Cross the November clock change so both local 1 a.m. observations must survive.
process.env.TZ = 'America/New_York';
const start = Date.UTC(2026, 9, 8, 12) / 1000;
const buckets = Array.from({length:720}, (_, i) => ({
  time:start + 3600*i, bytes:i===719 ? 1234567 : 0, observed:i!==1
}));
let checked;
const reading = {};
const listeners = {};
const context = vm.createContext({
  state:{history:{buckets}},
  document:{
    querySelector:()=>checked,
    getElementById:id=>{assert.equal(id,'history-reading');return reading;},
    addEventListener:(type,listener)=>{listeners[type]=listener;}
  },
  escapeHtml:String, bytes:n=>String(n)
});
vm.runInContext(fs.readFileSync('dist/workspace.js','utf8'), context);
const html = context.historyView();
const hours = html.match(/<input type="radio" name="history-hour"[^>]*>/g);
assert.deepEqual(hours.map(cell=>Number(cell.match(/value="(\d+)"/)[1])), buckets.map(r=>r.time));
assert.match(hours[0],/0 bytes/);
assert.match(hours[1],/No recorded summary/);
assert.match(hours[719],/1,234,567 bytes.* checked data-latest/);
assert.match(html,/719 of 720 hours recorded/);
const fallback = (Date.UTC(2026,10,1,5)/1000-start)/3600;
const repeated = hours.slice(fallback,fallback+2);
assert.equal(repeated.length,2);
assert.notEqual(repeated[0].match(/title="([^"]*)"/)[1],repeated[1].match(/title="([^"]*)"/)[1]);

// Prevent a return to the 720-column flex row that clipped the most recent days.
const rows = html.split('<div class="history-row">').slice(1);
assert.equal(rows.length,31);
for(const row of rows)assert.equal(row.match(/<div>/g).length,24);
const css = fs.readFileSync('dist/workspace.css','utf8');
assert.match(css,/\.history-row\s*\{[^}]*grid-template-columns:[^;}]*repeat\(24,\s*minmax\(0,\s*1fr\)\)/);
assert(!html.includes('history-bars'));
assert(context.miniTimeline(buckets.slice(0,48)).includes('history-bars'));

// A shorter hover label used to move the whole calendar between pointerdown
// and click at the end of a narrow page. Reserve both possible line wraps.
const readout=html.match(/<div class="history-readout">([\s\S]*?)<\/div>/)[1];
assert.match(readout,/<span aria-hidden="true">[^<]*1,234,567 bytes<\/span>/);
assert.match(readout,/<span aria-hidden="true">[^<]*No recorded summary<\/span>/);
assert.match(css,/\.history-readout>\*\s*\{grid-area:1\/1/);
assert.match(css,/\.history-readout>span\s*\{visibility:hidden/);

context.attachHistoryEvents();
const cell = i=>({
  title:hours[i].match(/title="([^"]*)"/)[1],matches:()=>true,
  value:String(buckets[i].time),hasAttribute:attr=>attr==='data-latest' && i===719
});
checked=cell(0);
listeners.input({type:'input',target:checked});
assert.equal(reading.textContent,checked.title);
listeners.pointerover({type:'pointerover',target:cell(1)});
assert.match(reading.textContent,/No recorded summary/);
listeners.pointerout({type:'pointerout',target:cell(1)});
assert.equal(reading.textContent,checked.title);
assert(context.historyView().includes(hours[0].replace('>', ' checked>')));
checked=cell(719);
buckets.shift();
buckets.push({time:start+720*3600,bytes:456,observed:true});
assert.match(context.historyView(),/456 bytes.* checked data-latest/);
console.log('History checks passed for all 720 hours, gaps, daylight saving, focus, and refresh.');
