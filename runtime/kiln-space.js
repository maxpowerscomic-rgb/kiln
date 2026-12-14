// Broad phase for streamed modules. Uses final world AABBs, including rotation.
// Visual-only modules participate in visibility queries but never support queries.
import { Box3, Vector3 } from 'three';
export function spatialIndex(cellSize=8){
  if(!Number.isFinite(cellSize)||cellSize<=0)throw Error('Invalid cell size');
  const cells=new Map(), items=new Map();
  function keys(box){
    if(box.isEmpty()||![...box.min,...box.max].every(Number.isFinite))throw Error('Invalid bounds');
    const [x,y,z]=box.min.toArray().map(n=>Math.floor(n/cellSize));
    const [u,v,w]=box.max.toArray().map(n=>Math.floor(n/cellSize));
    if(![x,y,z,u,v,w].every(Number.isSafeInteger)||(u-x+1)*(v-y+1)*(w-z+1)>1e6)throw Error('Grid query too large');
    const result=[];
    for(let i=x;i<=u;i++)for(let j=y;j<=v;j++)for(let k=z;k<=w;k++)result.push(i+','+j+','+k);
    return result;
  }
  function remove(id){
    for(const key of items.get(id)?.keys||[]){
      const cell=cells.get(key);
      cell.delete(id);
      if(!cell.size)cells.delete(key);
    }
    items.delete(id);
  }
  function put(id,box,{matrix,visualOnly=false}={}){
    const bounds=box.clone();
    if(matrix)bounds.applyMatrix4(matrix);
    const list=keys(bounds);
    remove(id);items.set(id,{bounds,visualOnly,keys:list});
    for(const key of list){
      if(!cells.has(key))cells.set(key,new Set());
      cells.get(key).add(id);
    }
  }
  function query(box,{physical=false}={}){
    const hits=new Set();
    for(const key of keys(box))for(const id of cells.get(key)||[]){
      const item=items.get(id);
      if(!(physical&&item.visualOnly)&&item.bounds.intersectsBox(box))hits.add(id);
    }
    return [...hits].sort();
  }
  function stream(position,velocity,seconds,radius){
    const start=new Vector3(...position),end=start.clone().addScaledVector(new Vector3(...velocity),seconds);
    return query(new Box3().setFromPoints([start,end]).expandByScalar(radius));
  }
  return {put,remove,query,stream};
}
