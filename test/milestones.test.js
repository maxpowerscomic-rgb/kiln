import test from 'node:test';
import assert from 'node:assert/strict';
import {guide,milestones} from '../src/milestones.js';
test('milestone ranking retains every suggestion',()=>{
 for(const stage of milestones){
 const ids=o=>guide({stage,...o}).suggestions.map(x=>x.id);
 const base=ids({}),next=ids({prefer:[base.at(-1)],later:[base[0]],sort:'name'});
 assert.equal(next[0],base.at(-1));assert.deepEqual(next.sort(),base.sort());
 }
 assert.ok(guide({stage:'styling',focus:'vents'}).suggestions.some(x=>x.id==='louvres'));
});
