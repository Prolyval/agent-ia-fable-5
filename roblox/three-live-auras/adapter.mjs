import {instrument} from './motion.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const here=path.dirname(fileURLToPath(import.meta.url));
function between(text,start,end) {
  const a=text.indexOf(start),b=text.indexOf(end,a+start.length);
  if(a<0||b<0) throw Error('Unsupported source kit: '+start+' / '+end);
  return text.slice(a,b);
}
function declaration(text,name) {
  const start='export function '+name+'(';
  return between(text,start,'\n}')+'\n}';
}
export async function adapt(source) {
  const scratch=path.join(here,'.adapter');fs.mkdirSync(scratch,{recursive:true});
  const dst=fs.mkdtempSync(path.join(scratch,'build-'));
  process.once('exit',()=>{if(path.dirname(path.resolve(dst))===scratch&&path.basename(dst).startsWith('build-'))fs.rmSync(dst,{recursive:true,force:true})});
  const files=fs.readdirSync(path.join(source,'js','auras')).filter(x=>x.endsWith('.js')).sort();
  for(const d of ['kit','auras'])fs.mkdirSync(path.join(dst,d),{recursive:true});
  const read=p=>fs.readFileSync(path.join(source,'js',p),'utf8');
  const write=(p,s)=>fs.writeFileSync(path.join(dst,p),(p==='core.js'||p==='kit/noise.js'?s:instrument(s,p)).replaceAll("'three/tsl'","'"+pathToFileURL(path.join(here,'expressions.mjs')).href+"'"));
  const raw=read('core.js'),main=read('main.js');
  const core=raw.slice(0,raw.indexOf('export const params'))+
    "\nimport {input} from 'three/tsl';\nexport const camera=new THREE.PerspectiveCamera(); camera.position.set(0,5.6,22); camera.updateMatrixWorld();\n"+
    "export const scene=new THREE.Scene();\nexport const G={level:input('level'),rim:vec3(input('rx'),input('ry'),input('rz'))};\n"+
    between(raw,'scene.add(new THREE.HemisphereLight','export const auraLight')+
    between(raw,'export const auraLight','scene.add(backLight);')+'scene.add(backLight);\n'+
    declaration(raw,'stoneMaterial')+'\n'+declaration(raw,'sigil').replace('mesh.renderOrder = 2;', 'mesh.userData.sigilRadius=radius;mesh.renderOrder = 2;')+'\n'+declaration(raw,'crystalMaterial')+
    '\nexport function groundEmission(look,radius=look.floorR*2.7){const G={level:input("level"),rim:uniform(new THREE.Color(look.rim)),crackCol:uniform(new THREE.Color(look.crackCol)),floorR:float(look.floorR),floorGlow:float(look.floorGlow),crack:float(look.crack)};\n'+
    between(raw,'const floorMat =','const floorMesh =').replace('const p = positionWorld.xz;', 'const p = uv().sub(0.5).mul(vec2(radius*2,-radius*2));')+
    '\nconst m=vfxMat(); const edge=float(1).sub(smoothstep(.86,1,length(uv().sub(.5)).mul(2))); m.fragmentNode=vec4(floorMat.emissiveNode.mul(edge),1); const g=new THREE.PlaneGeometry(radius*2,radius*2);g.rotateX(-Math.PI/2);const mesh=new THREE.Mesh(g,m);mesh.position.y=.006;mesh.userData.environment=true;mesh.userData.referenceFloor=[floorMat.colorNode,floorMat.roughnessNode,floorMat.emissiveNode];return mesh;}'+
    '\nexport function sourceLights(a){const L=a.look,lv=1,ui={power:1};\n'+
    between(main,'auraLight.color.set','scene.background.copy')+
    '\nreturn [auraLight,backLight].map(l=>({p:l.position.toArray(),color:l.color.getHexString(),intensity:l.intensity,distance:l.distance,decay:l.decay}));}';
  const fogMatch=raw.match(/new THREE\.Fog\('[^']+',\s*([\d.]+),\s*([\d.]+)\)/);
  if(!fogMatch)throw Error('Missing stage fog');
  write('core.js',core+`\nexport function sceneLighting(){const h=scene.children.find(x=>x.isHemisphereLight),k=scene.children.find(x=>x.isDirectionalLight);return {sky:h.color.getHexString(),ground:h.groundColor.getHexString(),hemisphereIntensity:h.intensity,key:k.color.getHexString(),keyIntensity:k.intensity,direction:k.position.clone().sub(k.target.position).normalize().toArray(),fog:[${Number(fogMatch[1])},${Number(fogMatch[2])}]};}`);
  let kit=read('kit/tsl.js');
  const original=between(kit,"  const aCorner = attribute('aCorner'","  return mesh;");
  kit=kit.replace(original,`  const mesh = new THREE.Mesh(g, vfxMat({ additive }));
  mesh.userData.field = { place, shade, seeds: Array.from({length:count}, (_,i)=>seed[i*4]) };
`);
  kit=kit.replace('export const uTime = uniform(0);',"import {input} from 'three/tsl';\nexport const uTime = input('t');");
  write('kit/tsl.js',kit);
  write('kit/fx.js',read('kit/fx.js'));
  const noise=read('kit/noise.js');
  if(!noise.includes('export const snoise = Fn('))throw Error('Missing source noise function');
  write('kit/noise.js',"import {noise3 as snoise,recordField} from 'three/tsl'; export {snoise};\n"+noise.replace('export const snoise = Fn(','export const referenceNoise = Fn(').replace('export const fbm3 = Fn(', 'export const originalFbm3 = Fn(')+"\nexport const fbm3=p=>recordField('fbm3',originalFbm3(p),p);\n");
  for(const file of files)write('auras/'+file,read('auras/'+file));
  const module=p=>import(pathToFileURL(path.join(dst,p)).href);
  return {files,load:file=>module('auras/'+file),core:await module('core.js'),noise:await module('kit/noise.js')};
}
