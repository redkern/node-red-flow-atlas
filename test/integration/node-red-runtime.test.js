'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const net = require('node:net');
const { chromium, expect } = require('playwright/test');

const root = path.resolve(__dirname, '../..');

async function startNodeRed(t, { role = 'master', auth = true } = {}) {
  const userDir = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-node-red-integration-'));
  const modulesDir = path.join(userDir, 'node_modules');
  await fs.mkdir(path.join(modulesDir, '@redkern'), { recursive: true });
  await fs.symlink(root, path.join(modulesDir, '@redkern', 'node-red-flow-atlas'));
  await fs.writeFile(path.join(userDir, 'flows.json'), JSON.stringify([
    { id: 'tab1', type: 'tab', label: 'API' },
    { id: 'n1', type: 'http request', z: 'tab1', url: 'https://user:secret@example.test/path?token=hidden', x: 200, y: 100, wires: [[]] },
    { id: 'tab2', type: 'tab', label: 'Consumer' },
    { id: 'writer', type: 'function', z: 'tab1', func: "global.set('shared', 1); return msg;", x: 200, y: 200, wires: [[]] },
    { id: 'reader', type: 'function', z: 'tab2', func: "global.get('shared'); return msg;", x: 200, y: 100, wires: [[]] }
  ]));
  const port = await new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close((error) => error ? reject(error) : resolve(address.port));
    });
  });
  const adminAuth = auth
    ? `adminAuth: { type: 'credentials', users: [], tokens: token => Promise.resolve(token === 'atlas-test-token' ? { username: 'test', permissions: '*' } : null) },`
    : '';
  await fs.writeFile(path.join(userDir, 'settings.js'),
    `module.exports = { userDir: ${JSON.stringify(userDir)}, flowFile: 'flows.json', uiHost: '127.0.0.1', uiPort: ${port},
      ${adminAuth}
      editorTheme: { tours: false, palette: { catalogues: [] }, projects: { enabled: false } },
      logging: { console: { level: 'off', metrics: false, audit: false } } };\n`);

  const child = spawn(path.join(root, 'node_modules', '.bin', 'node-red'), [
    '--userDir', userDir,
    '--settings', path.join(userDir, 'settings.js'),
    '--port', String(port),
    '--no-telemetry'
  ], {
    cwd: userDir,
    env: {
      ...process.env,
      REDKERN_ATLAS_ENABLED: 'true',
      REDKERN_ATLAS_ROLE: role,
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
  return { userDir, port, child, getLogs: () => logs };
}

test('ATL-RT-2: Node-RED discovers the installed plugin and atlases deployed flows', async (t) => {
  const { userDir, port, child, getLogs } = await startNodeRed(t);
  const atlasFile = path.join(userDir, 'atlas', 'atlas.json');
  let atlas;
  for (let attempt = 0; attempt < 300; attempt += 1) {
    if (child.exitCode !== null) assert.fail(`Node-RED exited ${child.exitCode}: ${getLogs()}`);
    try {
      atlas = JSON.parse(await fs.readFile(atlasFile, 'utf8'));
      break;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  assert.ok(atlas, `Node-RED did not generate atlas: ${getLogs()}`);
  assert.equal(atlas.instance, 'integration');
  assert.ok(atlas.resources.some((resource) => resource.name === 'https://example.test'));
  assert.doesNotMatch(JSON.stringify(atlas), /secret|hidden/);
  const headers = { authorization: 'Bearer atlas-test-token' };
  const editorPlugins = await fetch(`http://127.0.0.1:${port}/plugins`, { headers });
  assert.equal(editorPlugins.status, 200);
  assert.match(await editorPlugins.text(), /redkern-flow-atlas/);
  const messages = await fetch(`http://127.0.0.1:${port}/plugins/messages?lng=en-US`, { headers });
  assert.equal(messages.status, 200);
  assert.match(await messages.text(), /Atlas/);
  const status = await fetch(`http://127.0.0.1:${port}/redkern/atlas/status`);
  assert.equal(status.status, 401);
  const authorized = await fetch(`http://127.0.0.1:${port}/redkern/atlas/status`, { headers });
  assert.equal(authorized.status, 200);
  const body = await authorized.json();
  assert.equal(body.state, 'complete');
  assert.ok(body.atlas.resources.some((resource) => resource.name === 'https://example.test'));
  assert.doesNotMatch(JSON.stringify(body), /secret|hidden/);

  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ extraHTTPHeaders: headers });
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => typeof RED !== 'undefined' && RED.sidebar && RED.nodes.node('n1'));
  await page.evaluate(() => RED.sidebar.show('redkern-flow-atlas'));
  const panel = page.locator('#redkern-atlas-panel');
  await expect(panel).toBeVisible();
  await expect(panel.locator('p[role="status"]').first()).toHaveText('Complete');
  await expect(panel.locator('.atlas-title')).toHaveText('integration · deployed state');
  await expect(panel.locator('.atlas-summary')).toContainText('2 tabs');
  await expect(panel.locator('.atlas-summary')).toContainText('coverage');
  const search = panel.getByRole('searchbox');
  await search.fill('context-global');
  await expect(panel.getByRole('heading', { name: 'context-global', exact: true })).toBeVisible();
  await expect(panel.getByRole('heading', { name: 'reads', exact: true })).toBeVisible();
  await expect(panel.getByRole('heading', { name: 'writes', exact: true })).toBeVisible();
  await expect(panel.locator('.atlas-resource').filter({ hasText: 'shared' }).locator('.atlas-source').first()).toHaveText('builtin');
  await page.evaluate(() => RED.workspaces.show('tab1'));
  await panel.getByRole('checkbox').check();
  await expect(panel.getByText('Shared with tabs: Consumer', { exact: true })).toBeVisible();
  await page.evaluate(() => { RED.nodes.dirty(true); RED.events.emit('nodes:change'); });
  await expect(panel.getByText('The map reflects deployed flows, not unsaved changes.', { exact: true })).toBeVisible();
  await panel.getByRole('button', { name: /reads.*reader/ }).click();
  await page.waitForFunction(() => RED.workspaces.active() === 'tab2');
  await search.fill('no-such-resource');
  await expect(panel.getByText('No matching resources.', { exact: true })).toBeVisible();
});

for (const auth of [true, false]) {
  test(`ATL-UI-3: real worker ${auth ? 'returns 409 with authentication' : 'refuses access without adminAuth'}`, async (t) => {
    const { port, child, getLogs } = await startNodeRed(t, { role: 'worker', auth });
    let response;
    for (let attempt = 0; attempt < 300; attempt += 1) {
      if (child.exitCode !== null) assert.fail(`Node-RED exited ${child.exitCode}: ${getLogs()}`);
      try {
        response = await fetch(`http://127.0.0.1:${port}/redkern/atlas/status`, {
          headers: auth ? { authorization: 'Bearer atlas-test-token' } : {}
        });
        if (response.status !== 404) break;
      } catch (error) {
        if (error.cause?.code !== 'ECONNREFUSED') throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.ok(response, `Node-RED did not start: ${getLogs()}`);
    assert.equal(response.status, auth ? 409 : 503);
    assert.equal((await response.json()).code, auth ? 'ATLAS_NOT_MASTER' : 'ADMIN_AUTH_REQUIRED');
  });
}
