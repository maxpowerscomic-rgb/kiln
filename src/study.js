// Fixed-camera draft review. No texture atlas, LOD, timeline, browser or GLB.
import fs from 'node:fs';
import {PNG} from 'pngjs';
import {Color,Vector3,Matrix4,MathUtils} from 'three';
import {buildAsset} from './build.js';
import {hashGeometry} from './buildgraph.js';
import {canvas,drawFrame,encode} from './softrender.js';
import {skinCheck} from './skin-check.js';
import {drivePose} from './drive-pose.js';

import {SWATCHES} from './palette.js';
const palette=new Map(SWATCHES.map(([k,v])=>[k,v]));

function transform(p,pose) {
  const m=new Matrix4();
  if (!pose) return m;
  const wheel=pose.wheels[p.rides || p.name], rad=MathUtils.degToRad;
  if (!wheel) return m.makeRotationZ(rad(pose.roll)).multiply(new Matrix4().makeRotationX(rad(pose.pitch)));
  const [x,y,z]=wheel.pivot;
  return m.makeTranslation(x,y,z).multiply(new Matrix4().makeRotationY(rad(wheel.yaw)))
    .multiply(new Matrix4().makeRotationX(rad(wheel.spin))).multiply(new Matrix4().makeTranslation(-x,-y,-z));
}
// Weight by face area so a narrow bevel cannot tilt a broad planar face.
// Group by the existing normal as well as position to preserve crease splits.
function studioNormals(g){
  const {position,normal}=g.attributes;
  if(!normal){g.computeVertexNormals();return}
  if(g.index)return;
  const groups=new Map(),refs=[];
  const a=new Vector3(),b=new Vector3(),c=new Vector3(),n=new Vector3();
  for(let i=0;i<position.count;i+=3){
    a.fromBufferAttribute(position,i);
    b.fromBufferAttribute(position,i+1).sub(a);
    c.fromBufferAttribute(position,i+2).sub(a);
    b.cross(c);
    for(let j=i;j<i+3;j++){
      a.fromBufferAttribute(position,j);
      n.fromBufferAttribute(normal,j);
      const key=[a.x,a.y,a.z,n.x,n.y,n.z].join(',');
      if(!groups.has(key))groups.set(key,new Vector3());
      refs[j]=groups.get(key).add(b);
    }
  }
  for(const v of groups.values())v.normalize();
  refs.forEach((v,i)=>{if(v.lengthSq())normal.setXYZ(i,v.x,v.y,v.z)});
}
function mesh(p,pose,studio){
  const g=p.geometry.clone().applyMatrix4(transform(p,pose)), a=g.attributes;
  if(studio)studioNormals(g);
  const rgb=new Color(p.surf?.color || (studio && palette.get(p.swatch)) || '#b6bdc8').convertLinearToSRGB().toArray();
  const colors=new Float32Array(a.position.count*3);
  for(let i=0;i<colors.length;i+=3) colors.set(rgb,i);
  return {pos:a.position.array,idx:g.index?.array || Uint32Array.from({length:a.position.count},(_,i)=>i),
    colors,rough:p.surf?.rough,metal:p.surf?.metal??(p.surf?.type==='metal'?1:0),normals:a.normal?.array};
}
export async function study(file,config,out,prebuilt=null){
  const start=performance.now(), cache=new Map(), results=[];
  const {rows=[{}],views=['profile','front','plan'],width=400,height=208}=config;
  const cv=canvas(width*views.length,height*rows.length);
  const reference=config.reference && PNG.sync.read(fs.readFileSync(config.reference));
  let scale,center,base;
  for (const [i,row] of rows.entries()){
    const key=JSON.stringify(row.options || {});
    if (!cache.has(key)) cache.set(key,prebuilt??await buildAsset(file,{timeline:false,cache:false,draft:true,geometryOnly:true,options:row.options}));
    const b=cache.get(key),size=b.bounds.getSize(new Vector3());
    center ??= b.bounds.getCenter(new Vector3());
    scale ??= config.ppm || Math.min((width-28)/Math.max(size.z,size.x),(height-32)/Math.max(size.y,size.x));
    const pose=row.drive && drivePose(config.axles,row.drive);
    const collisions=[];
    for(const [a,c] of config.clearance || []){
      const pair=[a,c].map(name=>{
        const p=b.parts.find(p=>p.name===name);
        if(!p) throw Error('Unknown clearance part '+name);
        return p.shape.m.transform(transform(p,pose).toArray());
      });
      const volume=pair[0].intersect(pair[1]).volume();
      if(volume>1e-8) collisions.push({a,c,cm3:+(volume*1e6).toFixed(2)});
    }
    const m={joints:[],meshes:b.parts.map(p=>mesh(p,pose,row.mode==='studio'))};
    const hashes=Object.fromEntries(b.parts.map(p=>[p.name,hashGeometry(p.geometry)]));
    base ??= hashes;
    const changed=[...new Set([...Object.keys(base),...Object.keys(hashes)])].filter(n=>hashes[n]!==base[n]);
    if(row.allow) for(const name of changed) if(!row.allow.includes(name)) throw Error('Unexpected geometry change: '+name);
    const scores={};
    const oy=i*height;
    for (const [j,view] of views.entries()){
      const ox=j*width, plan=view==='plan', side=plan||view==='profile';
      const cx=side?center.z:center.x, cy=plan?center.x:center.y;
      const ground=height/2+8+cy*scale;
      const align=config.align?.[view];
      if (row.reference && reference && align){
        for(let y=19;y<height;y++) for(let x=0;x<width;x++){
          const u=Math.round(align.origin[0]+((x-width/2)/scale+cx)*align.ppm);
          const v=Math.round(align.origin[1]-(ground-y)/scale*align.ppm);
          if(align.crop && (u<align.crop[0] || v<align.crop[1] || u>=align.crop[2] || v>=align.crop[3])) continue;
          if(u>=0 && v>=0 && u<reference.width && v<reference.height){
            const offset=(v*reference.width+u)*4;
            cv.set(ox+x,oy+y,reference.data.subarray(offset,offset+3));
          }
        }
      }else drawFrame(cv,m,{}, {rigid:true,view,mode:row.mode,phase:row.phase,ox,oy,cx,ppm:scale,ground,cw:width,ch:height,ss:row.mode==='studio'?2:1});
      if(row.mode==='silhouette' && align?.mask){
        const mask=PNG.sync.read(fs.readFileSync(align.mask));
        if(mask.width!==width || mask.height!==height)throw Error('Mask must match review cell');
        let union=0,both=0;
        for(let y=20;y<height;y++)for(let x=0;x<width;x++){
          const a=cv.data[((oy+y)*cv.w+ox+x)*4]>180;
          const b=mask.data[(y*width+x)*4]>127;
          if(a||b)union++;
          if(a&&b)both++;
        }
        scores[view]=union?+(both/union).toFixed(4):null;
      }
      for(const [name,[u,v]] of Object.entries(align?.marks || {})){
        if(!base[name]) throw Error('Unknown reference part '+name);
        const x=ox+width/2+((u-align.origin[0])/align.ppm-cx)*scale;
        const y=oy+ground+(v-align.origin[1])/align.ppm*scale;
        cv.line(x-4,y,x+4,y,[255,70,140]); cv.line(x,y-4,x,y+4,[255,70,140]);
      }
      cv.rect(ox,oy,width,19,[14,19,26]);
      cv.text(ox+7,oy+6,(row.label || row.mode || 'draft')+' / '+view,[180,222,223],1);
    }
    results.push({scores,label:row.label,parts:b.parts.length,exposure:skinCheck(b),collisions,changed,triangles:b.parts.reduce((n,p)=>n+p.tris,0),pose});
  }
  fs.writeFileSync(out,encode(cv,Infinity));
  return {ms:Math.round(performance.now()-start),builds:cache.size,results};
}
