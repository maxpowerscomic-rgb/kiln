// LUNA • single group espresso machine. All dimensions in metres.
export const meta={name:'luna',detail:'high',texture:2048,budget:30000,painted:.02};
export const options={
 enamel:{choices:['cherry','jade','midnight'],default:'cherry',on:['housing']},
 cup:{choices:['present','absent'],default:'present',on:['porcelain','espresso']},
 pressure:{min:0,max:16,default:9,on:['needle']}
};
export default kLuna;
function kLuna(k,o){
 const {box,cyl,torus,slab,lathe,part,draw,batch,anchor,fairProfile,vehicle:v}=k;
 const metal={type:'metal',color:'#eeeae5',metal:.85,rough:.19,dirt:0,wear:0};
 const gold={...metal,color:'#e7ac51'},black={type:'plastic',color:'#1a1515',rough:.22,dirt:0,wear:0};
 const ivory={type:'paint',color:'#ffebbf',rough:.23,dirt:0,wear:0};
 const enamel={...ivory,color:{cherry:'#921021',jade:'#017871',midnight:'#182338'}[o.enamel]};
 const p=(n,s,surf=metal,extra={})=>part(n,s,{surf,smooth:43,...extra});
 const front=(r,h,x,y,z,seg=40)=>cyl(r,h,{seg}).rot(90,0,0).at(x,y,z);
 const ring=(r,t,y,z)=>torus(r,t,{seg:52,tube:8}).rot(90,0,0).at(0,y,z);
 const casing=slab(fairProfile([[-.178,.02,.026],[.211,.02,.018],[.211,.076,.014],[.026,.076,.025],[.026,.277,.054],[.166,.277,.021],[.166,.403,.046],[-.178,.403,.109]]),.374,{bevel:.013,bevelSteps:6}).rot(0,-90,0);
 const Y=.339,Z=.186;
 const marks=[],heads={};
 for(let i=0;i<=64;i++){
   const a=(225-i*270/64)*Math.PI/180,point=r=>[r*Math.cos(a),Y+r*Math.sin(a)];
   marks.push({line:[point(.047),point(i%4?.044:.040)],width:i%4?.00072:.0015,color:'#251c13'});
   if(!(i%8)) marks.push({text:String(i/4),at:point(.034),size:.009,color:'#251c13'});
 }
 for(let j=0;j<6;j++){let a=j*Math.PI/3;heads[j]={at:[.052*Math.cos(a),Y+.052*Math.sin(a),.187],up:[0,0,1]}}
 const slots=Array.from({length:17},(_,i)=>box(.009,.024,.131,{round:.004}).at((i-8)*.019,.066,.118));
 const feet=[-.143,.143].flatMap(x=>[-.132,.167].map(z=>[x,0,z]));
 const dial=(x,id)=>p(id,v.join([front(.026,.034,0,0,0),
   ...Array.from({length:18},(_,i)=>front(.003,.029,.025,0,.004,8).rot(0,0,i*20))]).at(x,.334,.162),black,
   {joint:{type:'hinge',pivot:[x,.334,.169],axis:[0,0,1],range:[0,150]}});
 const arm=(s)=>s.rot(0,57,0).at(0,.229,.121);
 const steam=[[-.124,.236,.037],[-.124,.236,.089],[-.126,.232,.101],[-.132,.221,.108],[-.151,.126,.135]];
 const rail=z=>v.tube([[-.145,.402,z],[-.145,.431,z],[-.139,.439,z],[.139,.439,z],[.145,.431,z],[.145,.402,z]],.0045,12);
 return [
   p('housing',casing,enamel),
   draw('front',{rect:[0,.354,.39,.012],color:'#ffdfa0'},{on:['housing'],range:[.15,.17],wrap:true}),
   draw('side',{poly:[[.174,.36],[.174,.348],[.08,.348],[.025,.329],[.074,.36]],color:'#ffdfa0'},{on:['housing']}),
   batch('feet',cyl(.023,.023,{seg:20}),feet,{surf:black}),
   batch('foot_caps',cyl(.024,.011,{seg:20}).at(0,.008,0),feet,{surf:metal}),
   p('backsplash',box(.342,.205,.009,{round:.004}).at(0,.075,.029),{...metal,rough:.34}),
   p('drain',box(.347,.005,.158,{round:.001}).at(0,.075,.118),black),
   p('grate',box(.349,.006,.16,{round:.002}).at(0,.08,.118).cut(...slots)),
   p('warmer',box(.326,.006,.19,{round:.002}).at(0,.402,-.001)),
   p('cup_rails',v.join([rail(-.085),rail(.083),v.both(v.tube([[.145,.424,-.085],[.145,.424,.083]],.004))])),
   p('gauge_case',front(.054,.016,0,Y,.164,56),gold),
   p('bezel',ring(.051,.005,Y,.184),gold),
   p('porcelain_dial',front(.048,.005,0,Y,.179,64),ivory),
   draw('front',[...marks,{text:'bar',at:[0,Y-.022],size:.007,color:'#302313'}],{on:['porcelain_dial']}),
   batch('bezel_screws',cyl(.002,.003,{seg:8}),heads,{surf:gold}),
   p('needle',box(.0026,.051,.002).at(0,-.012,0).rot(0,0,135-o.pressure*270/16).at(0,Y,Z),black,
     {joint:{type:'spin',axis:[0,0,1],pivot:[0,Y,Z]}}),
   p('needle_cap',front(.005,.008,0,Y,Z-.003),black),
   dial(-.13,'steam_valve'),dial(.13,'brew_valve'),
   ...[-1,1].map(s=>p(s<0?'steam_cap':'brew_cap',front(.012,.003,s*.13,.334,.196),metal,{rides:s<0?'steam_valve':'brew_valve'})),
   p('pilot_rings',v.both(front(.012,.007,.078,.314,.165)),gold),
   part('pilots',v.both(front(.009,.006,.078,.314,.172)),{swatch:'orange',finish:'ember'}),
   p('brew_group',cyl(.062,.037,{seg:48}).at(0,.244,.121)),
   p('seal',cyl(.055,.006,{seg:40}).at(0,.239,.121),black),
   p('filter',cyl(.045,.021,{seg:48}).at(0,.219,.121),metal,{joint:{type:'hinge',pivot:[0,.23,.121],axis:[0,1,0],range:[-55,0]}}),
   p('tang',arm(front(.011,.054,0,0,.032)),metal,{rides:'filter'}),
   p('grip',arm(lathe([[0,0],[.014,0],[.017,.009],[.019,.107],[.017,.114],[.012,.117],[0,.117]],{seg:32}).rot(90,0,0).at(0,0,.079)),black,{rides:'filter'}),
   p('spout',cyl(.009,.038,{seg:20}).at(0,.182,.121),metal,{rides:'filter'}),
   p('wand_mount',front(.021,.016,-.124,.236,.029)),
   p('steam_wand',v.tube(steam,.0055,12),metal,{joint:{type:'hinge',pivot:steam[0],axis:[0,1,0],range:[-18,0]}}),
   p('wand_tip',cyl(.008,.022,{seg:16}).at(-.151,.109,.135),metal,{rides:'steam_wand'}),
   o.cup==='present' && p('porcelain',v.join([lathe([[0,0],[.024,0],[.027,.004],[.035,.037],[.036,.064],[.032,.064],[.031,.038],[.021,.009],[0,.009]],{seg:40}),torus(.018,.004,{seg:22,tube:8}).rot(90,0,0).at(.044,.037,0)]).at(0,.086,.121),ivory),
   o.cup==='present' && p('espresso',cyl(.0316,.003,{seg:36}).at(0,.14,.121),{...ivory,color:'#934615'}),
   anchor('coffee_out',[0,.182,.121]),anchor('steam_out',[-.151,.109,.135]),anchor('cup_rest',[0,.086,.121])
 ];
}
