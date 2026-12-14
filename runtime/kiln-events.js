// Replayable transient particles. Simulation uses integer ticks so frame rate
// and scrubbing do not affect the event order. Coordinates are world metres.
export function eventTrack({limit=256,hz=60,seed=1,ground=0,wind=()=>[0,0,0],onCue=()=>{}}={}) {
  if(!Number.isInteger(limit)||limit<1||!Number.isInteger(hz)||hz<1) throw Error('Invalid event budget');
  let tick=0,next=0;
  const schedule=[], active=[], ids=new Set();
  function insert({id,time=0,at,velocity=[0,1,0],count=1,life=1,gravity=-9.81,
    spread=0,bounce=0,kind='dust',color,sound,light,ignite=false}){
    if(!id || ids.has(id) || !Number.isInteger(count) || count<0 ||
      ![time,life,gravity,spread,bounce].every(Number.isFinite)||time<0||life<=0||bounce<0||bounce>1 ||
      ![at,velocity].every(v=>typeof v==='function'||(Array.isArray(v)&&v.length===3&&v.every(Number.isFinite))))
      throw Error('Invalid or duplicate event '+id);
    const start=Math.round(time*hz);
    if(start<tick)throw Error('Rewind before inserting an earlier event');
    ids.add(id);
    schedule.push({id,start,at,velocity,count,life,gravity,spread,bounce,kind,color,sound,light,ignite});
    schedule.sort((a,b)=>a.start-b.start);
  }
  function spawn(e){
    let hash=seed;
    for(const c of String(e.id))hash=Math.imul(hash^c.charCodeAt(0),16777619);
    const random=()=>((hash=(Math.imul(hash,1664525)+1013904223)>>>0)/4294967296);
    const read=v=>typeof v==='function'?v(tick/hz):v;
    const at=read(e.at), speed=read(e.velocity);
    onCue({phase:'start',id:e.id,at:[...at],sound:e.sound,light:e.light,time:tick/hz});
    const count=Math.min(e.count,limit-active.length);
    for(let i=0;i<count;i++)active.push({id:e.id,index:i,kind:e.kind,color:e.color,at:[...at],
      v:speed.map(x=>x+(random()-.5)*e.spread),gravity:e.gravity,bounce:e.bounce,
      ignite:e.ignite,end:tick+Math.max(1,Math.round(e.life*hz))});
  }
  function sample(time){
    if(!Number.isFinite(time)||time<0)throw Error('Invalid time');
    const target=Math.round(time*hz);
    if(target<tick){tick=next=active.length=0;}
    while(true){
      while(next<schedule.length && schedule[next].start<=tick)spawn(schedule[next++]);
      if(tick===target)break;
      tick++;
      const air=wind(tick/hz);
      for(let i=active.length-1;i>=0;i--){
        const p=active[i];
        const cue=phase=>onCue({id:p.id,index:p.index,time:tick/hz,at:[...p.at],phase});
        if(tick>=p.end){cue('expire');active.splice(i,1);continue;}
        if(p.rest)continue;
        p.v[1]+=p.gravity/hz;
        for(let d=0;d<3;d++)p.at[d]+=(p.v[d]+air[d])/hz;
        if(p.at[1]<=ground && p.v[1]<0){
          p.at[1]=ground;
          if(p.ignite){cue('ignite');p.ignite=false;}
          p.v[1]*=-p.bounce;
          if(p.v[1]>.15)cue('bounce');
          else if(p.gravity!==0 || p.v.some(x=>x!==0)){
            p.v.fill(0);p.gravity=0;cue('rest');p.rest=true;
          }
        }
      }
    }
    return active.map(p=>({...p,at:p.at.slice(),v:p.v.slice()}));
  }
  return {insert,sample,clear(){tick=next=active.length=schedule.length=0;ids.clear();}};
}
