// One prototype, arbitrary named placements. Plain arrays in asset files.
import { Vector3 } from 'three';

function vector(a, label) {
  if (!Array.isArray(a) || a.length !== 3 || !a.every(Number.isFinite)) throw Error('batch: invalid '+label);
  return new Vector3(...a);
}
export function makeBatch(k) {
  return function batch(name, shape, sites, { separate = false, clip = null, overrides = {}, ...opts } = {}) {
    const entries = Object.entries(sites);
    for (const id of Object.keys(overrides)) if (!Object.hasOwn(sites,id)) throw Error('batch: unknown site '+id);
    const spots = [];
    for (const [id, raw] of entries) {
      const site = {...(Array.isArray(raw) ? {at: raw} : raw), ...overrides[id]};
      if (site.enabled === false) continue;
      const {at, up = [0,1,0], size = 1, turn = 0} = site;
      const normal = vector(up, id);
      if (!normal.lengthSq() || !Number.isFinite(size) || size <= 0 || !Number.isFinite(turn)) throw Error('batch: invalid transform '+id);
      spots.push({id, p:vector(at,id), up:normal, size, turn:turn-(Math.abs(normal.clone().normalize().y)>.95?90:0)});
    }
    if (!spots.length) return [];
    const make = (key, list) => {
      const placed = k.place(shape,list,{smooth:opts.smooth ?? 40});
      if (clip && shape.m.numTri()*list.length>8000) throw Error('batch: split large clipped batches');
      return k.part(key,clip ? placed.keep(clip) : placed,opts);
    };
    return separate ? spots.map(s => make(name+'_'+s.id,[s])) : [make(name,spots)];
  };
}
