import * as T from 'three';
export function sampleMesh(mesh,offset){
 const original=mesh.geometry, pos=original.getAttribute('position');
 if(mesh.isInstancedMesh||Array.isArray(mesh.material))throw Error('Matrice par instance ou multi-matériau non pris en charge: '+mesh.name);
 const instances=original.isInstancedBufferGeometry?original.instanceCount:1;
 if(!Number.isSafeInteger(instances)||instances<1)throw Error('Nombre d’instances indéfini');
 const indices=original.index?.array??Array.from({length:pos.count},(_,i)=>i);
 if(indices.length%3)throw Error('Topologie non triangulaire');
 const uv=original.attributes.uv;
 const ribbon=original.attributes.aBright||mesh.material.vertexNode||pos.usage===T.DynamicDrawUsage||
  (uv&&[0,1].some(j=>{const values=new Set();for(let i=0;i<uv.count&&values.size<=2;i++)values.add(uv.getComponent(i,j));return values.size<=2}));
 const count=indices.length/3, n=original.attributes.aCorner?4:count*instances<=4?16:count*instances<=16?8:count*instances<=120?3:ribbon?2:1;
 const vertices=[],faces=[],keys=new Map(),sampled=new T.BufferGeometry(),dynamic=[];
 function vertex(indices,weights){
  const pairs=indices.map((id,j)=>[id,weights[j]]).filter(p=>p[1]).sort((a,b)=>a[0]-b[0]);
  const key=pairs.map(p=>p.join(':')).join('/');if(keys.has(key))return keys.get(key);
  const i=vertices.length;keys.set(key,i);vertices.push(pairs.map(([id,x])=>[id,x/n]));return i;
 }
 for(let instance=0;instance<instances;instance++)for(let k=0;k<indices.length;k+=3){
  const tri=[indices[k],indices[k+1],indices[k+2]].map(i=>instance*pos.count+i);
  const v=(x,y)=>vertex(tri,[n-x-y,x,y]);
  for(let x=0;x<n;x++)for(let y=0;y<n-x;y++){
   faces.push(v(x,y),v(x+1,y),v(x,y+1));
   if(x+y<n-1)faces.push(v(x+1,y),v(x+1,y+1),v(x,y+1));
  }
 }
 for(const [name,attr] of Object.entries(original.attributes)){
  const dest=new T.Float32BufferAttribute(vertices.length*attr.itemSize,attr.itemSize);
  const sync=()=>{for(let i=0;i<vertices.length;i++)for(let j=0;j<attr.itemSize;j++){
   let x=0;for(const [id,f] of vertices[i]){
    const idx=attr.isInstancedBufferAttribute?Math.floor(id/pos.count/attr.meshPerAttribute):id%pos.count;
    x+=attr.getComponent(idx,j)*f;
   }dest.setComponent(i,j,x);
  }dest.needsUpdate=true};
  sync();sampled.setAttribute(name,dest);dynamic.push({attr,sync,version:attr.version});
 }
 sampled.boundingSphere=new T.Sphere(new T.Vector3(),1000);
 let centers;
 if(sampled.attributes.aCorner&&sampled.attributes.aIdx){
  const c=sampled.attributes.aCorner,idx=sampled.attributes.aIdx,byParticle=new Map();
  for(let i=0;i<c.count;i++)if(Math.abs(c.getX(i))+Math.abs(c.getY(i))<.00001)byParticle.set(idx.getX(i),i);
  centers=Array.from({length:c.count},(_,i)=>{const center=byParticle.get(idx.getX(i));if(center===undefined)throw Error('Centre de billboard absent');return center});
 }
 let rangeKey='',active=null;
 return {mesh,original,sampled,offset,count:vertices.length,faces,centers,sourceCount:count,n,isActive:i=>!active||active[i],
   sync(){const {start,count}=original.drawRange;
    if(rangeKey!==start+'/'+count){rangeKey=start+'/'+count;active=null;
     if(start>0||count<indices.length){const used=new Set(Array.from(indices.slice(start,Math.min(indices.length,start+count))));
      active=vertices.map(pairs=>pairs.every(([id])=>used.has(id%pos.count)))}
    }
    for(const item of dynamic)if(item.attr.version!==item.version){item.sync();item.version=item.attr.version}},
   dispose(){sampled.dispose()}};
}
export function gpuProbe(canvas){
 const gl=canvas.getContext('webgl2',{alpha:true,antialias:false,preserveDrawingBuffer:false});
 if(!gl||!gl.getExtension('EXT_color_buffer_float'))throw Error('WebGL2 avec cible flottante requis');
 const state={base:0,width:1,height:1,mode:0,enabled:false,draws:0};
 const source=gl.shaderSource.bind(gl);
 gl.shaderSource=(shader,code)=>{
  if(code.includes('void main()')&&code.includes('#version 300 es')){
   if(gl.getShaderParameter(shader,gl.SHADER_TYPE)===gl.VERTEX_SHADER){
    code=code.replace('void main()', 'uniform ivec3 tlSlot; out vec4 tlClip; void main()');
    const end=code.lastIndexOf('}');code=code.slice(0,end)+'tlClip=gl_Position; int k=gl_VertexID+tlSlot.x; gl_Position=vec4((vec2(k%tlSlot.y,k/tlSlot.y)+0.5)/vec2(tlSlot.yz)*2.0-1.0,0.,1.); gl_PointSize=1.;'+code.slice(end);
   }else if(code.includes('fragColor'))code=code.replace(/void main\(\)\s*\{/,'uniform int tlMode; in vec4 tlClip; void main(){ if(tlMode==1){fragColor=tlClip;return;}');
  }return source(shader,code);
 };
 const raw=gl.drawArrays.bind(gl),locations=new WeakMap();
 gl.drawArrays=(mode,start,count)=>{
  if(!state.enabled)return raw(mode,start,count);
  const program=gl.getParameter(gl.CURRENT_PROGRAM);
  if(!program||!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error('Échec édition de liens GPU');
  if(!locations.has(program))locations.set(program,[gl.getUniformLocation(program,'tlSlot'),gl.getUniformLocation(program,'tlMode')]);
  const [slot,pass]=locations.get(program);if(slot===null||pass===null)throw Error('Shader de capture inattendu');
  gl.uniform3i(slot,state.base,state.width,state.height);gl.uniform1i(pass,state.mode);
  gl.disable(gl.BLEND);gl.disable(gl.DEPTH_TEST);gl.disable(gl.CULL_FACE);
  state.draws++;return raw(gl.POINTS,start,count);
 };
 return {gl,state};
}

