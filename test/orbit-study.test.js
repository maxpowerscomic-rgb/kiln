import test from 'node:test';
import assert from 'node:assert/strict';
import {BoxGeometry} from 'three';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {study} from '../src/study.js';
import {skinCheck} from '../src/skin-check.js';
import {drivePose} from '../src/drive-pose.js';
import {buildAsset} from '../src/build.js';
import {axles} from '../assets/orbit08.kiln.js';
const file='assets/orbit08.kiln.js';
test('both sides checked for independently visible interior geometry, with a height limit',()=>{
  const box=(name,w,x,h=0)=>{
    const geometry=new BoxGeometry(w,.5,2,48,48,48).translate(x,h,0);
    geometry.computeBoundingBox();
    return {name,geometry};
  };
  const meta={skinCheck:{below:.2,parts:['seat']}},body=box('body_shell',2,0);
  for(const side of [-1,1]){
    const result=skinCheck({meta,parts:[body,box('seat',.5,.8*side)]});
    assert.equal(result.length,1);
    assert.match(result[0],side===1?/left side by up to 50 mm/:/right side by up to 50 mm/);
  }
  assert.deepEqual(skinCheck({meta,parts:[body,box('seat',.5,.8,.5)]}),[]);
  assert.deepEqual(skinCheck({meta,parts:[body,box('seat',.5,0)]}),[]);
});
test('steering differentiates inside and outside, supports independent overrides',()=>{
  const {wheels,roll}=drivePose(axles,{speed:15,steer:9,time:1,overrides:{wheel_rear_left:{spin:10}}});
  assert.ok(wheels.wheel_front_left.yaw>wheels.wheel_front_right.yaw);
  assert.ok(wheels.wheel_front_left.spin<wheels.wheel_front_right.spin);
  assert.equal(wheels.wheel_rear_left.spin,10);
  assert.equal(roll,3);
  assert.throws(()=>drivePose(axles,{steer:90}));
});
test('actual car, both roofs, clearance and isolated revisions',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'orbit-test-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  for (const roof of ['open','dome']){
    const b=await buildAsset(file,{timeline:false,draft:true,geometryOnly:true,options:{roof}});
    assert.deepEqual(skinCheck(b),[]);
    assert.equal(b.baked,null);
  }
  const drive=JSON.parse(fs.readFileSync('examples/orbit08/drive.json'));
  assert.deepEqual(drive.axles,axles);
  const result=await study(file,{...drive,width:140,height:90,views:['front']},path.join(dir,'drive.png'));
  assert.equal(result.builds,1);
  assert.deepEqual(result.results.flatMap(r=>r.collisions),[]);
  const review=JSON.parse(fs.readFileSync('examples/orbit08/review.json'));
  const audit=await study(file,review,path.join(dir,'review.png'));
  assert.equal(audit.builds,3);
  assert.deepEqual(audit.results.at(-1).changed,['canopy_glass']);
});
