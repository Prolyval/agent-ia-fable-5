// Scalar intermediate representation for the TSL operators used by the aura kit.
// The same graph is evaluated by Node for surface samples and compiled to Luau for playback.
const nodes = [];
const interned = new Map();
const math = {
  add:(a,b)=>a+b, sub:(a,b)=>a-b, mul:(a,b)=>a*b, div:(a,b)=>a/b, pow:Math.pow,
  round32:Math.fround, negate:a=>-a, abs:Math.abs, sin:Math.sin, cos:Math.cos, exp:Math.exp, log:Math.log,
  sqrt:Math.sqrt, floor:Math.floor, fract:a=>a-Math.floor(a), sign:Math.sign,
  min:Math.min, max:Math.max, atan:Math.atan, atan2:Math.atan2, gt:(a,b)=>a>b,
  lt:(a,b)=>a<b, select:(a,b,c)=>a?b:c, step:(a,b)=>b<a?0:1,
  smooth:(a,b,v)=>{const s=Math.max(0,Math.min(1,(v-a)/(b-a)));return s*s*(3-2*s)}
};
function intern(key, node) {
  if (!interned.has(key)) {interned.set(key,nodes.length);nodes.push(node)}
  return interned.get(key);
}
function literal(value) {
  const n=typeof value==='number'?Math.fround(value):value;
  return intern('c'+n,{kind:'const',v:n});
}
const variable = name => intern('e'+name,{kind:'input',name});
function op(kind,...args) {
  const c = args.map(a => nodes[a].kind==='const' ? nodes[a].v : undefined);
  if(c.every(a=>a!==undefined) && math[kind]) return literal(math[kind](...c));
  if((kind==='add' || kind==='sub') && c[1]===0) return args[0];
  if(kind==='add' && c[0]===0) return args[1];
  if((kind==='mul' || kind==='div' || kind==='pow') && c[1]===1) return args[0];
  if(kind==='mul' && c[0]===1) return args[1];
  if(kind==='mul' && (c[0]===0 || c[1]===0)) return literal(0);
  if(kind==='sub' && args[0]===args[1]) return literal(0);
  if(kind==='select' && c[0]!==undefined) return args[c[0]?1:2];
  return intern(kind+':'+args.join(','),{kind,args});
}
const channel={x:0,r:0,y:1,g:1,z:2,b:2,w:3,a:3};
const conditional=[];
function expr(ids) {
  const state={ids};
  return new Proxy(state,{get(self,k) {
    if(k==='ids') return self.ids;
    if(typeof k!=='string') return undefined;
    if(/^[xyzwrgb a]{1,4}$/.test(k)) return expr([...k].map(ch=>self.ids[channel[ch]]??self.ids[0]));
    if(k==='toVar') return ()=>expr([...self.ids]);
    if(k==='assign' || k.endsWith('Assign')) return x=>{
      let value=as(x);
      if(k!=='assign') value=map(k.slice(0,-6),expr(self.ids),value);
      for(const test of conditional) value=select(test,value,expr(self.ids));
      self.ids=value.ids;return expr(self.ids);
    };
    if(k==='normalize') return ()=>normalize(expr(self.ids));
    if(k==='clamp') return (a,b)=>clamp(expr(self.ids),a,b);
    if(k==='dot') return x=>dot(expr(self.ids),x);
    if(k==='greaterThan' || k==='lessThan') return x=>map(k==='greaterThan'?'gt':'lt',expr(self.ids),x);
    if(math[k]) return (...x)=>map(k,expr(self.ids),...x);
  }});
}
function as(x) {
  if(x?.ids) return x;
  if(x?.isColor) return vec3(x.r,x.g,x.b);
  if(typeof x!=='number' && typeof x!=='boolean') throw Error('Unsupported TSL input '+String(x));
  return expr([literal(x)]);
}
function vector(n,args) {
  const flat=args.flatMap(x=>as(x).ids);
  if(flat.length===1) return expr(Array(n).fill(flat[0]));
  if(flat.length<n) throw Error('Incomplete vec'+n);
  return expr(flat.slice(0,n));
}
function map(k,...values) {
  const args=values.map(v=>as(v).ids);
  const width=Math.max(...args.map(l=>l.length));
  return expr(Array.from({length:width},(_,i)=>op(k,...args.map(l=>l[i%l.length]))));
}
export const input=x=>expr([variable(x)]);
export const float=x=>vector(1,[x]),vec2=(...x)=>vector(2,x),vec3=(...x)=>vector(3,x),vec4=(...x)=>vector(4,x);
export const Fn=f=>(...args)=>f(args.map(as));
export function If(test,f) {conditional.push(test);try{f()}finally{conditional.pop()}}
export const uniform=as,abs=x=>map('abs',x),sin=x=>map('sin',x),cos=x=>map('cos',x),exp=x=>map('exp',x),log=x=>map('log',x);
export const sqrt=x=>map('sqrt',x),floor=x=>map('floor',x),fract=x=>map('fract',x),sign=x=>map('sign',x);
export const min=(a,b)=>map('min',a,b),max=(a,b)=>map('max',a,b),pow=(a,b)=>map('pow',a,b);
export const atan=(a,b)=>b===undefined?map('atan',a):map('atan2',a,b);
export const select=(a,b,c)=>map('select',a,b,c),step=(a,b)=>map('step',a,b),smoothstep=(a,b,x)=>map('smooth',a,b,x);
export const clamp=(a,b,c)=>min(max(a,b),c),mix=(a,b,t)=>as(a).add(as(b).sub(a).mul(t));
export const dot=(a,b)=>expr([as(a).mul(b).ids.reduce((x,y)=>op('add',x,y))]);
export const length=a=>sqrt(dot(a,a)),normalize=a=>as(a).div(max(length(a),1e-10));
export const reflect=(i,n)=>as(i).sub(as(n).mul(dot(n,i).mul(2)));
export const cross=(a,b)=>a.yzx.mul(b.zxy).sub(a.zxy.mul(b.yzx));
export const uv=()=>vec2(input('u'),input('v'));
const xyz=p=>vec3(...['x','y','z'].map(k=>input(p+k)));
export const positionLocal=xyz('l'),positionWorld=xyz('p'),normalWorld=xyz('n'),cameraPosition=xyz('c');
export const attribute=name=>input(name);
export const mat2=()=>{throw Error('Unsupported matrix operation')},modelViewMatrix=null,cameraProjectionMatrix=null,varyingProperty=null,pass=null,renderOutput=null,screenUV=null;
// Width of one texel in the two authoring UV directions. Evaluate the original expression
// at the two neighboring coordinates, including through nested functions and noise.
const shifted=[new Map(),new Map()];
function shift(id,axis){
  const cache=shifted[axis];
  if(cache.has(id))return cache.get(id);
  const n=nodes[id];let result=id;
  if(n.kind==='input'){
    const m=/^(u|v|[pnl][xyz]|aBright)(?:Q([123]))?$/.exec(n.name);
    if(m){const lane=Number(m[2]??0)^(1<<axis);result=variable(m[1]+(lane?'Q'+lane:''))}
  }else if(n.args)result=op(n.kind,...n.args.map(i=>shift(i,axis)));
  cache.set(id,result);return result;
}
export function planarQuad(e){
  const sx=(Math.floor(e.u/e.du)%2===0?1:-1)*e.du;
  const sy=(Math.floor(e.v/e.dv)%2===0?1:-1)*e.dv;
  for(let i=1;i<=3;i++){
    e['uQ'+i]=e.u+((i&1)?sx:0);e['vQ'+i]=e.v+((i&2)?sy:0);
    for(const k of ['lx','ly','lz','px','py','pz','nx','ny','nz','aBright'])e[k+'Q'+i]=e[k];
  }
  return e;
}
export const fwidth=a=>expr(as(a).ids.map(i=>op('add',op('abs',op('sub',shift(i,0),i)),op('abs',op('sub',shift(i,1),i)))));
const fieldDefs=new Map();
export function recordField(name,value,point){fieldDefs.set(value.ids[0],{name,coords:vec3(point).ids});return value}
export const noise3=p=>recordField('simplex',expr([op('noise',...vec3(p).ids)]),p);
export function useSpatialFields(components,register){
  const transformed=new Map();
  function visit(id){
    if(transformed.has(id))return transformed.get(id);
    const n=nodes[id],def=fieldDefs.get(id);
    if(def&&nodes[def.coords[2]].kind==='const'){
      const [x,y,z]=def.coords,coords=[expr([x]),expr([y])],deps=compile(coords,'js').inputs;
      if(deps.includes('t')&&deps.some(key=>key==='u'||key==='v')&&deps.every(key=>['u','v','t','level'].includes(key))){
        const index=register(def.name,coords,nodes[z].v);
        if(index!==null){const value=op('sampleField',literal(index),x,y);transformed.set(id,value);return value}
      }
    }
    const value=n.args?op(n.kind,...n.args.map(visit)):id;transformed.set(id,value);return value;
  }
  return components.map(v=>expr(v.ids.map(visit)));
}
// Cut time-invariant UV subexpressions at their last use before the animated part.
// The compiler stores these scalar values once per texel and emits a shorter native shader.
export function specializeTime(components,limit=8) {
  const analysis=new Map(),edges=new Map();
  function inspect(id){
    if(analysis.has(id))return analysis.get(id);
    const n=nodes[id],children=(n.args??[]).map(inspect);
    const info={time:n.name==='t'||n.name==='level'||children.some(x=>x.time),space:/^[uv](Q[123])?$/.test(n.name??'')||children.some(x=>x.space),
      cost:Math.min(1e6,(n.kind==='noise'?100:n.args?1:0)+children.reduce((s,x)=>s+x.cost,0))};
    analysis.set(id,info);
    if(info.time)for(const child of n.args??[]){const c=analysis.get(child);if(!c.time&&c.space&&c.cost>=5)edges.set(child,(edges.get(child)??0)+1)}
    return info;
  }
  const result=components.flatMap(x=>as(x).ids);
  result.forEach(inspect);
  const chosen=[...edges].sort((a,b)=>analysis.get(b[0]).cost*b[1]-analysis.get(a[0]).cost*a[1]).slice(0,limit).map(x=>x[0]);
  const mapped=new Map(chosen.map((id,i)=>[id,variable('k'+i)]));
  function rewrite(id){
    if(mapped.has(id))return mapped.get(id);
    const n=nodes[id];const replacement=n.args?op(n.kind,...n.args.map(rewrite)):id;
    mapped.set(id,replacement);return replacement;
  }
  return {static:chosen.map(id=>expr([id])),dynamic:result.map(id=>expr([rewrite(id)]))};
}
// Split each animated graph into per-texel constants, frame uniforms and the pixel program.
export function angularCandidates(components,angle){
  const angleId=angle.ids[0],memo=new Map(),rates=new Map(),phases=new Map();
  function add(rate,phase=false){if(Number.isFinite(rate)&&Math.abs(rate)>.0001&&Math.abs(rate)<12)(phase?phases:rates).set(rate.toFixed(7),rate)}
  function inspect(id){
    if(memo.has(id))return memo.get(id);const n=nodes[id];
    const args=(n.args??[]).map(inspect);
    let result=null;
    if(id===angleId)result=[1,0];
    else if(n.kind==='input')result=[0,n.name==='t'?1:0];
    else if(n.kind==='const')result=[0,0];
    else if(args.every(a=>a&&a[0]===0&&a[1]===0))result=[0,0];
    else if(n.kind==='add'||n.kind==='sub'){
      if(args.every(Boolean)){const s=n.kind==='add'?1:-1;result=[args[0][0]+s*args[1][0],args[0][1]+s*args[1][1]]}
    }else if(n.kind==='negate'&&args[0])result=args[0].map(x=>-x);
    else if(n.kind==='mul'||n.kind==='div'){
      const [x,y]=n.args;
      if(args[0]&&nodes[y].kind==='const')result=args[0].map(v=>n.kind==='mul'?v*nodes[y].v:v/nodes[y].v);
      else if(n.kind==='mul'&&args[1]&&nodes[x].kind==='const')result=args[1].map(v=>v*nodes[x].v);
    }
    if(['sin','cos','fract'].includes(n.kind)&&args[0]){
      const [a,t]=args[0];
      if(t&&a)add(-t/a,true);else if(t){add(t);add(-t)}
    }
    memo.set(id,result);return result;
  }
  components.forEach(v=>v.ids.forEach(inspect));
  return {phases:[...phases.values()],rates:[...rates.values()]};
}
export function frameSlices(outputs) {
  const sourceRoots=outputs.flatMap(value=>as(value).ids),info=new Map(),edges=new Map();
  const marked=new Set(),visited=new Set(),rebuilt=new Map();
  function mark(id){const n=nodes[id];if(marked.has(id)||!n.args)return;marked.add(id);n.args.forEach(mark)}
  function findHash(id){if(visited.has(id))return;visited.add(id);const n=nodes[id];
    if(n.kind==='fract'){const a=nodes[n.args[0]];if(a.kind==='mul'&&a.args.some(i=>nodes[i].kind==='const'&&Math.abs(nodes[i].v)>2048))mark(n.args[0])}
    n.args?.forEach(findHash);
  }
  sourceRoots.forEach(findHash);
  function preserve(id){if(rebuilt.has(id))return rebuilt.get(id);const n=nodes[id];let v=n.args?op(n.kind,...n.args.map(preserve)):id;if(marked.has(id))v=op('round32',v);rebuilt.set(id,v);return v}
  const roots=sourceRoots.map(preserve);
  function visit(id) {
    if(info.has(id))return info.get(id);
    const n=nodes[id], children=(n.args??[]).map(visit);
    const spatial=/^(u|v)(Q[123])?$/.test(n.name??'');
    const uniform=n.kind==='input'&&!spatial;
    const mask=children.reduce((m,c)=>m|c.mask,(spatial?1:0)|(uniform?2:0));
    const cost=Math.min(100000,(n.kind==='noise'?300:n.args?1:0)+children.reduce((s,c)=>s+c.cost,0));
    const item={mask,cost}; info.set(id,item);
    if(mask===3)for(const child of n.args??[]){const c=info.get(child);if(c.mask!==3 && c.cost>0)edges.set(child,(edges.get(child)??0)+1)}
    return item;
  }
  for(const id of roots){const q=visit(id);if(q.mask!==3&&q.cost>0)edges.set(id,1)}
  const ordered=[...edges].sort((a,b)=>info.get(b[0]).cost*b[1]-info.get(a[0]).cost*a[1]);
  const spatial=ordered.filter(([id])=>info.get(id).mask===1).slice(0,32).map(e=>e[0]);
  const uniforms=ordered.filter(([id])=>info.get(id).mask===2).slice(0,36).map(e=>e[0]);
  const map=new Map([...spatial.map((id,i)=>[id,variable('sp'+i)]),...uniforms.map((id,i)=>[id,variable('un'+i)])]);
  function rewrite(id){if(map.has(id))return map.get(id);const n=nodes[id];const v=n.args?op(n.kind,...n.args.map(rewrite)):id;map.set(id,v);return v}
  const expressions=ids=>ids.map(id=>expr([id]));
  return {spatial:expressions(spatial), uniforms:expressions(uniforms), pixel:expressions(roots.map(rewrite))};
}
const signs={add:'+',sub:'-',mul:'*',div:'/',gt:'>',lt:'<'};
export function compile(outputs, language) {
  const result=outputs.flatMap(x=>as(x).ids), order=[], seen=new Set(),uses=new Map(),inputs=new Set();
  function visit(i) {
    uses.set(i,(uses.get(i)??0)+1);
    if(seen.has(i))return;seen.add(i);
    const n=nodes[i];
    if(n.kind==='input') inputs.add(n.name);
    if(n.args) {n.args.forEach(visit);order.push(i)}
  }
  result.forEach(visit);
  const lua=language==='luau', prefix=lua?'math.':'Math.', regs=new Map(),available=[],lines=[];
  let count=0;
  function ref(i) {
    const n=nodes[i];
    if(n.kind==='const') {if(typeof n.v==='number'&&!Number.isFinite(n.v)) throw Error('Non-finite shader literal');return n.v<0?'('+n.v+')':String(n.v)}
    if(n.kind==='input') return 'e.'+n.name;
    return 'v'+regs.get(i);
  }
  // Large multipliers in authored fract(sin(...)*K) hashes amplify single-precision rounding.
  const hashOps=new Set();
  function markHash(i){
    const n=nodes[i];if(hashOps.has(i)||!n.args)return;
    hashOps.add(i);n.args.forEach(markHash);
  }
  for(const i of order){
    const n=nodes[i];if(n.kind!=='fract')continue;
    const argument=nodes[n.args[0]];
    if(argument.kind==='mul'&&argument.args.some(j=>nodes[j].kind==='const'&&Math.abs(nodes[j].v)>2048))markHash(n.args[0]);
  }
  for(const id of order) {
    const n=nodes[id], k=n.kind, a=n.args.map(ref);
    let value;
    if(k==='sampleField') value=lua?'sf'+a[0]+'('+a.slice(1).join(',')+')':'field('+a.join(',')+')';
    else if(k==='round32') value=(lua?'f32(':'Math.fround(')+a[0]+')';
    else if(signs[k]) value=a[0]+signs[k]+a[1];
    else if((k==='min'||k==='max')&&lua) value=k+'Num('+a.join(',')+')';
    else if(k==='negate') value='-('+a[0]+')';
    else if(k==='pow') value=lua?a[0]+'^('+a[1]+')':'Math.pow('+a.join(',')+')';
    else if(k==='select') value=lua?'if '+a[0]+' then '+a[1]+' else '+a[2]:a[0]+'?'+a[1]+':'+a[2];
    else if(k==='step') value=lua?'if '+a[1]+'<'+a[0]+' then 0 else 1':a[1]+'<'+a[0]+'?0:1';
    else if(k==='fract') value=a[0]+'-'+prefix+'floor('+a[0]+')';
    else if(k==='noise' || k==='smooth') value=k+'('+a.join(',')+')';
    else value=prefix+k+'('+a.join(',')+')';
    if(hashOps.has(id))value=(lua?'f32(':'Math.fround(')+value+')';
    for(const dep of n.args){uses.set(dep,uses.get(dep)-1);if(uses.get(dep)===0&&regs.has(dep))available.push(regs.get(dep))}
    const reg=available.pop()??(++count);regs.set(id,reg);
    lines.push('v'+reg+' = '+value);
  }
  const vals=result.map(ref).join(', ');
  const declarations=Array.from({length:count},(_,i)=>'v'+(i+1)).join(',');
  if(count>170) throw Error('Shader exceeds native register budget: '+count);
  const body=(count?(lua?'local ':'let ')+declarations+'\n':'')+lines.join('\n')+'\nreturn '+(lua?vals:'['+vals+']');
  return {body, inputs:[...inputs], operations:order.length};
}
