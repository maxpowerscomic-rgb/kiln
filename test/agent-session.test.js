import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {createSession} from '../src/session.js';
import {capabilities} from '../src/capabilities.js';

const brief=JSON.parse(fs.readFileSync('examples/extensions/cabinet.json'));
const edits=[{component:'unit',params:{finish:'red'}},
  {add:{use:'housing',params:{finish:'cream'},placements:[
    {name:'left',at:[-2,0,0]},{name:'right',at:[2,0,0],params:{finish:'navy'}}]}}];

test('batched placements, dependency rollback, pinned packages and source replay',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'kiln-agent-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  fs.cpSync('extensions',dir,{recursive:true});
  const run=await createSession(dir,dir);
  await run({op:'open',brief});
  const a=await run({op:'edit',revision:1,edits});
  assert.equal(a.parts,16);
  assert.equal(a.placements,4);
  assert.equal(a.geometryBuilds,0);
  assert.equal(a.changed,5);
  await assert.rejects(run({op:'edit',revision:1,edits}),/Stale revision/);
  await assert.rejects(run({op:'edit',edits:[{remove:'right'},{remove:'unit'}]}),/mount/);
  const saved=await run({op:'source'});
  assert.equal(saved.revision,2);
  assert.match(saved.source,/right_case/);
  const info=await run({op:'inspect'});
  assert.equal(info.components[3].params.finish,'navy');
  const exact=capabilities('housing',dir).matches[0];
  assert.ok(exact.anchors.includes('face'));
  assert.ok(exact.definitions.width.min>0);
  const file=path.join(dir,'housing.json'),pkg=JSON.parse(fs.readFileSync(file));
  pkg.summary+=' changed';
  fs.writeFileSync(file,JSON.stringify(pkg));
  const paint=await run({op:'edit',edits:[{remove:'left'},{component:'right',params:{finish:'red'}}]});
  assert.equal(paint.placements,0);
  assert.equal(paint.parts,14);
  await assert.rejects(run({op:'open',brief:saved.brief,lock:saved.lock}),/lock mismatch/);
  assert.equal((await run({op:'inspect'})).revision,3);
  const move=await run({op:'edit',component:'unit',at:[0,1,0]});
  assert.equal(move.placements,12);
  assert.equal(move.geometryBuilds,0);
});

test('stdio agent discovers, opens, edits, previews and retrieves source',async t=>{
  const client=new Client({name:'kiln-test',version:'1'});
  t.after(()=>client.close());
  await client.connect(new StdioClientTransport({command:process.execPath,args:['mcp/server.js'],stderr:'ignore'}));
  const call=async (args,name='kiln_draft')=>{
    const r=await client.callTool({name,arguments:args});
    assert.ok(!r.isError,r.content[0].text);
    return r.content;
  };
  const data=async (...args)=>JSON.parse((await call(...args))[0].text);
  assert.equal((await data({query:'housing'},'kiln_capabilities')).matches[0].type,'extension');
  const open=await data({op:'open',brief});
  assert.equal((await data({op:'edit',revision:open.revision,edits})).parts,16);
  const preview=await call({op:'preview',mode:'studio'});
  assert.equal(preview[1].mimeType,'image/png');
  assert.equal(JSON.parse(preview[0].text).placements,0);
  assert.match((await data({op:'source'})).source,/left_case/);
  await call({op:'close'});
});

test('shared constructors agree between extension, preview and standalone build',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'kiln-shapes-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const profile=[[0,0],[1,0],[1,1],[0,1]];
  const parts=[['cone',[1,2]],['capsule',[.2,1]],['torus',[.4,.1]],
    ['slab',[.2],profile],['extrude',[.3],profile],
    ['lathe',[],[[.2,0],['$radius',.8],[.1,1]]],['sweep',[.05],[[0,0,0],[0,1,0],[1,2,0]]]]
    .map(([shape,size,points],i)=>({name:shape,shape,size,points,at:[i*3,0,0],swatch:'steel'}));
  fs.writeFileSync(path.join(dir,'forms.json'),JSON.stringify({api:1,id:'forms',version:'1.0.0',tags:['forms'],summary:'Profiles',
    params:{radius:{default:.5,min:.1,max:1}},parts}));
  const run=await createSession(dir,dir);
  const opened=await run({op:'open',brief:{id:'fixture',kind:'custom',components:[{name:'test',use:'forms'}]}});
  assert.equal(opened.parts,7);
  const edit=await run({op:'edit',component:'test',params:{radius:.6},only:['test_lathe']});
  assert.equal(edit.geometryBuilds,1);
  const {dest}=await run({op:'save'});
  const {buildAsset}=await import('../src/build.js');
  const b=await buildAsset(path.join(dest,'fixture.kiln.js'),{draft:true,geometryOnly:true,timeline:false});
  assert.equal(b.parts.reduce((s,p)=>s+p.tris,0),edit.triangles);
  await assert.rejects(run({op:'edit',overrides:{test_sweep:{points:[[0,0],[1,1]]}}}),/Invalid shape/);
});
