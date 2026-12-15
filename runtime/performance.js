// Kiln face channels. Times are seconds. Diction runs independently from the skeleton.
export const mouths=['ClosedSmile','Speak','Round','WideEE','PurseOO','Teeth','Parted'];
export const controls={
 interval:['Blink interval',.8,10,3.9,'s'],duration:['Blink length',.14,.64,.24,'s'],blink:['Eye closure',0,1,1,''],
 hold:['Smile hold',1,16,6,'s'],travel:['Smile transition',.12,2,.46,'s'],smile:['Lip closure',0,1,1,''],
 idle:['Idle',.2,1.6,1,'×'],walk:['Walk',.4,1.2,.73,'×'],wave:['Wave',.3,1.6,1,'×']};
export const defaults=()=>Object.fromEntries(Object.entries(controls).map(([k,v])=>[k,v[3]]));
const smooth=t=>{t=Math.min(1,Math.max(0,t));return t*t*(3-2*t)};
export function expression(time,p,voice,mix=0){
 const phase=(time%p.interval)/p.duration;
 const eye=phase<=.36?smooth(phase/.36):1-smooth((phase-.51)/.49);
 const half=p.hold+p.travel,cycle=time%(2*half);
 const close=smooth((cycle-p.hold)/p.travel)-smooth((cycle-half-p.hold)/p.travel);
 const weights=mouths.map((_,i)=>(voice?.[i]??0)*mix);
 weights[0]+=close*p.smile*(1-mix);
 return [eye*p.blink,...weights];
}
// Bake once on new, unsmoothed 60 Hz takes. Do not filter approved takes twice.
export function ease60(frames,attack=0){
 if(!frames.length||frames.some(f=>f.length!==8||!Array.from(f).every(v=>Number.isFinite(v)&&v>=0&&v<=1)||f.slice(1).reduce((a,b)=>a+b,0)>1.001))throw Error('Expected blink and seven normalized mouth weights');
 const k=Array.from({length:13},(_,i)=>Math.exp(-((i-6)**2)/8)),sum=k.reduce((a,b)=>a+b);
 return frames.map((frame,i)=>[frame[0],...mouths.map((_,j)=>k.reduce((a,w,h)=>a+w*frames[Math.max(0,Math.min(frames.length-1,i+h-6))][j+1],0)/sum*(attack?smooth(i/(60*attack)):1))]);
}
export function fitDepth(tris,{min,max,front,steps=40}){
 if(!Number.isInteger(steps)||steps<1||steps>500||![min,max,front].every(Number.isFinite)||min>=max)throw Error('Invalid profile band');
 const depth=Array(steps+1).fill(-Infinity);
 for(const tri of tris)for(let e=0;e<3;e++){
  const [,y,z]=tri[e],[,v,w]=tri[(e+1)%3];
  if(y===v||Math.max(y,v)<min||Math.min(y,v)>max)continue;
  for(let i=0;i<=steps;i++){
   const t=(min+(max-min)*i/steps-y)/(v-y);
   if(t>=0&&t<=1)depth[i]=Math.max(depth[i],z+t*(w-z));
  }
 }
 return {planes:steps+1,failed:depth.filter(z=>z<front).length,minimum:Math.min(...depth)};
}
