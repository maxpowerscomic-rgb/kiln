// Two independent delivery choices. Keep the authoring GLB intact.
import {NodeIO} from '@gltf-transform/core';
import {ALL_EXTENSIONS, EXTMeshoptCompression} from '@gltf-transform/extensions';
import {MeshoptEncoder,MeshoptDecoder} from 'meshoptimizer';
import {brotliCompressSync,brotliDecompressSync,constants} from 'node:zlib';
import assert from 'node:assert/strict';

export function transport(bytes){
  const packed=brotliCompressSync(bytes,{params:{[constants.BROTLI_PARAM_QUALITY]:6}});
  assert(Buffer.from(bytes).equals(brotliDecompressSync(packed)));
  return packed;
}

// Triangle-list compression may rotate a triangle cyclically. Preserve winding,
// triangle order, all attributes, skin data and animation sample streams.
function verify(a,b){
  const ids=new Set(a.listMeshes().flatMap(m=>m.listPrimitives().filter(p=>p.getMode()===4).map(p=>p.getIndices())));
  const accessors=b.listAccessors();
  assert.equal(a.listAccessors().length,accessors.length);
  for(const [i,acc] of a.listAccessors().entries()){
    const before=acc.getArray(), after=accessors[i].getArray();
    if(!ids.has(acc)){assert.deepEqual(before,after);continue;}
    assert.equal(before.length,after.length);
    for(let j=0;j<before.length;j+=3){
      const shift=[0,1,2].some(k=>after[j]===before[j+k]&&after[j+1]===before[j+(k+1)%3]&&after[j+2]===before[j+(k+2)%3]);
      assert(shift,'Triangle mismatch at '+j/3);
    }
  }
  const scene=r=>r.listNodes().map(n=>[n.getName(),n.getParentNode()?.getName(),n.getMatrix(),n.getExtras(),n.getMesh()?.getName()]);
  assert.deepEqual(scene(a),scene(b));
  for(const list of ['listScenes','listAnimations','listMaterials','listSkins','listMeshes','listTextures'])
    assert.deepEqual(a[list]().map(p=>p.getName()),b[list]().map(p=>p.getName()));
  for(const [i,texture] of a.listTextures().entries())assert.deepEqual(texture.getImage(),b.listTextures()[i].getImage());
}

export async function packGLB(bytes){
  await Promise.all([MeshoptEncoder.ready,MeshoptDecoder.ready]);
  const io=new NodeIO().registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({'meshopt.encoder':MeshoptEncoder,'meshopt.decoder':MeshoptDecoder});
  const source=await io.readBinary(bytes);
  source.createExtension(EXTMeshoptCompression).setRequired(true)
    .setEncoderOptions({method:EXTMeshoptCompression.EncoderMethod.QUANTIZE});
  const result=await io.writeBinary(source);
  const decoded=await io.readBinary(result);
  verify(source.getRoot(),decoded.getRoot());
  return result;
}

// Share only rigid leaf geometry. Normalize translation and positive axis scale
// for matching, then put the transform on each named node. No hierarchy edits.
export async function shareMeshes(bytes){
  const {createHash}=await import('node:crypto');
  const io=new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const doc=await io.readBinary(bytes), root=doc.getRoot();
  const animated=new Set(root.listAnimations().flatMap(a=>a.listChannels().map(c=>c.getTargetNode())));
  const meshes=new Map(),unused=new Set();
  let shared=0, error=0;
  for(const node of root.listNodes()){
    const mesh=node.getMesh(), extras=node.getExtras();
    if(!mesh || node.getSkin() || node.listChildren().length || animated.has(node) ||
       extras.kilnJoint || extras.kilnPiece || extras.kilnMerged || node.listExtensions().length ||
       mesh.listPrimitives().length!==1 || mesh.listExtensions().length || node.getRotation().some((v,i)=>v!==(i===3?1:0)) ||
       node.getScale().some(v=>v!==1))continue;
    const p=mesh.listPrimitives()[0], pos=p.getAttribute('POSITION'),idx=p.getIndices();
    if(!pos || !idx || p.listTargets().length || p.listSemantics().some(s=>!['POSITION','NORMAL','TEXCOORD_0'].includes(s)))continue;
    const lo=pos.getMin([]), hi=pos.getMax([]), size=hi.map((v,i)=>v-lo[i]||1);
    const key=createHash('sha256').update(JSON.stringify([root.listMaterials().indexOf(p.getMaterial()),p.getMode(),p.listSemantics()]));
    key.update(idx.getArray());
    const values=pos.getArray();
    const quant=Int32Array.from(values,(v,i)=>Math.round((v-lo[i%3])/size[i%3]*10000));
    const id=key.update(quant).digest('hex');
    const ref=meshes.get(id);
    if(!ref){meshes.set(id,{mesh,p,lo,size});continue;}
    if(mesh===ref.mesh)continue;
    const scale=size.map((v,i)=>v/ref.size[i]), offset=lo.map((v,i)=>v-ref.lo[i]*scale[i]);
    const src=ref.p.getAttribute('POSITION').getArray();
    let max=0;
    for(let i=0;i<src.length;i++)max=Math.max(max,Math.abs(values[i]-src[i]*scale[i%3]-offset[i%3]));
    if(max>1e-5)continue;
    const uv=p.getAttribute('TEXCOORD_0')?.getArray(), other=ref.p.getAttribute('TEXCOORD_0')?.getArray();
    if(uv && uv.some((v,i)=>Math.abs(v-other[i])>1e-5))continue;
    const norm=p.getAttribute('NORMAL')?.getArray(), n=ref.p.getAttribute('NORMAL')?.getArray();
    let ok=true;
    if(n)for(let i=0;i<n.length;i+=3){
      const x=n[i]/scale[0],y=n[i+1]/scale[1],z=n[i+2]/scale[2];
      if((x*norm[i]+y*norm[i+1]+z*norm[i+2])/Math.hypot(x,y,z)<.99999){ok=false;break;}
    }
    if(!ok)continue;
    error=Math.max(max,error);shared++;
    node.setTranslation(node.getTranslation().map((v,i)=>v+offset[i])).setScale(scale).setMesh(ref.mesh);
    unused.add(mesh);
  }
  const live=new Set(root.listNodes().map(n=>n.getMesh()));
  for(const m of unused)if(!live.has(m)){
    const p=m.listPrimitives()[0], attrs=[...p.listAttributes(),p.getIndices()];
    m.dispose();p.dispose();
    for(const a of attrs)if(a.listParents().every(parent=>parent===root))a.dispose();
  }
  const output=await io.writeBinary(doc);
  return {bytes:output,shared,maxLocalError:error};
}
