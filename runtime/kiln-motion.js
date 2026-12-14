// A sampled sequence can be scrubbed without integrating intervening frames.
// Times in seconds. A key's ease controls the approach to that key.
const curves = {
  linear:t=>t,
  hold:()=>0,
  accelerate:t=>t*t*t,
  settle:t=>1-(1-t)**3,
  smooth:t=>t*t*(3-2*t)
};
export function sequence(tracks){
  const entries=Object.entries(tracks);
  for(const [part,keys] of entries){
    if(!Array.isArray(keys)||!keys.length)throw Error('Empty track '+part);
    for(const [i,[time,value,ease='smooth']] of keys.entries()){
      if(![time,value].every(Number.isFinite)||time<0||!Object.hasOwn(curves,ease)||(i&&time<=keys[i-1][0]))
        throw Error('Invalid key for '+part);
    }
  }
  function sample(t){
    if(!Number.isFinite(t))throw Error('Invalid sequence time');
    return Object.fromEntries(entries.map(([part,keys])=>{
      const i=keys.findIndex(k=>k[0]>t);
      if(i<1)return [part,keys[i===0?0:keys.length-1][1]];
      const [start,a]=keys[i-1], [end,b,ease='smooth']=keys[i];
      return [part,a+(b-a)*curves[ease]((t-start)/(end-start))];
    }));
  }
  function cues(from,to){
    return entries.flatMap(([part,keys])=>keys.filter(([time,,,cue])=>cue&&time>from&&time<=to)
      .map(([time,,,cue])=>({part,time,cue}))).sort((a,b)=>a.time-b.time);
  }
  return {sample,cues,duration:Math.max(0,...entries.map(([,k])=>k.at(-1)[0]))};
}

// A tension-only spring. The caller integrates the two bodies. A severed
// connection cannot regain load until explicitly repaired.
export function cable({length,stiffness=100,damping=2,limit=Infinity,onBreak=()=>{}}){
  if(![length,stiffness,damping].every(Number.isFinite)||length<=0||stiffness<0||damping<0||!(limit>0))throw Error('Invalid cable');
  let broken=false;
  function cut(){if(!broken){broken=true;onBreak();}}
  function solve(a,b,va=[0,0,0],vb=[0,0,0]){
    const d=b.map((x,i)=>x-a[i]),span=Math.hypot(...d),unit=d.map(x=>x/(span||1));
    const rate=unit.reduce((s,x,i)=>s+x*(vb[i]-va[i]),0);
    const tension=span>length?Math.max(0,(span-length)*stiffness+damping*rate):0;
    if(tension>limit)cut();
    const load=broken?0:tension;
    return {slack:length-span,load,broken,forceA:unit.map(x=>x*load),forceB:unit.map(x=>-x*load)};
  }
  return {solve,cut,repair(){broken=false;}};
}

// Drive normalized joints from named input channels without baking a clip.
// Critical damping in closed form makes a constant input frame-rate independent.
export function drivers(root,{frequency=7}={}){
  if(!Number.isFinite(frequency)||frequency<=0)throw Error('Invalid response frequency');
  const channels=[];
  root.traverse(scope=>{
    const rules=scope.userData.kilnRelations;
    if(!rules)return;
    scope.traverse(node=>{
      const rule=rules[node.userData.kilnPart||node.name], j=node.userData.kilnJoint;
      if(!rule?.driver||!j)return;
      if(j.type!=='hinge'&&j.type!=='slide')throw Error('Driver needs a hinge or slide');
      const axis=node.position.clone().fromArray(j.axis).normalize();
      channels.push({name:rule.driver,node,j,axis,x:0,v:0});
    });
  });
  function update(dt,inputs){
    if(!Number.isFinite(dt)||dt<0)throw Error('Invalid step');
    for(const c of channels){
      const goal=Object.hasOwn(inputs,c.name)?inputs[c.name]:0;
      if(!Number.isFinite(goal))throw Error('Invalid input '+c.name);
      const t=Math.max(0,Math.min(1,goal)),e=Math.exp(-frequency*dt),d=c.x-t,s=c.v+frequency*d;
      c.x=t+(d+dt*s)*e;c.v=(c.v-frequency*dt*s)*e;
      const amount=c.j.range[0]+(c.j.range[1]-c.j.range[0])*c.x;
      if(c.j.type==='slide')c.node.position.fromArray(c.j.rest).addScaledVector(c.axis,amount);
      else c.node.quaternion.setFromAxisAngle(c.axis,amount*Math.PI/180);
    }
  }
  update(0,{});
  return {update,values:()=>channels.map(c=>({joint:c.node.name,input:c.name,value:c.x}))};
}
