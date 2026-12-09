// Desert sand: long wind ripples that fork and fade, lit crests, rose-violet troughs.
// Warm coral-gold like the look sheet. No grain you could see from a car: the shapes are the detail.
export const meta = { name: 'sand', about: 'Wind-rippled dune sand', tile: 6, sizes: [1024, 512], variants: 3, seed: 21, bump: 1.4, roughness: 0.9, rotate: false,
export const palette = { crest: '#fed89c', light: '#f9bf7a', base: '#f2a262', trough: '#e08a68', shadow: '#c97886' };
export default ({ noise, ripples, ramp }) => {
  const rip = ripples({ count: 16, dir: [1, 0], asym: 0.8, warp: 0.2, breakup: 0.3 }).cache();
  const drift = noise({ scale: 2, octaves: 2 }).norm().cache();             // broad paler and deeper patches
  const tone = rip.mul(0.62).add(drift.mul(0.38)).steps(4, 0.75);
  return {
    layers: [
      { name: 'sand', color: ramp(tone, ['trough', 'base', 'light', 'crest']), height: rip.sub(0.5).mul(0.03), rough: 0.9 },
      { name: 'crest glints', mask: rip.threshold(0.86, 0.97).mul(drift.threshold(0.3, 0.6)), color: 'crest', rough: 0.62, opacity: 0.8 },
    ],
    shade: { cavity: 'shadow', crest: 'crest', amount: 0.3, radius: 0.008 },
  };
};
