'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { runAtlasPass } = require('../../lib/worker.js');
const { analyze } = require('../../lib/analyze.js');
const { toMarkdown } = require('../../lib/output.js');

test('ATL-CLI-1, ATL-RT-3: worker output matches the shared analyzer and both persisted files', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-worker-pass-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const flows = [{ id: 'tab', type: 'tab' },
    { id: 'n', type: 'function', z: 'tab', func: "flow.get('orders'); return msg;" }];
  const atlas = await runAtlasPass({ flows, instance: 'test', projectDir: dir, atlasDir: path.join(dir, 'atlas'), projectJs: false });
  assert.deepEqual(atlas, analyze(flows, { instance: 'test' }));
  assert.equal(await fs.readFile(path.join(dir, 'atlas', 'atlas.json'), 'utf8'), `${JSON.stringify(atlas, null, 2)}\n`);
  assert.equal(await fs.readFile(path.join(dir, 'atlas', 'ATLAS.md'), 'utf8'), toMarkdown(atlas));
});

test('ATL-RT-3, ATL-RT-4: a stalled project describer is terminated without blocking the parent', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-worker-timeout-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const atlasDir = path.join(dir, 'atlas');
  await fs.mkdir(path.join(atlasDir, 'describers'), { recursive: true });
  const marker = path.join(dir, 'entered');
  await fs.writeFile(path.join(atlasDir, 'describers', 'stalled.js'),
    `module.exports = { version: 1, types: ['stalled'], describe() { require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'entered'); while (true) {} } };`);
  let parentResponsive = false;
  const timer = setTimeout(() => { parentResponsive = true; }, 100);
  t.after(() => clearTimeout(timer));
  await assert.rejects(runAtlasPass({ flows: [{ id: 'n', type: 'stalled' }], projectDir: dir, atlasDir, projectJs: true },
    { timeoutMs: 3000 }), { code: 'ATLAS_TIMEOUT' });
  assert.equal(parentResponsive, true);
  assert.equal(await fs.readFile(marker, 'utf8'), 'entered');
  await assert.rejects(fs.stat(path.join(atlasDir, 'atlas.json')), { code: 'ENOENT' });
});

test('ATL-RK-1: worker resolves a registered module outside project and user node_modules', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-worker-registry-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const projectDir = path.join(dir, 'project');
  const modulesDir = path.join(dir, 'global', 'node_modules');
  const packageDir = path.join(modulesDir, 'registered-palette');
  await fs.mkdir(packageDir, { recursive: true });
  await fs.mkdir(projectDir);
  await fs.writeFile(path.join(packageDir, 'package.json'), JSON.stringify({
    name: 'registered-palette', redkern: { atlas: './atlas.js' }
  }));
  await fs.writeFile(path.join(packageDir, 'atlas.js'),
    "module.exports = { version: 1, types: ['registered-node'], describe(n) { return [{ kind: 'kafka-topic', name: n.topic, edge: 'produces' }]; } };");
  const atlas = await runAtlasPass({ flows: [{ id: 'n', type: 'registered-node', topic: 'orders' }],
    projectDir, atlasDir: path.join(projectDir, 'atlas'), projectJs: false,
    registeredModules: ['registered-palette'], modulePaths: [modulesDir] });
  assert.equal(atlas.edges[0].source, 'palette');
  assert.equal(atlas.resources[0].name, 'orders');
});
