import {Vector3,CatmullRomCurve3,BufferGeometry,Float32BufferAttribute} from 'three';

// Rigid guide bundles, in asset space. Near: tapered sweeps. Far: crossed,
// two-sided feathered strips with stable frames even around a curl.
export function makeFibres(k){
  return (name,guides,{radius=.01,sides=6,...opts}={})=>{
    if(!guides.length||!(radius>0)||!Number.isFinite(radius)||!Number.isInteger(sides)||sides<3)throw Error('Invalid fibre dimensions');
    for(const path of guides)if(path.length<3||path.some(p=>p.length!==3||!p.every(Number.isFinite)))throw Error('Invalid fibre guide');
    const locks=guides.map(path=>k.sweep(path,{sides,profile:radius,scale:t=>1-.87*t*t}));
    return {...k.part(name,k.vehicle.join(locks),{smooth:80,...opts}),fibres:{guides,radius}};
  };
}
export function fibreLevel(p,level){
  const {guides,radius}=p.fibres,P=[],UV=[],C=[],I=[];
  const uv=p.geometry.attributes.uv;
  for(const guide of guides){
    const path=new CatmullRomCurve3(guide.map(x=>new Vector3(...x)));
    const n=Math.max(3,Math.ceil(guide.length/(level+1))),frames=path.computeFrenetFrames(n,false);
    for(const normals of [frames.normals,frames.binormals]){
      for(let j=0;j<=n;j++){
        const t=j/n,c=path.getPointAt(t),w=radius*(1-.88*t*t),start=P.length/3;
        for(const dx of [-1,0,1]){
          P.push(...c.clone().addScaledVector(normals[j],dx*w).toArray());
          UV.push(uv.getX(0),uv.getY(0));C.push(1,1,1,dx===0?.98:.06);
        }
        if(j)for(const i of [start,start+1])I.push(i-3,i-2,i,i,i-2,i+1);
      }
    }
  }
  const g=new BufferGeometry().setIndex(I);
  for(const [k,a,n] of [['position',P,3],['uv',UV,2],['color',C,4]])g.setAttribute(k,new Float32BufferAttribute(a,n));
  g.computeVertexNormals();g.computeBoundingBox();return g;
}
