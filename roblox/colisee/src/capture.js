import * as T from 'three';
import {sampleMesh,gpuProbe} from './mesh-samples.js';
import {captureLights} from './light-tracks.js';
import {settings} from './src/config/settings.js';
import {setAuraCamera} from './src/materials/shots/aura/AuraCore.js';
import {AuraStrikeShot} from './src/abilities/shots/AuraStrikeShot.js';
import {ParticleSystem} from './src/particles/ParticleSystem.js';
import {rng} from './src/utils/rng.js';
const post=async(path,data)=>{const r=await fetch(path,{method:'POST',body:data});if(!r.ok)throw Error(await r.text())};
function geometryIntervals(duration,update){
 const regular=2*Math.ceil(duration*24);
 if(!update)return regular;
 const body=Function.prototype.toString.call(update);
 const params=body.match(/^[^(]*\(\s*([\w$]+)(?:\s*,\s*([\w$]+))?\s*\)/);
 if(!params)return regular;
 const clocks=new Set([params[1],params[2]&&params[2]+'.age']);
 let fastest=0;
 // A floor of the authored time changes the random seed discontinuously.
 // Four samples per seed period limit early/late transitions without asking
 // every smooth phase in the game to decode four times as many poses.
 for(const m of body.matchAll(/\bMath\.floor\(\s*([\w$]+(?:\.age)?)\s*\*\s*(\d+(?:\.\d+)?)\s*\)/g)){
  if(clocks.has(m[1]))fastest=Math.max(fastest,Number(m[2]));
 }
 return Math.max(regular,Math.ceil(duration*Math.min(240,fastest*4)));
}
function isolated(Ability,camera,id){
 const shot=Object.create(Ability.prototype);
 Object.assign(shot,{element:id,ctx:{camera},root:new T.Group(),centre:new T.Vector3(),_disposables:[],_dummiesXZ:{left:{x:-4.287,z:2.475},right:{x:4.287,z:2.475},back:{x:0,z:-4.95}},trails:[],emitRate(){},once(){},lights(){}});
 shot.build();
 return shot;
}
const encode=x=>Math.round(255*Math.min(1,Math.max(0,T.ColorManagement.workingToColorSpace(new T.Color(x,x,x),T.SRGBColorSpace).r)));
function emitSamples(shot,id,timing){
 const result={launch:[],flight:[],hit:[]},systems=[];
 let type='flight',time=0;
 rng.seed(id);
 shot.ctx.particles={get(name,opts){
  const sys=new ParticleSystem({name,...opts});systems.push(sys);
  const original=sys.emit.bind(sys);
  sys.emit=(n,p)=>{
   const first=sys.cursor;original(n,{...p,time});
   for(let j=0;j<n;j++){
    const i=(first+j)%sys.capacity,k=4*i,d=sys.data,read=(a,v)=>Array.from(a.slice(k,k+v));
    const delta=read(d.startSpawn,3).map((x,axis)=>x-p.position.getComponent(axis));
    result[type].push([type==='flight'?time:0,name,...delta,...read(d.velSize,4),d.originLife[k+3],...read(d.colorSeed,4),d.spin[i]]);
   }
  };return sys;
 }};
 shot.buildParticles();shot._fired=new Set();shot.flash=()=>{};shot.impact=()=>{};
 shot.emitRate=function(system,key,...args){if(key.startsWith('trail0.'))AuraStrikeShot.prototype.emitRate.call(this,system,key,...args)};
 shot.once=function(key,at,t,fn){
  if(key!=='launch0'&&key!=='hit0')return;
  type=key==='launch0'?'launch':'hit';
  AuraStrikeShot.prototype.once.call(this,key,at,t,fn);type='flight';
 };
 for(let i=0;i<=Math.ceil((timing.FLIGHT+.02)*120);i++){time=i/120;shot.tick(timing.T_LAUNCH[0]+time,1/120,1)}
 for(const sys of systems)sys.dispose();
 shot.trails=[];shot.once=()=>{};shot.emitRate=()=>{};
 for(const k of Object.keys(result))if(!result[k].length)throw Error('Émission absente '+id+' '+k);
 return result;
}
export async function run({files,timing,only}){
 const rendererCanvas=document.createElement('canvas'),probe=gpuProbe(rendererCanvas),{state,gl}=probe;
 const renderer=new T.WebGPURenderer({canvas:rendererCanvas,context:gl,forceWebGL:true,antialias:false,alpha:true});
 await renderer.init();
 renderer.debug.onShaderError=(gl,p,vs,fs)=>{throw Error('GLSL: '+gl.getProgramInfoLog(p)+' '+gl.getShaderInfoLog(vs)+' '+gl.getShaderInfoLog(fs))};
 renderer.setClearColor(0,0);
 const camera=new T.PerspectiveCamera(42,1,.1,100);camera.position.set(1.7,2.1,10);camera.lookAt(0,.35,0);camera.updateMatrixWorld();setAuraCamera(camera);
 const projInverse=new T.Matrix4().multiplyMatrices(camera.matrixWorld,camera.projectionMatrixInverse);
 const items=[];
 for(const file of files){
  const mod=await import('./src/abilities/shots/'+file);
  const Ability=Object.values(mod).find(A=>A?.prototype instanceof AuraStrikeShot);
  if(!Ability)throw Error('Classe de compétence introuvable '+file);
  const id=Ability.toString().match(/super\(\s*['"]([\w-]+)['"]/u)?.[1];
  if(!id||!settings[id])throw Error('Identifiant ou réglages absents '+file);
  if(only&&only!==id)continue;
  await post('log','Compilation GPU '+id);
  const shot=isolated(Ability,camera,id), result={id,palette:shot.K.palette,trail:shot.K.trail,config:settings[id],timing,phases:{}};
  if (shot.tick !== AuraStrikeShot.prototype.tick) throw Error('Horloge de lumière personnalisée à adapter pour '+id);
  result.lightTracks=captureLights(shot,timing);
  result.emission=emitSamples(shot,id,timing);
  for(const phase of ['wrap','impact']){
   const isWrap=phase==='wrap',group=isWrap?shot.attacks[0].wrap.group:shot.impacts[0].imp.group;
   const scene=new T.Scene();scene.add(group);scene.add(new T.HemisphereLight(0xfff1de,0x44405c,1.3));
   const sun=new T.DirectionalLight(0xfff4e7,2.5);sun.position.set(3,8,4);scene.add(sun);
   const blocks=[];let total=0,distortion=0;
   group.traverse(mesh=>{
    if(!mesh.isMesh)return;
    if(mesh.layers.isEnabled(2)){mesh.visible=false;distortion++;return}
    const b=sampleMesh(mesh,total);total+=b.count;blocks.push(b);mesh.layers.set(0);mesh.frustumCulled=false;
    mesh.onBeforeRender=()=>{state.base=b.offset};mesh.material.forceSinglePass=true;
   });
   if(!total||total>250000)throw Error(id+' '+phase+' nombre de points '+total);
   const width=512,height=Math.ceil(total/width), target=new T.RenderTarget(width,height,{type:T.FloatType,depthBuffer:false});
   target.texture.colorSpace=T.LinearSRGBColorSpace;
   Object.assign(state,{width,height});renderer.setRenderTarget(target);
   const duration=isWrap?timing.CHARGE+timing.FLIGHT+0.12:timing.GONE;
   const intervals=geometryIntervals(duration,isWrap?shot.attacks[0].wrap.update:shot.impacts[0].imp.update);
   const topology={points:total,duration,intervals,distortion,right:new T.Vector3().setFromMatrixColumn(camera.matrixWorld,0).toArray(),up:new T.Vector3().setFromMatrixColumn(camera.matrixWorld,1).toArray(),blocks:blocks.map(b=>({at:b.offset,count:b.count,faces:b.faces,centers:b.centers,add:b.mesh.material.blending===T.AdditiveBlending}))};
   const dataset='data/'+id+'/'+phase+'/';
   await post(dataset+'topology',JSON.stringify(topology));
   let lit=0,peak=0;const vec=new T.Vector4(),light=[];
   shot.lights=(dt,a,b)=>{const l=isWrap?a:b;light.push([l.intensity,l.distance,l.color])};
   for(let f=0;f<=intervals;f++){
    const age=duration*f/intervals,t=timing.T_LAUNCH[0]+(isWrap?-timing.CHARGE:timing.FLIGHT)+age;
    shot.tick(t,duration/intervals,1);
    group.position.set(0,0,0);group.quaternion.identity();group.updateMatrixWorld(true);
    for(const b of blocks){b.sync();b.mesh.geometry=b.sampled}
    const read=async mode=>{state.enabled=true;state.mode=mode;renderer.render(scene,camera);state.enabled=false;const values=await renderer.readRenderTargetPixelsAsync(target,0,0,width,height);return values;};
    const xyz=await read(1),rgba=await read(0);
    for(const b of blocks)b.mesh.geometry=b.original;
    const frame=new Uint8Array(total*10),dv=new DataView(frame.buffer);
    for(const b of blocks){
     const add=b.mesh.material.blending===T.AdditiveBlending;
     for(let i=b.offset;i<b.offset+b.count;i++){
      const k=i*4,off=i*10;
      if(!xyz[k+3]||!b.isActive(i-b.offset))continue;
      vec.fromArray(xyz,k).applyMatrix4(projInverse);vec.multiplyScalar(1/vec.w);
      if(!Number.isFinite(vec.x+vec.y+vec.z)||Math.max(Math.abs(vec.x),Math.abs(vec.y),Math.abs(vec.z))>=127.99)throw Error('Position hors plage '+id+' '+phase+' '+vec.toArray());
      dv.setInt16(off,Math.round(vec.x*256),true);dv.setInt16(off+2,Math.round(vec.y*256),true);dv.setInt16(off+4,Math.round(vec.z*256),true);
      const rgb=[rgba[k],rgba[k+1],rgba[k+2]],alpha=rgba[k+3];
      if(!rgb.every(Number.isFinite)||!Number.isFinite(alpha))throw Error('Couleur GPU non finie '+id);
      const p=Math.max(0,...rgb);peak=Math.max(peak,p);
      const opacity=add?Math.min(1,p)*alpha:alpha;
      for(let j=0;j<3;j++)frame[off+6+j]=encode(Math.max(0,rgb[j])/(add?Math.max(.00001,p):1));
      frame[off+9]=Math.round(255*Math.max(0,Math.min(1,opacity)));
      if(frame[off+9]>8&&p>.02)lit++;
     }
    }
    await post(dataset+f,frame);
   }
   if(!lit||!state.draws)throw Error('Phase entièrement vide '+id+' '+phase);
   result.phases[phase]={points:total,frames:intervals+1,distortion,lit,peak,light};
   await post('log',id+' '+phase+' '+total+' sommets, '+(intervals+1)+' poses, '+lit+' échantillons visibles');
   renderer.setRenderTarget(null);target.dispose();group.removeFromParent();for(const b of blocks)b.dispose();
  }
  for(const o of shot._disposables)o.dispose?.();
  items.push(result);
 }
 await post('done',JSON.stringify(items));renderer.dispose();
}

