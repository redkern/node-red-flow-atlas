'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const cli = path.resolve(__dirname, '../../bin/redkern-atlas.js');

test('ATL-CLI-1, ATL-CLI-2: installed CLI builds deterministic files and detects drift', async (t) => {
  const project = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-cli-'));
  t.after(() => fs.rm(project, { recursive: true, force: true }));
  await fs.writeFile(path.join(project, 'flows.json'), JSON.stringify([
    { id: 'tab1', type: 'tab', label: 'API' },
    { id: 'n1', type: 'http in', z: 'tab1', url: '/health', method: 'get' }
  ]));

  const build = spawnSync(process.execPath, [cli, 'build', project], { encoding: 'utf8' });
  assert.equal(build.status, 0, build.stderr);
  const output = await fs.readFile(path.join(project, 'atlas', 'atlas.json'), 'utf8');
  const check = spawnSync(process.execPath, [cli, 'check', project], { encoding: 'utf8' });
  assert.equal(check.status, 0, check.stderr);

  await fs.writeFile(path.join(project, 'flows.json'), JSON.stringify([{ id: 'tab1', type: 'tab', label: 'Changed' }]));
  const mismatch = spawnSync(process.execPath, [cli, 'check', project], { encoding: 'utf8' });
  assert.equal(mismatch.status, 1);
  assert.match(mismatch.stderr, /MISMATCH/);
  assert.ok(output.endsWith('\n'));
});

test('ATL-CFG-3: CLI refuses output paths inside the splitter tree', async (t) => {
  const project = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-cli-path-'));
  t.after(() => fs.rm(project, { recursive: true, force: true }));
  await fs.writeFile(path.join(project, 'flows.json'), '[]');
  await fs.writeFile(path.join(project, '.config.redkern-splitter.json'), JSON.stringify({ destinationFolder: 'generated' }));
  const result = spawnSync(process.execPath, [cli, 'build', project], {
    encoding: 'utf8',
    env: { ...process.env, REDKERN_ATLAS_DIR: 'generated/atlas' }
  });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /ATLAS_DIR_CONFLICT/);
});
