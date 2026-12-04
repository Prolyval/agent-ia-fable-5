import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {zstdDecompressSync} from 'node:zlib';
const here=path.dirname(fileURLToPath(import.meta.url));
const [source,dir,out,lune,plugin,place]=process.argv.slice(2);
if(!source||!dir||!out||!lune)throw Error('node build.mjs <source> <data> <destination> <lune> [base plugin and place]');
function run(command,args){const v=spawnSync(command,args,{stdio:'inherit',windowsHide:true});if(v.error)throw v.error;if(v.status!==0)throw Error(command+' exited '+v.status)}
const root=path.resolve(dir);
fs.mkdirSync(out,{recursive:true});
if(process.env.THREELIVE_REUSE!=='1')run(process.execPath,[path.join(here,'convert.mjs'),source,root]);
const audit=JSON.parse(fs.readFileSync(path.join(root,'audit.json'))),hash=createHash('sha256');
const authoredCore=fs.readFileSync(path.join(source,'js','core.js'),'utf8');
const bloomCall=authoredCore.match(/\bbloom\(\s*sceneColor\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*\)/);
if(!bloomCall)throw Error('The source bloom pass needs an adapter');
const bloom=bloomCall.slice(1).map(Number);
hash.update(JSON.stringify(bloom));
for(const f of ['Runtime.luau','Plugin.luau','Client.luau','ShaderRuntime.luau','ReferenceView.luau','Motion.luau','HDR.luau','Raster.luau','Avatar.luau','LiveMaterials.luau','MaterialWorker.client.luau'])hash.update(fs.readFileSync(path.join(here,f)));
for(const f of ['stage-color.b64','stage-roughness.b64'])hash.update(fs.readFileSync(path.join(root,f)));
const entries=audit.map(row=>{
  const id=row.id,read=name=>fs.readFileSync(path.join(root,name));
  const compressed=read('a'+id+'.b64');
  const data=JSON.parse(zstdDecompressSync(Buffer.from(compressed.toString(),'base64')));
  const maps=data.mats.flatMap((m,i)=>m.side&&!m.mapFrom?[i+1]:[]),caches=data.mats.flatMap((m,i)=>m.cache&&!m.mapFrom?[i+1]:[]),dynamic=data.geos.flatMap((g,i)=>g.dynamic?[i+1]:[]);
  hash.update(compressed).update(read('s'+id+'.luau')).update(read('motion'+id+'.luau')).update(read('frames'+id+'.luau'));
  for(const i of maps)hash.update(read('m'+id+'_'+i+'.b64'));
  for(const i of caches)hash.update(read('c'+id+'_'+i+'.b64'));
  
  for(let i=1;i<=(data.spatialFields??0);i++)hash.update(read('spatial'+id+'_'+i+'.b64'));
  if(data.faceAtlas)hash.update(read('faces'+id+'.b64'));
  return {id,name:data.name,spatialFields:data.spatialFields??0,maps,caches,dynamic,faces:!!data.faceAtlas};
});
fs.writeFileSync(path.join(root,'package-index.json'),JSON.stringify({entries,bloom,build:hash.digest('hex').slice(0,20)}));
run(path.resolve(lune),['run',path.join(here,'pack.luau'),here,root,path.resolve(out),...(plugin&&place?[path.resolve(plugin),path.resolve(place)]:[])]);
