/**
 * Material finishes. A part picks one by name: part('gem', shape, { finish: 'pearl' }).
 * Every finish still samples the shared palette atlas for colour; the finish only
 * changes how the surface reacts to light. All of these are standard glTF material
 * properties, so they survive in the exported GLB.
 *
 * Reflective finishes need an environment map in the scene to have something to
 * reflect (the Kiln viewer and contact sheets provide one; in a game set scene.environment).
 *
 * A finish can also be given inline as an object with any of the keys below.
 */
export const FINISHES = {
  standard: { metallic: 0, roughness: 0.6 },
  matte:    { metallic: 0, roughness: 0.95 },
  satin:    { metallic: 0, roughness: 0.35 },
  glossy:   { metallic: 0, roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.05 },
  metal:    { metallic: 1, roughness: 0.45 },
  polished: { metallic: 1, roughness: 0.18 },
  chrome:   { metallic: 1, roughness: 0.03 },                                   // mirror-like
  pearl:    { metallic: 0, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.08, iridescence: 1, iridescenceIOR: 1.6, iridescenceThickness: [180, 520] },
  gem:      { metallic: 0, roughness: 0.06, clearcoat: 1, clearcoatRoughness: 0.02, ior: 2.0, emissive: 0.15 },
  glass:    { metallic: 0, roughness: 0.04, transmission: 0.92, ior: 1.5, thickness: 0.05 },
  glow:     { metallic: 0, roughness: 0.6, emissive: 1.6 },                     // emits its own swatch colour
  ember:    { metallic: 0, roughness: 0.8, emissive: 3.0 },                     // hot, for coals and lava
};

export function resolveFinish(f) {
  if (!f) return { key: 'standard', ...FINISHES.standard };
  if (typeof f === 'string') {
    if (!FINISHES[f]) throw new Error(`Unknown finish "${f}". Known: ${Object.keys(FINISHES).join(', ')}`);
    return { key: f, ...FINISHES[f] };
  }
  const merged = { ...FINISHES.standard, ...f };
  return { key: 'custom_' + JSON.stringify(f).replace(/[^a-z0-9]+/gi, '_').slice(0, 40), ...merged };
}
