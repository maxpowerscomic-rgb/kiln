// Paint, exposed substrate and dirt are independent masks. Edits address
// coordinates in a part's local UV domain, so they follow its animation.
import { DataTexture, SRGBColorSpace } from 'three';
export function finishLayer({size=128,paint=[30,142,143],under=[182,131,72]}={}) {
  if(!Number.isInteger(size)||size<2||size>2048)throw Error('Invalid finish resolution');
  const depth=new Uint8Array(size*size),dirt=depth.slice();
  const rgba=new Uint8Array(depth.length*4),texture=new DataTexture(rgba,size,size);
  texture.colorSpace=SRGBColorSpace;
  function stroke(a,b=a,{radius=.025,wear=1,grime=0}={}){
    if(![a,b].every(v=>v.length===2&&v.every(Number.isFinite))||![radius,wear,grime].every(Number.isFinite)||radius<=0)
      throw Error('Invalid stroke');
    const dx=b[0]-a[0],dy=b[1]-a[1],den=dx*dx+dy*dy;
    const lower=i=>Math.max(0,Math.floor((Math.min(a[i],b[i])-radius)*size));
    const upper=i=>Math.min(size,Math.ceil((Math.max(a[i],b[i])+radius)*size));
    for(let y=lower(1);y<upper(1);y++)for(let x=lower(0);x<upper(0);x++){
      const u=(x+.5)/size-a[0],v=(y+.5)/size-a[1];
      const t=den?Math.min(1,Math.max(0,(u*dx+v*dy)/den)):0;
      const w=Math.min(1,Math.max(0,(radius-Math.hypot(u-t*dx,v-t*dy))*size));
      const i=y*size+x;
      depth[i]=Math.max(depth[i],Math.min(255,255*w*wear));
      dirt[i]=Math.max(dirt[i],Math.min(255,255*w*grime));
    }
  }
  function repaint(rgb=paint){
    if(rgb.length!==3||!rgb.every(c=>Number.isFinite(c)&&c>=0&&c<=255))throw Error('Invalid RGB');
    paint=rgb;
    for(let i=0;i<depth.length;i++){
      for(let c=0;c<3;c++)rgba[i*4+c]=(rgb[c]+(under[c]-rgb[c])*depth[i]/255)*(1-.8*dirt[i]/255);
      rgba[i*4+3]=255;
    }
    texture.needsUpdate=true;
    return texture;
  }
  repaint();
  return {texture,stroke,repaint,depth,dirt};
}

// Permanent local displacement of a private geometry copy. Source topology,
// texture coordinates, skin weights and the geometry of siblings are untouched.
export function dent(geometry,point,offset,radius){
  if(![point,offset].every(a=>a.length===3&&a.every(Number.isFinite))||!Number.isFinite(radius)||radius<=0)throw Error('Invalid dent');
  const g=geometry.clone(), p=g.attributes.position;
  for(let i=0;i<p.count;i++){
    const x=p.getX(i),y=p.getY(i),z=p.getZ(i);
    const t=Math.max(0,1-Math.hypot(x-point[0],y-point[1],z-point[2])/radius);
    const weight=t*t*(3-2*t);
    p.setXYZ(i,x+offset[0]*weight,y+offset[1]*weight,z+offset[2]*weight);
  }
  g.computeVertexNormals();g.computeBoundingBox();g.computeBoundingSphere();
  return g;
}
