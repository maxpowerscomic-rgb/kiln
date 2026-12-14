// Prepare a reversible, in-memory variant. The approved build remains the
// source of truth for sockets, global state, materials and untouched levels.
import { Box3 } from 'three';
import { isDeepStrictEqual } from 'node:util';

export function scopedVariant(base, candidate, selection, budget = base.meta.budget) {
  const key=p=>p.id??p.name;
  const old=new Map(base.parts.map(p=>[key(p),p])), donor=new Map(candidate.parts.map(p=>[key(p),p]));
  const missing=base.parts.filter(p=>!donor.has(key(p))).map(p=>p.name);
  const added=candidate.parts.filter(p=>!old.has(key(p))).map(p=>p.name);
  const renamed=base.parts.filter(p=>donor.has(key(p))&&donor.get(key(p)).name!==p.name)
    .map(p=>({id:key(p),from:p.name,to:donor.get(key(p)).name}));
  const names=new Set(), unknown=[];
  for(const id of selection){
    const matches=base.parts.filter(p=>p.name===id||key(p)===id);
    if(matches.length!==1)unknown.push(id);else names.add(matches[0].name);
  }
  if(!names.size||missing.length||added.length||unknown.length||old.size!==base.parts.length||donor.size!==candidate.parts.length)
    throw Error('Part inventory mismatch '+JSON.stringify({missing,added,renamed,unknown}));
  const byName=new Map(base.parts.map(p=>[p.name,donor.get(key(p))]));
  if ([base,candidate].some(b=>b.baked || b.wear || b.breakable || b.cardAtlas || b.meta.uv2 || b.meta.unwrap==='unique'))
    throw Error('Shared atlas or fracture requires a coordinated rebuild');
  if (!isDeepStrictEqual(base.relations,candidate.relations) ||
      !isDeepStrictEqual(base.lods.map(l=>l.share),candidate.lods.map(l=>l.share))) throw Error('Incompatible relations or levels');
  const bounds=new Box3();
  const parts=base.parts.map(p=>{
    const next=names.has(p.name)?byName.get(p.name):p;
    for(const key of ['bone','joint','rides','span']) if(!isDeepStrictEqual(p[key],next[key]))
      throw Error('Ownership or joint changed for '+p.name);
    bounds.union(next.geometry.boundingBox);
    if(next!==p)return {...next,name:p.name,id:p.id,rig:p.rig};
    return next;
  });
  const full=parts.reduce((n,p)=>n+p.tris,0);
  if(!(full<=budget)) throw Error('Triangle budget exceeded: '+full+' > '+budget);
  const lods=base.lods.map((l,i)=>{
    const meshes=new Map(), dropped=[];
    let tris=0;
    for(const p of parts){
      const g=names.has(p.name)?candidate.lods[i].parts.get(byName.get(p.name).name):l.parts.get(p.name);
      if(!g) {dropped.push(p.name);continue;}
      meshes.set(p.name,g); tris+=g.index.count/3;
    }
    if(!tris) throw Error('Empty level '+l.level);
    return {...l,parts:meshes,full,tris,dropped};
  });
  const delta=parts.filter(p=>names.has(p.name));
  const bytes=delta.reduce((n,p)=>n+[p.geometry.index,...Object.values(p.geometry.attributes)]
    .reduce((s,a)=>s+a.array.byteLength,0),0);
  const {timeline,runCache,timings,simplified,...common}=base;
  return {renamed,asset:{...common,parts,bounds,lods},delta,bytes,full};
}
