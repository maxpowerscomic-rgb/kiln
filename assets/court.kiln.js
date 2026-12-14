// Synthetic regression character. No external packs.
export const meta={name:'court',budget:25000,origin:'base',lods:[.5,.2]};
export const options={flare:{min:.24,max:.4,default:.26},rename:{choices:['no','yes'],default:'no'}};
export default (k,o)=>{
 const h=k.parts.humanoid({height:1.75,clips:true,skinning:'smooth'});
 const y=h.joints.head_top[1];
 const guides=Array.from({length:16},(_,i)=>Array.from({length:25},(_,j)=>{
   const a=1.1+i*.27,t=j/24,r=.11+.032*t+.013*Math.sin(t*13);
   return [r*Math.sin(a),y-.045-.29*t,r*Math.cos(a)+.014*Math.cos(t*13)];
 }));
 return [...h.parts,
   k.part('dress',k.lathe([[0,0],[o.flare,0],[.168,.34],[.15,.45],[0,.45]],{seg:28}).at(0,.59,0),{swatch:'purple',skin:'smooth',id:'garment'}),
   k.fibres('curls',guides,{radius:.021,bone:'head',swatch:'wood_dark'}),
   ...[0,1].map(i=>k.part((o.rename==='yes'?'band':'rim')+i,k.torus(.112,.009,{seg:30,tube:6}).at(0,y-.05+i*.037,0),{bone:'head',swatch:'gold',id:'crown'+i}))];
};
