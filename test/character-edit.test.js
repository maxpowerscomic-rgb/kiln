import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {buildAsset} from '../src/build.js';
import {scopedVariant} from '../src/scoped.js';
import {animatedSwap} from '../src/character-edit.js';
test('stable rename, rigged garment, fibre levels and clips',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'court-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const load=options=>buildAsset('assets/court.kiln.js',{timeline:false,options});
 const base=await load({}),next=await load({rename:'yes',flare:.34});
 const {asset,delta,renamed}=scopedVariant(base,next,['garment','crown0','crown1']);
 assert.equal(renamed.length,2);
 assert.throws(()=>scopedVariant(base,{...next,parts:next.parts.slice(0,-2)},['dress']),/rim0.*rim1/);
 const file=path.join(dir,'check.glb');
 const audit=await animatedSwap(base,asset,delta,file,dir,2);
 assert.ok(audit.after.edge && fs.existsSync(file+'.png'));
 const b=fs.readFileSync(file),g=JSON.parse(b.toString('utf8',20,20+b.readUInt32LE(12)));
 assert.equal(g.animations.length,8);
 assert.equal(g.skins.length,1);
 assert.equal(g.scenes.length,3);
 for(const s of g.scenes){
   const nodes=s.nodes.map(i=>g.nodes[i]);
   assert.ok(nodes.some(n=>n.skin===0&&n.extras?.kilnId==='garment'));
   assert.ok(nodes.some(n=>n.extras?.kilnRig));
 }
});
