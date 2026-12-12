// F-626: the reference choice at review. Balanced with every picture on is today's text; the others change what the builder and reviewer read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { refText, setRefChoice } from '../server/agent.js';
import { DIR } from '../server/library.js';

test('refText follows the choice made at review', () => {
  const id = '_test_refchoice', dir = path.join(DIR.refs, id); fs.mkdirSync(dir, { recursive: true });
  for (const f of ['a.png', 'b.png', 'b_marked.png']) fs.writeFileSync(path.join(dir, f), 'x');
  const marks = [{ file: 'b_marked', n: 1, label: 'nose' }];
  try {
    const before = refText(id, marks);
    assert.match(before, /a\.png/); assert.match(before, /b_marked mark 1: nose/);
    setRefChoice(id, { refMode: 'balanced', refsOff: [] }); assert.equal(refText(id, marks), before, 'Balanced, all on: byte-identical');
    setRefChoice(id, { refMode: 'balanced', refsOff: ['b_marked.png', 'nope.png'] });
    const off = refText(id, marks); assert.doesNotMatch(off, /b_marked/); assert.match(off, /a\.png/);
    setRefChoice(id, { refMode: 'stick' }); assert.match(refText(id, marks), /pictures are the target/);
    setRefChoice(id, { refMode: 'own' }); const own = refText(id, marks);
    assert.doesNotMatch(own, /\.png/); assert.match(own, /must not lower the score/);
    setRefChoice(id, {}); assert.equal(refText(id, marks), before);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
