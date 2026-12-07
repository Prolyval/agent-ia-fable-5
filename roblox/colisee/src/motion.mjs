import {parse} from 'acorn';
import {pathToFileURL,fileURLToPath} from 'node:url';
import path from 'node:path';
const definitions=new Map(), captures=new WeakMap();
export function capture(fn,key,values){captures.set(fn,{key,values});return fn}
function walk(n,fn,parent=null,key=''){
  if(!n||typeof n.type!=='string')return;
  fn(n,parent,key);
  for(const [k,v] of Object.entries(n)){
    if(Array.isArray(v))for(const item of v)walk(item,fn,n,k);
    else if(v&&typeof v==='object')walk(v,fn,n,k);
  }
}
function names(n,set){
  if(!n)return;
  if(n.type==='Identifier')set.add(n.name);
  else if(n.type==='AssignmentPattern')names(n.left,set);
  else if(n.type==='ObjectPattern')for(const p of n.properties)names(p.value,set);
  else if(n.type==='ArrayPattern')for(const p of n.elements)names(p,set);
}
const globals=new Set(['Math','THREE','Float32Array','undefined','Array','Object','Infinity','console']);
function free(fn){
  const decl=new Set(),used=new Set();
  walk(fn,(n,p,k)=>{
    if(n.params){n.params.forEach(x=>names(x,decl));if(n.id)names(n.id,decl)}
    if(n.type==='VariableDeclarator')names(n.id,decl);
    if(n.type!=='Identifier'||globals.has(n.name))return;
    if((p?.type==='MemberExpression'&&k==='property'&&!p.computed)||(p?.type==='Property'&&k==='key'&&!p.computed))return;
    used.add(n.name);
  });
  return [...used].filter(k=>!decl.has(k));
}
export function instrument(code,file){
  const ast=parse(code,{sourceType:'module',ecmaVersion:'latest'}),edits=[];
  walk(ast,(n,p)=>{
    const decl=n.type==='FunctionDeclaration', assigned=['ArrowFunctionExpression','FunctionExpression'].includes(n.type)&&['VariableDeclarator','AssignmentExpression'].includes(p?.type);
    if(!decl&&!assigned)return;
    const key=file+'@'+n.start,env=free(n);
    definitions.set(key,n);
    const tail=JSON.stringify(key)+',()=>({'+env.join(',')+'})';
    if(decl)edits.push([n.end,';__capture('+n.id.name+','+tail+');']);
    else edits.push([n.end,','+tail+')'],[n.start,'__capture(']);
  });
  edits.sort((a,b)=>b[0]-a[0]);
  for(const [pos,str] of edits)code=code.slice(0,pos)+str+code.slice(pos);
  return 'import {capture as __capture} from '+JSON.stringify(pathToFileURL(fileURLToPath(import.meta.url)).href)+';\n'+code;
}
const math={PI:'pi',abs:'abs',sin:'sin',cos:'cos',floor:'floor',max:'max',min:'min',sqrt:'sqrt',imul:'imul'};
const bits={'|':'bor','^':'bxor','>>>':'rshift','&':'band','<<':'lshift'};
const binary={'!==':'~=','===':'==','!=':'~=','==':'==','+':'+','-':'-','*':'*','/':'/','%':'%','<':'<','>':'>','<=':'<=','>=':'>=','**':'^','&&':'and','||':'or'};
const literal=v=>v==null?'nil':JSON.stringify(v);
function emit(fn){
  const id=s=>'_'+s;
  function expr(n){
    switch(n.type){
      case 'Identifier':return n.name==='undefined'?'nil':id(n.name);
      case 'Literal':return literal(n.value);
      case 'ArrayExpression':return '{'+n.elements.map(expr).join(',')+'}';
      case 'ObjectExpression':return '{'+n.properties.map(p=>'['+literal(p.key.name??p.key.value)+']='+expr(p.value)).join(',')+'}';
      case 'MemberExpression':{
        if(n.object.name==='Math'){const name=math[n.property.name];if(!name)break;return (name==='imul'?'H.':'math.')+name}
        if(n.object.name==='THREE'&&n.property.name==='DynamicDrawUsage')return '1';
        const obj=expr(n.object);
        if(n.computed)return obj+'[('+expr(n.property)+')+1]';
        if(n.property.name==='length')return '(#'+obj+')';
        return obj+'.'+n.property.name;
      }
      case 'NewExpression':{
        const ctor=n.callee.name??n.callee.property.name;const name={Vector3:'vec',Matrix4:'matrix',Float32Array:'zeros',BufferAttribute:'attribute'}[ctor];
        if(name)return 'H.'+name+'('+n.arguments.map(expr).join(',')+')';break;
      }
      case 'CallExpression':{
        const c=n.callee,args=n.arguments.map(expr).join(',');
        if(c.type==='MemberExpression'&&c.object.name!=='Math'){
          const name=c.property.name,object=expr(c.object);
          if(name==='push')return 'H.push('+object+(args?','+args:'')+')';
          if(['set','fill'].includes(name))return 'H.'+name+'('+object+(args?','+args:'')+')';
          return object+':'+name+'('+args+')';
        }
        return expr(c)+'('+args+')';
      }
      case 'FunctionExpression':case 'ArrowFunctionExpression':return func(n);
      case 'BinaryExpression':case 'LogicalExpression':{
        const l=expr(n.left),r=expr(n.right);
        if(bits[n.operator])return 'bit32.'+bits[n.operator]+'('+l+','+r+')';
        if(binary[n.operator])return '('+l+' '+binary[n.operator]+' '+r+')';break;
      }
      case 'UnaryExpression':if(['-','+','!'].includes(n.operator))return (n.operator==='!'?'not ':n.operator==='-'?'-':'')+'('+expr(n.argument)+')';break;
      case 'ConditionalExpression':return '(if H.truth('+expr(n.test)+') then '+expr(n.consequent)+' else '+expr(n.alternate)+')';
      case 'AssignmentExpression':return '(function() '+assign(n)+'; return '+expr(n.left)+' end)()';
    }
    throw Error('Unsupported motion expression '+n.type+' '+(n.operator??'')+' @'+n.start);
  }
  function assign(n){
    const l=n.left,r=expr(n.right);
    if(l.type==='MemberExpression'&&l.property.name==='length'&&n.operator==='='&&n.right.value===0)return 'table.clear('+expr(l.object)+')';
    if(n.operator==='|=')return expr(l)+'=bit32.bor('+expr(l)+','+r+')';
    if(!['=','+=','-=','*=','/='].includes(n.operator))throw Error('Unsupported assignment '+n.operator);
    return expr(l)+n.operator+r;
  }
  function stmt(n){
    if(n.type==='BlockStatement')return n.body.map(stmt).join('\n');
    if(n.type==='VariableDeclaration')return n.declarations.map(d=>{if(d.id.type!=='Identifier')throw Error('Unsupported binding '+d.id.type);return 'local '+id(d.id.name)+(d.init?'='+expr(d.init):'')}).join('\n');
    if(n.type==='ExpressionStatement'){
      const e=n.expression;
      if(e.type==='AssignmentExpression')return assign(e);
      if(e.type==='CallExpression'&&e.callee.property?.name==='forEach'){
        const f=e.arguments[0],args=f.params.map(p=>id(p.name));
        return 'for __i,'+args[0]+' in ipairs('+expr(e.callee.object)+') do\n'+(args[1]?'local '+args[1]+'=__i-1\n':'')+(f.body.type==='BlockStatement'?stmt(f.body):f.body.type==='AssignmentExpression'?assign(f.body):expr(f.body))+'\nend';
      }
      if(e.type==='UpdateExpression')return expr(e.argument)+(e.operator==='++'?'+=1':'-=1');
      return expr(e);
    }
    if(n.type==='ForOfStatement')return 'for _, '+id(n.left.declarations[0].id.name)+' in ipairs('+expr(n.right)+') do\n'+stmt(n.body)+'\nend';
    if(n.type==='ForStatement'&&n.init?.declarations?.length===1&&n.update?.operator==='++'&&['<','<='].includes(n.test.operator)){
      return 'for '+id(n.init.declarations[0].id.name)+'='+expr(n.init.declarations[0].init)+','+expr(n.test.right)+(n.test.operator==='<'?'-1':'')+' do\n'+stmt(n.body)+'\nend';
    }
    if(n.type==='IfStatement')return 'if H.truth('+expr(n.test)+') then\n'+stmt(n.consequent)+(n.alternate?'\nelse\n'+stmt(n.alternate):'')+'\nend';
    if(n.type==='ReturnStatement')return 'return'+(n.argument?' '+expr(n.argument):'');
    if(n.type==='ContinueStatement')return 'continue';
    if(n.type==='FunctionDeclaration')return 'local '+id(n.id.name)+'='+func(n);
    throw Error('Unsupported motion statement '+n.type+' @'+n.start);
  }
  function func(n){
    let before='';const params=n.params.map((p,i)=>{
      const key='_arg'+i,def=p.type==='AssignmentPattern'?p.right:null,pat=def?p.left:p;
      if(pat.type==='Identifier'){const v=id(pat.name);if(def)before+='if '+v+'==nil then '+v+'='+expr(def)+' end\n';return v}
      if(pat.type!=='ObjectPattern')throw Error('Unsupported parameters');
      if(def)before+='if '+key+'==nil then '+key+'='+expr(def)+' end\n';
      for(const field of pat.properties){const v=field.value,target=id(v.type==='AssignmentPattern'?v.left.name:v.name);before+='local '+target+'='+key+'.'+field.key.name+'\n';if(v.type==='AssignmentPattern')before+='if '+target+'==nil then '+target+'='+expr(v.right)+' end\n'}
      return key;
    });
    return 'function('+params.join(',')+')\n'+before+(n.body.type==='BlockStatement'?stmt(n.body):'return '+expr(n.body))+'\nend';
  }
  return func(fn);
}
export function motion(a,slots,camera){
  const nodes=[];a.group.traverse(o=>nodes.push(o));
  const map=new Map(nodes.map((n,i)=>[n,i+1])),seen=new Map(),init=[],late=[],functions=[],geomIDs=new Map();
  const line=(t)=>init.push(t);
  const number=v=>{if(!Number.isFinite(v))throw Error('Nonfinite captured value');return String(v)};
  for(const [i,o] of nodes.entries()){
    if(o.rotation.order!=='XYZ')throw Error('Unsupported rotation order '+o.rotation.order);
    line('N['+(i+1)+']=H.node('+(map.get(o.parent)??0)+','+[...o.position.toArray(),o.rotation.x,o.rotation.y,o.rotation.z,...o.scale.toArray()].map(number).join(',')+')');
  }
  const ref=v=>{
    if(v==null||typeof v==='boolean'||typeof v==='string'||typeof v==='number')return typeof v==='number'?number(v):literal(v);
    if(v===camera)return 'cam';
    if(map.has(v))return 'N['+map.get(v)+']';
    if(seen.has(v))return seen.get(v);
    const key='S['+(seen.size+1)+']';seen.set(v,key);
    if(typeof v==='function'){
      const spec=captures.get(v);if(!spec)throw Error('Unsupported external motion function '+v.name);
      const ast=definitions.get(spec.key), env=spec.values(),pairs=Object.entries(env).map(([k,val])=>[k,ref(val)]);
      let code;try{code=emit(ast)}catch(e){throw Error(spec.key+': '+e.message)}
      functions.push({key,pairs,code});
    }else if(v.isVector3||v.isEuler){line(key+'=H.vec('+[v.x,v.y,v.z].map(number).join(',')+')')}
    else if(v.isMatrix4){line(key+'=H.matrix()')}
    else if(v.isBufferAttribute){const arr=ref(v.array);line(key+'=H.attribute('+arr+')')}
    else if(ArrayBuffer.isView(v)){line(key+'=H.zeros('+v.length+')')}
    else if(Array.isArray(v)){line(key+'={}');for(const [i,value] of v.entries()){const next=ref(value);line(key+'['+(i+1)+']='+next)}}
    else if(Object.getPrototypeOf(v)===Object.prototype){line(key+'={}');for(const [k,value] of Object.entries(v)){const next=ref(value);line(key+'['+literal(k)+']='+next)}}
    else throw Error('Unsupported motion capture '+v.constructor?.name);
    return key;
  };
  for(const [i,o] of nodes.entries()){
    const n='N['+(i+1)+']';
    for(const c of o.children)line('table.insert('+n+'.children,N['+map.get(c)+'])');
    const ud=Object.fromEntries(Object.entries(o.userData).filter(([k])=>!['field','environment','referenceFloor'].includes(k)));
    if(Object.keys(ud).length)line(n+'.userData='+ref(ud));
    if(o.geometry?.attributes.position?.usage===35048){
      const attrs=o.geometry.attributes,geo={attributes:{position:attrs.position,aBright:attrs.aBright}};
      line(n+'.geometry='+ref(geo));geomIDs.set(o,map.get(o));
    }
    if(Object.hasOwn(o,'update'))late.push(n+'.update=function(_,...) return '+ref(o.update)+'(...) end');
  }
  const update=ref(a.update);
  // All function references exist before their environments are first read.
  for(const f of functions)line(f.key+'=false');
  for(const f of functions){
    const binding=f.pairs.map(([k,v])=>'local _'+k+'='+v).join('\n');
    line('do\n'+binding+'\n'+f.key+'='+f.code+'\nend');
  }
  line(late.join('\n'));
  const slotsCode='{'+slots.map(o=>map.get(o)).join(',')+'}';
  return '--!native\n--!optimize 2\nreturn function(H)\nlocal N,S={},{}\nlocal cam=H.camera()\n'+init.join('\n')+'\nreturn H.player(N,'+slotsCode+',cam,'+update+')\nend\n';
}
