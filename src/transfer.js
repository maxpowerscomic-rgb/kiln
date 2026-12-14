// Nearest bind-space vertex within the same logical part. Retain all four influences.
export function transfer(source,target,weights){
  const a=source.attributes.position,b=target.attributes.position;
  const axes=['getX','getY','getZ'];
  function tree(ids,depth=0){
    if(!ids.length)return null;
    const axis=axes[depth%3], mid=ids.length>>1;
    ids.sort((i,j)=>a[axis](i)-a[axis](j));
    return {axis,i:ids[mid],left:tree(ids.slice(0,mid),depth+1),right:tree(ids.slice(mid+1),depth+1)};
  }
  const root=tree(Array.from({length:a.count},(_,i)=>i));
  const J=new Uint16Array(b.count*4),W=new Float32Array(b.count*4);
  let maxDistance=0;
  for(let j=0;j<b.count;j++){
    let best=Infinity,index=-1;
    function visit(node){
      if(!node)return;
      const {axis,i,left,right}=node,d=b[axis](j)-a[axis](i);
      const dist=(a.getX(i)-b.getX(j))**2+(a.getY(i)-b.getY(j))**2+(a.getZ(i)-b.getZ(j))**2;
      if(dist<best){index=i;best=dist}
      visit(d<0?left:right);
      if(d*d<best)visit(d<0?right:left);
    }
    visit(root);
    if(index<0) throw Error('No source weight');
    maxDistance=Math.max(maxDistance,Math.sqrt(best));
    J.set(weights.J.subarray(index*4,index*4+4),j*4);
    W.set(weights.W.subarray(index*4,index*4+4),j*4);
  }
  return {J,W,mode:weights.mode,maxDistance};
}

