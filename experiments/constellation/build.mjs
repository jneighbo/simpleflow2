import {build} from 'esbuild';
import {readFileSync as read,writeFileSync,mkdirSync} from 'node:fs';
const out=await build({stdin:{contents:"import {simulation} from './app.js'; simulation();",resolveDir:process.cwd()},bundle:true,write:false,minify:true,format:'iife'});
const html=read('page.html','utf8').replace('<!--styles-->',()=>'<style>'+read('sky.css','utf8')+'</style>')
 .replace('<!--script-->',()=>'<script>'+out.outputFiles[0].text.replaceAll('</script','<\\/script')+'</script>\n<!--'+read('node_modules/three/LICENSE','utf8')+'-->');
mkdirSync('../../dist/constellation',{recursive:true});
writeFileSync('../../dist/constellation/index.html',html);

// The dashboard and the offline simulation share geometry, markup, and styling.
const page=read('page.html','utf8');
const panel=page.slice(page.indexOf('<div class="legend">'),page.indexOf('</main>')).replace('</div>\n </div>','</div>');
const css=read('sky.css','utf8').replace(':root',':host').replaceAll('@media','@container');
await build({entryPoints:['dashboard.js'],bundle:true,minify:true,format:'esm',outfile:'../../dist/constellations.js',
 define:{PANEL:JSON.stringify(panel),STYLE:JSON.stringify(css+'\n'+read('dashboard.css','utf8'))}});
