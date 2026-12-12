// The wizard staff with a faceted ember gem, a bevelled iron claw, a carved wood shaft and a glowing tip.
import staff from './staff.kiln.js';
import { DETAILS } from '../src/details.js';
import { swatchColor } from '../src/palette.js';
export const meta = { name: 'staff_ember', ref: '../../duelcast/public/assets/prop_staff.glb', budget: 800, origin: 'grip' };

// ---- Shaft woodgrain: broad, high-contrast, wavy streaks of varied length, with two knots. ----
// Registered under its own name so the stock 'woodgrain' used by other assets is untouched.
// u wraps once around the shaft (0.75 = front, +Z), v runs top (0) to bottom (1) over its 1.27 m.
const fract = (x) => x - Math.floor(x);
const hash = (x, y) => fract(Math.sin(x * 127.1 + y * 311.7) * 43758.5453);
function pn(x, y, px) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const h = (a, b) => hash(((a % px) + px) % px, b);
  return (h(ix, iy) * (1 - sx) + h(ix + 1, iy) * sx) * (1 - sy) + (h(ix, iy + 1) * (1 - sx) + h(ix + 1, iy + 1) * sx) * sy;
}
const S = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const lum = (c) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
const CIRC = 0.29, LEN = 1.27;
const KNOTS = [[0.66, 0.21, 0.013, 0.034], [0.18, 0.78, 0.015, 0.04], [0.86, 0.70, 0.009, 0.024]];   // u, v, half-width, half-height (m)
DETAILS.woodgrain_ember = (u, v) => {
  let phase = u * 5 + 0.75 * pn(u * 3, v * 6, 3) + 0.3 * pn(u * 7 + 2, v * 15, 7);   // gentle waviness
  let eye = 0;
  for (const [u0, v0, rx, ry] of KNOTS) {
    let du = u - u0; du -= Math.round(du);
    const dx = (du * CIRC) / rx, dy = ((v - v0) * LEN) / ry, g = Math.exp(-(dx * dx + dy * dy) * 0.35);
    phase -= 0.55 * dx * g / 2.2;                                                       // streaks swirl round the knot
    const r = Math.hypot(dx, dy);
    eye = Math.max(eye, 1 - S(0.55, 0.95, r) + 0.45 * (S(1.1, 1.35, r) - S(1.45, 1.8, r)));   // dark eye + dark ring
  }
  const band = 0.5 + 0.5 * Math.sin(2 * Math.PI * phase);
  let dark = 1 - S(0.12, 0.6, band);                                                     // wide dark streak
  const fade = S(0.3, 0.62, pn(Math.floor(phase) * 1.7 + u * 2, v * 7, 4));             // streaks start and stop
  dark *= 0.35 + 0.65 * fade;
  const fine = 1 - S(0.0, 0.08, Math.abs(Math.sin(2 * Math.PI * (phase * 2 + 0.25))));    // thin fibre lines in the light wood
  let m = 1.16 - 0.48 * dark - 0.1 * fine * (1 - dark) + 0.07 * (pn(u * 64, v * 5, 64) - 0.5);
  m *= 1 - 0.42 * eye;
  // Flatten the swatch's top-to-bottom ramp to a gentle one so grain strength is even along the shaft.
  return m * lum(swatchColor('wood_red', 0.22 + 0.22 * v)) / lum(swatchColor('wood_red', v));
};

export default (k) => {
  const { lathe, sweep, arc, part } = k;
  const base = Object.fromEntries(staff(k).map((p) => [p.name, p]));
  const iron = { metallic: 0.85, roughness: 0.3 };

  // Shaft: tapers toward the bottom, with a carved bead ring under the collar and above the cap.
  const shaft = lathe([
    [0.038, -0.70], [0.040, -0.615], [0.050, -0.600], [0.041, -0.585],
    [0.046, -0.17], [0.046, 0.405], [0.052, 0.422], [0.046, 0.439], [0.046, 0.57],
  ], { seg: 10 });

  // Gem: a 12-sided cut stone: flat table, two crown facets each side and a girdle band.
  const R = 0.265, cy = 0.986;
  const face = [[0.10, 0.152], [0.19, 0.124], [R, 0.062]];
  const gemProfile = [[0, -0.152], ...face.map(([r, z]) => [r, -z]), ...face.slice().reverse().map(([r, z]) => [r, z]), [0, 0.152]];
  const gem = lathe(gemProfile, { seg: 12 }).rot(90, 0, 0).rot(0, 0, 15).at(0, cy, 0);

  // Claw: as before, with its outward bevels painted bright steel so the edge reads against the gem.
  const clawC = [0.045, cy - 0.03];
  const claw = sweep(arc(clawC[0], clawC[1], R + 0.005, 58, -146, 14), {
    profile: [[0.05, 0], [0.03, 0.05], [-0.04, 0.05], [-0.04, -0.05], [0.03, -0.05]],
    scale: (t) => { const s = Math.pow(Math.sin(Math.PI * Math.min(1, t * 1.15)), 0.5); return [0.4 + 0.6 * s, 0.15 + 0.85 * s]; },
  });
  const bevel = (f) => { const rx = f.x - clawC[0], ry = f.y - clawC[1], l = Math.hypot(rx, ry) || 1; return (f.nx * rx + f.ny * ry) / l > 0.35; };

  // Tip: an eight-sided faceted point that glows orange.
  const tip = lathe([[0.072, -0.80], [0.056, -0.855], [0, -0.93]], { seg: 8 });

  return [
    part('shaft', shaft, { swatch: 'wood_red', smooth: 40, grad: [0, 1], detail: 'woodgrain_ember', detailSize: 0.3 }),
    base.grip,
    { ...base.collar, finish: iron, grad: [0.0, 0.4] },
    part('gem', gem, { swatch: 'gem_ruby', smooth: 12, under: 0, grad: [0.66, 1], gradAxis: [-0.4, 1, 0], finish: { metallic: 0, roughness: 0.04, clearcoat: 1, clearcoatRoughness: 0.01, ior: 2.2, emissive: 0.35 },
      paint: [{ swatch: 'red', where: (f) => Math.abs(f.nz) > 0.97 },                                          // the table: a hot ember core
              { swatch: 'pink', where: (f) => -0.45 * f.nx + 0.75 * f.ny + 0.48 * Math.abs(f.nz) > 0.86 }] }),   // upper-left glint facets
    part('claw', claw, { swatch: 'iron', smooth: 30, grad: [0.0, 0.35], finish: iron, paint: [{ swatch: 'steel', where: bevel }] }),
    { ...base.cap, finish: iron, grad: [0.0, 0.4] },
    part('tip', tip, { swatch: 'orange', smooth: 15, grad: [0, 0.9], finish: { metallic: 0, roughness: 0.5, emissive: 1.9 } }),
    k.fx('smolder', { at: [0, 1.20, 0], size: 0.32 }),
    k.fx('sparkle', { at: [0, 0.986, 0], size: 0.34, count: 14 }),
  ];
};
