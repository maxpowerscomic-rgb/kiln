// One ball per finish, plus a painted post and each effect. Not a real asset.
export const meta = { name: '_finishes', budget: 20000 };
export default ({ sphere, cyl, box, part, fx }) => {
  const names = ['standard', 'matte', 'satin', 'glossy', 'metal', 'polished', 'chrome', 'pearl', 'gem', 'glass', 'glow', 'ember'];
  const sw = ['red', 'red', 'red', 'red', 'steel', 'steel', 'steel', 'white', 'gem_sapphire', 'water', 'glow_cyan', 'orange'];
  return [
    ...names.map((f, i) => part(f, sphere(0.1, { seg: 24 }).soften(1).at((i % 6) * 0.26 - 0.65, 0.1 + Math.floor(i / 6) * 0.26, 0), { swatch: sw[i], finish: f, smooth: 80, under: 0 })),
    part('post', cyl(0.05, 0.5, { seg: 10 }).at(-0.95, 0, 0), { swatch: 'wood', paint: [{ swatch: 'iron', band: [0.8, 1] }, { swatch: 'iron', band: [0, 0.12] }, { swatch: 'red', band: [0.4, 0.55] }] }),
    part('plank', box(0.5, 0.04, 0.1).at(0, 0, 0.3), { swatch: 'wood_light', gradAxis: 'x' }),
    part('disc', cyl(0.12, 0.02, { seg: 20 }).at(0.5, 0, 0.3), { swatch: 'gold', gradAxis: 'radial', finish: 'metal' }),
    fx('fire', { at: [-0.95, 0.5, 0], size: 0.18 }),
    fx('smolder', { at: [0.5, 0.02, 0.3], size: 0.16 }),
    fx('sparkle', { at: [0.65, 0.36, 0], size: 0.14 }),
  ];
};
