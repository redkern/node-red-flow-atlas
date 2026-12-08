'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { writeAtlas } = require('../../lib/output.js');
const { analyze } = require('../../lib/analyze.js');

test('ATL-OUT-3: identical atlas output is not rewritten', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-output-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const atlas = analyze([{ id: 'tab1', type: 'tab', label: 'API' }], { instance: 'api' });
  assert.deepEqual(await writeAtlas(dir, atlas), { jsonChanged: true, mdChanged: true });
  const file = path.join(dir, 'atlas.json');
  const before = await fs.stat(file);
  assert.deepEqual(await writeAtlas(dir, atlas), { jsonChanged: false, mdChanged: false });
  const after = await fs.stat(file);
  assert.equal(after.ino, before.ino);
});
