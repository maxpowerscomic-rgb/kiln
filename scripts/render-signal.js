import {createServer} from 'vite';
import {chromium} from 'playwright-core';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {writeFileSync} from 'node:fs';
const server=await createServer({configFile:false,optimizeDeps:{entries:['examples/relations/index.html']},server:{host:'127.0.0.1',port:5281,open:false}});
await server.listen();
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']});
try{
 const page=await browser.newPage();
 page.on('pageerror',e=>console.error(e.message));
 await page.goto(server.resolvedUrls.local[0]+'examples/relations/?capture');
 await page.waitForFunction(()=>window.draw!==undefined,null,{timeout:15000});
 const encoder=spawn('ffmpeg',['-loglevel','error','-y','-framerate','30','-f','image2pipe','-i','-','-pix_fmt','yuv420p','-c:v','libx264','-crf','17','-movflags','faststart','out/relations/signal.mp4'],{stdio:['pipe','ignore','inherit']});
 for(let i=0;i<120;i++){
   const image=await page.evaluate(()=>{const data=document.querySelector('canvas').toDataURL('image/png');window.draw();window.draw();return data.split(',')[1];});
   const bytes=Buffer.from(image,'base64');
   if(i===34)writeFileSync('out/relations/signal.png',bytes);
   if(!encoder.stdin.write(bytes))await once(encoder.stdin,'drain');
 }
 encoder.stdin.end();
 if((await once(encoder,'close'))[0])throw Error('Encoding failed');
}finally{await browser.close();await server.close();}
