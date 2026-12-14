// Orbit 08 · solar endurance prototype. +Z forward, dimensions in metres.
export const meta = {name:'orbit08',detail:'high',scaleClass:'vehicle',texture:2048,skinCheck:{below:.84,parts:['cockpit_tub','canopy_gasket','steering','seat']},budget:31000,painted:.04};
const colors={teal:'#00878a',orange:'#ff650d',white:'#fff3dc',black:'#101921',blue:'#275ec3',red:'#d72d30'};
export const options={
  paint:{label:'Paint',choices:Object.keys(colors),default:'teal',on:['body_shell','stabilizers','sills']},
  accent:{label:'Accent',choices:Object.keys(colors),default:'orange',on:['wing','seat']},
  graphics:{label:'Graphics',choices:['ribbon','twin','sunrise','stealth'],default:'ribbon',on:['body_shell']},
  roof:{label:'Roof',choices:['dome','open'],default:'dome',on:['canopy_glass']},
  lift:{label:'Wing rise',min:0,max:.22,default:.12,on:['wing','stabilizers','struts','pins','wing_leading_edge']}
};
export const axles=[
  {x:.905,y:.425,z:1.49,r:.425,w:.345,rim:'turbine',rimR:.319,tread:'slick',seg:32},
  {x:.91,y:.465,z:-1.52,r:.465,w:.42,rim:'turbine',rimR:.345,tread:'slick',seg:32}
];
const spin=Object.fromEntries(['front_left','front_right','rear_left','rear_right'].map(w=>['wheel_'+w,2]));
export const states={
  parked:{glow:{headlights:0,taillights:.2}},
  driving:{spin,glow:{headlights:1.4,taillights:.7}},
  braking:{glow:{headlights:1.4,taillights:3}},
  boost:{spin,glow:{afterburners:4,headlights:1.5}}
};
export default (k,o)=>{
  const {part,draw,vehicle:v,box,sphere,slab,cyl,lathe,torus,batch}=k;
  const paint=color=>({type:'paint',color,rough:.15,dirt:0,wear:0,tint:!!mask});
  const mask=typeof process!=='undefined' && process.env?.KILN_TINT;
  const teal=paint(mask||colors[o.paint]),orange=paint(mask||colors[o.accent]);
  const copper={type:'metal',color:'#ffae67',metal:.84,rough:.17,dirt:0,wear:0};
  const alloy={...copper,color:'#d7d8cc'},dark={type:'plastic',color:'#111925',rough:.35,dirt:0,wear:0};
  const panel=(name,g,surf,smooth=62)=>part(name,g,{surf,smooth});
  const pair=v.both, oval=(x,y,z)=>sphere(1,{seg:24}).scale(x,y,z);
  // Follow the waist in plan and the fender crowns in profile independently.
  const stations=[
    [-2.31,.63,.55,.57,.73,.90,.44,.33],
    [-2.16,.75,.65,.78,.82,1.02,.58,.29],
    [-1.91,.81,.72,.96,.87,1.09,.76,.25],
    [-1.52,.84,.74,1.096,.89,1.105,.94,.22],
    [-1.13,.87,.73,.96,.855,1.07,.78,.19],
    [-.78,.90,.77,.76,.76,.95,.58,.17],
    [-.32,.91,.79,.67,.71,.87,.53,.16],
    [.23,.87,.77,.66,.70,.86,.54,.16],
    [.74,.79,.69,.78,.755,.94,.59,.17],
    [1.11,.72,.64,.91,.84,1.035,.75,.18],
    [1.49,.65,.56,1.024,.87,1.066,.86,.20],
    [1.83,.57,.49,.87,.83,1.05,.71,.21],
    [2.09,.49,.42,.64,.79,1.01,.50,.22],
    [2.29,.41,.355,.42,.73,.94,.34,.23],
    [2.39,.35,.30,.315,.56,.74,.29,.255],
    [2.445,.315,.30,.30,.23,.34,.28,.254]
  ];
  const rows=stations.map(([z,mid,valley,crown,crownX,halfW,shoulder,sill])=>[z,{mid,valley,crown,crownX,halfW,shoulder,sill,floor:sill-.06}]);
  const {skin}=v.shell(axles,rows,{coverage:.082,gap:.072,inner:.109,steps:3,seg:3});
  const cockpit=oval(.409,.61,.837).at(0,.94,-.055);
  // Continuous painted coaming, a narrow seal under the rim and inset vents.
  const collar=oval(.49,.263,.955).cut(box(2,1,3).at(0,0,0)).rot(3,0,0).at(0,.859,-.055);
  const scoop=oval(.218,.142,.316).rot(0,0,-12).at(.921,.444,.566);
  // The intake intentionally fills a cutout. Constrain the entire insert
  // to the pre-cut body envelope rather than testing against the cavity floor.
  const duct=pair(scoop.keep(skin.at(-.026,0,0)).keep(skin));
  const rim=torus(.425,.021,{seg:48,tube:8}).scale(1,1,2.04).rot(3,0,0).at(0,.873,-.055);
  const height=1.10+o.lift;
  const wing=v.blade([[-.94,.048],[-.82,.021],[0,0],[.82,.021],[.94,.048]].map(([z,y])=>[z,{y,w:.19,up:.033,down:.042}]),{soft:true}).rot(0,90,0).at(0,height,-2.04);
  const end=slab([[-.225,-.124],[.19,-.015],[.254,.209]],.032,{bevel:.006}).rot(0,90,0).at(.936,height,-2.04);
  const pins={},fins={};
  for(const side of [-1,1]){
    for(let i=0;i<5;i++){
      const z=-2.19+.045*i;
      pins['fin'+side+'_'+i]={at:[side*.951,height+.016,z],up:[side,0,0]};
    }
    for(let i=0;i<7;i++) fins['cool'+side+'_'+i]={at:[side*.875,.30,.326+i*.068],turn:0};
  }
  const pipe=lathe([[.153,0],[.20,0],[.212,.11],[.194,.265],[.165,.268],[.156,.22]],{closed:true,seg:32}).rot(-90,0,0);
  const jet=g=>pair(g.at(.231,.463,-2.15));
  const lamp=(a,b,c)=>pair(oval(a,b,c).rot(0,13,0).at(.685,.355,2.326));
  const ribbon=(w,color)=>({poly:[[-w,-2.33],[w,-2.33],[w,-1.43],[w*2.8,-.22],[w,1.17],[w*.63,2.47],[-w*.63,2.47],[-w,1.17],[-w*2.8,-.22],[-w,-1.43]],color});
  const number=(at,r,turn=0)=>[{circle:[...at,r],color:colors.white},{text:'08',at,turn,size:r*1.22,color:'#151624'}];
  const ink=colors[o.accent];
  const stripes={
    ribbon:[ribbon(.202,colors.white),ribbon(.158,ink)],
    twin:[-1,1].flatMap(s=>[
      {line:[[s*.19,-2.31],[s*.29,-1.32],[s*.55,-.24],[s*.32,.94],[s*.15,2.42]],width:.135,color:ink},
      {line:[[s*.31,-2.31],[s*.41,-1.32],[s*.67,-.24],[s*.44,.94],[s*.27,2.42]],width:.027,color:colors.white}]),
    sunrise:[ribbon(.224,ink),...Array.from({length:6},(_,i)=>({rect:[0,.88+i*.174,1.93-i*.12,.041+i*.009],color:i%2?ink:colors.white}))],
    stealth:[{line:[[-.26,-2.34],[-.26,2.39]],width:.057,color:ink}]
  };
  return [
    panel('body_shell',skin.add(collar).cut(cockpit,pair(scoop)),teal,77),
    panel('axle_housings',v.join(axles.map(a=>pair(cyl(a.r*.88,.133,{seg:28}).rot(0,0,-90).at(a.x-a.w/2-.14,a.y,a.z)))),dark),
    panel('cockpit_tub',oval(.415,.606,.844).at(0,.935,-.055).cut(cockpit).cut(box(2,2,3).at(0,.746,0)),dark),
    panel('canopy_rim',rim,alloy),
    panel('canopy_gasket',torus(.418,.017,{seg:48,tube:6}).scale(1,1,2.04).rot(3,0,0).at(0,.858,-.055),dark),
    o.roof==='dome' && part('canopy_glass',oval(.425,.315,.87).cut(box(2,1,3).at(0,-1,0)).rot(3,0,0).at(0,.873,-.055),{swatch:'black',finish:{metallic:.28,roughness:.085,transmission:.52,ior:1.25,thickness:.018},smooth:80}),
    panel('seat',v.seat({h:.67}).at(0,.415,-.37),orange),
    panel('steering',v.steering().at(0,.746,.344),dark),
    panel('sills',pair(v.blade([[-1,.78,.25,.06],[-.62,.828,.205,.124],[.39,.81,.19,.12],[.99,.81,.245,.045]].map(([z,x,y,w])=>[z,{x,y,w,up:.077,down:.059}]),{soft:true})),teal),
    panel('intakes',duct,dark),
    batch('cooling_vanes',box(.25,.292,.017).rot(19,0,0),fins,{clip:pair(scoop.keep(skin.at(-.005,0,0))),surf:{...alloy,color:'#a8afb2'}}),
    panel('front_splitter',v.blade([[2.04,.89,.162],[2.24,.86,.173],[2.39,.62,.198],[2.45,.22,.212]].map(([z,w,y])=>[z,{w,y,up:.023,down:.018}]),{soft:true}),dark),
    panel('mouth_surround',oval(.367,.109,.097).at(0,.302,2.404),copper),
    panel('mouth',oval(.349,.094,.089).at(0,.302,2.436),{...dark,rough:.94,color:'#05080a'}),
    panel('lamp_rings',lamp(.253,.068,.085),copper),
    part('headlights',lamp(.233,.05,.102),{swatch:'glow_gold',finish:'glow'}),
    panel('wing',wing,orange),
    panel('stabilizers',pair(end),teal),
    batch('pins',cyl(.014,.012,{seg:6}),pins,{surf:copper}),
    panel('struts',pair(v.tube([[.325,.691,-1.87],[.49,height,-2.045]],.035)),alloy),
    panel('nozzles',jet(pipe),alloy),
    panel('jet_depth',jet(cyl(.161,.134,{seg:28}).rot(-90,0,0).at(0,0,-.085)),dark),
    part('afterburners',jet(torus(.118,.012,{seg:28,tube:6}).rot(90,0,0).at(0,0,-.226)),{swatch:'orange',finish:'ember'}),
    part('taillights',pair(oval(.208,.031,.048).at(.686,.503,-2.307)),{swatch:'red',finish:'glow'}),
    panel('wing_leading_edge',v.tube([[-.923,height+.044,-1.864],[0,height,-1.864],[.923,height+.044,-1.864]],.012),alloy),
    panel('diffuser',box(1.15,.06,.35,{round:.02}).at(0,.19,-2.125),dark),
    batch('diffuser_fins',box(.019,.105,.34),Array.from({length:7},(_,i)=>[(i-3)*.154,.129,-2.135]),{surf:dark}),
    v.wheels(axles,{tyre:{surf:{type:'rubber',color:'#21232a',dirt:0,wear:0,rough:.61}},rim:{surf:copper},caliper:'#f87019'}),
    draw('top',[...stripes[o.graphics],...number([0,1.71],.244,180)],{on:['body_shell'],wrap:true}),
    draw('side',axles.flatMap(a=>[
      {circle:[a.z,a.y,a.r*.89],outline:true,width:.006,color:'#796957'},
      {circle:[a.z,a.y,a.r*.826],outline:true,width:.004,color:'#d69755'}
    ]),{on:['wheel_front_left','wheel_front_right','wheel_rear_left','wheel_rear_right']}),
    draw('side',number([-.14,.46],.186),{on:['body_shell']}),
    draw('top',[-1,1].flatMap(s=>[
      {line:[[s*.54,.78],[s*.625,1.11],[s*.671,1.52],[s*.67,1.86],[s*.59,2.19]],width:.012,color:'#ffca7f'},
      {line:[[s*.57,-.91],[s*.675,-1.37],[s*.69,-1.84],[s*.62,-2.14]],width:.013,color:'#ffca7f'}
    ]),{on:['body_shell']}),
    v.anchors({seat:[0,.51,-.18],front:[0,.36,2.53],top:[0,1.22,0],rear:[0,.56,-2.45],exhaust:[0,.46,-2.43],lamp:[.685,.355,2.43]})
  ];
};
