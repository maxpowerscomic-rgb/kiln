import { Quaternion } from 'three';
import { clipPose, worldOf, jointPositions, skin } from './rigsample.js';

const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
const point=(v,i)=>v.subarray(i*3,i*3+3);

// Evaluate actual skinned vertices. Times are seconds, lengths are metres.
// An attachment can be a named joint or a vertex of a named part.
export function auditPose(model,clip,{steps=48,spans=[],contacts=[],floor=0,tolerance=.002,parts}={}) {
  if(!Number.isInteger(steps)||steps<1||!Object.hasOwn(model.clips,clip)) throw Error('Invalid clip or sample count');
  const duration=model.clips[clip].duration;
  const byPart=new Map(model.meshes.map((m,i)=>[m.part,i]));
  const byJoint=new Map(model.joints.map((j,i)=>[j.name,i]));
  function bind(ref){
    if(typeof ref==='string' && byJoint.has(ref))return (j,v)=>j[byJoint.get(ref)];
    const i=byPart.get(ref?.part), k=ref?.vertex;
    if(i===undefined||!Number.isInteger(k)||k<0||k>=model.meshes[i].pos.length/3)throw Error('Unknown attachment '+JSON.stringify(ref));
    return (j,v)=>point(v[i],k);
  }
  const links=spans.map(({a,b,length})=>{
    if(!(Number.isFinite(length)&&length>0))throw Error('Invalid span length');
    return {a:bind(a),b:bind(b),length};
  });
  const probes=contacts.map(bind), windows=contacts.map(()=>[]), planted=[];
  const selected=(parts??[...byPart.keys()]).map(name=>{
    if(!byPart.has(name))throw Error('Unknown mesh '+name);
    return byPart.get(name);
  });
  const stretch={metres:0}, step={degrees:0}, slide={metres:0};
  const slack=links.map(()=>({metres:Infinity}));
  let previous;
  for(let frame=0;frame<=steps;frame++){
    const time=duration*frame/steps, pose=clipPose(model,clip,time), world=worldOf(model,pose);
    const joints=jointPositions(world), verts=skin(model,world);
    if(previous) pose.r.forEach((r,i)=>{
      const degrees=new Quaternion(...r).normalize().angleTo(new Quaternion(...previous[i]).normalize())*180/Math.PI;
      if(degrees>step.degrees) Object.assign(step,{degrees,frame,time,joint:model.joints[i].name});
    });
    previous=pose.r;
    links.forEach(({a,b,length},i)=>{
      const metres=length-distance(a(joints,verts),b(joints,verts));
      if(metres<slack[i].metres)slack[i]={metres,time,frame};
    });
    probes.forEach((probe,i)=>{
      const p=probe(joints,verts);
      if(Math.abs(p[1]-floor)>tolerance){planted[i]=null;return;}
      if(!planted[i]){planted[i]=p.slice();windows[i].push([time,time]);}
      windows[i].at(-1)[1]=time;
      const metres=Math.hypot(p[0]-planted[i][0],p[2]-planted[i][2]);
      if(metres>slide.metres)Object.assign(slide,{metres,frame,time,contact:i});
    });
    for(const i of selected){
      const {part,pos,idx}=model.meshes[i], v=verts[i];
      for(let k=0;k<idx.length;k++){
        const a=idx[k],b=idx[k%3===2?k-2:k+1];
        const metres=distance(point(v,a),point(v,b))-distance(point(pos,a),point(pos,b));
        if(metres>stretch.metres)Object.assign(stretch,{metres,part,frame,time,edge:[a,b]});
      }
    }
  }
  return {clip,duration,samples:steps+1,step,stretch,windows,slide,slack};
}

export function comparePoses(a,b){
  if(a.clip!==b.clip || a.duration!==b.duration || a.samples!==b.samples || a.slack.length!==b.slack.length)
    throw Error('Mismatched pose samples');
  return {stepDegrees:b.step.degrees-a.step.degrees,stretch:b.stretch.metres-a.stretch.metres,
    slide:b.slide.metres-a.slide.metres,slack:b.slack.map((s,i)=>s.metres-a.slack[i].metres)};
}
