import test from 'node:test';
import assert from 'node:assert/strict';
import {expression,defaults,ease60,fitDepth} from '../runtime/performance.js';
test('speech suppresses smile but allows independent blinks',()=>{
 const p=defaults();
 assert.equal(expression(8,p)[1],1);
 const talk=expression(7.9,p,[0,1,0,0,0,0,0],1);
 assert.deepEqual(talk,[1,0,1,0,0,0,0,0]);
});
test('anticipation preserves blink and convex weights',()=>{
 const frames=Array.from({length:60},(_,i)=>[+(i===21),+(i<30),+(i>=30),0,0,0,0,0]);
 const out=ease60(frames);
 assert.ok(out[29][2]>0&&out[30][1]>0);
 assert.equal(out[21][0],1);
 for(const f of out)assert.ok(Math.abs(f[1]+f[2]-1)<1e-6);
 assert.equal(ease60(frames,.13)[0][1],0);
 assert.throws(()=>ease60([[1,1,1]]));
});
test('profile detects missing coverage as well as shallow fit',()=>{
 const tris=[[[0,0,.16],[1,2,.16],[0,2,.17]]];
 assert.equal(fitDepth(tris,{min:.5,max:1.5,front:.151}).failed,0);
 assert.equal(fitDepth(tris,{min:.5,max:1.5,front:.2}).failed,41);
 assert.equal(fitDepth([],{min:.5,max:1.5,front:.1}).failed,41);
});
