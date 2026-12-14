// Prepare a reversible, in-memory variant. The approved build remains the
// source of truth for sockets, global state, materials and untouched levels.
import { Box3 } from 'three';
import { isDeepStrictEqual } from 'node:util';

export function scopedVariant(base, candidate, selection, budget = base.meta.budget) {
  const names = new Set(selection);
  const byName = new Map(candidate.parts.map(p=>[p.name,p]));
  if (!names.size || byName.size !== candidate.parts.length || base.parts.length !== byName.size ||
      new Set(base.parts.map(p=>p.name)).size !== base.parts.length ||
      [...base.parts.map(p=>p.name), ...names].some(n=>!byName.has(n))) throw Error('Part inventory mismatch');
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
    return next;
  });
  const full=parts.reduce((n,p)=>n+p.tris,0);
  if(!(full<=budget)) throw Error('Triangle budget exceeded: '+full+' > '+budget);
  const lods=base.lods.map((l,i)=>{
    const meshes=new Map(), dropped=[];
    let tris=0;
    for(const p of parts){
      const g=(names.has(p.name)?candidate.lods[i]:l).parts.get(p.name);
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
  return {asset:{...common,parts,bounds,lods},delta,bytes,full};
}
