import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {NodeIO} from '@gltf-transform/core';
import {ALL_EXTENSIONS} from '@gltf-transform/extensions';
import {buildAsset} from '../src/build.js';
import {exportGLB} from '../src/export.js';
import {makeLods} from '../src/lod.js';
import {supportOrder} from '../runtime/kiln-relations.js';
const build = (id,options) => buildAsset('examples/relations/'+id+'.kiln.js',{timeline:false,cache:false,options});

test('sheet retains essential caps, fallback for fully omitted modules and GLB names', async t => {
  const b = await build('arcade');
  assert.deepEqual((await makeLods({...b,relations:null})).map(l=>l.tris),[720,0]);
  assert.deepEqual(b.lods.map(l=>l.tris),[120,72]);
  const dir=mkdtempSync(tmpdir()+'/arcade-');
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  await exportGLB(b,dir+'/test.glb');
  const doc=await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(dir+'/test.glb');
  const scenes=doc.getRoot().listScenes();
  assert.deepEqual(scenes[0].listChildren()[0].getExtras().kilnRelations,b.relations);
  assert.equal(scenes[2].listChildren()[0].listChildren().length,36);
  for(const r of Object.values(b.relations)){r.essential=false;r.detail=['omit'];}
  assert.equal((await makeLods(b))[0].parts.size,12);
});
test('small moving lamp retains its parent',async()=>{
  const b=await build('semaphore');
  assert.equal(b.lods[1].tris,92);
  assert.equal(b.parts.find(p=>p.name==='lamp').rides,'lever');
  assert.throws(()=>supportOrder({a:{supports:['b']}}),/Unknown/);
  assert.throws(()=>supportOrder({a:{supports:['a']}}),/Cyclic/);
});

import {assembly} from '../runtime/kiln-relations.js';
const panel={width:3,height:3,columns:12,rows:12};
test('paired supports, chain release, repair, replay and rectangular continuous cuts',()=>{
  const rules={a:{panel},b:{},deck:{supports:['a','b'],need:1},prop:{supports:['deck']}};
  const events=[], a=assembly(rules,{onEvent:e=>events.push(e)});
  assert.equal(a.sweep('a',[.4,1.1],[2.6,1.1]),10);
  assert.equal(a.sweep('a',[.4,1.1],[2.6,1.1]),0);
  assert.equal(a.faces('a').length/9,26);
  const state=JSON.parse(JSON.stringify(a.snapshot()));
  const copy=assembly(rules); copy.restore(state);
  for(let i=0;i<144;i++){
    const x=(i%12+.5)/4,y=(Math.floor(i/12)+.5)/4;
    assert.equal(copy.solid('a',x,y),a.solid('a',x,y));
  }
  a.remove('a'); assert(a.alive('prop')); a.remove('b');
  assert(!a.alive('prop'));
  assert.deepEqual(events.map(e=>e.phase),['breach','removed','removed','unsupported','unsupported']);
  a.repair('a');assert(a.alive('prop'));assert(a.solid('a',1,1));
  assert.equal(a.sweep('a',[1.5,1.5],undefined,{half:[.4,.1]}),8);
  assert.throws(()=>a.restore({...state,holes:{a:[999]}}));
  assert(!a.solid('a',1.5,1.5));
});

import * as THREE from 'three';
import {bindAssembly} from '../runtime/kiln-panels.js';
import {attachFx} from '../src/fx/runtime.js';
test('transformed panel raycast agrees with collision on two levels and repair',async()=>{
  const b=await build('arcade'), name='bay0_pane', root=new THREE.Group();
  const mesh=new THREE.Mesh(b.parts[0].geometry), far=new THREE.Mesh(b.lods[1].parts.get(name));
  far.userData.kilnPart=name;
  root.add(mesh); root.position.x=7;
  root.userData.kiln={relations:b.relations,parts:{[name]:mesh},lods:[null,far].map(x=>x||new THREE.Group())};
  const events=[], a=bindAssembly(root,{onEvent:e=>events.push(e)});
  const from=new THREE.Vector3(7.1,1.6,3),dir=new THREE.Vector3(0,0,-1);
  const ray=new THREE.Raycaster(from,dir);
  root.updateMatrixWorld();
  assert(ray.intersectObject(mesh).length);
  const point=a.local(name,from.toArray());
  a.sweep(name,point);a.sync();
  assert(!a.solid(name,...point));assert.equal(ray.intersectObject(mesh).length,0);
  assert.equal(events[0].response.sparks,.6);
  assert.equal(a.detail(2,0),root);assert.equal(a.detail(2),far);
  assert.equal(far.geometry,mesh.geometry);
  a.repair(name);a.sync(); assert(ray.intersectObject(mesh).length); a.dispose();
});
test('FX seeds are independent of traversal and rewind sets shader time',()=>{
  function seeds(extra){
    const root=new THREE.Group();
    for(const name of extra?['steam','dust']:['dust']){
      const o=new THREE.Group(); o.name=name;o.userData.kilnFx={type:'smoke',count:3};root.add(o);
    }
    const fx=attachFx(root,{seed:67});fx.update(3);fx.setTime(0);
    const layer=root.getObjectByName('dust').children[0];
    assert.equal(layer.material.uniforms.uTime.value,0);
    const result=layer.geometry.attributes.aSeed.array.slice();fx.dispose();return result;
  }
  assert.deepEqual(seeds(true),seeds(false));
});

import {scopedVariant} from '../src/scoped.js';
import {auditPose,comparePoses} from '../src/pose-audit.js';
test('repaint transfers only the named delta and preserves UVs, owners and rollback',async()=>{
  const base=await build('semaphore'), donor=await build('semaphore',{signal:'teal'});
  const {asset,delta}=scopedVariant(base,donor,['flag']);
  assert.equal(delta[0].swatch,'teal');assert.equal(base.parts[3].swatch,'gold');
  for(const p of base.parts.filter(p=>p.name!=='flag')){
    assert.equal(asset.parts.find(q=>q.name===p.name),p);
    assert.equal(asset.lods[1].parts.get(p.name),base.lods[1].parts.get(p.name));
  }
  assert.throws(()=>scopedVariant(base,donor,['flag'],1),/budget/);
  donor.parts[3].rides='mast';
  assert.throws(()=>scopedVariant(base,donor,['flag']),/Ownership/);
});
test('pose scan finds worst extension, sampled slip, taut span and angular step',()=>{
  const model={base:new THREE.Matrix4(),ibm:[new THREE.Matrix4(),new THREE.Matrix4()],
    joints:['root','hand'].map((name,i)=>({name,parent:i-1,t:[0,0,0],r:[0,0,0,1]})),
    meshes:[{part:'sleeve',pos:Float32Array.of(0,0,0,1,0,0,0,1,0),idx:[0,1,2],
      J:[0,0,0,0,1,0,0,0,0,0,0,0],W:[1,0,0,0,1,0,0,0,1,0,0,0]}],
    clips:{pull:{duration:1,channels:[
      {joint:1,path:'translation',times:[0,1],values:[0,0,0,1,0,0]},
      {joint:1,path:'rotation',times:[0,1],values:[0,0,0,1,1,0,0,0]}]}}};
  const a=auditPose(model,'pull',{steps:2,contacts:['hand'],spans:[{a:'root',b:'hand',length:.8}]});
  assert.equal(a.stretch.metres,1);assert.equal(a.slide.metres,1);assert(a.slack[0].metres<0);
  assert.deepEqual(a.windows,[[[0,1]]]);assert(Math.abs(a.step.degrees-90)<.001);
  assert.equal(comparePoses(a,a).stretch,0);
  assert.throws(()=>comparePoses(a,{...a,samples:5}));
});

import {makeRig} from '../src/rig.js';
import {makeContract} from '../src/contract.js';
import {validateContract} from '../src/contract-schema.js';
import {check} from '../src/check.js';
test('explicit socket follows the part in all levels and its bone in rigged GLBs',async t=>{
  const b=await build('semaphore'), dir=mkdtempSync(tmpdir()+'/signal-');
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const contract=makeContract(b,check(b));
  assert.equal(contract.effects[0].on,'lamp');
  assert.deepEqual(contract.relations,b.relations);
  assert.deepEqual(validateContract(contract).problems,[]);
  for(const rig of [null,makeRig(b,{})]){
    const path=dir+'/signal.glb';
    await exportGLB(b,path,{rig});
    const doc=await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(path);
    const effects=doc.getRoot().listNodes().filter(n=>n.getExtras().kilnFx);
    assert.equal(effects.length,rig?1:3);
    for(const node of effects){
      assert.equal(node.getParentNode().getName().split('__')[0],rig?rig.partBone.lamp:'lamp');
      assert.equal(node.getExtras().kilnFx.seed,13);
      assert(Math.abs(node.getWorldMatrix()[12]-.94)<.0001);
    }
  }
});

import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
test('agent variant preview and export protect approved files',t=>{
  const dir=mkdtempSync(tmpdir()+'/variant-'), output=dir+'/flag.glb';
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const src='examples/relations/bell-tower.kiln.js';
  const run=(...opts)=>JSON.parse(execFileSync(process.execPath,['bin/kiln.js','variant',src,src,'--parts=flag','--options=examples/relations/gold.json',...opts],{stdio:'pipe'}));
  assert.equal(run().output,null);
  assert.equal(run('--out='+output).full,636);
  const data=readFileSync(output);
  assert.throws(()=>run('--out='+output));
  assert.deepEqual(readFileSync(output),data);
  assert.throws(()=>run('--budget=20'));
});
