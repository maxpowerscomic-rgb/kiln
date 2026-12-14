export const meta = { name: 'semaphore', budget: 400, detail: 'high', origin: 'base' };
export const options = { signal: { choices: ['gold', 'teal'], default: 'gold', on: ['flag'] } };
export default ({ part, box, cyl, anchor, fx }, { signal }) => [
  part('foot', cyl(.36, .14, {seg: 12}).at(0,0,0), {swatch:'iron_dark'}),
  part('mast', box(.12,2,.12).at(0,.14,0), {swatch:'cream'}),
  part('lever', box(1.2,.1,.07).at(.35,1.9,.093), {swatch:'brass',
    joint:{type:'hinge', pivot:[0,1.95,.12],axis:[0,0,1],range:[-60,30]}}),
  part('flag', box(.36,.44,.02).at(.76,1.46,.12), {rides:'lever',swatch:signal}),
  part('lamp', box(.07,.07,.07).at(.94,1.915,.12), {rides:'lever',swatch:'glow_gold'}),
  fx('sparkle',{on:'lamp',at:[.94,1.95,.12],seed:13,count:6}),
  anchor('socket',[0,1.95,.12]),
];
export const relations = {
  mast: {supports:['foot']}, lever: {supports:['mast']},
  flag: {supports:['lever'], material:'canvas'}, lamp: {supports:['lever'], essential:true}
};
