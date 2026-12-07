import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
const here=path.dirname(fileURLToPath(import.meta.url));
const [project,luneArg]=process.argv.slice(2);
if(!project)throw Error('node serve.mjs <path to aura-tiers> [lune.exe]');
let source=path.resolve(project);
if(fs.existsSync(path.join(source,'vfx-playground-2/src/abilities/shots')))source=path.join(source,'vfx-playground-2');
const strike=fs.existsSync(path.join(source,'src/abilities/shots')), lune=path.resolve(luneArg??path.join(here,'lune.exe'));
if(!strike&&!fs.existsSync(path.join(source,'js/auras')))throw Error('Choisir vfx-playground-2 ou aura-tiers');
if(!fs.existsSync(lune))throw Error('Lune absent');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'ThreeLive-build-'));
let job=null;
function build(){
  if(job&&!job.ready&&!job.error)return;
  job={id:randomUUID(),ready:false,error:null};
  const item=job;
  const proc=spawn(process.execPath,strike?[path.join(here,'import-strikes.mjs'),source,root,lune]:[path.join(here,'build.mjs'),source,root,root,lune],{windowsHide:true,stdio:['ignore','inherit','pipe']});
  let error='';
  proc.stderr.on('data',v=>{error=(error+v).slice(-1800)});
  proc.on('error',e=>{item.error=e.message});
  proc.on('close',code=>{
    if(code!==0){item.error=error||'Build failed '+code;return}
    try{item.blob=fs.readFileSync(path.join(root,'module.rbxm')).toString('base64');item.parts=Math.ceil(item.blob.length/270000);item.ready=true}
    catch(e){item.error=e.message}
  });
}
http.createServer((req,res)=>{
  const reply=(status,data)=>{res.writeHead(status,{'Cache-Control':'no-store','Content-Type':'text/plain'});res.end(data)};
  if(req.headers.host!=='127.0.0.1:49334'||req.headers.origin||req.headers['sec-fetch-site'])return reply(403,'Local Studio only');
  if(req.method==='POST'&&req.url==='/build'){req.resume();build();return reply(200,JSON.stringify({job:job.id}))}
  const [base,token,index]=req.url.slice(1).split('/');
  if(req.method!=='GET'||!job||token!==job.id)return reply(404,'Unknown job');
  if(base==='status')return reply(200,JSON.stringify({ready:job.ready,parts:job.parts,error:job.error}));
  if(base==='pack'&&job.ready&&/^\d+$/.test(index)&&Number(index)<job.parts)return reply(200,job.blob.slice(Number(index)*270000,(Number(index)+1)*270000));
  reply(404,'Unknown part');
}).listen(49334,'127.0.0.1',()=>console.log('Three Live ready on 127.0.0.1:49334'));