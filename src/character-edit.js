import {rigSpec,makeRig,checkRig,validateSkinnedGLB} from './rig.js';
import {readClips,bakeClips} from './clips.js';
import {exportGLB} from './export.js';
import {loadRig,clipPose,worldOf,skin} from './rigsample.js';
import {auditPose} from './pose-audit.js';
import {canvas,drawFrame,encode} from './softrender.js';
import fs from 'node:fs';

import {transfer} from './transfer.js';
export async function animatedSwap(base,asset,delta,file,dir,steps=12){
  if(!Number.isInteger(steps)||steps<1||steps>240)throw Error('Use 1–240 samples');
  const spec=rigSpec(base),rig=makeRig(base,spec||{});
  if(spec?.borrow){
    const b=await (await import('./retarget.js')).borrowClips(rig,spec.borrow);
    spec.clips={...spec.clips,...b.clips};
  }
  const cl=readClips(spec?.clips,rig);
  const errors=[...checkRig(base,rig).errors,...cl.errors];
  if(errors.length)throw Error(errors.join('; '));
  const clips=bakeClips(cl.clips,rig),weights=new Map(rig.weights);
  const distances={};
  for(const p of delta)if(weights.has(p.name)){
    const src=base.parts.find(x=>x.name===p.name);
    const next=transfer(src.geometry,p.geometry,weights.get(p.name));
    weights.set(p.name,next);distances[p.name]=next.maxDistance;
  }
  await exportGLB(asset,file,{rig:{...rig,weights},clips,animatedLevels:true});
  const {problems}=await validateSkinnedGLB(file);
  if(problems.length)throw Error(problems.join('; '));
  const report={clips:clips.map(c=>c.name),maxTransferMetres:distances};
  if(!clips.length)return report;
  const old=dir+'/base.glb';
  await exportGLB(base,old,{rig,clips});
  const models=await Promise.all([loadRig(old),loadRig(file)]);
  const cv=canvas(640,360);
  const scale=300/Math.max(...models.flatMap(m=>m.meshes.map(me=>me.pos.reduce((s,v)=>Math.max(s,Math.abs(v)),.001))));
  for(const [i,m] of models.entries()){
    let worst={metres:-1};
    for(const clip of report.clips){
      const e=auditPose(m,clip,{steps,parts:delta.map(p=>p.name)}).stretch;
      if(e.metres>worst.metres)worst={clip,time:0,...e};
    }
    report[i?'after':'before']=worst;
    const pose=clipPose(m,worst.clip,worst.time);
    drawFrame(cv,m,pose,{view:'front',ppm:scale,ground:338,ox:i*320,cw:320,ch:360});
    cv.text(i*320+6,6,(i?'after ':'before ')+worst.clip+' '+worst.time.toFixed(2)+'s',[255,255,255],1);
    if(worst.edge){
      const v=skin(m,worldOf(m,pose))[m.meshes.findIndex(x=>x.part===worst.part)];
      const [a,b]=worst.edge.map(j=>[160+i*320+v[j*3]*scale,338-v[j*3+1]*scale]);
      cv.line(...a,...b,[255,40,60]);cv.rect(a[0]-2,a[1]-2,5,5,[255,40,60]);
    }
  }
  report.matched=[report.before,report.after].map(p=>matchedPeak(models,p));
  fs.writeFileSync(file+'.png',encode(cv));
  return report;
}

// Compare the exact edge at each peak. Index correspondence requires identical topology.
export function matchedPeak(models,peak){
 if(!peak.edge)return {comparable:false,reason:'No stretched edge'};
 const meshes=models.map(m=>m.meshes.find(x=>x.part===peak.part));
 if(meshes.some(x=>!x)||meshes[0].pos.length!==meshes[1].pos.length||
    meshes[0].idx.length!==meshes[1].idx.length||meshes[0].idx.some((x,i)=>x!==meshes[1].idx[i]))
    return {comparable:false,reason:'Part or topology changed'};
 const [a,b]=peak.edge.map(i=>3*i);
 const length=v=>Math.hypot(...[0,1,2].map(i=>v[a+i]-v[b+i]));
 const mm=models.map((m,i)=>{
   const v=skin(m,worldOf(m,clipPose(m,peak.clip,peak.time)))[m.meshes.indexOf(meshes[i])];
   return 1000*(length(v)-length(meshes[i].pos));
 });
 return {comparable:true,clip:peak.clip,time:peak.time,part:peak.part,edge:peak.edge,beforeMm:mm[0],afterMm:mm[1],deltaMm:mm[1]-mm[0]};
}
