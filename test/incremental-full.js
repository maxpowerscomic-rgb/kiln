// The full equality sweep: every golden asset built cold and through a cold and a warm incremental cache, outputs compared. About a minute, so it is
// not part of `npm test` (the file name does not end in .test.js). Run it with:  npm run test:incremental-full
import { test, after } from 'node:test';
import path from 'node:path';
import { createCache } from '../src/cache.js';
import { tempDir, ROOT } from './helpers.js';
import { compareToCold } from './incremental-lib.js';

const tmp = tempDir('kiln-incr-full-');
after(tmp.done);
const cache = createCache({ dir: path.join(tmp.dir, 'cache'), capBytes: 16 * 1024 * 1024, stamp: 'full' });

for (const id of ['barrel', 'goblin', 'wedge', 'rr_rock_spire', 'tb_buddy', 'dk_wall_door', 'vase', 'mo_alarm']) {
  test(`incremental equals cold: ${id}`, async () => { await compareToCold(id, path.join(ROOT, 'assets', id + '.kiln.js'), cache, tmp.dir, id); });
}
