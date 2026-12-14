// The same data-only constructor whitelist drives validation, preview and source.
const arity={box:3,cyl:2,sphere:1,cone:2,capsule:2,torus:2,slab:1,extrude:1,lathe:0,sweep:1};
export const shapeNames=Object.freeze(Object.keys(arity));
export function shapeArgs({shape,size,points,round,name}){
  const fail=()=>{throw Error('Invalid shape or dimensions for '+name)};
  if(typeof shape!=='string'||!Object.hasOwn(arity,shape)||!Array.isArray(size)||
    size.length!==arity[shape]||!size.every(x=>Number.isFinite(x)&&x>0))fail();
  if(round!==undefined&&(shape!=='box'||!Number.isFinite(round)||round<0||round>Math.min(...size)/2))
    throw Error('Invalid round '+name);
  if(shape==='torus'&&size[0]<=size[1])fail();
  const sweep=shape==='sweep',lathe=shape==='lathe';
  if(sweep||lathe||shape==='extrude'||shape==='slab'){
    if(!Array.isArray(points)||points.length<(sweep||lathe?2:3)||points.length>128)fail();
    for(const [i,p] of points.entries()){
      if(!Array.isArray(p)||p.length!==(sweep?3:2)||!p.every(Number.isFinite)||lathe&&p[0]<0)fail();
      if(i&&p.every((x,j)=>x===points[i-1][j]))fail();
    }
    if(lathe&&!points.some(p=>p[0]>0))fail();
    return sweep?[points,{profile:size[0]}]:[points,...size];
  }
  if(points!==undefined)fail();
  return round?[...size,{round}]:size;
}
