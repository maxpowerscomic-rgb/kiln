import test from 'node:test';
import assert from 'node:assert/strict';
import {Box3,Matrix4,Vector3} from 'three';
import {eventTrack} from '../runtime/kiln-events.js';
import {spatialIndex} from '../runtime/kiln-space.js';

test('moving source, replay, independent seed, ignition, bounce, rest and expiry',()=>{
  const cues=[], track=eventTrack({limit:4,wind:t=>[t,0,0],onCue:e=>cues.push(e)});
  track.insert({id:'dust',time:.25,at:t=>[t,.2,0],velocity:[0,0,0],spread:.2,
    count:10,bounce:.4,ignite:true,sound:'tap',light:1,life:2});
  assert.equal(track.sample(.2).length,0);
  const first=track.sample(.3);
  assert.equal(first.length,4);
  assert.equal(cues[0].at[0],.25);
  assert.equal(track.sample(3).length,0);
  for(const phase of ['ignite','rest','expire'])assert.equal(cues.filter(e=>e.phase===phase).length,4);
  assert(cues.some(e=>e.phase==='bounce'));
  assert.deepEqual(track.sample(.3),first);
  track.clear(); assert.deepEqual(track.sample(.3),[]);
});
test('predictive visibility, negative coordinates, visual-only exclusion and removal',()=>{
  const s=spatialIndex(2),box=new Box3(new Vector3(-1,-1,-1),new Vector3(1,1,1));
  s.put('floor',box);s.put('fog',box,{visualOnly:true});
  s.put('lift',box,{matrix:new Matrix4().makeTranslation(0,-30,0)});
  assert.deepEqual(s.query(box,{physical:true}),['floor']);
  assert.deepEqual(s.stream([0,0,0],[0,-10,0],3,1),['floor','fog','lift']);
  s.remove('floor');s.put('fog',box,{matrix:new Matrix4().makeTranslation(9,0,0)});
  assert.deepEqual(s.query(box),[]);
});

import {cable} from '../runtime/kiln-motion.js';
import {ring} from '../examples/relations/ring.js';
test('signal holds, anticipates and rebounds with exactly one crossing per cue',()=>{
  assert.equal(ring.sample(.3).lever,.12);
  assert(ring.sample(.54).lever<.12);
  assert.equal(ring.sample(1.03).lever,1);
  assert(ring.sample(1.15).lever<1);
  assert.deepEqual(ring.cues(0,1.03).map(c=>c.cue),['chime']);
  assert.deepEqual(ring.cues(1.03,4).map(c=>c.cue),['latch']);
  assert.deepEqual(ring.sample(0),ring.sample(4));
});
test('cable slack, equal opposite load and latched break',()=>{
  let releases=0;
  const rope=cable({length:2,limit:80,onBreak:()=>releases++});
  const span=x=>rope.solve([0,0,0],[x,0,0]);
  assert.equal(span(1).load,0);
  assert.equal(span(2.5).forceA[0],50);assert.equal(span(2.5).forceB[0],-50);
  assert(span(3).broken);assert.equal(span(2.5).load,0);
  rope.cut();assert.equal(releases,1);rope.repair();assert(!span(2.5).broken);
});
