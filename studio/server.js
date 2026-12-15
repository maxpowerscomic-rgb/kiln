import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomBytes,randomInt} from 'node:crypto';
import {nativeSession} from '../src/native-session.js';
const root=fileURLToPath(new URL('../',import.meta.url));
const dir=path.join(root,'out/pliavelle');
fs.mkdirSync(dir,{recursive:true});
const lan=process.argv.includes('--lan'), port=Number(process.env.PORT||4288);
const hosts=['localhost','127.0.0.1',...(lan?Object.values(os.networkInterfaces()).flat().filter(a=>a.family==='IPv4'&&!a.internal).map(a=>a.address):[])].map(h=>h+':'+port);
const code=String(randomInt(10000000,100000000)),sessions=new Set();
const until=Date.now()+600000;
let tries=0,busy=false;
const mime={html:'text/html',js:'text/javascript',css:'text/css',wasm:'application/wasm',mp3:'audio/mpeg',glb:'model/gltf-binary'};
const assetNames=['seven','niri'];
const model=process.env.PLIAVELLE_MODEL;
const server=http.createServer(async(req,res)=>{
 const send=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(data))};
 try{
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('X-Frame-Options','DENY');
  if(!hosts.includes(req.headers.host)||req.headers.origin&&req.headers.origin!=='http://'+req.headers.host)return send(403,'Origin rejected');
  const p=req.url.split('?')[0];
  const stream=file=>{
   if(!fs.existsSync(file)||!fs.statSync(file).isFile())return send(404,'Unavailable');
   res.writeHead(200,{'Content-Type':mime[path.extname(file).slice(1)]||'application/octet-stream','Content-Length':fs.statSync(file).size});
   fs.createReadStream(file).on('error',()=>res.destroy()).pipe(res);
  };
  if(p==='/')return stream(path.join(root,'studio/index.html'));
  if(['/app.js','/style.css'].includes(p))return stream(path.join(root,'studio',p));
  if(p==='/performance.js')return stream(path.join(root,'runtime/performance.js'));
  if(!p.includes('..')&&/^\/three\/(build|examples\/jsm)\/[\w./-]+\.(js|wasm)$/.test(p))return stream(path.join(root,'node_modules',p));
  const token=req.headers.authorization?.slice(7);
  if(p!=='/pair'&&!sessions.has(token))return send(401,'Link this device again');
  if(/^\/(seven|niri)\.(glb|mp3)$/.test(p))return stream(path.join(dir,p));
  if(p==='/catalog')return send(200,{models:assetNames.filter(n=>fs.existsSync(path.join(dir,n+'.glb'))),ai:!!model});
  if(req.method!=='POST'||req.headers['content-type']!=='application/json')return send(400,'JSON required');
  let data='';
  req.setEncoding('utf8');
  for await(const chunk of req){data+=chunk;if(data.length>8192)return send(413,'Too large')}
  const body=JSON.parse(data);
  if(p==='/pair'){
   if(Date.now()>until||++tries>12||sessions.size>=4||body.code!==code)return send(403,'Check the code or restart Studio for a new one');
   const key=randomBytes(24).toString('hex');sessions.add(key);return send(200,{key});
  }
  if(busy)return send(409,'Mac is busy');
  busy=true;
  try{
   if(p==='/guide'&&model?.startsWith('local:')){
    const {localChat}=await import('../server/local.js');
    const r=await localChat(model,[{role:'system',content:'Set avatar controls. Return only JSON with optional numeric idle, walk, wave multipliers, interval and duration in seconds, smile and blink from 0 to 1.'},{role:'user',content:String(body.prompt).slice(0,350)}],AbortSignal.timeout(30000));
    return send(200,JSON.parse(r.text));
   }
   if(p==='/luna'){
    const run=nativeSession(path.join(root,'assets/luna.kiln.js'),dir);
    const result=await run({op:'open',options:{enamel:body.enamel,pressure:body.pressure,cup:body.cup},image:true,mode:'studio'});
    return send(200,{triangles:result.triangles,png:fs.readFileSync(result.sheet,'base64')});
   }
   if(p==='/room'){
    const {createSession}=await import('../src/session.js');
    const run=await createSession(undefined,dir);
    const size=[body.width,body.height,body.depth];
    if(!size.every(x=>Number.isFinite(x)&&x>=.5&&x<=20))throw Error('Use 0.5–20 metres');
    const [w,h,d]=size;
    const box=(name,size,at,swatch)=>({name,size,at,shape:'box',swatch});
    const brief={kind:'custom',id:'room',extra:[box('floor',[w,.06,d],[0,0,0],body.floor),box('back',[w,h,.07],[0,.06,-d/2],body.wall),box('side',[.07,h,d],[-w/2,.06,0],body.wall)]};
    const result=await run({op:'open',brief,image:true,mode:'studio'});
    return send(200,{source:(await run({op:'source'})).source,png:fs.readFileSync(result.sheet,'base64')});
   }
   send(404,'Unknown action');
  }finally{busy=false}
 }catch(e){send(400,e.message.slice(0,160))}
});
server.listen(port,lan?'0.0.0.0':'127.0.0.1',()=>{
 console.log('Pliavelle',hosts.slice(1).map(h=>'http://'+h).join('  '));
 console.log('Pairing code',code,'(10 minutes, 4 devices). Stop with Ctrl+C.');
});
