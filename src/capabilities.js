import fs from 'node:fs';
import path from 'node:path';
import {library,loadPackage,install,digest} from './extensions.js';

const core=[
  ["fibres","Generate curls and lighter distant strands","hair braid curl fibre fiber strand character","docs/character-edit.md"],
  ["animatedSwap","Replace clothing on a compatible rig and audit both peak frames","dress gown skirt rigged swap character garment animation","docs/character-edit.md"],
  ["performance","Layer speech over a body clip with independent blink timing","avatar mouth speech viseme face smile lip vtuber","docs/pliavelle.md"],
  ['fairProfile','Curvature-continuous industrial outlines','curve enclosure housing rounded shoulder appliance corner','assets/luna.kiln.js'],
  ['slab','Extrude a profile and round its edges','bevel metal panel case outline enclosure','assets/luna.kiln.js'],
  ['batch','Place and override named fittings together','bolts repeat fastener scatter screws row layout clip vent','assets/orbit08.kiln.js'],
  ['draw','Project labels and racing graphics','logos paint decal text number stripe gauge','assets/orbit08.kiln.js'],
  ['loft','Skin editable cross sections','smooth curve curved shell fairing car surface','src/detail.js'],
  ['humanoid','Build articulated character segments','body rig animation skin skeleton','assets/kit_human.kiln.js'],
  ['facade','Lay out structural bays and panes','building windows panels wall architectural glass','src/semantic.js'],
  ['study','Inspect silhouettes and reference alignment','diagnose motion clearance compare pose','examples/orbit08/review.json'],
  ['verify','Run compact checks and selected regressions','test audit budget error diagnostics','docs/fast.md']
];
const words=s=>new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter(x=>x.length>1&&!['the','with','and','for','to','an'].includes(x)).map(w=>w.replace(/s$/,'')));
export function capabilities(query='',dir=library,limit=5){
  if(!Number.isInteger(limit)||limit<1||limit>25)throw Error('limit must be 1–25');
  const items=core.map(([id,summary,tags,example])=>({id,summary,tags,example,type:'core'}));
  const invalid=[];
  if(fs.existsSync(dir))for(const file of fs.readdirSync(dir).filter(f=>f.endsWith('.json')).sort()){
    try{
      const p=loadPackage(path.join(dir,file));
      if(file!==p.id+'.json')throw Error('package name mismatch');
      items.push({type:'extension',id:p.id,summary:p.summary,tags:p.tags.join(' '),
        example:{use:p.id,name:p.id,version:p.version,params:p.example||{}},params:Object.keys(p.params||{}),
        ...(query.trim()===p.id?{definitions:p.params,anchors:Object.keys(p.anchors||{}),sha256:digest(p)}:{})});
    }catch(e){invalid.push(file+': '+e.message.slice(0,140))}
  }
  const q=words(query);
  const matches=items.map(({tags,...item})=>{
    const searchable=words(item.summary+' '+tags+' '+item.id),name=words(item.id);
    const score=[...q].reduce((s,w)=>s+(name.has(w)?6:searchable.has(w)?2:0),0);
    return {...item,score};
  }).filter(m=>!q.size||m.score).sort((a,b)=>b.score-a.score||b.type.localeCompare(a.type)||a.id.localeCompare(b.id));
  return {total:matches.length,matches:matches.slice(0,limit),invalid:invalid.slice(0,3)};
}

export function packageCommand(action,file,dir=library){
  if(action==='install')return install(file,dir);
  if(action==='check'){
    const pkg=loadPackage(file);
    return {id:pkg.id,api:pkg.api,version:pkg.version,sha256:digest(pkg),params:pkg.params,anchors:Object.keys(pkg.anchors||{})};
  }
  if(action==='init'){
    const id=path.basename(file,'.json');
    if(!/^[a-z][a-z0-9_]{0,63}$/.test(id)||!file.endsWith('.json'))throw Error('Use a lowercase package_name.json');
    const template={api:1,id,version:'1.0.0',summary:'Editable panel',tags:['panel'],
      params:{width:{min:.05,max:3,default:.5}},parts:[{name:'panel',shape:'box',size:['$width',.2,.02],at:[0,0,0],swatch:'steel'}],
      anchors:{top:[0,.2,0]},example:{width:1}};
    fs.writeFileSync(file,JSON.stringify(template,null,2)+'\n',{flag:'wx'});
    return {file,id};
  }
  throw Error('Use extension init|check|install path.json');
}
