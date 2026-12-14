import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import {NodeIO} from '@gltf-transform/core';
import {ALL_EXTENSIONS} from '@gltf-transform/extensions';
import {Quaternion,Vector3,BoxGeometry} from 'three';
import {draft,expand,recipe} from '../src/semantic.js';
import {packGLB,shareMeshes,transport} from '../src/pack.js';
import {weightRamps} from '../src/skin.js';
import {bendPlane} from '../src/clips.js';
const garden=JSON.parse(fs.readFileSync('examples/briefs/garden.json'));
const temp=t=>{
  const dir=fs.mkdtempSync(os.tmpdir()+'/kiln-semantic-');
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
};
test('scope, resize and retain hand edits',async t=>{
  const spec=garden.assets[0],b=expand(spec);
  assert.equal(b.parts.length,13);
  const edit=expand({...spec,design:{...spec.design,length:8},overrides:{rib_0:{swatch:'red'}}});
  assert.equal(edit.parts[2].swatch,'red');
  assert.equal(edit.anchors[1][1][2],8);
  assert.equal(edit.parts[10].at[2],8*8.5/9);
  assert.equal(recipe(spec),recipe(spec));
  assert.throws(()=>recipe({...spec,overrides:{typo:{}}}));
  const dir=temp(t);
  await assert.rejects(draft(spec,dir),/preserve edits/);
});
test('live scene keeps scoped animations, names and support relationships',async t=>{
  const dir=temp(t)+'/scene';
  const result=await draft(garden,dir);
  assert.equal(result.at(-1).instances,5);
  assert(!result[1].warnings.some(x=>x.includes('flicker')));
  const io=new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const root=(await io.read(dir+'/sun_garden.live.glb')).getRoot();
  const clip=root.listAnimations().find(a=>a.getName()==='crossing__open:spine');
  assert.equal(clip.listChannels()[0].getTargetNode().getName(),'crossing__spine');
  assert.equal(root.listNodes().find(n=>n.getName()==='crossing__rib_0').getParentNode().getName(),'crossing__spine');
  assert(root.listNodes().some(n=>n.getExtras().kilnRelations?.spine?.driver==='light'));
  const glb=fs.readFileSync(dir+'/gallery.glb');
  const packed=await shareMeshes(glb);
  assert(packed.shared>0);assert(packed.maxLocalError<.00001);
  assert((await packGLB(packed.bytes)).length);
  assert(transport(glb).length<glb.length);
});
test('vehicle, custom and humanoid drafts build as real assets',async t=>{
  for(const kind of ['vehicle','humanoid','custom']){
    const [r]=await draft({id:kind,kind,extra:[{name:'badge',shape:'box',at:[0,0,0],size:[.1,.1,.1]}]},temp(t)+'/assets');
    assert(r.parts>0);
  }
});
test('paired bend correction keeps wrist world transform',()=>{
  const q=(x,y,z)=>new Quaternion().setFromAxisAngle(new Vector3(x,y,z).normalize(),.6);
  const a=q(0,0,1),b=q(1,0,0);
  const clip={tracks:[a,b].map((v,i)=>({bone:i?'lower':'upper',path:'rotation',values:v.toArray()}))};
  bendPlane(clip,{bones:[{name:'upper',at:[0,0,0]},{name:'lower',parent:'upper',at:[0,1,0]}]},{parent:'upper',child:'lower',degrees:30});
  const [x,y]=clip.tracks.map(t=>new Quaternion(...t.values));
  assert(x.angleTo(a)>.5);
  assert(new Vector3(0,1,0).applyQuaternion(a).distanceTo(new Vector3(0,1,0).applyQuaternion(x))<1e-6);
  assert(a.multiply(b).angleTo(x.multiply(y))<1e-6);
});
test('garment ramp normalizes every vertex and protects other bindings',()=>{
  const rig={bones:[{name:'hips'},{name:'chest'}],weights:new Map([['trim',42]])};
  weightRamps({parts:[{name:'coat',geometry:new BoxGeometry(1,1,1,1,2,1)}]},rig,{coat:{from:'hips',to:'chest',start:-.5,end:.5}});
  const {W}=rig.weights.get('coat');
  assert(W.includes(.5));assert.equal(rig.weights.get('trim'),42);
  for(let i=0;i<W.length;i+=4)assert.equal(W[i]+W[i+1],1);
});

import {Group} from 'three';
import {drivers} from '../runtime/kiln-motion.js';
test('light-guided hinge respects its owner and is independent of frame rate',()=>{
  function sample(n){
    const root=new Group(),joint=new Group();root.add(joint);
    root.userData.kilnRelations={spine:{driver:'light'}};
    joint.userData={kilnPart:'spine',kilnJoint:{type:'hinge',axis:[1,0,0],range:[-82,0]}};
    const control=drivers(root);
    assert(joint.rotation.x<-1.4);
    for(let i=0;i<n;i++)control.update(1/n,{light:1});
    return joint.rotation.x;
  }
  assert(Math.abs(sample(60)-sample(24))<1e-8);
  assert(Math.abs(sample(30))<.02);
});
