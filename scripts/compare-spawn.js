import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {buildAsset} from '../src/build.js';
import {exportGLB} from '../src/export.js';
import {packGLB,transport,shareMeshes} from '../src/pack.js';

const read=id=>fs.readFileSync(path.join(process.argv[2],id+'.txt'),'utf8');
const fixtures=[
  ['scarab',58444,read('scarab.kiln')],
  ['bird',162108,read('birdY').replace('//PLAN',()=>read('bird-plan'))],
  ['urn',1187448,read('urnY')+read('urn-form')],
  ['dome',3387912,read('domeY')+read('dome-common')]
];
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'kiln-study-'));
try{
  for(const [name,historicalInstrukt,src] of fixtures){
    const file=path.join(dir,name+'.kiln.js'),glb=path.join(dir,name+'.glb');
    fs.writeFileSync(file,src);
    const start=performance.now(), built=await buildAsset(file,{timeline:false,cache:false});
    await exportGLB(built,glb);
    const raw=fs.readFileSync(glb),t=performance.now(),reuse=await shareMeshes(raw),packed=await packGLB(reuse.bytes),end=performance.now();
    console.log(JSON.stringify({name,historicalInstrukt,parts:built.parts.length,tris:built.parts.reduce((n,p)=>n+p.tris,0),
      raw:raw.length,reused:reuse.shared,sharedBytes:reuse.bytes.length,meshopt:packed.length,brotli:transport(raw).length,both:transport(packed).length,
      buildExportMs:Math.round(t-start),packVerifyMs:Math.round(end-t)}));
  }
}finally{fs.rmSync(dir,{recursive:true,force:true});}
