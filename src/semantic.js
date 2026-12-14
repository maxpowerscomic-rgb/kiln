// A brief is data. Expand it to ordinary, editable Kiln source before building.
// Coordinates below use bottom centres, +Y up and +Z forward.
import {compose} from './extensions.js';
import fs from 'node:fs';
import path from 'node:path';
import {buildAsset} from './build.js';
import {exportGLB} from './export.js';
import {check} from './check.js';
import {makeContract} from './contract.js';
import {buildScene,validateScene} from './scene.js';

function positive(x,label){
  if(!Number.isFinite(x)||x<=0)throw Error('Expected positive '+label);
  return x;
}
function id(name){
  if(typeof name!=='string'||!/^[a-z][a-z0-9_]*$/.test(name))throw Error('Invalid identifier '+name);
  return name;
}
const count=x=>{
  if(!Number.isInteger(x)||x<1||x>256)throw Error('Expected 1–256 repeats');
  return x;
};

export function expand(brief,dir){
  const additions=compose(brief.components??[],dir);
  const {kind,design={},palette={},overrides={},extra=[]}=brief;
  const parts=[], anchors=[], effects=[];
  const add=(name,shape,size,at,role,attrs={})=>parts.push({name,shape,size,at,role,...attrs});
  const box=(name,size,at,role,attrs)=>add(name,'box',size,at,role,attrs);
  const post=(name,r,h,at,role,attrs)=>add(name,'cyl',[r,h],at,role,attrs);
  const w=positive(design.width??2,'width'), l=positive(design.length??4,'length'), h=positive(design.height??3,'height');
  if(kind==='walkway'){
    const n=count(design.ribs??7);
    const pivot=[0,.2,0];
    box('sill',[w+.3,.2,.38],[0,0,0],'frame');
    box('spine',[w*.1,.14,l],[0,.15,l/2],'frame',{
      joint:{type:'hinge',axis:[1,0,0],pivot,range:[-82,0]},
      relation:{supports:['sill'],essential:true,driver:'light'}
    });
    for(let i=0;i<n;i++){
      const z=l*(i+.5)/n;
      const width=w*(.65+.35*Math.sin(Math.PI*z/l));
      box('rib_'+i,[width,.08,l/n],[0,.29,z],i%2?'leaf':'accent',
        {rides:'spine',relation:{supports:['spine'],group:'deck',essential:true}});
    }
    for(const s of [-1,1])post(s<0?'lamp_l':'lamp_r',.085,.32,[s*(w/2+.04),.2,0],'light');
    anchors.push(['entry',[0,.37,0]],['exit',[0,.37,l]]);
    effects.push({type:'glow',on:'lamp_l',at:[-w/2-.04,.52,0],size:.4,seed:4});
  }else if(kind==='facade'){
    const n=count(design.bays??3),span=w/n;
    for(let i=0;i<n;i++){
      const x=span*(i+.5)-w/2, group='bay_'+i;
      const panel={width:span*.86,height:h,depth:.1,columns:12,rows:12};
      box(group+'_pane',[panel.width,h,.1],[x,0,0],'glass',{relation:{group,panel,material:'glass',essential:true,detail:['full','front']}});
      for(const s of [-1,1])post(group+(s<0?'_l':'_r'),span*.075,h,[x+s*span*.43,0,.04],'frame',{relation:{group,essential:true}});
      box(group+'_cap',[span,h*.08,.32],[x,h*.921,.08],'accent',{relation:{group,supports:[group+'_l',group+'_r'],need:1}});
    }
    anchors.push(['west',[-w/2,0,0],{rot:[0,-90,0]}],['east',[w/2,0,0],{rot:[0,90,0]}]);
  }else if(kind==='vehicle'){
    const radius=Math.min(h*.21,w*.22,l*.14);
    box('chassis',[w*.84,radius,l],[0,radius*.7,0],'frame');
    box('cab',[w*.84,h*.63,l*.34],[0,radius*1.7,l*.31],'accent');
    box('windshield',[w*.72,h*.26,.06],[0,radius*1.7+h*.3,l*.48],'glass');
    box('cargo',[w*.84,h*.63,l*.59],[0,radius*1.7,-l*.19],'leaf');
    for(const s of [-1,1])for(const z of [-1,1]){
      const pivot=[s*w*.42,radius,z*l*.32];
      add('wheel_'+(z>0?'front':'rear')+(s>0?'_l':'_r'),'cyl',[radius,w*.16],
        [pivot[0]+w*.08,radius,pivot[2]],'rubber',{rotate:[0,0,90],joint:{type:'spin',axis:[1,0,0],pivot},relation:{supports:['chassis']}});
    }
  }else if(!['custom','humanoid'].includes(kind))throw Error('Unknown asset kind '+kind);
  const colors={frame:'brass',accent:'gold',leaf:'teal',rubber:'iron_dark',glass:'navy',light:'glow_gold',...palette};
  const seen=new Set();
  const resolved=[...parts,...additions.parts,...extra].map(p=>{
    const name=id(p.name);
    if(seen.has(name))throw Error('Duplicate part '+name);
    seen.add(name);
    const q={...p,...(Object.hasOwn(overrides,name)?overrides[name]:{}),name};
    const arity={box:3,cyl:2,sphere:1};
    if(typeof q.shape!=='string'||!Array.isArray(q.size)||!Object.hasOwn(arity,q.shape)||q.size?.length!==arity[q.shape])throw Error('Invalid shape '+name);
    if(q.round!==undefined && (q.shape!=='box'||!Number.isFinite(q.round)||q.round<0||q.round>Math.min(...q.size)/2))throw Error('Invalid round '+name);
    q.size.forEach(v=>positive(v,name));
    for(const a of [q.at,q.rotate??[0,0,0]])if(!Array.isArray(a)||a.length!==3||!a.every(Number.isFinite))throw Error('Invalid transform '+name);
    q.swatch??=colors[q.role]??'cream';
    return q;
  });
  for(const name of Object.keys(overrides))if(!seen.has(name))throw Error('Unknown override '+name);
  for(const p of resolved)if(p.rides && !seen.has(p.rides))throw Error('Unknown parent '+p.rides);
  const sockets=[...anchors,...additions.anchors,...(brief.anchors||[])];
  if(new Set(sockets.map(a=>a[0])).size!==sockets.length)throw Error('Duplicate anchor');
  return {name:id(brief.id),kind,design,parts:resolved,packages:additions.packages,anchors:sockets,effects:[...effects,...(brief.effects||[])]};
}

export function recipe(brief,dir){
  return sourceOf(expand(brief,dir),brief.budget);
}
export function sourceOf(plan,budget){
  const json=JSON.stringify;
  const lines=['// Editable Kiln recipe. Keep the brief for a new draft.',
    'export const meta = '+json({name:plan.name,origin:'base',detail:'high',budget:budget??8000})+';',
    'export const relations = '+JSON.stringify(Object.fromEntries(plan.parts.filter(p=>p.relation).map(p=>[p.name,p.relation])),null,2)+';',
    'export default ({part, box, cyl, sphere, anchor, fx, parts}) => ['];
  if(plan.kind==='humanoid')lines.push('  ...parts.humanoid('+json(plan.design)+').parts,');
  for(const {name,shape,size,at,rotate,role,relation,round,...props} of plan.parts){
    const g=shape+'('+size.join(',')+(round?', '+json({round}):'')+')'+(rotate?'.rot('+rotate.join(',')+')':'')+'.at('+at.join(',')+')';
    lines.push('  part('+json(name)+', '+g+', '+json(props)+'),');
  }
  for(const a of plan.anchors)lines.push('  anchor(...'+json(a)+'),');
  for(const {type,...e} of plan.effects)lines.push('  fx('+json(type)+', '+json(e)+'),');
  return lines.join('\n')+'\n];\n';
}

export async function draft(brief,out,dirExtensions){
  const dir=path.resolve(out);
  if(fs.existsSync(dir))throw Error('Choose a fresh output directory to preserve edits');
  const scene=brief.kind==='scene', assets=scene?brief.assets:[brief];
  if(!Array.isArray(assets)||!assets.length)throw Error('Expected asset briefs');
  const ids=new Set(assets.map(a=>id(a.id)));
  if(ids.size!==assets.length)throw Error('Duplicate assets');
  if(scene){
    id(brief.id);
    const problems=validateScene(brief);
    if(problems.length)throw Error(problems.join('\n'));
    if(brief.placements.some(p=>p.state||p.options))throw Error('Use distinct asset briefs for state or option variants');
    if(ids.has(brief.id)||brief.placements.some(p=>!ids.has(p.asset)))throw Error('Invalid scene asset reference or name collision');
  }
  const plans=assets.map(a=>expand(a,dirExtensions));
  const sources=plans.map((p,i)=>sourceOf(p,assets[i].budget));
  fs.mkdirSync(path.dirname(dir),{recursive:true});
  fs.mkdirSync(dir);
  const packages=plans.flatMap(p=>p.packages);
  if(packages.length)fs.writeFileSync(path.join(dir,'extensions.lock.json'),JSON.stringify(packages,null,2));
  const results=[];
  fs.writeFileSync(path.join(dir,'brief.json'),JSON.stringify(brief,null,2));
  for(const [i,asset] of assets.entries()){
    const prefix=path.join(dir,asset.id),file=prefix+'.kiln.js';
    fs.writeFileSync(file,sources[i]);
    const b=await buildAsset(file,{timeline:false,cache:false}),report=check(b);
    if(report.errors.length)throw Error(file+' needs review: '+report.errors.join(', '));
    await exportGLB(b,prefix+'.glb');
    fs.writeFileSync(prefix+'.contract.json',JSON.stringify(makeContract(b,report),null,2));
    results.push({name:asset.id,parts:b.parts.length,triangles:b.parts.reduce((n,p)=>n+p.tris,0),warnings:report.warnings});
  }
  if(scene){
    const {res}=await buildScene(brief,{out:dir,assetsDir:dir,glb:true});
    await articulatedScene(res,dir);
    results.push({scene:brief.id,instances:res.instances.length,warnings:res.warnings});
  }
  return results;
}

// Preserve each instance's transform, part hierarchy and animation channels.
// Scope the names to keep clips from targeting the first matching sibling.
async function articulatedScene(res,dir){
  const {Document,NodeIO}=await import('@gltf-transform/core');
  const {ALL_EXTENSIONS}=await import('@gltf-transform/extensions');
  const {mergeDocuments,dedup,prune}=await import('@gltf-transform/functions');
  const io=new NodeIO().registerExtensions(ALL_EXTENSIONS), doc=new Document();
  const scene=doc.createScene(res.id);doc.getRoot().setDefaultScene(scene);

  for(const inst of res.instances){
    const asset=await io.read(path.join(dir,inst.asset+'.glb'));
    const root=asset.getRoot(),main=root.getDefaultScene()??root.listScenes()[0];
    const keep=new Set();main.traverse(n=>keep.add(n));
    for(const clip of root.listAnimations()){
      if(clip.listChannels().some(c=>!keep.has(c.getTargetNode())))clip.dispose();
      else clip.setName(inst.id+'__'+clip.getName());
    }
    for(const n of keep){
      const name=n.getName();
      n.setName(inst.id+'__'+name);
      if(n.getMesh())n.setExtras({...n.getExtras(),kilnPart:name});
    }
    const map=mergeDocuments(doc,asset);
    const node=doc.createNode(inst.id).setMatrix(inst.matrix.toArray()).setExtras({kilnAsset:inst.asset});
    for(const child of main.listChildren()){
      const copy=map.get(child), {kilnLods,...extras}=copy.getExtras();
      node.addChild(copy.setExtras(extras));
    }
    scene.addChild(node);
    for(const s of root.listScenes())map.get(s).dispose();
  }
  await doc.transform(prune({keepLeaves:true}),dedup({propertyTypes:['Accessor','Texture','Material','Mesh']}));
  const destination=doc.getRoot().listBuffers()[0]??doc.createBuffer();
  for(const a of doc.getRoot().listAccessors())a.setBuffer(destination);
  for(const b of doc.getRoot().listBuffers())if(b!==destination)b.dispose();
  await io.write(path.join(dir,res.id+'.live.glb'),doc);
}
