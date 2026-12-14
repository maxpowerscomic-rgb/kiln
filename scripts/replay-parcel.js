import {mkdtempSync,readFileSync,writeFileSync,rmSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import assert from 'node:assert/strict';
import {buildAsset} from '../src/build.js';
import {exportGLB} from '../src/export.js';
const dir=mkdtempSync(tmpdir()+'/kiln-parcel-');
try{
  const source=readFileSync(process.argv[2],'utf8');
  const policy=readFileSync(new URL('../examples/relations/parcel-policy.js',import.meta.url),'utf8');
  for(const [id,recipe] of [['stock',source],['grouped',source+'\n'+policy]]){
    const file=dir+'/'+id+'.kiln.js', glb=dir+'/'+id+'.glb';
    writeFileSync(file,recipe);
    const b=await buildAsset(file,{cache:false,timeline:false});
    const full=b.parts.reduce((s,p)=>s+p.tris,0);
    const tiers=b.lods.map(l=>l.tris);
    await exportGLB(b,glb);
    console.log({id,full,tiers,kept:b.lods.map(l=>l.parts.size),ms:b.timings.total,bytes:statSync(glb).size});
    assert.equal(full,9032);
    if(id==='grouped'){
      for(const l of b.lods){
        assert(l.tris<full*l.share);
        assert.equal(new Set([...l.parts.keys()].map(n=>b.relations[n].group)).size,50);
        for(const [name,r] of Object.entries(b.relations))if(r.essential)assert(l.parts.has(name));
      }
    }
  }
} finally {rmSync(dir,{recursive:true,force:true});}
