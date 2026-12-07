import fs from 'node:fs';
import path from 'node:path';
import {zstdCompressSync} from 'node:zlib';
import * as T from 'three';
import {motion} from './motion.mjs';
import {adapt} from './adapter.mjs';
import {compile, input, float, vec2, vec3, vec4, uv, planarQuad, specializeTime} from './expressions.mjs';
import {angularMotion} from './angular-motion.mjs';
import {spatialFields} from './spatial-fields.mjs';
import {generateFrame,noisePrelude} from './frame-compiler.mjs';
import {pixel,smooth} from './colour.mjs';

const [source,output]=process.argv.slice(2);
if(!source||!output)throw Error('node convert.mjs <aura-tiers folder> <output folder>');
fs.mkdirSync(output,{recursive:true});
const kit=await adapt(path.resolve(source));
const coreSource=fs.readFileSync(path.join(source,'js/core.js'),'utf8'),mainSource=fs.readFileSync(path.join(source,'js/main.js'),'utf8');
const number=(s,re)=>{const a=s.match(re);if(!a)throw Error('Missing source setting '+re);return Number(a[1])};
const bloom=coreSource.match(/bloom\(sceneColor,\s*([\d.]+),\s*([\d.]+),\s*([\d.]+)\)/);
if(!bloom)throw Error('Unsupported source bloom');
const post={bloom:bloom.slice(1).map(Number),exposure:number(coreSource,/toneMappingExposure\s*=\s*([\d.]+)/),
  contrast:number(coreSource,/contrast: uniform\(([\d.]+)/),saturation:number(coreSource,/saturation: uniform\(([\d.]+)/),
  vignette:number(coreSource,/vignette: uniform\(([\d.]+)/),flash:number(coreSource,/flash: uniform\(([\d.]+)/),
  fadeIn:number(mainSource,/target \? dt \/ ([\d.]+)/),fadeOut:number(mainSource,/: -dt \/ ([\d.]+)/)};

const round=x=>Math.round(x*10000)/10000;
const scalarNoise=kit.noise.referenceNoise(vec3(input('x'),input('y'),input('z')));
const noiseJs=new Function('e',compile([scalarNoise],'js').body);
const noise=(x,y,z)=>noiseJs({x,y,z})[0];
const noiseCode=compile([scalarNoise],'luau').body.replaceAll('e.x','x').replaceAll('e.y','y').replaceAll('e.z','z');
const libraries='--!native\n--!optimize 2\nlocal function f32(x) return vector.create(x,0,0).x end\nlocal function maxNum(a,b) if a~=a then return b elseif b~=b then return a end return math.max(a,b) end\nlocal function minNum(a,b) if a~=a then return b elseif b~=b then return a end return math.min(a,b) end\nlocal function smooth(a,b,v)\n local s=math.clamp((v-a)/(b-a),0,1)\n return s*s*(3-2*s)\nend\nlocal function noise(x,y,z)\n'+noiseCode+'\nend\n';
const audit=[];
const usedInputs=new Set(['level','u','v','t','du','dv','aBright','seed','idx','life','rx','ry','rz','lx','ly','lz','px','py','pz','nx','ny','nz','cx','cy','cz']);
for(const key of [...usedInputs])for(let q=1;q<=3;q++)usedInputs.add(key+'Q'+q);
for(let i=0;i<8;i++)usedInputs.add('k'+i);
function compressed(filename,data) {fs.writeFileSync(path.join(output,filename),zstdCompressSync(data).toString('base64'))}
function centerEnv(rim) {
  return {level:1,u:.5,v:.5,t:0,du:1/256,dv:1/256,lx:0,ly:0,lz:0,px:0,py:0,pz:0,nx:0,ny:0,nz:1,
    cx:0,cy:5.6,cz:22,seed:.5,idx:0,life:.5,aBright:1,rx:rim.r,ry:rim.g,rz:rim.b};
}
function referenceFloor(look){
  const floor=kit.core.groundEmission(look,24),side=384;
  const evaluate=new Function('e','noise','smooth',compile(floor.userData.referenceFloor,'js').body);
  const e=centerEnv(new T.Color(look.rim));e.du=e.dv=1/side;
  const albedo=Buffer.alloc(side*side*4),rough=Buffer.alloc(side*side*4);
  for(let y=0;y<side;y++)for(let x=0;x<side;x++){
    e.u=(x+.5)/side;e.v=1-(y+.5)/side;planarQuad(e);const c=evaluate(e,noise,smooth),off=4*(y*side+x);
    for(let i=0;i<3;i++){albedo[off+i]=Math.round(255*T.ColorManagement.workingToColorSpace(new T.Color(c[i],c[i],c[i]),T.SRGBColorSpace).r);rough[off+i]=Math.round(255*Math.min(1,Math.max(0,c[3])))}
    albedo[off+3]=255;rough[off+3]=255;
  }
  compressed('stage-color.b64',albedo);compressed('stage-roughness.b64',rough);
}
for(const file of kit.files) {
  const mod=await kit.load(file), creators=Object.keys(mod).filter(k=>k.startsWith('create'));
  if(creators.length!==1)throw Error('Expected one aura factory in '+file);
  const a=mod[creators[0]](), id=a.id, env=centerEnv(new T.Color(a.look.rim));
  if(audit.length===0)referenceFloor(a.look);
  if(!Number.isSafeInteger(id)||id<1||audit.some(other=>other.id===id)||typeof a.name!=='string')throw Error('Missing or duplicate aura ID/name in '+file);
  a.group.add(kit.core.groundEmission(a.look));
  a.update(0,0,1,0);a.group.updateMatrixWorld(true);
  const mats=[],nodes=[],geos=[],objs=[],fields=[],dynamics=[],shaderFns=[],programMap=new Map(),templates=new Map(),geoMap=new Map(),mapCache=new Map();
  function program(components) {
    const lua=compile(components,'luau'), key=lua.body;
    if(programMap.has(key))return programMap.get(key);
    const js=compile(components,'js');
    for(const key of js.inputs)if(!usedInputs.has(key))throw Error(file+': unsupported input '+key);
    const fn=new Function('e','noise','smooth',js.body);
    const prog={id:shaderFns.length+1, components,inputs:js.inputs, operations:js.operations, eval:js.inputs.some(k=>k.includes('Q'))?e=>fn(planarQuad(e),noise,smooth):e=>fn(e,noise,smooth),body:lua.body};
    programMap.set(key,prog);shaderFns.push(prog);return prog;
  }
  function makeMap(mat,prog,e,side,split=false) {
    const key=[prog.id,mat.kind,mat.add,side,split,e.t,e.seed,e.life].join('/');
    const same=mapCache.get(key);
    if(same){mat.mapFrom=same.i;for(const k of ['side','anchor','cache','compute','cover','tones'])mat[k]=same[k];return}
    mapCache.set(key,mat);
    const data=Buffer.alloc(side*side*4);
    e.du=e.dv=1/side;
    let staticFn,cache;
    if(mat.moving&&!mat.shared){
      const splitTime=specializeTime(prog.components);
      if(splitTime.static.length && compile(splitTime.dynamic,'js').operations<prog.operations-18){
        const evaluator=new Function('e','noise','smooth',compile(splitTime.static,'js').body);
        staticFn=e=>evaluator(planarQuad(e),noise,smooth);
        mat.cache=splitTime.static.length;
        mat.compute=program(splitTime.dynamic).id;
        cache=Buffer.alloc(side*side*mat.cache*4);
      }
    }
    let anchor=[.5,.5], maxPower=0;
    for(let i=0;i<81;i++) {
      e.u=(i%9+.5)/9;e.v=(Math.floor(i/9)+.5)/9;
      const col=prog.eval(e), p=Math.max(...col.slice(0,3))*col[3];
      if(p>maxPower){anchor=[e.u,e.v];maxPower=p}
    }
    e.u=anchor[0];e.v=anchor[1];
    const peak=prog.eval(e);
    let coverage=0,distinct=new Set();
    for(let y=0;y<side;y++)for(let x=0;x<side;x++){
      e.u=(x+.5)/side;e.v=1-(y+.5)/side;
      if(staticFn){const values=staticFn(e);for(let j=0;j<values.length;j++)cache.writeFloatLE(values[j],4*((y*side+x)*values.length+j))}
      const [r,g,b,a]=prog.eval(e);
      if(![r,g,b,a].every(Number.isFinite))throw Error('Non-finite shader in '+file+' / material '+mat.i);
      let c;
      if(split) {
        const s=Math.max(r,g,b)/Math.max(1e-8,peak[0],peak[1],peak[2]);
        c=[255,255,255,Math.round(255*Math.min(1,Math.max(0,s*a)))];
      } else c=pixel(r,g,b,a,mat.add);
      const offset=4*(y*side+x);
      for(let k=0;k<4;k++)data[offset+k]=c[k];
      if(c[3]>8 && Math.max(...c.slice(0,3))>8)coverage++;
      if(x%4===0&&y%4===0)distinct.add(c.map(v=>v>>4).join());
    }
    compressed('m'+id+'_'+mat.i+'.b64',data);
    if(cache)compressed('c'+id+'_'+mat.i+'.b64',cache);
    mat.side=side;mat.anchor=anchor;mat.cover=round(coverage/(side*side));mat.tones=distinct.size;
  }
  function geometry(o) {
    const g=o.geometry;if(geoMap.has(g))return geoMap.get(g);
    const p=g.getAttribute('position'),t=g.getAttribute('uv');
    if(!p||p.count===0)throw Error('Empty authored geometry: '+file);
    if(!g.getAttribute('normal'))g.computeVertexNormals();
    const normal=g.getAttribute('normal');
    const arr=(attr,i)=>[attr.getX(i),attr.getY(i),attr.getZ(i)];
    const v=[],uvs=[],n=[];
    for(let i=0;i<p.count;i++){v.push(arr(p,i));n.push(arr(normal,i));uvs.push(t?[t.getX(i),t.getY(i)]:[0,0])}
    const rawIndices=g.index?Array.from(g.index.array):Array.from({length:p.count},(_,i)=>i);
    const ix=rawIndices.slice(g.drawRange.start,Math.min(rawIndices.length,g.drawRange.start+g.drawRange.count));
    if(ix.length%3!==0||ix.length/3>20000)throw Error('Unsupported triangle count: '+file);
    const entry={v,n,uv:uvs,f:ix.map(i=>i+1)};
    if(p.count===4 && t && ix.length===6){
      const corner=(u,h)=>uvs.findIndex(a=>a[0]===u&&a[1]===h);
      const indices=[[0,0],[1,0],[0,1],[1,1]].map(([u,h])=>corner(u,h));
      if(indices.every(i=>i>=0)){
        const [p0,po,pt,pc]=indices.map(i=>new T.Vector3(...v[i]));
        const u=po.clone().sub(p0),h=pt.clone().sub(p0);
        if(Math.abs(u.dot(h))<1e-4 && p0.clone().add(u).add(h).distanceTo(pc)<1e-4)
          entry.quad={center:p0.addScaledVector(u,.5).addScaledVector(h,.5).toArray(),u:u.toArray(),v:h.toArray()};
      }
    }
    geos.push(entry);const i=geos.length;geoMap.set(g,i);
    if(p.usage===T.DynamicDrawUsage){
      dynamics.push({g,p,entry,key:i,lo:[Infinity,Infinity,Infinity],hi:[-Infinity,-Infinity,-Infinity]});
      entry.dynamic=true;
    }
    return i;
  }
  function vertexColors(o,prog,mat,geo){
    const g=o.geometry,ps=g.getAttribute('position'),no=g.getAttribute('normal'),us=g.getAttribute('uv');
    const colors=Buffer.alloc(ps.count*3),e={...env},nm=new T.Matrix3().getNormalMatrix(o.matrixWorld);
    const p=new T.Vector3(),n=new T.Vector3();
    for(let i=0;i<ps.count;i++){
      p.fromBufferAttribute(ps,i);e.lx=p.x;e.ly=p.y;e.lz=p.z;p.applyMatrix4(o.matrixWorld);
      e.px=p.x;e.py=p.y;e.pz=p.z;n.fromBufferAttribute(no,i).applyNormalMatrix(nm);
      e.nx=n.x;e.ny=n.y;e.nz=n.z;e.u=us?.getX(i)??0;e.v=us?.getY(i)??0;
      const col=prog.eval(e);if(!col.every(Number.isFinite))throw Error('Non-finite vertex color in '+file);
      const rgb=pixel(...col,false);
      for(let j=0;j<3;j++)colors[3*i+j]=rgb[j];
    }
    return colors.toString('base64');
  }
  let traversed=0;
  a.group.traverse(o=>{
    if(!o.isMesh){if(o.isLine||o.isPoints||o.isSprite)throw Error('Unsupported renderable '+o.type);return}
    traversed++;const m=o.material,F=o.userData.field;
    if(Array.isArray(m)||o.isInstancedMesh||o.isSkinnedMesh)throw Error('Unsupported mesh type in '+file);
    if(m.vertexNode&&!F)throw Error('Untranslated vertex shader: '+file);
    if(!m.isMeshBasicNodeMaterial&&!m.isMeshStandardNodeMaterial&&!m.isMeshBasicMaterial&&!m.isMeshStandardMaterial)throw Error('Unsupported material '+m.type+' in '+file);
    for(const key of ['positionNode','normalNode','opacityNode','outputNode','alphaTestNode','map','normalMap','displacementMap','envMap','emissiveMap']){
      if(m[key])throw Error('Unsupported '+key+' in '+file);
    }
    const node={environment:!!o.userData.environment};objs.push(o);nodes.push(node);const slot=nodes.length;
    if(F){
      const place=F.place(input('seed'),input('idx'));
      const pose=program([vec3(place.pos),float(place.size??.2),vec2(place.stretch??1),float(place.rot??0),float(place.life??.5)]);
      const shade=program([F.shade(uv(),input('seed'),input('life'))]);
      const shared=F.seeds.length>1;
      const mat={i:mats.length+1,kind:'field',faceSide:m.side,add:m.blending===T.AdditiveBlending,shader:shade.id,moving:shade.inputs.includes('t')||shade.inputs.includes('level'),opacity:m.opacity,shared};
      const e={...env,seed:F.seeds[0],life:.45,t:.35};
      mat.quadKeys=shade.inputs.filter(k=>/Q[123]$/.test(k));
      if(!shared){mat.frameSeed=e.seed;mat.framePose=pose.id}
      makeMap(mat,shade,e,shared?48:192,shared);mats.push(mat);
      node.mat=mat.i;node.field=fields.length+1;
      fields.push({slot,seeds:F.seeds,pose:pose.id,shade:shade.id,shared});
    }else{
      const gi=geometry(o);node.geo=gi;
      if(!templates.has(m)){
        if(!m.fragmentNode&&!m.colorNode&&!m.color)throw Error('Unsupported material '+m.type);
        const rgb=m.colorNode??(m.color?vec3(m.color.r,m.color.g,m.color.b):null);
        const surface=m.fragmentNode??vec4(m.emissiveNode?rgb.add(m.emissiveNode):rgb,m.opacity);
        const shader=program([surface]);
        const world=shader.inputs.some(k=>/^(?:p|n|l|c)[xyz]$/.test(k));
        const mat={i:mats.length+1,kind:world?'vertex':'surface',add:m.blending===T.AdditiveBlending,
          shader:shader.id,opacity:m.opacity,moving:shader.inputs.includes('t')||shader.inputs.includes('level'),lit:!!m.isMeshStandardNodeMaterial,depthWrite:m.depthWrite,depthTest:m.depthTest,transparent:m.transparent,faceSide:m.side};
        if(!world)makeMap(mat,shader,{...env},256);
        mat.quadKeys=shader.inputs.filter(k=>k.endsWith('Q1')||k.endsWith('Q2')||k.endsWith('Q3'));
        mats.push(mat);templates.set(m,{mat,shader});
      }
      const {mat,shader}=templates.get(m);node.mat=mat.i;
      if(mat.lit && !mat.physical){ const src=o.material; const p=program([src.colorNode??vec3(src.color.r,src.color.g,src.color.b),src.emissiveNode??vec3(0),src.roughnessNode??float(src.roughness),float(src.metalness)]); mat.physical=p.id;mat.quadKeys=[...new Set([...mat.quadKeys,...p.inputs.filter(k=>/Q[123]$/.test(k))])]; }
      if(o.userData.sigilRadius&&mat.moving){
        const rotation=angularMotion(shader,o.userData.sigilRadius,env);
        if(rotation)node.angularMotion=rotation;
      }
      if(mat.kind==='vertex')node.colors=vertexColors(o,shader,mat,gi);
    }
    const p=new T.Vector3(),q=new T.Quaternion(),s=new T.Vector3();o.matrixWorld.decompose(p,q,s);
    node.mirror=s.x<0;node.order=F?20:o.renderOrder;
  });
  fs.writeFileSync(path.join(output,'motion'+id+'.luau'),motion(a,objs,kit.core.camera));
  // Probe only deformation bounds for Roblox MeshPart sizing. Playback contains no sampled tracks.
  if(dynamics.length)for(let f=0;f<112;f++){
    const t=f/14;a.update(t,1/14,1,t);
    for(const d of dynamics)for(let i=0;i<d.p.array.length;i++){
      const v=d.p.array[i],k=i%3;
      d.lo[k]=Math.min(d.lo[k],v);d.hi[k]=Math.max(d.hi[k],v);
    }
  }
  const deformers=dynamics.length, groups=[];
  for(const d of dynamics){
    const slot=nodes.findIndex(n=>n.geo===d.key);
    const a=nodes[slot];
    let group=groups.find(g=>nodes[g.slot].mat===a.mat && nodes[g.slot].order===a.order && objs[g.slot].parent===objs[slot].parent);
    if(!group){group={slot,items:[]};groups.push(group)}
    group.items.push(d);
  }
  for(const group of groups){
    const [main,...rest]=group.items;
    const sources=group.items.map(d=>({d,count:d.entry.v.length}));
    let count=sources[0].count;
    for(const d of rest){
      const n=nodes.find(n=>n.geo===d.key);n.batchOf=group.slot+1;
      main.entry.v.push(...d.entry.v);main.entry.n.push(...d.entry.n);main.entry.uv.push(...d.entry.uv);main.entry.f.push(...d.entry.f.map(i=>i+count));
      count+=d.entry.v.length;d.entry.dynamic=false;
      for(let k=0;k<3;k++){main.lo[k]=Math.min(main.lo[k],d.lo[k]);main.hi[k]=Math.max(main.hi[k],d.hi[k])}
    }
    main.entry.bounds=[main.lo.map(x=>Math.floor(x)-1),main.hi.map(x=>Math.ceil(x)+1)];
    main.entry.dynamicSlots=group.items.map(d=>nodes.findIndex(n=>n.geo===d.key)+1);
    main.entry.dynamicCounts=sources.map(s=>s.count);
  }
  // Give each source triangle its own three UV corners in a shared radiance map.
  // Roblox can then relight thousands of facets with one live image, preserving
  // camera-dependent color without keeping a separate EditableMesh per object.
  const shadedNodes=nodes.filter(n=>n.colors);
  const faceCount=shadedNodes.reduce((sum,n)=>sum+geos[n.geo-1].f.length/3,0);
  let faceAtlas;
  if(faceCount){
    const cols=Math.ceil(Math.sqrt(faceCount)),cell=Math.min(12,Math.floor(1024/cols));
    if(cell<4)throw Error('Facet atlas exceeds the supported size: '+file);
    const side=cols*cell, rgba=Buffer.alloc(side*side*4);
    faceAtlas={cols,cell,side,faces:faceCount};
    let index=0;
    for(const node of shadedNodes){
      node.firstFace=index;
      const colors=Buffer.from(node.colors,'base64'),ix=geos[node.geo-1].f;
      for(let k=0;k<ix.length;k+=3,index++){
        const x0=(index%cols)*cell,y0=Math.floor(index/cols)*cell;
        const vertex=ix.slice(k,k+3).map(v=>(v-1)*3);
        for(let y=0;y<cell;y++)for(let x=0;x<cell;x++){
          let b=Math.max(0,(x-1)/(cell-3)),c=Math.max(0,(y-1)/(cell-3));
          const sum=Math.max(1,b+c);b/=sum;c/=sum;
          const off=4*((y+y0)*side+x+x0);
          for(let ch=0;ch<3;ch++)rgba[off+ch]=Math.round(colors[vertex[0]+ch]*(1-b-c)+colors[vertex[1]+ch]*b+colors[vertex[2]+ch]*c);
          rgba[off+3]=255;
        }
      }
      delete node.colors;
    }
    compressed('faces'+id+'.b64',rgba);
  }
  const floorRef=kit.core.groundEmission(a.look,80).userData.referenceFloor;
  const fp=program([floorRef[0],floorRef[2],floorRef[1],float(0)]);
  const stageFloor={physical:fp.id,quadKeys:fp.inputs.filter(k=>/Q[123]$/.test(k))};
  const framePrograms=[];
  const fields2D=spatialFields(kit,env,noise,smooth,(i,bytes)=>compressed('spatial'+id+'_'+i+'.b64',bytes));
  for(const mat of mats){
    if(!mat.side || mat.shared || mat.mapFrom)continue;
    const shader=shaderFns[mat.shader-1];
    if(!shader.inputs.includes('t'))continue;
    mat.frame=mat.i;
    mat.frameAtlas=nodes.filter(n=>n.mat===mat.i||mats[n.mat-1].mapFrom===mat.i).every(n=>n.field || geos[n.geo-1]?.quad);
    framePrograms.push('frames['+mat.i+']='+generateFrame(shader,env,noise,smooth,fields2D,mat));
  }
  for(const mat of mats)if(mat.mapFrom && mats[mat.mapFrom-1].frame){mat.frame=mats[mat.mapFrom-1].frame;mat.frameAtlas=mats[mat.mapFrom-1].frameAtlas}
  const header=libraries.slice(0,libraries.indexOf('local function noise(x,y,z)'));
  fs.writeFileSync(path.join(output,'frames'+id+'.luau'),header+noisePrelude(noiseCode)+'\n'+fields2D.source()+'\nlocal pack=require(script.Parent.Parent.ShaderRuntime).packedPixel\nlocal frames={}\n'+framePrograms.join('\n')+'\nreturn frames\n');
  const shaderText=libraries+'local f={}\n'+shaderFns.map(p=>'f['+p.id+'] = function(e)\n'+p.body+'\nend\n').join('')+'return f\n';
  fs.writeFileSync(path.join(output,'s'+id+'.luau'),shaderText);
  const manifest={schema:3,spatialFields:fields2D.count(),post,stageFloor,illumination:kit.core.sceneLighting(),id,name:a.name,look:a.look,geos,nodes,mats,fields,faceAtlas,deformers,lights:kit.core.sourceLights(a)};
  compressed('a'+id+'.b64',Buffer.from(JSON.stringify(manifest)));
  const line={id,name:a.name,sourceObjects:traversed-1,converted:nodes.length-1,groundEmission:1,mirrors:nodes.filter(n=>n.mirror).length,lights:manifest.lights.length,
    fields:fields.length,particles:fields.reduce((n,f)=>n+f.seeds.length,0),animatedGeometry:dynamics.length,materials:mats.length,
    timedMaterials:framePrograms.length,surfacePrograms:shaderFns.length,vertexObjects:shadedNodes.length,source:file};
  audit.push(line);console.log(JSON.stringify(line));
}
fs.writeFileSync(path.join(output,'audit.json'),JSON.stringify(audit,null,2));
