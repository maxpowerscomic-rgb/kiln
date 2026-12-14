// Run at Kiln root. All views use the same camera and scale.
import {buildAsset} from '../../src/build.js';
import {exportGLB} from '../../src/export.js';
import {renderSheet,closeBrowser} from '../../src/render.js';
import fs from 'node:fs';
import {PNG} from 'pngjs';
const variants=JSON.parse(fs.readFileSync(new URL('./variants.json',import.meta.url)));
const rows=[];
try {
  fs.mkdirSync('out',{recursive:true});
  for (const [i,[label,options]] of variants.entries()) {
    const glb='out/orbit08.'+i+'.glb';
    const b=await buildAsset('assets/orbit08.kiln.js',{timeline:false,options});
    await exportGLB(b,glb);
    rows.push({glb,label});
  }
  const cell=800;
  await renderSheet(rows,'out/orbit08.variants-full.png',{views:['showroom@0.44x1.09','chase@0.44x1.14'],cell});
  const source=PNG.sync.read(fs.readFileSync('out/orbit08.variants-full.png'));
  const panel=new PNG({width:cell*2,height:cell*1.2});
  rows.forEach((r,i)=>PNG.bitblt(source,panel,170,30+i*cell+160,cell,480,(i%2)*cell,Math.floor(i/2)*480));
  fs.writeFileSync('out/orbit08.variants.png',PNG.sync.write(panel));
} finally {await closeBrowser()}
