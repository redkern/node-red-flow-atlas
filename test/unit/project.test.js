'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { resolveAtlasDir } = require('../../lib/project.js');

test('ATL-CFG-3: atlas output cannot overlap splitter or escape project', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-project-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await assert.rejects(resolveAtlasDir(root, 'src', 'src'), { code: 'ATLAS_DIR_CONFLICT' });
  await assert.rejects(resolveAtlasDir(root, '.', 'src'), { code: 'ATLAS_DIR_CONFLICT' });
  await assert.rejects(resolveAtlasDir(root, '../outside', 'src'), { code: 'ATLAS_DIR_CONFLICT' });
  assert.equal(await resolveAtlasDir(root, 'atlas', 'src'), path.join(await fs.realpath(root), 'atlas'));
});

test('ATL-CFG-3: symlink aliases cannot overlap the splitter output', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-splitter-alias-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, 'src'));
  await fs.symlink(path.join(root, 'src'), path.join(root, 'alias'));
  await assert.rejects(resolveAtlasDir(root, 'alias/atlas', 'src'), { code: 'ATLAS_DIR_CONFLICT' });
  await assert.rejects(resolveAtlasDir(root, 'src/atlas', 'alias'), { code: 'ATLAS_DIR_CONFLICT' });
});

test('ATL-CFG-3: symlinked atlas output cannot escape project', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-project-'));
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-outside-'));
  t.after(async () => {
    await fs.rm(root, { recursive: true, force: true });
    await fs.rm(outside, { recursive: true, force: true });
  });
  await fs.symlink(outside, path.join(root, 'linked'));
  await assert.rejects(resolveAtlasDir(root, 'linked/output', 'src'), { code: 'ATLAS_DIR_CONFLICT' });
});
