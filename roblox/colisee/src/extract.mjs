import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import crypto from 'node:crypto';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {zstdCompressSync} from 'node:zlib';
const here=path.dirname(fileURLToPath(import.meta.url));
const [project,output,only]=process.argv.slice(2);
if(!project||!output)throw Error('node extract.mjs <projet Playground> <destination> [identifiant]');
const src=path.resolve(project), out=path.resolve(output);
const shotDir=path.join(src,'src/abilities/shots');
if(!fs.existsSync(shotDir))throw Error('Dossier src/abilities/shots absent.');
const files=fs.readdirSync(shotDir).filter(f=>f.endsWith('.js')&&/extends\s+AuraStrikeShot\b/.test(fs.readFileSync(path.join(shotDir,f),'utf8')));
if(!files.length)throw Error('Aucun kit AuraStrikeShot. Les classes ShotAbility libres demandent un adaptateur.');
const match=fs.readFileSync(path.join(shotDir,'AuraStrikeShot.js'),'utf8');
function literal(name){const value=match.match(new RegExp('const '+name+' = ([\\d.]+|\\[[\\d., ]+\\]);'));if(!value)throw Error('Durée source non reconnue '+name);return JSON.parse(value[1]);}
const timing=Object.fromEntries(['T_LAUNCH','CHARGE','FLIGHT','HOLD','GONE'].map(k=>[k,literal(k)]));
const three=process.env.THREELIVE_THREE||path.join(here,'node_modules/three');
const chrome=[process.env.CHROME_PATH,...[process.env.PROGRAMFILES,process.env['PROGRAMFILES(X86)'],process.env.LOCALAPPDATA].filter(Boolean).flatMap(dir=>[path.join(dir,'Google/Chrome/Application/chrome.exe'),path.join(dir,'Microsoft/Edge/Application/msedge.exe')])].find(f=>f&&fs.existsSync(f));
if(!chrome)throw Error('Chrome ou Edge requis. Définir CHROME_PATH si nécessaire.');
fs.mkdirSync(out,{recursive:true});
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'ThreeLive-strike-'));
const token=crypto.randomBytes(18).toString('hex'), ids=new Set(), complete=new Set();let timer,browser;
const stages=new Set(['wrap','impact']);
let finish,fail;
const done=new Promise((res,rej)=>{finish=res;fail=rej});
function timeout(){clearTimeout(timer);timer=setTimeout(()=>fail(Error('Conversion sans réponse pendant 3 minutes')),180000);}
const server=http.createServer(async(req,res)=>{
 try{
  const pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
  if(!pathname.startsWith('/'+token+'/')){res.writeHead(404).end();return}
  const name=pathname.slice(token.length+2);
  if(req.method==='POST'){
    if(req.headers.origin!=='http://'+req.headers.host)throw Error('Origine non reconnue');
    let chunks=[],size=0;for await(const c of req){size+=c.length;if(size>128*1024*1024)throw Error('Bloc trop grand');chunks.push(c)}
    const body=Buffer.concat(chunks);timeout();
    if(name==='error'){fail(Error(body.toString()));res.end();return}
    if(name==='log'){console.log(body.toString());res.end();return}
    if(name==='done'){const result=JSON.parse(body);if(!result.length||result.some(item=>!complete.has(item.id+'/wrap')||!complete.has(item.id+'/impact')))throw Error('Catalogue incomplet');fs.writeFileSync(path.join(out,'strike-index.json'),JSON.stringify(result));res.end();finish();return}
    const [,id,phase,n]=name.split('/');
    if(!/^data\/[\w-]+\/(impact|wrap)\/(topology|\d+)$/.test(name)||!stages.has(phase))throw Error('Bloc inconnu');
    const key=id+'/'+phase;
    if(n==='topology'){ids.add(key);fs.mkdirSync(path.join(out,id,phase),{recursive:true})}
    if(!ids.has(key))throw Error('Topologie absente');
    fs.writeFileSync(path.join(out,id,phase,n+'.zst'),zstdCompressSync(body));
    if(n!=='topology')complete.add(key);res.end();return;
  }
  if(name===''){
   res.setHeader('content-type','text/html');
   res.end('<script type="importmap">'+JSON.stringify({imports:{three:'./three/build/three.webgpu.js','three/webgpu':'./three/build/three.webgpu.js','three/tsl':'./three/build/three.tsl.js','three/addons/':'./three/examples/jsm/'}})+'</script><script type="module">import {run} from "./capture.js";try{await run('+JSON.stringify({files,timing,only})+')}catch(e){await fetch("error",{method:"POST",body:String(e.stack||e)})}</script>');return;
  }
  if(name==='src/abilities/shots/ThreeLiveSoloTimeline.js'){
   const pattern=/const T_LAUNCH = \[[\d., ]+\];/g;
   if([...match.matchAll(pattern)].length!==1)throw Error('Horloge du banc à adapter');
   res.setHeader('content-type','text/javascript');
   res.end(match.replace(pattern,'const T_LAUNCH = ['+[timing.T_LAUNCH[0],...timing.T_LAUNCH.slice(1).map(()=> 'Infinity')].join(',')+'];'));return;
  }
  const [base,rest]=name.startsWith('three/')?[three,name.slice(6)]:name.startsWith('src/')?[src,name]:[here,name];
  const file=path.resolve(base,rest);
  if(!file.startsWith(path.resolve(base)+path.sep)||(!name.startsWith('src/')&&!name.startsWith('three/')&&!['capture.js','mesh-samples.js','light-tracks.js'].includes(name))||!fs.existsSync(file)){res.writeHead(404).end();return}
  res.setHeader('content-type','text/javascript; charset=utf-8');fs.createReadStream(file).pipe(res);
 }catch(e){res.writeHead(400).end(String(e));fail(e)}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
try{
 timeout();
 browser=spawn(chrome,['--headless=new','--no-first-run','--disable-extensions','--disable-background-networking','--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-gpu-watchdog','--enable-unsafe-swiftshader','--use-angle=swiftshader','--user-data-dir='+temp,'http://127.0.0.1:'+server.address().port+'/'+token+'/'],{windowsHide:true,stdio:'ignore'});
 browser.on('error',fail);browser.on('exit',code=>fail(Error('Navigateur fermé '+code)));await done;
}finally{clearTimeout(timer);browser?.kill();server.closeAllConnections();server.close();for(let attempt=0;attempt<8;attempt++){try{fs.rmSync(temp,{recursive:true,force:true});break}catch{await new Promise(r=>setTimeout(r,200))}}}

