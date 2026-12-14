import {renderSheet,closeBrowser} from '../../src/render.js';
import {PNG} from 'pngjs';
import fs from 'node:fs';
try {
  await renderSheet([{label:'Luna',glb:'out/luna.glb'}],'out/luna.studio.png',{views:['product@0.5x1.12'],cell:1350});
  const sheet=PNG.sync.read(fs.readFileSync('out/luna.studio.png')), hero=new PNG({width:1350,height:1350});
  PNG.bitblt(sheet,hero,170,30,1350,1350,0,0);
  fs.writeFileSync('out/luna.hero.png',PNG.sync.write(hero));
} finally {await closeBrowser()}
