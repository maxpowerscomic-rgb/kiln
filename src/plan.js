/** A dry run: the real simplifier, levels, locks and break pieces, with no textures, files or renders. The counts are the build's own. */
export async function budgetPlan(file) {
  const { buildAsset } = await import('./build.js'), { check } = await import('./check.js'), { checkContact } = await import('./gates.js');
  const b = await buildAsset(file, { timeline: false, textures: false }), full = b.parts.reduce((s, p) => s + p.tris, 0), budget = b.meta.budget || full;
  const levels = [{ level: 0, share: 1, tris: full, dropped: [] }, ...b.lods].map(({ level, share, tris, dropped }) => { const target = Math.round(budget * share); return { level, target, tris, shortfall: Math.max(0, tris - target), dropped }; });
  return { before: b.simplified?.before ?? full, full, levels, errors: check(b).errors, adrift: checkContact(b).filter((d) => d.code === 'floating_part' || d.code === 'parts_not_touching').map((d) => d.part), pieces: b.breakable ? b.breakable.pieces.length : null, breakError: b.breakError || null };
}
export const planText = (p) => [`dry run (nothing written): ${p.before !== p.full ? `${p.before} triangles, simplified to ` : ''}${p.full} triangles`,
  ...p.levels.map((l) => `  level ${l.level}: ${l.tris} of ${l.target}${l.shortfall ? `, OVER BY ${l.shortfall}` : ', fits'}${l.dropped.length ? `; drops ${l.dropped.length} part${l.dropped.length > 1 ? 's' : ''} (${l.dropped.slice(0, 6).join(', ')}${l.dropped.length > 6 ? ', ...' : ''})` : ''}`),
  ...(p.adrift.length ? [`  adrift: ${p.adrift.join(', ')}`] : []), ...(p.pieces !== null ? [`  break pieces: ${p.pieces}`] : []), ...(p.breakError ? [`  ${p.breakError}`] : []), ...p.errors.map((e) => `  the build would FAIL: ${e}`)].join('\n');
