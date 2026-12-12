/**
 * A build writes its model files into a staging folder first. Only a build with no errors replaces what is in out/;
 * a failed one goes to out/failed/, so the last good export is never overwritten.
 */
import fs from 'node:fs';
import path from 'node:path';

export function staging(out, name) {
  fs.mkdirSync(out, { recursive: true });
  const dir = fs.mkdtempSync(path.join(out, `.staging-${name}-`)), discard = () => fs.rmSync(dir, { recursive: true, force: true });
  /** ok: move into out/ (dropping `stale` names there); else into out/failed/. Returns the folder the files are in. */
  const settle = (ok, stale = () => false) => {
    const to = ok ? out : path.join(out, 'failed'); fs.mkdirSync(to, { recursive: true });
    const made = fs.readdirSync(dir);
    for (const f of fs.readdirSync(to)) if (stale(f) && !made.includes(f)) fs.rmSync(path.join(to, f), { force: true });
    for (const f of made) fs.renameSync(path.join(dir, f), path.join(to, f));
    if (ok) for (const f of made) fs.rmSync(path.join(out, 'failed', f), { force: true });
    discard(); return to;
  };
  process.once('exit', discard);       // a crash mid-build leaves no half-written files behind
  return { dir, settle, discard };
}

/** The report of the newest attempt, good or failed: what a job that just ran a build must read. null when there is none. */
export function lastReport(out, name) {
  const seen = [path.join(out, name + '.report.json'), path.join(out, 'failed', name + '.report.json')].filter((f) => fs.existsSync(f)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  return seen.length ? JSON.parse(fs.readFileSync(seen[0], 'utf8')) : null;
}
