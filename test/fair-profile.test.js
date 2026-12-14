import {fairProfile} from '../src/fair-profile.js';
import test from 'node:test';
import assert from 'node:assert/strict';
test('fair corners preserve straight endpoints and reject overlap',()=>{
 const p=fairProfile([[0,0],[2,0,1],[2,2],[0,2]],{steps:100});
 assert.deepEqual(p[1],[1,0]); assert.deepEqual(p[101],[2,1]);
 assert.ok(p[2][1]<.000003 && p[100][0]>1.999997);
 assert.throws(()=>fairProfile([[0,0,1],[1,0,1],[1,1]]),/Overlapping/);
});
import {loadKit} from '../src/dsl.js';
import {buildAsset} from '../src/build.js';
test('slab soft edges preserve envelope and default topology',async()=>{
 const k=await loadKit();
 const shape=bevelSteps=>k.slab([[0,0],[2,0],[2,1],[0,1]],1,{bevel:.1,bevelSteps}).m;
 assert.equal(shape().numTri(),shape(1).numTri());
 assert.deepEqual(shape(5).boundingBox(),shape().boundingBox());
 assert.ok(shape(5).numTri()>shape().numTri());
 assert.throws(()=>shape(0));
});
test('Luna alternative finish and empty tray retain controls',async()=>{
 const b=await buildAsset('assets/luna.kiln.js',{options:{enamel:'jade',cup:'absent',pressure:0},timeline:false,draft:true,geometryOnly:true});
 assert.equal(b.parts.filter(p=>p.joint).length,5);
 assert.ok(!b.parts.some(p=>p.name==='porcelain'||p.name==='espresso'));
});
