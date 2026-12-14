// Three integration for local +Z panels. Preserve the original material and geometry on repair.
import { BufferGeometry, BufferAttribute, Vector3 } from 'three';
import { assembly } from './kiln-relations.js';

export function bindAssembly(root, options) {
  const {relations, parts, lods=[]} = root.userData.kiln;
  if (!relations) throw Error('No kilnRelations on asset');
  const state = assembly(relations,options), meshes = new Map(), originals = new Map();
  function add(name,mesh) {
    if (!Object.hasOwn(relations,name)) return;
    if (!meshes.has(name)) meshes.set(name,[]);
    meshes.get(name).push(mesh);
    originals.set(mesh,{geometry:mesh.geometry,visible:mesh.visible});
  }
  for(const [name,mesh] of Object.entries(parts)) add(name,mesh);
  for(const scene of lods) scene.traverse(mesh=>{if(mesh.isMesh)add(mesh.userData.kilnPart,mesh);});
  const replacements = new Map();
  function reset() {
    for(const [mesh,original] of originals) Object.assign(mesh,original);
    for(const geometry of replacements.values()) geometry.dispose();
    replacements.clear();
  }
  function sync() {
    reset();
    const masks=state.snapshot().holes;
    for(const [name,list] of meshes) {
      const alive=state.alive(name);
      for(const mesh of list) mesh.visible &&= alive;
      if(!alive || !masks[name]?.length) continue;
      const {width,height}=relations[name].panel, source=parts[name].geometry;
      source.computeBoundingBox();
      const {min,max}=source.boundingBox;
      const xyz=state.faces(name), uv=new Float32Array(xyz.length/3*2);
      const input=source.attributes.uv;
      // Palette solids have a constant swatch UV. Textured panels use planar mapping.
      const palette=input && input.array.every((v,i)=>v===input.array[i%2]);
      for(let i=0;i<xyz.length/3;i++){
        uv[2*i]=palette?input.getX(0):xyz[3*i]/width;
        uv[2*i+1]=palette?input.getY(0):xyz[3*i+1]/height;
      }
      const geometry=new BufferGeometry();
      geometry.setAttribute('position',new BufferAttribute(xyz,3));
      geometry.setAttribute('uv',new BufferAttribute(uv,2));
      geometry.translate(min.x,min.y,max.z);
      geometry.computeVertexNormals();
      replacements.set(name,geometry);
      for(const mesh of list) mesh.geometry=geometry;
    }
  }
  function local(name,world) {
    const mesh=parts[name], g=originals.get(mesh).geometry;
    g.computeBoundingBox();
    const v=mesh.worldToLocal(new Vector3(...world)).sub(g.boundingBox.min);
    return [v.x,v.y];
  }
  return { ...state, sync, local, dispose:reset,
    detail(level,facing=1){
      const front=Object.values(relations).some(r=>r.detail?.[level-1]==='front');
      return level && (!front || facing>=.95) ? lods[level-1] || root : root;
    }
  };
}
