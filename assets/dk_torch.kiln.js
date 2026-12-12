// Dungeon kit, wall torch: an iron plate, a bracket arm, a cup with a burning head and a fire effect. Hangs on a wall's mount_torch
// anchor by its own `mount` anchor (on the back of the plate, facing the wall), so it sticks out 0.3 m. Origin at the bottom of the stick (it hangs off a wall, so origin: 'grip').
export const meta = { name: 'dk_torch', budget: 300, origin: 'grip', scaleClass: 'prop' };
export const options = {
  flame: { label: 'Flame', on: 'flame', choices: ['orange', 'cyan'], default: 'orange' },
  iron: { label: 'Bracket metal', on: ['plate', 'bracket'], choices: ['iron', 'brass'], default: 'iron' },
};
export const states = { lit: { label: 'Lit', glow: { flame: 1 } }, out: { label: 'Out', glow: { flame: 0 } } };
export default ({ box, cyl, cone, part, fx, anchor }, o) => {
  const metal = o.iron === 'iron' ? 'iron_dark' : 'brass', glow = o.flame === 'orange' ? 'glow_gold' : 'glow_cyan';
  return [
    part('plate', box(0.14, 0.3, 0.03, { round: 0.005 }).at(0, 0.15, -0.015), { swatch: metal }),
    part('bracket', box(0.06, 0.06, 0.33).at(0, 0.27, 0.155), { swatch: metal }),
    part('stick', cyl(0.035, 0.5, { seg: 8 }).at(0, 0.0, 0.3), { swatch: 'wood_dark' }),
    part('cup', cyl(0.07, 0.12, { seg: 8, r2: 0.1 }).at(0, 0.5, 0.3), { swatch: metal }),
    part('flame', cone(0.075, 0.2, { seg: 8 }).at(0, 0.62, 0.3), { swatch: glow, finish: 'glow', grad: 'flat' }),
    fx('fire', { at: [0, 0.78, 0.3], size: 0.2 }),
    anchor('mount', [0, 0.3, -0.03], { rot: [0, 180, 0] }),
  ];
};
