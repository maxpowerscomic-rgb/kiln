import fs from 'node:fs';
import path from 'node:path';
import {buildAsset} from './build.js';
import {hashGeometry} from './buildgraph.js';
import {study} from './study.js';

// Only the launching client can select executable code. JSON requests carry data.
export function nativeSession(file,out){
  if(typeof file!=='string'||!file.endsWith('.kiln.js'))throw Error('Expected --asset=path.kiln.js');
  const name=path.basename(file,'.kiln.js');
  let built,previous=new Map(),revision=0;
  return async ({op,options={},only,image,mode})=>{
    const start=performance.now();
    if(op!=='open'&&!built)throw Error('Open the asset first');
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
    const next=reuse?built:await buildAsset(file,{draft:true,geometryOnly:true,timeline:false,cache:false,
      options:op==='open'?options:{...built.options.values,...options}});
    for(const [k,v] of entries)if(!Object.hasOwn(next.options.values,k)||next.options.values[k]!==v)
      throw Error('Unknown or invalid option '+k);
    const hashes=reuse?previous:new Map();
    if(!reuse)for(const p of next.parts){
      if(hashes.has(p.name))throw Error('Duplicate part '+p.name);
      hashes.set(p.name,JSON.stringify([hashGeometry(p.geometry),p.surf,p.swatch,p.finish,p.rides]));
    }
    const changed=[...new Set([...previous.keys(),...hashes.keys()])].filter(k=>previous.get(k)!==hashes.get(k));
    if(only!==undefined){
      if(!Array.isArray(only))throw Error('Expected only array');
      const outside=changed.filter(k=>!only.includes(k));
      if(outside.length)throw Error('Outside edit scope: '+outside.slice(0,8).join(', '));
    }
    let sheet;
    if(image||op==='preview'){
      fs.mkdirSync(out,{recursive:true});
      sheet=path.join(out,name+'.session.png');
      await study(null,{rows:[{mode}]},sheet,next);
    }
    built=next;previous=hashes;
    if(!reuse)revision++;
    return {revision,rebuilt:!reuse,options:built.options.values,parts:hashes.size,
      triangles:built.parts.reduce((sum,p)=>sum+p.tris,0),changed:changed.length,names:changed.slice(0,8),
      sheet,ms:+(performance.now()-start).toFixed(1)};
  };
}
