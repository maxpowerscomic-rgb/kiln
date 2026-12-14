import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {validate,library,compose,install,loadPackage} from '../src/extensions.js';
import {capabilities,packageCommand} from '../src/capabilities.js';
import {createSession} from '../src/session.js';
import {expand,recipe} from '../src/semantic.js';
import {buildAsset} from '../src/build.js';

const fixture=JSON.parse(fs.readFileSync(new URL('../examples/extensions/cabinet.json',import.meta.url)));
const panel=path.join(library,'housing.json');
function temp(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'kiln-package-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
}
test('package scaffold, install, integrity, discovery and overwrite protection',t=>{
  const dir=temp(t),pkg=path.join(dir,'bench.json'),dest=path.join(dir,'lib');
  packageCommand('init',pkg);
  assert.throws(()=>packageCommand('init',pkg),/EEXIST/);
  const result=install(pkg,dest);
  assert.equal(packageCommand('check',result.target).sha256,result.sha256);
  assert.throws(()=>install(pkg,dest),/EEXIST/);
  assert.equal(capabilities('panel',dest).matches[0].id,'bench');
  fs.writeFileSync(path.join(dest,'bad.json'),'bad');
  assert.equal(capabilities('panel',dest).invalid.length,1);
  assert.deepEqual(capabilities('enclosure with vents',library,2).matches.map(m=>m.id),['housing','louvres']);
});
test('invalid manifests, missing references and expression errors fail early',()=>{
  const p=loadPackage(panel);
  for(const patch of [{api:2},{version:'latest'},{id:'../xx'},{run:'process.exit()'},
    {parts:[{...p.parts[0],size:[1,1,['/',1,0]]}]},{parts:[{...p.parts[0],rides:'case'}]}])
    assert.throws(()=>validate({...p,...patch}));
  const [a,b]=fixture.components;
  for(const patch of [{use:'../x'},{params:{width:90}},{version:'0.1.0'},{params:{widthh:1}}])
    assert.throws(()=>compose([{...a,...patch}]));
  assert.throws(()=>compose([b,a]),/mount/);
  assert.throws(()=>compose([a,a]),/duplicate/);
});
test('rows and named socket placement follow dimensions and individual overrides',()=>{
  const f=structuredClone(fixture);
  f.components[0].params={height:1,depth:.8};
  const plan=expand(f);
  assert.equal(plan.parts.length,12);
  assert.deepEqual(plan.parts.find(p=>p.name==='vent_plate').at,[0,.375,.41000000000000003]);
  const blade=plan.parts.find(p=>p.name==='vent_blade_2');
  assert.equal(blade.swatch,'gold');
  assert.equal(blade.rides,'vent_plate');
  assert.doesNotMatch(recipe(f),/import /);
});
test('preview reuses geometry, rolls back a failed edit, and saves standalone source',async t=>{
  const dir=temp(t),lib=path.join(dir,'library');
  for(const pkg of ['housing','louvres'])install(path.join(library,pkg+'.json'),lib);
  const run=await createSession(lib,dir);
  const opened=await run({op:'open',brief:fixture,image:true});
  assert.equal(opened.geometryBuilds,4);
  assert.ok(fs.statSync(opened.sheet).size>100);
  const repaint=await run({op:'edit',component:'unit',params:{finish:'red'},only:['unit_case']});
  assert.equal(repaint.geometryBuilds,0);
  await assert.rejects(run({op:'edit',component:'unit',params:{height:2},only:['unit_case']}),/Outside edit scope/);
  const {dest,revision}=await run({op:'save'});
  assert.equal(revision,2);
  await assert.rejects(run({op:'save'}),/EEXIST/);
  const resize=await run({op:'edit',component:'unit',params:{height:2}});
  assert.equal(resize.geometryBuilds,1);
  assert.equal(resize.changed,12);
  fs.rmSync(lib,{recursive:true});
  const b=await buildAsset(path.join(dest,'cabinet.kiln.js'),{timeline:false,cache:false});
  assert.equal(b.parts[0].swatch,'red');
  assert.ok(b.bounds.max.y<1);
  assert.equal(b.parts.length,opened.parts);
  assert.equal(b.parts.reduce((s,p)=>s+p.tris,0),opened.triangles);
});
