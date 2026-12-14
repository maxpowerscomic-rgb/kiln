// Keep the agent response bounded. Detailed evidence stays on disk.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';

const compact = s=>String(s).replace(/\s+/g,' ').slice(0,160);
export function summarize(r){
  const changed=[...new Set((r.watch?.changes||[]).map(c=>c.part).filter(Boolean))];
  const skipped=r.checks?.off?['gates off']:(r.checks?.skipped||[]).map(x=>x.check);
  const issues=[...new Set([...r.errors,...r.warnings,...r.defects.map(d=>d.warning || [d.code,d.part,d.evidence].filter(Boolean).join(' '))].map(compact))];
  const status=r.errors.length?'FAIL':issues.length?'WARN':'OK';
  return [status,r.name,r.mode,r.ms+'ms',r.tris+' tris',r.parts+' parts',r.cache,
    r.delta!=null?'Δtris '+r.delta:null,
    changed.length?changed.length+' changed '+changed.slice(0,4).join(','):null,
    skipped.length?'skipped '+skipped.slice(0,6).join(','):null,
    r.tests?.summary,r.recipes?.[0],issues.length?issues.length+' findings':null].filter(Boolean).join(' | ')+
    issues.slice(0,3).map(x=>'\n  '+x).join('');
}

// Only narrow the suite when the caller identifies the particular edit.
// For broad changes use the complete test inventory.
const suites={
  profile:['fair-profile','dsl-primitives'],
  placement:['batch','dsl-repeat-deform'],
  motion:['orbit-study','softrender'],
  surfaces:['surfaces'],
  extensions:['extensions','semantic','native-session','agent-session'],
  character:['character-edit'],
  verify:['verify'],
};
export function chooseTests(root,scope){
  if(scope==='all')return fs.readdirSync(path.join(root,'test')).filter(x=>x.endsWith('.test.js')).sort();
  if(!Object.hasOwn(suites,scope)) throw Error('Use --tests=all or '+Object.keys(suites).join(', '));
  return suites[scope].map(name=>name+'.test.js');
}
export function regress(root,files,log){
  if(!files.length) throw Error('No tests selected');
  const fd=fs.openSync(log,'w');
  let result;
  try{
    result=spawnSync(process.execPath,['--test','--test-reporter=tap',...files.map(f=>'test/'+f)],
      {cwd:root,stdio:['ignore',fd,fd]});
  }finally{fs.closeSync(fd)}
  const tap=fs.readFileSync(log,'utf8');
  const count=k=>Number(tap.match(new RegExp('^# '+k+' ([0-9]+)','m'))?.[1]||0);
  const failures=[...tap.matchAll(/^not ok \d+ - (.*)$/gm)].map(m=>compact(m[1]));
  return {files,log,ok:result.status===0 && count('pass')>0 && !count('fail'),
    summary:'tests '+count('pass')+' passed '+count('fail')+' failed '+count('skipped')+' skipped',
    failures,reason:result.error?.message||result.signal};
}

export async function verify({root,out,file,flags,build,strict}){
  const start=Date.now(),mode=flags.mode??'review';
  if(!['draft','review','final'].includes(mode))throw Error('Choose draft, review or final');
  if(flags.only!==undefined && mode!=='final') throw Error('--only requires final mode');
  if(flags.strict && mode==='draft') throw Error('Strict gates require review or final');
  if(flags.rig) throw Error('Use build --rig for skinned assets');
  // Include staged, unstaged, deleted and untracked files. Unknown changes
  // select the full suite. Never silently narrow when Git is unavailable.
  if(flags.smart && !flags.changed){
    const paths=new Set();
    for(const args of [['diff','--no-renames','--name-only','-z','HEAD','--','.'],['ls-files','--others','--exclude-standard','-z','--','.']]){
      const git=spawnSync('git',args,{cwd:root,encoding:'utf8'});
      if(git.status!==0) throw Error('Cannot determine changes. Use --tests=all or --changed=path,path');
      for(const f of git.stdout.split('\0')) if(f) paths.add(f);
    }
    flags={...flags,changed:[...paths].join(',')||undefined};
  }
  const selection=flags.tests??(flags.changed?'auto':null);
  if(selection==='auto' && typeof flags.changed!=='string') throw Error('Supply --changed=path,path from the project root');
  const tests=selection==='auto'?affected(root,flags.changed.split(',')):selection?chooseTests(root,selection):null;
  const id=path.basename(file,'.kiln.js'),base=path.join(out,id+'.verify');
  fs.mkdirSync(out,{recursive:true});
  const r={name:id,mode,errors:[],warnings:[],defects:[],tris:'?',parts:'?'};
  try{
    const prior=path.join(out,id+'.report.json');
    const before=fs.existsSync(prior)?JSON.parse(fs.readFileSync(prior,'utf8')):null;
    if(tests?.length){
      r.tests=regress(root,tests,base+'.tap');
      if(!r.tests.ok)throw Error(r.tests.failures[0]||r.tests.reason||'Regression suite incomplete');
    }
    if(mode==='draft'){
      const {study}=await import('./study.js');
      const config=flags.study?JSON.parse(fs.readFileSync(flags.study,'utf8')):{};
      r.sheet=base+'.png';
      r.study=await study(file,config,r.sheet);
      r.tris=r.study.results[0].triangles;
      r.parts=r.study.results[0].parts;
      for(const row of r.study.results){
        r.warnings.push(...row.exposure);
        for(const c of row.collisions)r.errors.push([row.label,c.a,c.c,c.cm3+' cm³ overlap'].join(' '));
      }
      r.checks={skipped:[{check:'full checks and export'}]};
    }else{
      if(flags.study)throw Error('--study requires draft mode');
      process.env.KILN_INCREMENTAL=flags['no-cache']?'0':'1';
      const result=await build(file,{sheet:!flags['no-sheet'],review:mode==='review'});
      Object.assign(r,result);
      if(mode==='review' && flags.strict)strict(r);
    }
    if(before && typeof r.tris==='number') r.delta=r.tris-before.tris;
  }catch(e){r.errors.push(e.message);r.exception=e.stack}
  const source=fs.readFileSync(file,'utf8');
  r.recipes=fs.readFileSync(path.join(root,'docs/fast.md'),'utf8').split('\n').filter(line=>line.startsWith('@') && source.includes(line.slice(1).split(' ')[0]));
  r.ms=Date.now()-start;
  if(tests && !tests.length)r.tests={summary:'asset checks only'};
  if(!tests)r.tests={summary:'no regression suite'};
  fs.writeFileSync(base+'.json',JSON.stringify(r,null,2));
  console.log(summarize(r)+'\n'+path.relative(process.cwd(),base+'.json'));
  if(r.errors.length)process.exitCode=1;
}

export function affected(root,paths){
  const scopes=new Set();
  for(const f of paths){
    if(/^extensions\/[^/]+\.json$/.test(f)||['src/extensions.js','src/semantic.js','src/session.js','src/session-edit.js','src/shape-args.js','src/native-session.js','src/capabilities.js'].includes(f)){
      scopes.add('extensions');continue;
    }
    if(/^assets\/[^/]+\.kiln\.js$/.test(f)){
      if(f==='assets/court.kiln.js') scopes.add('character');
      if(f==='assets/luna.kiln.js') scopes.add('profile');
      if(f==='assets/orbit08.kiln.js') scopes.add('motion');
      continue;
    }
    const scope=({__proto__:null,'src/fair-profile.js':'profile','src/batch.js':'placement',
      'src/drive-pose.js':'motion','src/verify.js':'verify'})[f];
    if(!scope)return chooseTests(root,'all');
    scopes.add(scope);
  }
  return [...new Set([...scopes].flatMap(s=>chooseTests(root,s)))];
}

export function lookup(root,query,recipe){
  if(!query.trim())throw Error('lookup needs a word or phrase');
  const term=query.toLowerCase();
  const sources=['docs/fast.md','CHEATSHEET.md','SURFACES.md'];
  if(recipe)sources.unshift(path.relative(root,recipe));
  const rows=[];
  for(const source of sources){
    const file=path.resolve(root,source);
    if(!fs.existsSync(file))continue;
    const lines=fs.readFileSync(file,'utf8').split('\n');
    for(const [i,line] of lines.entries()){
      const pos=line.toLowerCase().indexOf(term);
      if(pos<0)continue;
      rows.push(source+':'+(i+1)+' '+compact(line.slice(Math.max(0,pos-44))));
      if(rows.length===5)return rows.join('\n');
    }
  }
  return rows.join('\n')||'No match. Try a shorter term.';
}
