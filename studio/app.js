import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {KTX2Loader} from 'three/addons/loaders/KTX2Loader.js';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {controls,defaults,expression,mouths,fitDepth} from './performance.js';
const $=id=>document.getElementById(id);
let timer;
function notice(msg){$('status').textContent=msg;clearTimeout(timer);timer=setTimeout(()=>$('status').textContent='',5500)}
window.addEventListener('unhandledrejection',e=>notice(e.reason.message));
async function api(route,data,raw=false){
 const r=await fetch('/'+route,{method:data?'POST':'GET',headers:{Authorization:'Bearer '+(sessionStorage.pliavelleKey||''),...(data?{'Content-Type':'application/json'}:{})},body:data?JSON.stringify(data):undefined});
 if(!r.ok)throw Error(await r.json());
 return raw?r:r.json();
}
$('pair').onsubmit=async e=>{e.preventDefault();sessionStorage.pliavelleKey=(await api('pair',{code:$('code').value})).key;await connect()};
let ai,renderer,orbit,loader,mixer,root,action,face,track,clipTime,materialList=[],baseColors=[],preset=defaults(),pose='idle',portrait=false,profile=false,current='',serial=0,manual=-1;
let sound=new Audio(),voiceUrl,started=0,release=0,holdTime=0;
const scene=new T.Scene(),camera=new T.PerspectiveCamera(32,1,.01,200);
const fill=new T.HemisphereLight(0xfff7f0,0xeac9cf,1.75),key=new T.DirectionalLight(0xfff0df,2),rim=new T.DirectionalLight(0xe5e8ff,2.4);
key.position.set(-3,4,3);rim.position.set(2,2,-3);scene.add(fill,key,rim);
function setup(){
 renderer=new T.WebGLRenderer({alpha:true,antialias:true});
 renderer.setPixelRatio(Math.min(devicePixelRatio,1.6));$('mount').append(renderer.domElement);
 orbit=new OrbitControls(camera,renderer.domElement);orbit.enablePan=false;
 const ktx=new KTX2Loader().setTranscoderPath('/three/examples/jsm/libs/basis/').setWorkerLimit(2).detectSupport(renderer);
 loader=new GLTFLoader().setKTX2Loader(ktx);
 new ResizeObserver(()=>{const {clientWidth:w,clientHeight:h}=$('stage');if(h&&w){renderer.setSize(w,h);camera.aspect=w/h;camera.updateProjectionMatrix();frame()}}).observe($('stage'));
 requestAnimationFrame(draw);
}
async function connect(){
 const catalog=await api('catalog');ai=catalog.ai;
 $('link').hidden=true;$('workspace').hidden=false;$('connection').textContent='●  MAC LINKED';
 $('help').textContent=ai?'Your Mac’s local model will suggest settings.':'Local presets · gentle, lively or slow. AI is off.';
 setup();
 for(const id of catalog.models)$('models').add(new Option(id==='seven'?'Host V7':'Niri',id));
 if(catalog.models.length)await open(catalog.models[0]);
 else notice('Import a GLB or install the study files on the Mac.');
}
function resetVoice(){
 sound.pause();started=release=0;manual=-1;$('talk').textContent='▶ Talk';
}
function attach(blob){
 resetVoice();if(voiceUrl)URL.revokeObjectURL(voiceUrl);
 voiceUrl=blob?URL.createObjectURL(blob):null;sound=new Audio(voiceUrl||undefined);
 sound.onended=()=>{holdTime=sound.currentTime;release=performance.now()};
}
let box,clips,faceMeshes=[];
function frame(){
 if(!box)return;
 const h=box.max.y-box.min.y,center=box.getCenter(new T.Vector3());
 center.y=box.min.y+h*(portrait?.74:.46);
 if(portrait&&face){
  const region=new T.Box3().setFromObject(face);
  if(!region.isEmpty()){region.getCenter(center);center.y-=.03*h}
 }
 const dist=h*(portrait?.87:2.36)*Math.max(1,.72/camera.aspect);
 orbit.target.copy(center);camera.position.copy(center).add(profile?new T.Vector3(dist,0,0):new T.Vector3(0,0,dist));orbit.update();
}
function dispose(obj){
 const textures=new Set();
 obj.traverse(n=>{n.geometry?.dispose();n.skeleton?.dispose();for(const m of [n.material].flat().filter(Boolean)){for(const t of Object.values(m))if(t?.isTexture)textures.add(t);m.dispose()}});
 textures.forEach(t=>{t.dispose();t.source?.data?.close?.()});
}
function preflight(){
 const names=['puff','coils_0','coils_1','knot','crownNest'];
 const tris=[];
 root.traverse(n=>{
  if(!n.isMesh||!names.includes(n.name))return;
  const {index,attributes:{position:p}}=n.geometry;
  for(let i=0;i<(index?.count??p.count);i+=3){
   const tri=[0,1,2].map(k=>new T.Vector3().fromBufferAttribute(p,index?index.getX(i+k):i+k).applyMatrix4(n.matrixWorld).toArray());
   if(tri.some(v=>v[1]>=1.385)&&tri.some(v=>v[1]<=1.425))tris.push(tri);
  }
 });
 const r=fitDepth(tris,{min:1.385,max:1.425,front:.151});
 return ' · Crown '+(41-r.failed)+'/41 planes';
}
async function open(id,file){
 const seq=++serial;$('talk').disabled=true;
 $('name').textContent='Loading…';attach(null);
 const data=file?await file.arrayBuffer():await (await api(id+'.glb',null,true)).arrayBuffer();
 const view=new DataView(data);
 if(view.getUint32(0,true)!==0x46546c67)throw Error('Use a binary GLB');
 const doc=JSON.parse(new TextDecoder().decode(new Uint8Array(data,20,view.getUint32(12,true))));
 if([...doc.buffers,...doc.images||[]].some(x=>x.uri))throw Error('Use a self-contained GLB');
 const gltf=await loader.parseAsync(data,'');
 if(seq!==serial){dispose(gltf.scene);return}
 if(root){scene.remove(root);dispose(root)}
 root=gltf.scene;scene.add(root);root.updateMatrixWorld(true);current=id;
 box=new T.Box3().setFromObject(root);clips=gltf.animations;
 mixer=new T.AnimationMixer(root);action=null;
 faceMeshes=[];const mats=new Set();
 root.traverse(n=>{
  if(!n.isMesh)return;
  if(n.morphTargetDictionary?.Speak!==undefined)faceMeshes.push(n);
  for(const m of [n.material].flat())if(m.color)mats.add(m);
 });
 materialList=[...mats];baseColors=materialList.map(m=>m.color.clone());
 $('materials').replaceChildren(...materialList.map((m,i)=>new Option(m.name||'Part '+(i+1),i)));
 face=faceMeshes[0];
 const speech=clips.find(c=>/^(Diction|talk)$/i.test(c.name));
 const take=speech?.tracks.find(t=>t.name.endsWith('morphTargetInfluences')&&t.getValueSize()===8);
 track=face&&['Blink',...mouths].every((k,i)=>face.morphTargetDictionary[k]===i)?take?.createInterpolant():null;clipTime=speech?.duration||0;
 $('audit').textContent=(face?Object.keys(face.morphTargetDictionary).join(' · '):'No compatible speech targets')+(id==='seven'&&!file?preflight():'');
 $('talk').disabled=!track||!face||!file;
 $('name').textContent=file?file.name:id==='seven'?'Host V7':'Niri';
 $('name').title=JSON.stringify(box);
 play('idle');frame();
 if(!file){
   const audio=await (await api(id+'.mp3',null,true)).blob();
   if(seq===serial){attach(audio);$('talk').disabled=!track||!face}
 }
}
function play(name){
 pose=name;manual=-1;
 const clip=clips?.find(c=>c.name.toLowerCase()===pose);
 if(action){action.stop();mixer.uncacheClip(action.getClip())}
 action=null;
 if(clip){
  const body=clip.clone();body.tracks=body.tracks.filter(t=>!t.name.endsWith('morphTargetInfluences'));
  action=mixer.clipAction(body).play();
 }
 for(const b of $('motion').children)b.classList.toggle('on',b.dataset.pose===pose);
}
let then=0,clock=0;
function draw(now){
 requestAnimationFrame(draw);
 const dt=Math.min(.08,(now-then)/1000);then=now;
 if(!root||$('mount').hidden)return;
 if(action)action.timeScale=preset[pose];mixer.update(dt);
 if(face){
  const time=started?(voiceUrl?sound.currentTime:(now-started)/1000):0;
  if(started&&!release&&time>=clipTime&&(!voiceUrl||sound.ended)){release=now;holdTime=time}
  if(release&&now-release>=180)resetVoice();
  const mix=manual>=0?1:!started?0:release?1-(now-release)/180:Math.min(1,(now-started)/85);
  if(!mix)clock+=dt;
  const weights=manual>=0?mouths.map((_,i)=>+(manual===i)):track?.evaluate(Math.min(clipTime,(release?holdTime:time)+.02));
  const out=expression(clock,preset,manual>=0?weights:weights?.slice(1),mix);
  out[0]=expression(now/1000,preset)[0];
  for(const mesh of faceMeshes)['Blink',...mouths].forEach((name,i)=>{
   const j=mesh.morphTargetDictionary[name];if(j!==undefined)mesh.morphTargetInfluences[j]=out[i];
  });
 }
 renderer.render(scene,camera);
}
$('talk').onclick=async()=>{
 if(started){resetVoice();return}
 manual=-1;if(voiceUrl){sound.currentTime=0;try{await sound.play()}catch(e){if(e.name==='AbortError')return;throw e}}
 started=performance.now();$('talk').textContent='■ Stop';
};
$('zoom').onclick=()=>{portrait=!portrait;$('zoom').textContent=portrait?'Full body':'Portrait';frame()};
$('turn').onclick=()=>{profile=!profile;$('turn').textContent=profile?'Front':'Profile';frame()};
$('motion').onclick=e=>{if(e.target.dataset.pose)play(e.target.dataset.pose)};
$('models').onchange=e=>open(e.target.value);
$('import').onchange=e=>{const f=e.target.files[0];if(f){$('models').selectedIndex=-1;open(f.name,f)}};
$('sound').onchange=e=>attach(e.target.files[0]);
mouths.forEach((m,i)=>{const b=document.createElement('button');b.textContent=m;b.onclick=()=>{const prev=manual;resetVoice();manual=prev===i?-1:i};$('mouth').append(b)});
function settings(values){
 for(const [k,[title,min,max,,unit]] of Object.entries(controls)){
  if(Number.isFinite(values[k]))preset[k]=Math.max(min,Math.min(max,values[k]));
  let input=$('s-'+k);
  if(!input){
   const label=document.createElement('label');input=document.createElement('input');
   Object.assign(input,{type:'range',id:'s-'+k,min,max,step:.01});
   label.append(title,input,document.createElement('span'));$('sliders').append(label);
   input.oninput=()=>settings({[k]:+input.value});
  }
  input.value=preset[k];input.nextSibling.textContent=preset[k].toFixed(2)+unit;
 }
}
settings(defaults());
$('direct').onsubmit=async e=>{
 e.preventDefault();const prompt=$('prompt').value.toLowerCase();
 if(ai)return settings(await api('guide',{prompt}));
 if(/gentle|calm|soft/.test(prompt))settings({idle:.65,wave:.65,interval:5,travel:1.1});
 else if(/lively|fast|happy/.test(prompt))settings({idle:1.3,wave:1.5,interval:2.6,travel:.24});
 else if(/slow/.test(prompt))settings({idle:.5,wave:.5,walk:.45});
 else notice('Try gentle, lively or slow.');
};
function download(name,data){
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([data]));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000);
}
$('save').onclick=()=>download('performance.json',JSON.stringify({version:1,model:current,preset,pose,tints:materialList.map(m=>m.color.getHexString())},null,2));
$('resume').onchange=async e=>{
 const r=JSON.parse(await e.target.files[0].text());
 if(r.model!==current||r.version!==1||!['idle','walk','wave'].includes(r.pose))throw Error('Open the matching model first');
 settings(r.preset);play(r.pose);materialList.forEach((m,i)=>{if(/^[0-9a-f]{6}$/.test(r.tints[i]))m.color.set('#'+r.tints[i])});
};
$('reset').onclick=()=>{resetVoice();settings(defaults());play('idle');materialList.forEach((m,i)=>m.color.copy(baseColors[i]))};
function tint(value){const m=materialList[$('materials').value];if(m){m.color.set(value);$('tint').value=value}}
$('tint').oninput=e=>tint(e.target.value);
$('materials').onchange=e=>$('tint').value='#'+materialList[e.target.value].color.getHexString();
function sample(img,x,y){
 const cv=document.createElement('canvas');cv.width=cv.height=1;const c=cv.getContext('2d');
 c.drawImage(img,Math.max(0,x*img.naturalWidth-4),Math.max(0,y*img.naturalHeight-4),9,9,0,0,1,1);
 return Array.from(c.getImageData(0,0,1,1).data.slice(0,3));
}
for(const [id,img] of [['photo','ref'],['roomphoto','roomref']])$(id).onchange=e=>{
 const f=e.target.files[0];if(!f)return;
 URL.revokeObjectURL($(img).src);$(img).src=URL.createObjectURL(f);$(img).hidden=false;
};
$('ref').onclick=e=>tint('#'+sample(e.target,e.offsetX/e.target.width,e.offsetY/e.target.height).map(v=>v.toString(16).padStart(2,'0')).join(''));
document.querySelector('nav').onclick=e=>{
 const tab=e.target.dataset.tab;if(!tab)return;
 resetVoice();
 for(const b of document.querySelectorAll('nav button')){
  const on=b===e.target;$(b.dataset.tab).hidden=!on;b.classList.toggle('on',on);
 }
 for(const id of ['mount','name','views'])$(id).hidden=tab!=='cast';
 $('render').hidden=tab==='cast';$('render').removeAttribute('src');
 if(tab==='props')$('make').click();if(tab==='space')$('block').click();
};
let source;
for(const [name,value] of [['Width',4],['Height',2.8],['Depth',5]]){
 const l=document.createElement('label'),i=document.createElement('input');
 Object.assign(i,{type:'number',id:name,min:.5,max:20,step:.1,value});l.append(name,i);$('dimensions').append(l);
}
function swatch([r,g,b]){
 if(Math.max(r,g,b)-Math.min(r,g,b)<35)return r>160?'cream':r>95?'steel':'iron';
 return r>b&&r>g?r>g*1.5?'red':'brass':g>b?'teal':'navy';
}
$('block').onclick=async()=>{
 const img=$('roomref');
 const r=await api('room',{width:+$('Width').value,height:+$('Height').value,depth:+$('Depth').value,
 floor:img.hidden?'iron':swatch(sample(img,.5,.88)),wall:img.hidden?'cream':swatch(sample(img,.5,.22))});
 if($('space').hidden)return;
 source=r.source;$('download').hidden=false;$('render').src='data:image/png;base64,'+r.png;
};
$('download').onclick=()=>download('room.kiln.js',source);
$('make').onclick=async()=>{
 const r=await api('luna',{pressure:+$('pressure').value,enamel:$('enamel').value,cup:$('cup').value});
 if(!$('props').hidden)$('render').src='data:image/png;base64,'+r.png;
};
if(sessionStorage.pliavelleKey)connect().catch(e=>{delete sessionStorage.pliavelleKey;notice(e.message)});
