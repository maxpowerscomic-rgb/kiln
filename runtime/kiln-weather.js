import {PlaneGeometry, Float32BufferAttribute} from 'three';

// UV-local fields follow a moving mesh. Top edge pinned, +Y up.
// Parameters are tuning values, not measured physical constants.
export const fabrics = {
  canvas:{absorb:.65,dry:.06,wick:.22,burn:.7,flex:.7},
  wool:{absorb:.9,dry:.025,wick:.4,burn:.38,flex:.4},
  brass:{absorb:0,dry:.3,wick:0,burn:0,flex:0}
};
export function weatherSheet({width=1,height=1,columns=12,rows=12,material='canvas',
  onEvent=()=>{}, relief=()=>0}={}) {
  if(!Object.hasOwn(fabrics,material)||![width,height].every(x=>Number.isFinite(x)&&x>0)
    || ![columns,rows].every(x=>Number.isInteger(x)&&x>=2&&x<=512))throw Error('Invalid sheet');
  const profile=fabrics[material], geometry=new PlaneGeometry(width,height,columns,rows);
  const {position}=geometry.attributes, rest=position.array.slice(), stride=columns+1;
  const color=new Float32BufferAttribute(new Float32Array(position.count*3).fill(1),3);
  geometry.setAttribute('color',color);
  const n=rows*columns, field=()=>new Float32Array(n);
  const wet=field(),heat=field(),char=field(),film=field(),waterDelta=field(),heatDelta=field();
  const velocity=new Float32Array(position.count);
  const original=geometry.index.array.slice();
  const cell=(u,v)=>u>=0&&u<1&&v>=0&&v<1?Math.floor(v*rows)*columns+Math.floor(u*columns):-1;
  const intact=i=>i>=0&&i<n&&char[i]<1;
  function touch(u,v,{water=0,fire=0}={}){
    const i=cell(u,v);
    if(!intact(i))return false;
    if(![water,fire].every(x=>Number.isFinite(x)&&x>=0))throw Error('Invalid contact');
    film[i]+=water; heat[i]=Math.min(1,heat[i]+fire);
    return true;
  }
  const emit=(phase,i,amount)=>onEvent({phase,u:(i%columns+.5)/columns,v:(Math.floor(i/columns)+.5)/rows,amount,material});
  let evaporated=0;
  function step(dt,{wind=0,rain=0,waterline=0}={}){
    let dirty=false;
    waterDelta.fill(0); heatDelta.fill(0);
    for(let i=0;i<n;i++){
      if(!intact(i))continue;
      const x=i%columns,y=Math.floor(i/columns);
      film[i]+=dt*rain;
      if((y+.5)/rows<=waterline) film[i]=Math.max(film[i],.5);
      const absorbed=Math.min(film[i],Math.max(0,1-wet[i]),dt*profile.absorb);
      film[i]-=absorbed;
      evaporated+=Math.min(wet[i]+absorbed,dt*profile.dry);
      wet[i]=Math.max(0,wet[i]+absorbed-dt*profile.dry);
      const drip=Math.min(film[i],dt*3);
      if(drip>0){
        film[i]-=drip;
        let dest=i-columns;
        if(y>0) {
          const slope=j=>relief((j%columns+.5)/columns,(y-.5)/rows);
          for(const alt of [i-columns-1,i-columns+1])
            if(Math.abs(alt%columns-x)===1 && alt>=0 && slope(alt)<slope(dest))dest=alt;
        }
        if(intact(dest))waterDelta[dest]+=drip;
        else emit('release',i,drip);
      }
      const prev=heat[i];
      heat[i]=Math.max(0,heat[i]-dt*(.12+4*(film[i]+wet[i]+absorbed/dt)));
      if(prev>0 && !heat[i])emit('cool',i,0);
      if(heat[i]>.25)char[i]=Math.min(1,char[i]+dt*profile.burn*heat[i]);
      if(!intact(i)){dirty=true;emit('hole',i,1);continue;}
      for(const j of [x?i-1:-1,x+1<columns?i+1:-1,i-columns,i+columns]){
        if(!intact(j))continue;
        if(wet[i]>wet[j]){
          const transfer=(wet[i]-wet[j])*dt*profile.wick;
          wet[i]-=transfer;
          waterDelta[j]+=transfer;
        }
        if(heat[i]>.4)heatDelta[j]+=heat[i]*dt*profile.burn*(1+(j===i+1?wind:0));
      }
    }
    for(let i=0;i<n;i++){
      film[i]+=waterDelta[i];heat[i]=Math.min(1,Math.max(0,heat[i]+heatDelta[i]));
    }
    if(dirty){
      const idx=[];
      for(let i=0;i<n;i++)if(intact(i)){
        const k=((rows-1-Math.floor(i/columns))*columns+i%columns)*6;
        idx.push(...original.subarray(k,k+6));
      }
      geometry.setIndex(idx);
    }
    for(let j=0;j<=rows;j++)for(let x=0;x<=columns;x++){
      const k=j*stride+x, i=Math.max(0,rows-j-1)*columns+Math.min(columns-1,x);
      const shade=Math.max(.07,1-.42*wet[i]-.9*char[i]-.15*Math.min(1,film[i]));
      color.setXYZ(k,shade,shade,shade);
      if(!j || !profile.flex) continue;
      const z=position.getZ(k);
      const target=position.getZ(k-stride)+profile.flex*wind*(1-.4*wet[i])*height/rows;
      velocity[k]+=(90*(target-z)-9*velocity[k])*dt;
      position.setZ(k,z+dt*velocity[k]);
      position.setY(k,rest[k*3+1]+.15*Math.abs(position.getZ(k)));
    }
  }
  function update(dt,env={}){
    if(!Number.isFinite(dt)||dt<0||dt>10||!['wind','rain','waterline'].every(k=>Number.isFinite(env[k]??0))||(env.rain??0)<0)
      throw Error('Invalid weather step');
    const count=Math.ceil(dt*60);
    for(let i=0;i<count;i++)step(dt/count,env);
    color.needsUpdate=position.needsUpdate=true;
    geometry.computeVertexNormals();geometry.computeBoundingSphere();geometry.computeBoundingBox();
  }
  return {geometry,touch,update,get evaporated(){return evaporated;},solid:(u,v)=>intact(cell(u,v)),wet,heat,char,film};
}
