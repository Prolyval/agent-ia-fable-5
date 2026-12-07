import fs from 'node:fs';
import path from 'node:path';
import {zstdCompressSync,zstdDecompressSync} from 'node:zlib';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
const here=path.dirname(fileURLToPath(import.meta.url));
const [project,data,dest]=process.argv.slice(2);
fs.mkdirSync(dest,{recursive:true});
const index=JSON.parse(fs.readFileSync(path.join(data,'strike-index.json')));
const dsl=await import(pathToFileURL(process.env.THREELIVE_EXPRESSIONS||path.join(here,'expressions.mjs')));
const particleSource=fs.readFileSync(path.join(project,'src/particles/ParticleSystem.js'),'utf8');
const shapeCode=particleSource.slice(particleSource.indexOf('const c = vUv.sub'),particleSource.indexOf('If(mask.lessThanEqual'));
if(!shapeCode.includes('let mask;'))throw Error('Shader des silhouettes non reconnu');
const shapeNames=[...new Set(index.flatMap(k=>k.trail.map(t=>t.shape)))];
const shapeEnum={SOFT:0,SMOKE:1,STREAK:2,LEAF:3,CHIP:4,RING:5};
const args=['vUv','vSeed','shape','ParticleShape','float','length','smoothstep','abs','max','select','clamp','atan','sin'];
const shape=new Function(...args,shapeCode+'\nreturn mask;');
const masks={};
for(const name of shapeNames){
 if(!(name in shapeEnum)||name==='SMOKE')throw Error('Silhouette source à adapter '+name);
 masks[name]=[];
 for(let k=0;k<(name==='CHIP'?8:1);k++){
  const graph=shape(dsl.uv(),dsl.float((k+.5)/8),shapeEnum[name],shapeEnum,...args.slice(4).map(n=>dsl[n]));
  const fn=new Function('e','noise','smooth',dsl.compile([graph],'js').body);
  const bytes=Buffer.alloc(64*64*4,255);
  const smooth=(a,b,x)=>{const s=Math.max(0,Math.min(1,(x-a)/(b-a)));return s*s*(3-2*s)};
  for(let y=0;y<64;y++)for(let x=0;x<64;x++)bytes[(64*y+x)*4+3]=Math.round(255*fn({u:(x+.5)/64,v:1-(y+.5)/64},null,smooth)[0]);
  masks[name].push(zstdCompressSync(bytes).toString('base64'));
 }
}
fs.writeFileSync(path.join(dest,'masks.json'),JSON.stringify(masks));
const read=(dir,k)=>zstdDecompressSync(fs.readFileSync(path.join(dir,k+'.zst')));
for(const kit of index){
 for(const phase of ['wrap','impact']){
  const dir=path.join(data,kit.id,phase),out=path.join(dest,kit.id,phase);
  fs.mkdirSync(out,{recursive:true});
  const top=JSON.parse(read(dir,'topology'));
  const frames=Array.from({length:top.intervals+1},(_,i)=>read(dir,i));
  const seen=new Uint8Array(top.points);
  for(const frame of frames)for(let i=0;i<seen.length;i++)if(frame[i*10+9]>1)seen[i]=1;
  const batches=[],order=[];
  for(const add of [false,true]){
   let batch,map;
   function start(){batch={start:order.length,count:0,add,faces:[],centers:[]};batches.push(batch);map=new Map()}
   function include(v){if(!map.has(v)){order.push(v);map.set(v,++batch.count);batch.centers.push(0)}return map.get(v)}
   for(const block of top.blocks.filter(b=>b.add===add))for(let i=0;i<block.faces.length;i+=3){
    const tri=block.faces.slice(i,i+3).map(v=>v+block.at);
    if(!tri.some(v=>seen[v]))continue;
    if(!batch||batch.faces.length>=36000)start();
    for(const v of tri){
     const slot=include(v);
     if(block.centers)batch.centers[slot-1]=include(block.at+block.centers[v-block.at]);
     batch.faces.push(slot);
    }
   }
  }
  // Two vertices may share a colour ID only when their full RGBA histories
  // are byte-identical across this clip. Never weld positions or normals.
  const colorOrder=[];
  for(const batch of batches){
   const ids=new Map();
   batch.colorStart=colorOrder.length;
   batch.colorRefs=[];
   const signature=Buffer.allocUnsafe(frames.length*4);
   for(let i=0;i<batch.count;i++){
    const vertex=order[batch.start+i];
    frames.forEach((frame,k)=>signature.writeUInt32LE(frame.readUInt32LE(vertex*10+6),k*4));
    const key=signature.toString('base64');
    let ref=ids.get(key);
    if(ref===undefined){ref=ids.size+1;ids.set(key,ref);colorOrder.push(vertex);}
    batch.colorRefs.push(ref);
   }
   batch.colorCount=ids.size;
  }
  let extent=0;
  frames.forEach((frame,k)=>{
   const bytes=Buffer.alloc(order.length*6+colorOrder.length*4);
   order.forEach((v,i)=>{frame.copy(bytes,i*6,v*10,v*10+6);
    for(let j=0;j<3;j++)extent=Math.max(extent,Math.abs(frame.readInt16LE(v*10+2*j))/256)});
   colorOrder.forEach((v,i)=>bytes.writeUInt32LE(frame.readUInt32LE(v*10+6),order.length*6+i*4));
   fs.writeFileSync(path.join(out,k+'.b64'),zstdCompressSync(bytes).toString('base64'));
  });
  const result={layout:2,duration:top.duration,intervals:top.intervals,count:order.length,colorCount:colorOrder.length,batches,extent:extent+.01,right:top.right,up:top.up};
  fs.writeFileSync(path.join(out,'Topology.b64'),zstdCompressSync(Buffer.from(JSON.stringify(result))).toString('base64'));
  kit.phases[phase].nativePoints=order.length;
 }
 fs.writeFileSync(path.join(dest,kit.id,'config.b64'),zstdCompressSync(Buffer.from(JSON.stringify(kit))).toString('base64'));
}
fs.writeFileSync(path.join(dest,'index.json'),JSON.stringify(index));
const digest=createHash('sha256');
for(const name of ['Strikes.luau','Trails.luau','capture.js','extract.mjs','light-tracks.js','mesh-samples.js','organize.mjs'])digest.update(fs.readFileSync(path.join(here,name)));
for(const kit of index){
 digest.update(fs.readFileSync(path.join(dest,kit.id,'config.b64')));
 for(const phase of ['wrap','impact']){
  const dir=path.join(dest,kit.id,phase);
  for(const name of fs.readdirSync(dir).sort())digest.update(fs.readFileSync(path.join(dir,name)));
 }
}
digest.update(fs.readFileSync(path.join(dest,'masks.json')));
fs.writeFileSync(path.join(dest,'build.txt'),digest.digest('hex'));

