import {test} from 'node:test';
import assert from 'node:assert/strict';
import {affected,lookup,summarize} from '../src/verify.js';
test('changes deduplicate tests and unknown code widens scope',()=>{
 assert.deepEqual(affected('.',['src/batch.js','src/batch.js']),['batch.test.js','dsl-repeat-deform.test.js']);
 assert.ok(affected('.',['src/build.js']).length>10);
});
test('diagnostics prioritize errors and cap output',()=>{
 const line=summarize({errors:['broken'],warnings:Array.from({length:40},(_,i)=>String(i)),defects:[],mode:'review'});
 assert.match(line,/FAIL.*41 findings\n  broken/);
 assert.equal(line.split('\n').length,4);
 assert.ok(lookup('.','part').split('\n').length<=5);
});
import {regress} from '../src/verify.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
test('a failing suite stays failed and saves the complete diagnostic',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'kiln-verify-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 fs.mkdirSync(path.join(root,'test'));
 fs.writeFileSync(path.join(root,'test','broken.test.js'),"throw Error('sentinel failure')");
 const ctx=process.env.NODE_TEST_CONTEXT; delete process.env.NODE_TEST_CONTEXT;
 t.after(()=>{if(ctx!==undefined)process.env.NODE_TEST_CONTEXT=ctx;});
 const result=regress(root,['broken.test.js'],path.join(root,'test.tap'));
 assert.equal(result.ok,false);
 assert.match(fs.readFileSync(result.log,'utf8'),/sentinel failure/);
});
