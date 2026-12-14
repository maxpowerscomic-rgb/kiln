import {shapeArgs} from './shape-args.js';
import {isDeepStrictEqual} from 'node:util';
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

import {editBrief,checkScope} from './session-edit.js';
const palette=new Map(SWATCHES.map(([name,top])=>[name,top]));
export async function createSession(dir,out){
  const kit=await loadKit();
  let current,cache=new Map(),previous=new Map(),revision=0;
  return async request=>{
    const start=performance.now();
    if(request.op==='find')return capabilities(request.query,dir);
    if(request.revision!==undefined&&request.revision!==revision)throw Error('Stale revision, current '+revision);
    if(request.op==='source'){
      if(!current)throw Error('Open a brief first');
      return structuredClone({revision,source:sourceOf(current.plan,current.brief.budget),brief:current.brief,lock:current.plan.packages});
    }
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
    if(!['open','edit','preview','inspect'].includes(request.op))throw Error('Use open, edit, inspect, preview, find, save or close');
    const opening=request.op==='open';
    if(!opening&&!current)throw Error('Open a brief first');
    if(request.op==='inspect')return structuredClone({revision,components:current.brief.components??[],anchors:current.plan.anchors,packages:current.plan.packages});
    const brief=opening?structuredClone(request.brief):request.op==='preview'?current.brief:editBrief(current.brief,request);
    const registry=opening?new Map():new Map(current.registry);
    if(!['custom','vehicle','walkway','facade'].includes(brief?.kind))throw Error('Session supports primitive assembly briefs only');
    const plan=request.op==='preview'?current.plan:expand(brief,dir,registry);
    if(opening&&request.lock!==undefined&&!isDeepStrictEqual(request.lock,plan.packages))
      throw Error('Extension lock mismatch: '+plan.packages.map(p=>p.id).join(', '));
    if(!plan.parts.length)throw Error('Empty plan');
    const next=new Map(),hashes=new Map(),placed=new Map(),bounds=new Box3();
    let builds=0,placements=0;
    const parts=plan.parts.map(p=>{
      const args=shapeArgs(p),key=JSON.stringify([p.shape,args]);
      let g=next.get(key)||cache.get(key);
      if(!g){
        const shape=kit[p.shape](...args);
        try{g=manifoldGeometry(shape.m);if(!g.index?.count)throw Error("Empty mesh "+p.name)}finally{shape.m.delete()}
        builds++;
      }
      next.set(key,g);
      const hash=JSON.stringify(p);
      hashes.set(p.name,hash);
      const placement=JSON.stringify([key,p.rotate,p.at]);
      const prior=current?.placed.get(p.name);
      let geometry=prior?.placement===placement?prior.geometry:null;
      if(!geometry){
        geometry=g.clone();
        if(p.rotate){
          const [x,y,z]=p.rotate.map(a=>a*Math.PI/180);
          geometry.rotateX(x);geometry.rotateY(y);geometry.rotateZ(z);
        }
        geometry.translate(...p.at);geometry.computeBoundingBox();
        placements++;
      }
      placed.set(p.name,{placement,geometry});
      bounds.union(geometry.boundingBox);
      const color=palette.get(p.swatch);
      if(!color)throw Error('Unknown swatch '+p.swatch);
      return {name:p.name,geometry,tris:geometry.index.count/3,surf:{color}};
    });
    const changed=checkScope(previous,hashes,request.only);
    let sheet;
    if(request.image||request.op==='preview'){
      fs.mkdirSync(out,{recursive:true});
      sheet=path.join(out,plan.name+'.session.png');
      await study(null,{rows:[{mode:request.mode}]},sheet,{parts,bounds,meta:{}});
    }
    if(request.op!=='preview'||changed.length)revision++;
    current={brief,plan,registry,placed};cache=next;previous=hashes;
    return {revision,ms:+(performance.now()-start).toFixed(1),parts:parts.length,triangles:parts.reduce((s,p)=>s+p.tris,0),
      geometryBuilds:builds,placements,reused:parts.length-builds,changed:changed.length,names:changed.slice(0,8),sheet};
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
