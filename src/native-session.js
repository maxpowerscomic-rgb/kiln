import fs from 'node:fs';
import path from 'node:path';
import {buildAsset} from './build.js';
import {hashGeometry} from './buildgraph.js';
import {checkScope} from './session-edit.js';
import {study} from './study.js';

// Only the launching client can select executable code. JSON requests carry data.
export function nativeSession(file,out){
  if(typeof file!=='string'||!file.endsWith('.kiln.js'))throw Error('Expected --asset=path.kiln.js');
  const name=path.basename(file,'.kiln.js');
  let meshes=new Map(),built,previous=new Map(),revision=0;
  return async ({op,options={},only,image,mode,revision:expected})=>{
    if(expected!==undefined&&expected!==revision)throw Error('Stale revision, current '+revision);
    const start=performance.now();
    if(op!=='open'&&!built)throw Error('Open the asset first');
    if(op==='inspect')return structuredClone({revision,options:built.options.values,definitions:built.options.defs});
    if(op==='save'){
      fs.mkdirSync(out,{recursive:true});
      const dest=path.join(out,name+'-'+revision+'.options.json');
      fs.writeFileSync(dest,JSON.stringify(built.options.values,null,2),{flag:'wx'});
      return {revision,dest};
    }
    if(!['open','edit','preview'].includes(op))throw Error('Use open, edit, preview or save');
    if(!options||typeof options!=='object'||Array.isArray(options))throw Error('Expected options object');
    const entries=Object.entries(options);
    if(op==='preview'&&entries.length)throw Error('Use edit to change options');
    const reuse=op==='preview'||(op==='edit'&&entries.every(([k,v])=>Object.hasOwn(built.options.values,k)&&built.options.values[k]===v));
    const draftMeshes={previous:meshes,next:new Map(),hits:0};
    const next=reuse?built:await buildAsset(file,{draft:true,geometryOnly:true,draftMeshes,timeline:false,cache:false,
      options:op==='open'?options:{...built.options.values,...options}});
    for(const [k,v] of entries)if(!Object.hasOwn(next.options.values,k)||next.options.values[k]!==v)
      throw Error('Unknown or invalid option '+k);
    const hashes=reuse?previous:new Map();
    if(!reuse)for(const p of next.parts){
      if(hashes.has(p.name))throw Error('Duplicate part '+p.name);
      hashes.set(p.name,JSON.stringify([hashGeometry(p.geometry),p.surf,p.swatch,p.finish,p.rides,p.id,p.joint,p.paint]));
    }
    const changed=checkScope(previous,hashes,only);
    let sheet;
    if(image||op==='preview'){
      fs.mkdirSync(out,{recursive:true});
      sheet=path.join(out,name+'.session.png');
      await study(null,{rows:[{mode}]},sheet,next);
    }
    built=next;previous=hashes;
    if(!reuse){revision++;meshes=draftMeshes.next}
    return {revision,rebuilt:!reuse,meshReuses:reuse?next.parts.length:draftMeshes.hits,options:built.options.values,parts:hashes.size,
      triangles:built.parts.reduce((sum,p)=>sum+p.tris,0),changed:changed.length,names:changed.slice(0,8),
      sheet,ms:+(performance.now()-start).toFixed(1)};
  };
}
