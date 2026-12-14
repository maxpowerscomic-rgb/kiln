import test from 'node:test';
import assert from 'node:assert/strict';
import {weatherSheet} from '../runtime/kiln-weather.js';
import {Mesh,Raycaster,Vector3} from 'three';
test('absorb, wick above waterline, dry, release and wind with pinned top',()=>{
  const events=[],s=weatherSheet({columns:4,rows:4,onEvent:e=>events.push(e)});
  s.update(.8,{waterline:.2,wind:.4});
  assert(s.wet[0]>0);assert(s.wet[4]>0);assert(events.some(e=>e.phase==='release'));
  const p=s.geometry.attributes.position;
  assert.equal(p.getZ(0),0);assert(p.getZ(20)>0);
  const before=s.wet[0];s.update(4);assert(s.wet[0]<before);
});
test('burn changes ray hits and contact, water prevents burn, brass sheds rain',()=>{
  const s=weatherSheet({columns:4,rows:4}), mesh=new Mesh(s.geometry);
  const ray=new Raycaster(new Vector3(.125,.125,2),new Vector3(0,0,-1));
  assert(ray.intersectObject(mesh).length);
  s.touch(.625,.625,{fire:1});s.update(2);
  assert(!s.solid(.625,.625)); assert(!s.touch(.625,.625,{water:1}));
  assert.equal(ray.intersectObject(mesh).length,0);
  for(const material of ['brass','wool']){
    const w=weatherSheet({material});
    w.touch(.5,.5,{fire:1,water:1});w.update(3,{rain:1,wind:1});
    assert(w.solid(.5,.5));
    assert.equal(w.wet.some(x=>x>0),material==='wool');
  }
});
test('wicking never creates more water than the initial dose',()=>{
  let released=0;
  const s=weatherSheet({columns:6,rows:6,onEvent:e=>{if(e.phase==='release')released+=e.amount;}});
  s.touch(.5,.9,{water:1});
  s.update(.9);
  const total=[...s.wet,...s.film].reduce((a,b)=>a+b,released);
  assert(Math.abs(total+s.evaporated-1)<1e-6);
});

import {finishLayer,dent} from '../runtime/kiln-finish.js';
import {PlaneGeometry} from 'three';
test('repaint preserves wear and grime, independent clean rebuild matches',()=>{
  const paint=[29,31,42], make=rgb=>{
    const f=finishLayer({size:32,paint:rgb});
    f.stroke([.3,.3],[.8,.8],{radius:.1});
    f.stroke([.7,.2],undefined,{wear:0,grime:1,radius:.12});
    f.repaint();return f;
  };
  const a=make(),depth=a.depth.slice(),base=a.texture.image.data.slice();
  a.repaint(paint);
  const b=make(paint);
  assert.deepEqual(a.depth,depth);
  assert.deepEqual(a.texture.image.data,b.texture.image.data);
  assert.notDeepEqual(a.texture.image.data,base);
  assert(a.dirt.some(v=>v>0));assert(a.depth.some(v=>v===255));
});
test('impact is local and reversible without UV drift',()=>{
  const g=new PlaneGeometry(1,1,4,4), copy=dent(g,[0,0,0],[0,0,-.1],.2);
  assert.equal(g.attributes.position.getZ(12),0);assert(copy.attributes.position.getZ(12)<0);
  assert.equal(copy.attributes.position.getZ(11),0);
  assert.deepEqual(copy.attributes.uv.array,g.attributes.uv.array);
});
