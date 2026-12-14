// Orthographic side depth tests in vehicle coordinates. Rasterize each triangle
// once into both depth buffers, independent of the all-pairs contact budget.
function profile(g,grid){
  const {width,height,step,y0,z0}=grid;
  const a=g.attributes.position, index=g.index;
  const planes=[new Float32Array(width*height).fill(-Infinity),new Float32Array(width*height).fill(-Infinity)];
  const point=i=>{
    const j=index?index.getX(i):i;
    return [(a.getZ(j)-z0)/step,(a.getY(j)-y0)/step,a.getX(j)];
  };
  for(let i=0;i<(index?.count??a.count);i+=3){
    const [u,v,d]=point(i),[x,y,e]=point(i+1),[s,t,f]=point(i+2);
    const area=(x-u)*(t-v)-(y-v)*(s-u);
    if(Math.abs(area)<1e-8) continue;
    const right=Math.min(width-1,Math.floor(Math.max(u,x,s)));
    const top=Math.min(height-1,Math.floor(Math.max(v,y,t)));
    for(let j=Math.max(0,Math.ceil(Math.min(v,y,t)));j<=top;j++)
      for(let k=Math.max(0,Math.ceil(Math.min(u,x,s)));k<=right;k++){
        const b=((k-u)*(t-v)-(j-v)*(s-u))/area,c=((x-u)*(j-v)-(y-v)*(k-u))/area;
        if(b<0 || c<0 || b+c>1) continue;
        const depth=d+b*(e-d)+c*(f-d), at=j*width+k;
        planes[0][at]=Math.max(planes[0][at],depth);
        planes[1][at]=Math.max(planes[1][at],-depth);
      }
  }
  return planes;
}
export function skinCheck({parts,meta}){
  const rule=meta.skinCheck;
  if(rule===false || (!rule && meta.scaleClass!=='vehicle')) return [];
  const body=parts.find(p=>p.name===(rule?.body??'body_shell'));
  if(!body) return rule ? ['skinCheck: missing body'] : [];
  const glass=parts.find(p=>p.name==='canopy_glass');
  const limit=rule?.below ?? glass?.geometry.boundingBox.min.y;
  const watch=rule?.parts ?? ['cockpit_tub','seat','steering','dash','canopy_gasket'];
  if(!Number.isFinite(limit)) return rule ? ['skinCheck: specify below for an open car'] : [];
  const {min,max}=body.geometry.boundingBox;
  const step=Math.max(max.z-min.z,max.y-min.y)/480;
  if(!(step>0)) return [];
  const width=481,height=Math.max(0,Math.ceil((Math.min(limit,max.y)-min.y)/step));
  if(!height) return [];
  const grid={width,height,step,y0:min.y,z0:min.z};
  const shell=profile(body.geometry,grid),warnings=[];
  for(const name of watch){
    const p=parts.find(p=>p.name===name);
    if(!p){if(rule?.parts) warnings.push('skinCheck: missing '+name);continue;}
    if(p.geometry.boundingBox.min.y>=limit) continue;
    const surface=profile(p.geometry,grid);
    for(const side of [0,1]){
      let count=0,worst=0;
      for(let i=0;i<width*height;i++){
        const skin=shell[side][i];
        if(!Number.isFinite(skin) || skin<=0) continue;
        const gap=surface[side][i]-skin;
        if(gap>(rule?.tolerance??.002)){count++;worst=Math.max(worst,gap);}
      }
      if(count>=4) warnings.push(name+' extends beyond '+body.name+' on the '+(side?'right':'left')+' side by up to '+Math.round(worst*1000)+' mm over ~'+Math.round(count*step*step*1e4)+' cm² below y='+limit.toFixed(3)+' m');
    }
  }
  return warnings;
}
