import {compile, frameSlices, planarQuad, useSpatialFields} from './expressions.mjs';
import {pixel as encode} from './colour.mjs';
import {createHash} from 'node:crypto';

// Resolve the shader's own constants into scalar locals. The inner loop does no graph traversal.
const locals=body=>body.replace(/\be\.(\w+)/g,'$1');
const withoutReturn=body=>body.slice(0,body.lastIndexOf('\nreturn '));
const returns=body=>body.slice(body.lastIndexOf('\nreturn ')+8).split(', ');
const names=(prefix,n)=>Array.from({length:n},(_,i)=>prefix+i);
const valueList=parts=>parts.length?compile(parts,'luau'):null;
function spatialInputs(body) {
  const used=new Set([...body.matchAll(/\be\.([uv](?:Q[123])?)\b/g)].map(m=>m[1]));
  const lines=[];
  if([...used].some(k=>k[0]==='u'))lines.push('local u=(x+.5)/side');
  if([...used].some(k=>k[0]==='v'))lines.push('local v=1-(y+.5)/side');
  for(const k of used){
    if(k.length===1)continue;
    const axis=k[0],bit=axis==='u'?1:2,idx=axis==='u'?'x':'(side-1-y)';
    lines.push('local '+k+'='+axis+((Number(k[2])&bit)?'+(if '+idx+'%2==0 then inv else -inv)':''));
  }
  return lines.join('\n');
}
function uniforms(body){
  return [...new Set([...body.matchAll(/\be\.(\w+)/g)].map(x=>x[1]))]
    .filter(x=>!/^([uv](Q[123])?|sp\d+|un\d+)$/.test(x)).map(k=>'local '+k+'=env.'+k).join('\n');
}
export function generateFrame(program,environment,noise,smooth,fields,mat) {
  const pieces=frameSlices(useSpatialFields(program.components,fields.register));
  const a=valueList(pieces.spatial), b=valueList(pieces.uniforms), c=compile(pieces.pixel,'luau');
  const sc=pieces.spatial.length;
  // Verify the transformed program against the unsplit source, including time, fades and derivative lanes.
  const js=items=>{const f=new Function('e','noise','smooth','field',compile(items,'js').body);return (e,field=fields.exact)=>f(e,noise,smooth,field)};
  const spatial=js(pieces.spatial), uniform=js(pieces.uniforms), execute=js(pieces.pixel);
  for(let i=0;i<251;i++){
    const e={...environment,u:((i*71)%251+.5)/251,v:((i*47)%251+.5)/251,t:i*.169,level:i%8===0?.35:1};
    planarQuad(e);const expected=program.eval(e);
    spatial(e).forEach((v,j)=>e['sp'+j]=v);uniform(e).forEach((v,j)=>e['un'+j]=v);
    const got=execute(e);
    if(expected.some((v,j)=>!Number.isFinite(got[j])||Math.abs(v-got[j])>1e-8*(1+Math.abs(v))))throw Error('Frame compiler changed shader '+program.id+' at sample '+i+': '+JSON.stringify([expected,got]));
  }
  // Validate real storage precision and spatial sampling at hard edges as part of every import.
  // Sensitive graphs retain the full original fragment program automatically.
  let worst=0;
  for(let i=0;i<4096;i++){
    const side=i<1728?24:256, k=i<1728?i%(24*24):(i*7691)%65536;
    const e={...environment,u:(k%side+.5)/side,v:1-(Math.floor(k/side)+.5)/side,du:1/side,dv:1/side,
      t:i<1728?[.37,2.1,10.48][Math.floor(i/576)]:i*.0173,level:i<576?.38:1,seed:mat.frameSeed??.5,life:.45};
    planarQuad(e);const expected=encode(...program.eval(e),mat.add);
    spatial(e,fields.sample).forEach((v,j)=>e['sp'+j]=Math.fround(v));uniform(e,fields.sample).forEach((v,j)=>e['un'+j]=v);
    const got=encode(...execute(e,fields.sample),mat.add);
    for(let k=0;k<4;k++){
      const delta=k===3?Math.abs(expected[k]-got[k]):Math.abs(Math.round(expected[k]*expected[3]/255)-Math.round(got[k]*got[3]/255));
      worst=Math.max(worst,delta);
    }
    if(worst>3)break;
  }
  if(worst>3){
    mat.exactFrame=true;
    return 'require(script.Parent.Parent.ShaderRuntime).exactFrame(require(script.Parent.Shaders)['+program.id+'])';
  }
  let init='return nil';
  if(a){
    init='local inv=1/side\nlocal cache=buffer.create((last-first)*side*'+(sc*4)+')\nlocal p=0\n'+
      'for y=first,last-1 do for x=0,side-1 do\n'+spatialInputs(a.body)+'\n'+locals(withoutReturn(a.body))+'\n'+
      returns(locals(a.body)).map((v,i)=>'buffer.writef32(cache,p+'+i*4+','+v+')').join('\n')+
      '\np+='+sc*4+'\nend end\nreturn cache';
  }
  const prep=b?('local '+names('un',pieces.uniforms.length).join(',')+'\ndo\n'+uniforms(b.body)+'\n'+locals(withoutReturn(b.body))+'\n'+names('un',pieces.uniforms.length).join(',')+'='+returns(locals(b.body)).join(',')+'\nend\n'):'';
  const inner=spatialInputs(c.body)+'\n'+names('sp',sc).map((k,i)=>'local '+k+'=buffer.readf32(cache,p+'+i*4+')').join('\n')+'\n'+locals(withoutReturn(c.body))+'\n'+
    'buffer.writeu32(out,off,pack('+returns(locals(c.body)).join(',')+',add))\noff+=4\n'+(sc?'p+='+sc*4:'');
  return '{init=function(side,first,last)\n'+init+'\nend, draw=function(out,offset,stride,cache,side,first,last,env,add,cacheFirst)\nlocal inv=1/side\n'+
    prep+uniforms(c.body)+'\nlocal p=(first-(cacheFirst or first))*side*'+sc*4+'\nfor y=first,last-1 do\nlocal off=offset+(y-first)*stride\nfor x=0,side-1 do\n'+inner+'\nend end\nend}';
}

// The gradient/permutation table is algebraically equivalent to this particular simplex graph.
// A different source graph automatically keeps its full generated evaluator.
export function noisePrelude(source) {
  if(createHash('sha256').update(source).digest('hex')!=='0217105a940e29778f8a4c7bf7b61f96f6f9784c2a68d1783ab16d09223b0642')return 'local function noise(x,y,z)\n'+source+'\nend';
  return `local perm=table.create(870)
local gx,gy,gz=table.create(289),table.create(289),table.create(289)
for i=0,869 do perm[i+1]=((i*34+1)*i)%289 end
for i=0,288 do
 local j=i-math.floor(i*.1428571492433548*.1428571492433548)*49
 local xc=math.floor(j*.1428571492433548)
 local yc=math.floor(j-xc*7)
 local a,b=xc*.2857142984867096-.9285714030265808,yc*.2857142984867096-.9285714030265808
 local h=1-math.abs(a)-math.abs(b)
 if h<=0 then a-=math.floor(a)*2+1;b-=math.floor(b)*2+1 end
 local norm=1.7928428649902344-.8537347316741943*(a*a+b*b+h*h)
 gx[i+1],gy[i+1],gz[i+1]=a*norm,b*norm,h*norm
end
local function corner(x,y,z,i,j,k)
 local m=.6000000238418579-x*x-y*y-z*z
 if m<=0 then return 0 end
 local g=perm[i+perm[j+perm[k+1]+1]+1]+1
 m*=m
 return m*m*(gx[g]*x+gy[g]*y+gz[g]*z)
end
local function noise(x,y,z)
 local third,sixth=.3333333432674408,.1666666716337204
 local skew=x*third+y*third+z*third
 local i,j,k=math.floor(x+skew),math.floor(y+skew),math.floor(z+skew)
 local unskew=i*sixth+j*sixth+k*sixth
 local a,b,c=x-i+unskew,y-j+unskew,z-k+unskew
 local g1,g2,g3=if a>=b then 1 else 0,if b>=c then 1 else 0,if c>=a then 1 else 0
 local x1,y1,z1=math.min(g1,1-g3),math.min(g2,1-g1),math.min(g3,1-g2)
 local x2,y2,z2=math.max(g1,1-g3),math.max(g2,1-g1),math.max(g3,1-g2)
 i,j,k=i%289,j%289,k%289
 return 42*(corner(a,b,c,i,j,k)+corner(a-x1+sixth,b-y1+sixth,c-z1+sixth,i+x1,j+y1,k+z1)
  +corner(a-x2+third,b-y2+third,c-z2+third,i+x2,j+y2,k+z2)+corner(a-.5,b-.5,c-.5,i+1,j+1,k+1))
end`;
}
