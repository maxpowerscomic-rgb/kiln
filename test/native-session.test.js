import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {nativeSession} from '../src/native-session.js';
import {study} from '../src/study.js';
import {PNG} from 'pngjs';

function temp(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'kiln-test-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
}
test('native options, rejected scope, retained preview and independent preset',async t=>{
  const send=nativeSession('assets/treasure_chest.kiln.js',temp(t));
  const first=await send({op:'open',options:{band_count:2}});
  await assert.rejects(send({op:'edit',options:{missing:2}}),/invalid option/);
  await assert.rejects(send({op:'edit',options:{band_count:3},only:['base_bands']}),/lid_bands/);
  const stable=await send({op:'preview',mode:'studio'});
  assert.equal(stable.rebuilt,false);
  assert.equal(stable.options.band_count,2);
  assert.equal(stable.revision,first.revision);
  const only=['base_bands','lid_bands'];
  const edit=await send({op:'edit',options:{band_count:3},only});
  assert.deepEqual(edit.names.sort(),only);
  assert.ok(edit.triangles>first.triangles);
  assert.equal((await send({op:'edit',options:{band_count:3}})).rebuilt,false);
  const {dest}=await send({op:'save'});
  assert.equal(JSON.parse(fs.readFileSync(dest)).band_count,3);
  await assert.rejects(send({op:'save'}),/EEXIST/);
});
test('studio changes Luna shading without altering geometry or later default renders',async t=>{
  const file=path.join(temp(t),'compare.png');
  const {results,builds}=await study('assets/luna.kiln.js',{rows:[{},{mode:'studio'},{}],views:['front'],width:240,height:200},file);
  assert.equal(builds,1);
  assert.deepEqual(results[2].changed,[]);
  const {data}=PNG.sync.read(fs.readFileSync(file));
  const body=i=>data.subarray((200*i+20)*240*4,(200*i+200)*240*4);
  assert.ok(body(0).equals(body(2)));
  assert.ok(!body(0).equals(body(1)));
});
