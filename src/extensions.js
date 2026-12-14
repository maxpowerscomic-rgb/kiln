import {shapeArgs} from './shape-args.js';
// Portable, data-only templates. Expansion produces plain Kiln brief records.
// No code loading, eval, remote resolution or implicit package dependencies.
import {SWATCHES} from './palette.js';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';

export const library=fileURLToPath(new URL('../extensions/',import.meta.url));
export const digest=data=>createHash('sha256').update(JSON.stringify(data)).digest('hex');
const fail=message=>{throw Error('Extension: '+message)};
const valid=s=>typeof s==='string' && /^[a-z][a-z0-9_]{0,63}$/.test(s) && !Object.hasOwn(Object.prototype,s);
const checkName=s=>valid(s)?s:fail('bad name '+s);
function fields(obj,allowed,where){
  if(!obj || typeof obj!=='object'||Array.isArray(obj))fail('expected object at '+where);
  for(const k of Object.keys(obj))if(!allowed.includes(k))fail('unknown '+where+' field '+k);
}
const vector=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
const axes={x:0,y:1,z:2};
function param(def,value,key){
  fields(def,['default','min','max','integer','choices'],'parameter '+key);
  if(def.choices){
    if(!Array.isArray(def.choices)||!def.choices.length||!def.choices.every(valid)||!def.choices.includes(value))
      fail('invalid choice for '+key);
  }else if(![def.min,def.max,value].every(Number.isFinite)||value<def.min||value>def.max||(def.integer&&!Number.isInteger(value)))
    fail('out of range '+key);
  return value;
}
function number(expr,vars,depth=0){
  if(depth>12)fail('expression too deep');
  if(Number.isFinite(expr))return expr;
  if(typeof expr==='string'&&expr.startsWith('$')&&Number.isFinite(vars[expr.slice(1)]))return vars[expr.slice(1)];
  if(!Array.isArray(expr)||expr.length!==3)fail('invalid number or parameter '+JSON.stringify(expr));
  const a=number(expr[1],vars,depth+1),b=number(expr[2],vars,depth+1);
  const n=({'+':a+b,'-':a-b,'*':a*b,'/':a/b})[expr[0]];
  return Number.isFinite(n)?n:fail('invalid arithmetic');
}

export function loadPackage(file){
  const stat=fs.lstatSync(file);
  if(!stat.isFile()||stat.size>262144)fail('expected a regular package up to 256 KiB');
  return validate(JSON.parse(fs.readFileSync(file,'utf8')));
}
export function validate(pkg){
  fields(pkg,['api','id','version','summary','tags','params','parts','anchors','example'],'manifest');
  if(pkg.api!==1||!/^\d+\.\d+\.\d+$/.test(pkg.version)||typeof pkg.version!=='string')fail('expected api 1 and x.y.z version');
  checkName(pkg.id);
  if(typeof pkg.summary!=='string'||!pkg.summary.trim()||pkg.summary.length>200||!Array.isArray(pkg.tags)||!pkg.tags.every(valid))
    fail('supply a short summary and tags');
  if(!Array.isArray(pkg.parts)||!pkg.parts.length||pkg.parts.length>128)fail('expected 1–128 part templates');
  for(const [key,d] of Object.entries(pkg.params||{}))param(d,d.default,checkName(key));
  instance(pkg,{name:'sample'});
  if(pkg.example)instance(pkg,{name:'sample',params:pkg.example});
  return pkg;
}

function instance(pkg,use){
  fields(use,['name','use','version','params','at','mount'],'component');
  const prefix=checkName(use.name)+'_', at=use.at??[0,0,0];
  if(!vector(at))fail('invalid component position');
  if(use.version!==undefined&&use.version!==pkg.version)fail(pkg.id+' needs '+use.version+', found '+pkg.version);
  const defs=pkg.params||{},params=use.params??{};
  fields(params,Object.keys(defs),pkg.id);
  const vars=Object.fromEntries(Object.entries(defs).map(([key,d])=>[key,param(d,Object.hasOwn(params,key)?params[key]:d.default,key)]));
  const num=x=>number(x,vars);
  const point=a=>{
    if(!Array.isArray(a)||a.length!==3)fail('expected 3 coordinates');
    return a.map((x,i)=>num(x)+at[i]);
  };
  const parts=[],seen=new Set();
  for(const t of pkg.parts){
    fields(t,['name','shape','size','points','at','swatch','round','row','rides'],'part');
    const row=t.row;
    if(row)fields(row,['axis','count','span'],'row');
    const count=row?num(row.count):1, span=row?num(row.span):0;
    if(!Number.isInteger(count)||count<1||count>256||parts.length+count>512||span<0||(row&&!Object.hasOwn(axes,row.axis)))fail('invalid row');
    const size=t.size.map(num),points=t.points?.map(p=>p.map(num));
    const round=t.round===undefined?undefined:num(t.round);
    shapeArgs({name:t.name,shape:t.shape,size,points,round});
    const swatch=t.swatch?.startsWith('$')?vars[t.swatch.slice(1)]:t.swatch;
    if(!SWATCHES.some(([name])=>name===swatch))fail('unknown swatch '+swatch);
    for(let i=0;i<count;i++){
      const name=prefix+checkName(t.name)+(row?'_'+i:'');
      if(seen.has(name))fail('duplicate '+name);
      seen.add(name);
      const pos=point(t.at);
      if(count>1)pos[axes[row.axis]]+=span*(i/(count-1)-.5);
      parts.push({name,shape:t.shape,size,...(points?{points}:{}),at:pos,swatch,...(round?{round}:{}),...(t.rides?{rides:prefix+checkName(t.rides)}:{})});
    }
  }
  for(const p of parts){
    const chain=new Set();
    for(let q=p;q.rides;){
      if(chain.has(q))fail('parent cycle '+p.name);
      chain.add(q);q=parts.find(x=>x.name===q.rides);
      if(!q)fail('missing parent for '+p.name);
    }
  }
  const anchors=Object.entries(pkg.anchors||{}).map(([n,v])=>[prefix+checkName(n),point(v)]);
  return {parts,anchors};
}

export function compose(uses,dir=library,registry){
  if(!Array.isArray(uses)||uses.length>128)fail('expected up to 128 components');
  const parts=[],anchors=[],packages=new Map(),names=new Set(),sockets=new Map();
  for(const use of uses){
    const id=checkName(use.use);
    if(names.has(use.name))fail('duplicate component '+use.name);
    names.add(use.name);
    if(!packages.has(id)){
      const pkg=registry?.get(id)??loadPackage(path.join(dir,id+'.json'));
      registry?.set(id,pkg);
      if(pkg.id!==id)fail('filename must match '+id);
      packages.set(id,pkg);
    }
    const pkg=packages.get(id);
    let result=instance(pkg,use);
    if(use.mount){
      fields(use.mount,['to','from'],'mount');
      const dest=sockets.get(use.mount.to),src=result.anchors.find(([n])=>n===use.name+'_'+use.mount.from);
      if(!dest||!src)fail('unknown mount or forward reference on '+use.name);
      result=instance(pkg,{...use,at:dest.map((v,i)=>v-src[1][i]+(use.at?.[i]??0))});
    }
    for(const [name,pos] of result.anchors){
      if(sockets.has(name))fail('duplicate anchor '+name);
      sockets.set(name,pos);
    }
    parts.push(...result.parts);anchors.push(...result.anchors);
    if(parts.length>4096)fail('over 4096 parts');
  }
  return {parts,anchors,packages:[...packages.values()].map(p=>({id:p.id,version:p.version,sha256:digest(p)}))};
}

export function install(file,dir=library){
  const pkg=loadPackage(file);
  fs.mkdirSync(dir,{recursive:true});
  const target=path.join(dir,pkg.id+'.json');
  fs.writeFileSync(target,JSON.stringify(pkg,null,2)+'\n',{flag:'wx'});
  return {target,version:pkg.version,sha256:digest(pkg)};
}
