/*
vase — a glazed pottery vase, about 0.62 m tall. Stands on y = 0.
It is the demo item for breakable models: hollow, thin-walled, with painted bands and two handles.

SUCCESS CHECKLIST
1. Hollow: you can see down into it, and the wall is about 13 mm thick.
2. A clear silhouette for each shape: amphora (wide shoulder, narrow neck), urn (squat, wide mouth), bottle (long neck).
3. Painted bands are crisp rings of a second colour.
4. Two handles that sink into the shoulder and the neck.
*/
export const meta = { name: 'vase', budget: 1800, origin: 'base', scaleClass: 'prop' };

// Breakable: the build cuts it into ceramic shards a game can knock apart (cheat sheet: "Breakable items").
export const breakable = { material: 'ceramic', pieces: 16 };

export const options = {
  shape: { label: 'Shape', on: ['body'], choices: ['amphora', 'urn', 'bottle'], default: 'amphora' },
  glaze: { label: 'Glaze', on: ['body', 'handles'], choices: ['orange', 'teal', 'navy', 'cream', 'crimson'], default: 'orange' },
  bands: { label: 'Painted bands', on: ['body'], choices: ['two', 'one', 'none'], default: 'two' },
  handles: { label: 'Handles', on: ['handles'], choices: ['two', 'none'], default: 'two' },
};

export default ({ lathe, sweep, part }, o) => {
  const wall = 0.013, floor = 0.03;
  // outer side profile [radius, y], foot to lip
  const profile = {
    amphora: [[0.085, 0], [0.105, 0.025], [0.165, 0.14], [0.195, 0.27], [0.18, 0.38], [0.115, 0.48], [0.072, 0.535], [0.07, 0.575], [0.085, 0.605], [0.098, 0.62]],
    urn: [[0.11, 0], [0.13, 0.03], [0.21, 0.16], [0.235, 0.29], [0.21, 0.4], [0.15, 0.47], [0.135, 0.5], [0.15, 0.53], [0.17, 0.55]],
    bottle: [[0.09, 0], [0.11, 0.02], [0.15, 0.12], [0.155, 0.26], [0.12, 0.36], [0.055, 0.44], [0.045, 0.56], [0.05, 0.63], [0.065, 0.66]],
  }[o.shape];
  const top = profile.at(-1)[1];
  const inner = profile.slice().reverse().map(([r, y]) => [Math.max(0.012, r - wall), Math.max(y, floor)]);
  const body = lathe([[0, 0], ...profile, ...inner, [0, floor]], { seg: 16 });

  // radius of the outside at a height, for placing the handles
  const rAt = (y) => { for (let i = 1; i < profile.length; i++) { const [r0, y0] = profile[i - 1], [r1, y1] = profile[i]; if (y <= y1) return r0 + ((r1 - r0) * (y - y0)) / (y1 - y0 || 1); } return profile.at(-1)[0]; };
  const yLow = top * 0.62, yHigh = top * 0.91, a = [rAt(yLow) - 0.012, yLow], c = [rAt(yHigh) - 0.008, yHigh], b = [Math.max(a[0], c[0]) + 0.085, (yLow + yHigh) / 2 + 0.03];
  const path = Array.from({ length: 11 }, (_, i) => { const t = i / 10, u = 1 - t; return [u * u * a[0] + 2 * u * t * b[0] + t * t * c[0], u * u * a[1] + 2 * u * t * b[1] + t * t * c[1], 0]; });
  const handles = sweep(path, { profile: 0.014, sides: 6 }).sym('x');

  const second = { orange: 'cream', teal: 'cream', navy: 'gold', cream: 'navy', crimson: 'gold' }[o.glaze];
  const paint = o.bands === 'none' ? null : [{ swatch: second, band: [0.5, 0.56] }, ...(o.bands === 'two' ? [{ swatch: second, band: [0.28, 0.31] }] : [])];
  const out = [part('body', body, { swatch: o.glaze, finish: 'satin', smooth: 50, ...(paint && { paint }) })];
  if (o.handles === 'two') out.push(part('handles', handles, { swatch: o.glaze, finish: 'satin', smooth: 60 }));
  return out;
};
