// Closed [x,y,setback] polygon. A quartic with three collinear controls
// at each end matches both the direction and zero curvature of each line.
export function fairProfile(points,{steps=10}={}){
  if(!Array.isArray(points)||points.length<3||!Number.isInteger(steps)||steps<2||steps>128)
    throw Error('fairProfile needs a polygon and 2–128 steps');
  const nodes=points.map(([x,y,r=0])=>{
    if(![x,y,r].every(Number.isFinite)||r<0) throw Error('Invalid fairProfile node');
    return [x,y,r];
  });
  const toward=(a,b,r)=>{
    const dx=b[0]-a[0],dy=b[1]-a[1],d=Math.hypot(dx,dy);
    if(d<=r+b[2]) throw Error('Overlapping setbacks or duplicate point');
    return [a[0]+dx*r/d,a[1]+dy*r/d];
  };
  return nodes.flatMap((p,i)=>{
    const r=p[2],a=toward(p,nodes[(i+nodes.length-1)%nodes.length],r);
    const b=toward(p,nodes[(i+1)%nodes.length],r);
    if(!r) return [a];
    return Array.from({length:steps+1},(_,j)=>{
      const t=j/steps,u=1-t;
      return [0,1].map(k=>p[k]+(a[k]-p[k])*u**3*(1+t)+(b[k]-p[k])*t**3*(1+u));
    });
  });
}
