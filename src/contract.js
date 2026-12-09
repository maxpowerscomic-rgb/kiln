/**
 * The asset contract: everything a coding agent needs to use a Kiln asset without opening it.
 * Written beside every build as out/<name>.contract.json, and copied with the model on export.
 */
import * as THREE from 'three';
import { jointOf } from './export.js';

const r = (v) => +(+v).toFixed(4);
export function makeContract(built, report) {
  const b = built.bounds, name = built.meta.name;
  const parts = built.parts.map((p) => {
    const bb = p.geometry.boundingBox, j = jointOf(p);
    return { name: p.name, swatch: p.swatch, finish: p.finish.key, triangles: p.tris, min: bb.min.toArray().map(r), max: bb.max.toArray().map(r), ...(p.rides && { rides: p.rides }), ...(j && { joint: { ...j, clip: `${j.type === 'hinge' ? 'open' : j.type}:${p.name}` } }) };
  });
  const joints = parts.filter((p) => p.joint).map((p) => ({ part: p.name, ...p.joint }));
  // groups: a part and everything riding on it (directly or through another rider)
  const rootOf = (p, n = 0) => { const up = p.rides && parts.find((q) => q.name === p.rides); return up && n < 50 ? rootOf(up, n + 1) : p.name; };
  const groups = Object.entries(parts.reduce((g, p) => { (g[rootOf(p)] ||= []).push(p.name); return g; }, {})).filter(([, m]) => m.length > 1).map(([root, members]) => ({ root, parts: members }));
  const anchors = (built.anchors || []).map((a) => ({ name: a.name, node: 'anchor_' + a.name, at: a.at.map(r), rot: a.rot }));
  const size = b.getSize(new THREE.Vector3()).toArray().map(r);
  const options = Object.entries(built.options?.defs || {}).map(([key, d]) => ({ key, label: d.label || key.replace(/_/g, ' '), on: [].concat(d.on || []), ...(d.choices ? { choices: d.choices } : { min: d.min, max: d.max, step: d.step ?? r((d.max - d.min) / 50) }), value: built.options.values[key] }));
  return {
    kiln: 1, name, placeholder: !!built.meta.placeholder, style: built.meta.style || 'standard',
    conventions: { units: 'metres', up: '+Y', forward: '+Z', origin: (built.meta.origin || 'base') === 'base' ? 'centre of the base, resting on y = 0' : 'where the hand grips it' },
    size: { width: size[0], height: size[1], depth: size[2] }, bounds: { min: b.min.toArray().map(r), max: b.max.toArray().map(r) },
    triangles: report?.tris ?? parts.reduce((s, p) => s + p.triangles, 0),
    files: { model: `${name}.glb`, source: `${name}.kiln.js` },
    parts, groups, joints, anchors, options,
    ...(built.breakable && { breakable: { material: built.breakable.settings.material, asked: built.breakable.settings.pieces, pieces: built.breakable.pieces.length, cracks: built.breakable.bonds.length, triangles: built.breakable.stats.tris, runtime: 'kiln-break.js', materials: [...new Set(built.breakable.pieces.map((p) => p.material))], force: '0.2 a tap, 1 a thrown rock or a bullet, 5 a sledgehammer or a grenade, 50 a car, 500 a giant foot or a bomb' } }),
    states: Object.entries(built.states || {}).map(([state, s]) => ({ state, label: s.label, ...(Object.keys(s.joints).length && { joints: s.joints }), ...(Object.keys(s.spin).length && { spin: s.spin }), ...(Object.keys(s.glow).length && { glow: s.glow }), ...(s.hide.length && { hide: s.hide }), ...(s.options && { options: s.options, model: `${name}.state-${state}.glb` }) })), effects: (report?.effects || built.effects || []).map((e) => ({ type: e.type, at: e.at, on: e.on })),
    usage: {
      threejs: [
        `import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';`,
        `import { kiln } from './kiln-runtime.js';`,
        `const ${id(name)} = await kiln.load(new GLTFLoader(), './assets/${name}.glb');   // ${size[0]} x ${size[1]} x ${size[2]} m, faces +Z, stands on y = 0`,
        `scene.add(${id(name)});`,
        ...(joints[0] ? [`kiln.move(${id(name)}, '${joints[0].part}', 1);   // 0 = closed or rest, 1 = fully ${joints[0].type === 'hinge' ? 'open' : joints[0].type === 'spin' ? 'one turn' : 'out'}`] : []),
        ...(anchors[0] ? [`kiln.anchor(${id(name)}, '${anchors[0].name}').add(heldThing);   // attach something at a named point`] : []),
        ...(Object.keys(built.states || {})[0] ? [`kiln.state(${id(name)}, '${Object.keys(built.states)[0]}');   // states: ${Object.keys(built.states).join(', ')}`] : []),
        `kiln.part(${id(name)}, '${parts[0]?.name}');   // any part by name`,
        ...(built.breakable ? [`import { kilnBreak } from './kiln-break.js';   // once: kilnBreak.setup({ scene })  or  kilnBreak.setup({ scene, rapier: RAPIER, world });  every frame: kilnBreak.update(dt)`, `kilnBreak.hit(${id(name)}, { point, direction, force: 1 });   // breaks where it is hit; kilnBreak.shatter(${id(name)}) breaks all of it, kilnBreak.repair(${id(name)}) mends it`] : []),
      ].join('\n'),
    },
  };
}
const id = (n) => n.replace(/[^a-zA-Z0-9]+(.)?/g, (_, c) => (c ? c.toUpperCase() : '')).replace(/^(\d)/, '_$1');
