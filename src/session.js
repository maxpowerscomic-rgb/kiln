// Serial, client-owned JSON lines. No daemon or shared mutable job state.
import {createInterface} from 'node:readline';
import fs from 'node:fs';
import path from 'node:path';
import {Box3} from 'three';
import {loadKit} from './dsl.js';
import {manifoldGeometry} from './build.js';
import {expand,sourceOf} from './semantic.js';
import {SWATCHES} from './palette.js';
import {study} from './study.js';
import {capabilities} from './capabilities.js';

const palette=new Map(SWATCHES.map(([name,top])=>[name,top]));
export async function createSession(dir,out){
  const kit=await loadKit();
  let current,cache=new Map(),previous=new Map(),revision=0;
  return async request=>{
    const start=performance.now();
    if(request.op==='find')return capabilities(request.query,dir);
    if(request.op==='save'){
      if(!current)throw Error('Open a brief first');
      const dest=path.join(out,current.plan.name+'-'+revision);
      fs.mkdirSync(out,{recursive:true});
      fs.mkdirSync(dest);
      fs.writeFileSync(path.join(dest,current.plan.name+'.kiln.js'),sourceOf(current.plan,current.brief.budget));
      fs.writeFileSync(path.join(dest,'brief.json'),JSON.stringify(current.brief,null,2));
      fs.writeFileSync(path.join(dest,'extensions.lock.json'),JSON.stringify(current.plan.packages,null,2));
      return {revision,dest};
    }
    let brief;
    if(request.op==='open')brief=structuredClone(request.brief);
    else if(request.op==='edit'||request.op==='preview'){
      if(!current)throw Error('Open a brief first');
      brief=structuredClone(current.brief);
      if(request.op==='edit'){
        if(request.component){
          const c=brief.components?.find(c=>c.name===request.component);
          if(!c)throw Error('Unknown component '+request.component);
          if(request.params)c.params={...c.params,...request.params};
          if(request.at)c.at=request.at;
        }else if(!request.overrides)throw Error('Specify component or overrides');
        for(const [key,patch] of Object.entries(request.overrides||{})){
          brief.overrides??={};
          if(patch===null)delete brief.overrides[key];
          else brief.overrides[key]={...brief.overrides[key],...patch};
        }
      }
    }else throw Error('Use open, edit, preview, find, save or close');
    if(!['custom','vehicle','walkway','facade'].includes(brief?.kind))throw Error('Session supports primitive assembly briefs only');
    const plan=expand(brief,dir);
    if(!plan.parts.length)throw Error('Empty plan');
    const next=new Map(),hashes=new Map(),changed=[],bounds=new Box3();
    let builds=0;
    const parts=plan.parts.map(p=>{
      const key=JSON.stringify([p.shape,p.size,p.round??0]);
      let g=next.get(key)||cache.get(key);
      if(!g){
        const shape=kit[p.shape](...p.size,...(p.round?[{round:p.round}]:[]));
        try{g=manifoldGeometry(shape.m)}finally{shape.m.delete()}
        builds++;
      }
      next.set(key,g);
      const hash=JSON.stringify(p);
      hashes.set(p.name,hash);
      if(previous.get(p.name)!==hash)changed.push(p.name);
      const geometry=g.clone();
      if(p.rotate){
        const [x,y,z]=p.rotate.map(a=>a*Math.PI/180);
        geometry.rotateX(x);geometry.rotateY(y);geometry.rotateZ(z);
      }
      geometry.translate(...p.at);geometry.computeBoundingBox();
      bounds.union(geometry.boundingBox);
      const color=palette.get(p.swatch);
      if(!color)throw Error('Unknown swatch '+p.swatch);
      return {name:p.name,geometry,tris:geometry.index.count/3,surf:{color}};
    });
    for(const name of previous.keys())if(!hashes.has(name))changed.push(name);
    if(request.only){
      if(!Array.isArray(request.only))throw Error('only must be an array of part names');
      const bad=changed.filter(n=>!request.only.includes(n));
      if(bad.length)throw Error('Outside edit scope: '+bad.slice(0,8).join(', '));
    }
    let sheet;
    if(request.image||request.op==='preview'){
      fs.mkdirSync(out,{recursive:true});
      sheet=path.join(out,plan.name+'.session.png');
      await study(null,{rows:[{mode:request.mode}]},sheet,{parts,bounds,meta:{}});
    }
    if(request.op!=='preview'||changed.length)revision++;
    current={brief,plan};cache=next;previous=hashes;
    return {revision,ms:+(performance.now()-start).toFixed(1),parts:parts.length,triangles:parts.reduce((s,p)=>s+p.tris,0),
      geometryBuilds:builds,reused:parts.length-builds,changed:changed.length,names:changed.slice(0,8),sheet};
  };
}
export async function session(dir,out,asset){
  const send=asset?(await import("./native-session.js")).nativeSession(asset,out):await createSession(dir,out);
  for await(const line of createInterface({input:process.stdin,crlfDelay:Infinity})){
    if(!line.trim())continue;
    try{
      const req=JSON.parse(line);
      if(req.op==='close')break;
      console.log(JSON.stringify({ok:true,...await send(req)}));
    }catch(e){console.log(JSON.stringify({ok:false,error:e.message.slice(0,300)}))}
  }
}
