/** A budget plan before anything is simplified: the fewest triangles each level can reach, and a rough break-piece count. */
export async function budgetPlan(file) {
  const { buildAsset } = await import('./build.js'), { lodShares, simplifyPart } = await import('./lod.js'), { MeshoptSimplifier } = await import('meshoptimizer');
  await MeshoptSimplifier.ready;
  const b = await buildAsset(file, { timeline: false, breakable: false, draft: true });
  const size = b.bounds.max.clone().sub(b.bounds.min), big = Math.max(size.x, size.y, size.z) || 1;
  const full = b.parts.reduce((s, p) => s + p.tris, 0);
  // the floor: every part simplified as hard as the exporter ever would, none dropped
  const floor = b.parts.reduce((s, p) => { if (p.card || !p.geometry?.index) return s + p.tris; const g = simplifyPart(p.geometry, 0.001, big * 0.024, true, true); return s + g.index.count / 3; }, 0);
  const levels = [{ level: 0, share: 1, target: b.meta.budget || full }, ...lodShares(b.meta).map((share, i) => ({ level: i + 1, share, target: Math.round((b.meta.budget || full) * share) }))]
    .map((l) => ({ ...l, shortfall: Math.max(0, (l.level ? floor : full) - l.target) }));
  const mod = await import((await import('node:url')).pathToFileURL(file).href + '?plan=' + Date.now()), br = mod.breakable;
  return { full, floor, levels, pieces: br ? { asked: br.pieces || 12, atLeast: b.parts.length * 2 } : null };
}
export const planText = (p) => [`${p.full} triangles now; about ${p.floor} is the least simplification can reach with every part kept (small parts may also be dropped at lower levels)`,
  ...p.levels.map((l) => `  level ${l.level}: target ${l.target}${l.shortfall ? `, SHORT BY ${l.shortfall} triangles` : ', reachable'}`),
  ...(p.pieces ? [`  break pieces: ${p.pieces.asked} asked, expect ${p.pieces.atLeast} or more (each part is cut at least twice)`] : [])].join('\n');
