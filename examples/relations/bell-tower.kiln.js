// A canal signal. Each trim piece is independent of the motion carrier.
export const meta={name:'bell-tower',detail:'high',budget:1600,origin:'base'};
export const relations={
  mast:{supports:['base']},lever:{supports:['mast']},flag:{supports:['lever'],material:'canvas'},
  lamp:{supports:['lever'],essential:true},weight:{supports:['lever'],material:'metal'}
};
export const options={cloth:{choices:['teal','gold'],default:'teal',on:['flag']}};
export default ({part,box,cyl,anchor,fx},{cloth})=>{
  const pivot=[0,1.94,.17];
  const p=(name,g,swatch,settings)=>part(name,g,{swatch,...settings});
  const disc=(x,y,z,r,h)=>cyl(r,h,{seg:16}).rot(90,0,0).at(x,y,z);
  const rider={rides:'lever'};
  return [
    p('base',cyl(.48,.13,{seg:12}).at(0,0,0),'iron_dark'),
    p('apron',cyl(.37,.15,{seg:12}).at(0,.128,0),'brass'),
    p('boot',box(.39,.46,.38,{round:.04}).at(0,.27,0),'navy'),
    p('mast',box(.19,1.75,.19).at(0,.41,0),'cream'),
    ...[.72,.89,1.7,2.08].map((h,i)=>p('collar_'+i,box(.24,.07,.24).at(0,h,0),'brass')),
    p('backplate',disc(0,1.94,.085,.23,.09),'navy'),
    p('lever',box(1.75,.13,.1).at(.25,1.875,.20),'brass',
      {joint:{type:'hinge',axis:[0,0,1],pivot,range:[-38,34]}}),
    p('inlay',box(.79,.055,.035).at(.58,1.913,.264),'navy',rider),
    p('weight',disc(-.52,1.94,.12,.175,.16),'iron_dark',rider),
    p('weight_pin',disc(-.52,1.94,.28,.075,.04),'gold',rider),
    p('bearing',disc(0,1.94,.247,.145,.07),'gold'),
    p('pin',disc(0,1.94,.31,.07,.04),'iron_dark'),
    p('flag',box(.5,.56,.035).at(.75,1.32,.2),cloth,rider),
    p('lamp',disc(1.06,1.94,.23,.09,.09),'glow_gold',rider),
    anchor('spindle',pivot),
    fx('glow',{at:[1.06,1.94,.325],on:'lamp',size:.4,seed:41}),
  ];
};
