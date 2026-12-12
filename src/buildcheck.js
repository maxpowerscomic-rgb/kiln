/**
 * Does an asset build? Builds it in memory the way `kiln build` does up to the export (buildAsset, check.js, the
 * contract, the measured checks and gates) and returns its errors. Nothing is written: no GLB, no out/ files.
 * Used by scripts/build-all.js (npm run test:assets) and by the snapshot guard (src/versions.js snapshotChecked).
 */
import path from 'node:path';

/** { name, ok, errors, tris, ms } for one asset file. Never throws: a crash is an error of that asset. */
export async function buildErrors(file) {
  const name = path.basename(file).replace(/\.kiln\.js$/, ''), t0 = performance.now();
  try {
    const { buildAsset } = await import('./build.js'), { check } = await import('./check.js'), { makeContract } = await import('./contract.js'), { gateReport } = await import('./gates.js');
    const built = await buildAsset(file, { timeline: false });
    const report = check(built), contract = makeContract(built, report, { file });
    let required = null; try { required = (await import('../server/first-drafts.js')).requiredFor(built.meta.name); } catch { /* no library */ }
    gateReport(built, report, { contract, required });
    return { name, ok: !report.errors.length, errors: report.errors, tris: report.tris, ms: Math.round(performance.now() - t0) };
  } catch (e) {
    return { name, ok: false, errors: [`the build threw: ${String(e?.message || e).split('\n')[0].slice(0, 300)}`], tris: null, ms: Math.round(performance.now() - t0) };
  }
}
