export const meta = { name:'arcade', budget:1000, detail:'high' };
export default ({part,box}) => Array.from({length:12},(_,i) => {
  const bay = (role,x,y,w,h,z,swatch) =>
    part('bay'+i+'_'+role,box(w,h,.12).at(i*10+x,y-h/2,z),{swatch});
  return [
    bay('pane',0,1.5,2.7,3,0,'teal'),
    bay('left',-1.42,1.5,.16,3,.12,'cream'),
    bay('right',1.42,1.5,.16,3,.12,'cream'),
    bay('crown',0,2.9,2.7,.2,.12,'gold'),
    bay('bar',0,1.5,.08,2.6,.12,'iron_dark')
  ];
}).flat();
export const relations = names => Object.fromEntries(names.map(name => {
  const [group, role] = name.split('_');
  const essential = ['pane','left','right'].includes(role);
  return [name, {group, essential, detail:['front',essential ? 'front' : 'omit'],
    ...(role === 'pane' && {material:'glass',panel:{width:2.7,height:3,columns:12,rows:12,depth:.12}}),
    ...(role === 'crown' && {supports:[group+'_left',group+'_right'],need:1})}];
}));
