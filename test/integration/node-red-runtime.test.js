'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const root = path.resolve(__dirname, '../..');

test('ATL-RT-2: Node-RED 5 discovers the installed plugin and atlases deployed flows', async (t) => {
  const userDir = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-node-red-integration-'));
  const modulesDir = path.join(userDir, 'node_modules');
  await fs.mkdir(path.join(modulesDir, '@redkern'), { recursive: true });
  await fs.symlink(root, path.join(modulesDir, '@redkern', 'node-red-flow-atlas'));
  await fs.writeFile(path.join(userDir, 'flows.json'), JSON.stringify([
    { id: 'tab1', type: 'tab', label: 'API' },
    { id: 'n1', type: 'http request', z: 'tab1', url: 'https://user:secret@example.test/path?token=hidden' }
  ]));
  await fs.writeFile(path.join(userDir, 'settings.js'),
    `module.exports = { userDir: ${JSON.stringify(userDir)}, flowFile: 'flows.json', uiPort: 0, logging: { console: { level: 'off', metrics: false, audit: false } } };\n`);

  const child = spawn(path.join(root, 'node_modules', '.bin', 'node-red'), [
    '--userDir', userDir,
    '--settings', path.join(userDir, 'settings.js'),
    '--port', '0',
    '--no-telemetry'
  ], {
    cwd: userDir,
    env: {
      ...process.env,
      REDKERN_ATLAS_ENABLED: 'true',
      REDKERN_ATLAS_ROLE: 'master',
      REDKERN_ATLAS_INSTANCE: 'integration',
      REDKERN_ATLAS_DIR: 'atlas'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let logs = '';
  child.stdout.on('data', (chunk) => { logs += chunk.toString(); });
  child.stderr.on('data', (chunk) => { logs += chunk.toString(); });

  t.after(async () => {
    if (child.exitCode === null) {
      child.kill('SIGTERM');
      await Promise.race([
        new Promise((resolve) => child.once('exit', resolve)),
        new Promise((resolve) => setTimeout(resolve, 5000))
      ]);
    }
    await fs.rm(userDir, { recursive: true, force: true });
  });

  const atlasFile = path.join(userDir, 'atlas', 'atlas.json');
  let atlas;
  for (let attempt = 0; attempt < 300; attempt += 1) {
    if (child.exitCode !== null) assert.fail(`Node-RED exited ${child.exitCode}: ${logs}`);
    try {
      atlas = JSON.parse(await fs.readFile(atlasFile, 'utf8'));
      break;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  assert.ok(atlas, `Node-RED did not generate atlas: ${logs}`);
  assert.equal(atlas.instance, 'integration');
  assert.ok(atlas.resources.some((resource) => resource.name === 'https://example.test'));
  assert.doesNotMatch(JSON.stringify(atlas), /secret|hidden/);
});
