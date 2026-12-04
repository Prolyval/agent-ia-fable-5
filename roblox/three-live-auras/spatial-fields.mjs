import {compile,vec3,input} from './expressions.mjs';

// Cache a stationary spatial function; the generated shader still supplies its live coordinates.
export function spatialFields(kit,environment,noise,smooth,save) {
  const typer={simplex:kit.noise.referenceNoise,fbm3:kit.noise.originalFbm3};
  const items=[],index=new Map();
  let total=0;
  function register(kind,coords,z) {
    const code=compile(coords,'js').body,key=kind+'|'+z+'|'+code;
    if(index.has(key))return index.get(key);
    const query=new Function('e','noise','smooth',code);
    let xmin=Infinity,xmax=-Infinity,ymin=Infinity,ymax=-Infinity;
    for(const t of [0,.5,2,4,8,13,22,32,45,60])for(let i=0;i<25;i++){
      const e={...environment,u:(i%5)/4,v:Math.floor(i/5)/4,t};
      const [x,y]=query(e,noise,smooth);
      xmin=Math.min(xmin,x);xmax=Math.max(xmax,x);ymin=Math.min(ymin,y);ymax=Math.max(ymax,y);
    }
    const density=kind==='fbm3'?32:18;
    const px=Math.max(1.2,(xmax-xmin)*.10),py=Math.max(1.2,(ymax-ymin)*.10);
    const ox=Math.floor((xmin-px)*density),oy=Math.floor((ymin-py)*density);
    const w=Math.ceil((xmax+px)*density)-ox+2,h=Math.ceil((ymax+py)*density)-oy+2;
    if(!Number.isFinite(w*h)||w<2||h<2||w*h>850000||total+w*h>3600000){index.set(key,null);return null}
    // Reuse a cached field if it already covers the coordinates for another material.
    const reuse=items.findIndex(v=>v.kind===kind&&v.z===z&&v.ox<=ox&&v.oy<=oy&&v.ox+v.w>=ox+w&&v.oy+v.h>=oy+h);
    if(reuse>=0){index.set(key,reuse+1);return reuse+1}
    const scalar=typer[kind](vec3(input('x'),input('y'),z));
    const evaluate=new Function('e','noise','smooth',compile([scalar],'js').body);
    const e={x:0,y:0};
    const at=(x,y)=>{e.x=x;e.y=y;return evaluate(e,noise,smooth)[0]};
    const bytes=Buffer.alloc(w*h*2);
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const val=Math.round(at((x+ox)/density,(y+oy)/density)*16384);
      if(val< -32768||val>32767){index.set(key,null);return null}
      bytes.writeInt16LE(val,2*(y*w+x));
    }
    const id=items.length+1;
    const fallback=compile([scalar],'luau').body.replaceAll('e.x','x').replaceAll('e.y','y');
    items.push({kind,z,ox,oy,w,h,density,at,fallback,bytes});total+=w*h;save(id,bytes);index.set(key,id);return id;
  }
  function sample(id,x,y){
    const c=items[id-1],u=x*c.density-c.ox,v=y*c.density-c.oy,i=Math.floor(u),j=Math.floor(v);
    if(i<0||j<0||i>=c.w-1||j>=c.h-1)return c.at(x,y);
    const p=(j*c.w+i)*2,q=p+c.w*2,fx=u-i,fy=v-j;
    const a=c.bytes.readInt16LE(p),b=c.bytes.readInt16LE(p+2),d=c.bytes.readInt16LE(q),e=c.bytes.readInt16LE(q+2);
    const top=a+(b-a)*fx;return (top+(d+(e-d)*fx-top)*fy)/16384;
  }
  return {register,sample,exact:(id,x,y)=>items[id-1].at(x,y), count:()=>items.length, source:()=>items.map((v,i)=>
    'local sf'+(i+1)+'=require(script.Parent.Parent.LiveMaterials).sampler(script.Parent.F'+(i+1)+','+
    [v.w,v.h,v.ox,v.oy,v.density].join(',')+',function(x,y)\n'+v.fallback+'\nend)\n').join('')};
}
