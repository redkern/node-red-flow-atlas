'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { spawnSync } = require('node:child_process');
const { start } = require('../../lib/runtime.js');

function withEnv(values, callback) {
  const previous = new Map(Object.keys(values).map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  return Promise.resolve().then(callback).finally(() => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

function makeRed(userDir, customSettings = {}) {
  const errors = [];
  const warnings = [];
  return {
    errors,
    warnings,
    events: new EventEmitter(),
    settings: { userDir, flowFile: 'flows.json', ...customSettings },
    plugins: { registerPlugin() {} },
    log: { info() {}, warn(message) { warnings.push(message); }, error(message) { errors.push(message); } }
  };
}

async function waitFor(file) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try { return await fs.readFile(file, 'utf8'); } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
  throw new Error(`timed out waiting for ${file}`);
}

test('ATL-RT-1: master writes deterministic atlas after flows:started', async (t) => withEnv({
  REDKERN_ATLAS_ENABLED: 'true',
  REDKERN_ATLAS_ROLE: 'master',
  REDKERN_ATLAS_INSTANCE: 'test-instance',
  REDKERN_ATLAS_DIR: 'atlas'
}, async () => {
  const userDir = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-runtime-'));
  t.after(() => fs.rm(userDir, { recursive: true, force: true }));
  const RED = makeRed(userDir);
  start(RED);
  RED.events.emit('flows:started', { config: { flows: [
    { id: 'tab1', type: 'tab', label: 'API' },
    { id: 'n1', type: 'http in', z: 'tab1', url: '/health', method: 'get' }
  ] } });
  const json = await waitFor(path.join(userDir, 'atlas', 'atlas.json'));
  assert.equal(JSON.parse(json).instance, 'test-instance');
  assert.ok(JSON.parse(json).resources.some((resource) => resource.name === 'get /health'));
  assert.equal(RED.errors.length, 0);
}));

test('ATL-CFG-1: worker ignores deployments and performs no analysis', async (t) => withEnv({
  REDKERN_ATLAS_ENABLED: 'true',
  REDKERN_ATLAS_ROLE: 'worker',
  REDKERN_ATLAS_INSTANCE: undefined,
  REDKERN_ATLAS_DIR: 'atlas'
}, async () => {
  const userDir = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-worker-'));
  t.after(() => fs.rm(userDir, { recursive: true, force: true }));
  const RED = makeRed(userDir);
  start(RED);
  RED.events.emit('flows:started', { config: { flows: [{ id: 'tab1', type: 'tab' }] } });
  await new Promise((resolve) => setTimeout(resolve, 40));
  await assert.rejects(fs.stat(path.join(userDir, 'atlas')), { code: 'ENOENT' });
  assert.equal(RED.errors.length, 0);
}));

test('ATL-CFG-2: invalid master instance is reported and writes nothing', async (t) => withEnv({
  REDKERN_ATLAS_ENABLED: 'true',
  REDKERN_ATLAS_ROLE: 'master',
  REDKERN_ATLAS_INSTANCE: 'INVALID NAME',
  REDKERN_ATLAS_DIR: 'atlas'
}, async () => {
  const userDir = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-invalid-'));
  t.after(() => fs.rm(userDir, { recursive: true, force: true }));
  const RED = makeRed(userDir);
  start(RED);
  RED.events.emit('flows:started', { config: { flows: [{ id: 'tab1', type: 'tab' }] } });
  for (let attempt = 0; attempt < 100 && !RED.errors.length; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.match(RED.errors.join('\n'), /ATLAS_INSTANCE_REQUIRED/);
  await assert.rejects(fs.stat(path.join(userDir, 'atlas')), { code: 'ENOENT' });
}));

test('ATL-CFG-1: kit settings are used when domain environment values are absent', async (t) => withEnv({
  REDKERN_ATLAS_ENABLED: undefined,
  REDKERN_ATLAS_ROLE: undefined,
  REDKERN_ATLAS_INSTANCE: undefined,
  REDKERN_ATLAS_DIR: undefined
}, async () => {
  const userDir = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-settings-'));
  t.after(() => fs.rm(userDir, { recursive: true, force: true }));
  const RED = makeRed(userDir, {
    redkernAtlasConfigRole: 'master',
    redkernAtlasConfigInstance: 'settings-instance',
    redkernAtlasConfigDir: 'generated-atlas'
  });
  const state = start(RED);
  assert.equal(state.role, 'master');
  assert.equal(state.instance, 'settings-instance');
  RED.events.emit('flows:started', { config: { flows: [{ id: 'tab1', type: 'tab', label: 'Settings' }] } });
  const json = await waitFor(path.join(userDir, 'generated-atlas', 'atlas.json'));
  assert.equal(JSON.parse(json).instance, 'settings-instance');
}));

test('ATL-CFG-1: malformed enabled setting is reported using kit validation', async () => withEnv({
  REDKERN_ATLAS_ENABLED: 'sometimes',
  REDKERN_ATLAS_ROLE: 'master',
  REDKERN_ATLAS_INSTANCE: 'test-instance'
}, async () => {
  const userDir = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-disabled-'));
  try {
    const RED = makeRed(userDir);
    const state = start(RED);
    assert.equal(state.state, 'disabled');
    assert.equal(state.disabledReason.code, 'PALETTE_DISABLED_INVALID');
    assert.match(RED.errors.join('\n'), /Palette enabled setting is invalid/);
    assert.equal(RED.events.listenerCount('flows:started'), 0);
  } finally {
    await fs.rm(userDir, { recursive: true, force: true });
  }
}));

test('ATL-CLI-1, ATL-RK-2: runtime and CLI use the same palette and project descriptions', async (t) => withEnv({
  REDKERN_ATLAS_ENABLED: 'true', REDKERN_ATLAS_ROLE: 'master',
  REDKERN_ATLAS_INSTANCE: 'parity', REDKERN_ATLAS_DIR: 'atlas',
  REDKERN_ATLAS_INFER: 'true', REDKERN_ATLAS_PROJECT_JS: 'true'
}, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-parity-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const packageDir = path.join(dir, 'node_modules', 'fake-palette');
  await fs.mkdir(packageDir, { recursive: true });
  await fs.writeFile(path.join(packageDir, 'package.json'), JSON.stringify({ redkern: { atlas: 'atlas.js' } }));
  await fs.writeFile(path.join(packageDir, 'atlas.js'), "module.exports = { version: 1, types: ['custom'], describe: n => [{kind:'kafka-topic', name:n.topic, edge:'writes'}] };\n");
  const flows = [{ id: 'tab', type: 'tab', label: 'API' }, { id: 'n', type: 'custom', z: 'tab', topic: 'orders' },
    { id: 'p', type: 'project-type', z: 'tab', collection: 'records' }];
  await fs.writeFile(path.join(dir, 'flows.json'), JSON.stringify(flows));
  await fs.writeFile(path.join(dir, '.config.redkern-atlas.json'), JSON.stringify({ describers: {
    'project-type': { resources: [{ kind: 'mongo-collection', nameFrom: 'collection', edge: 'reads' }] }
  } }));
  const RED = makeRed(dir);
  start(RED);
  RED.events.emit('flows:started', { flows });
  const file = path.join(dir, 'atlas', 'atlas.json');
  const runtimeOutput = await waitFor(file);
  const result = spawnSync(process.execPath, [path.resolve(__dirname, '../../bin/redkern-atlas.js'), 'check', dir], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(await fs.readFile(file, 'utf8'), runtimeOutput);
  const atlas = JSON.parse(runtimeOutput);
  assert.equal(atlas.edges.find((item) => item.node === 'n').source, 'palette');
  assert.equal(atlas.edges.find((item) => item.node === 'p').source, 'project');
}));

test('ATL-UI-3: admin status requires the kit permission, reports worker and last completed result', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-admin-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  async function create(role, adminAuth = true) {
    const RED = makeRed(dir, { ...(adminAuth ? { adminAuth: { type: 'credentials' } } : {}) });
    const routes = [];
    RED.httpAdmin = { get(path, permission, handler) { routes.push({ path, permission, handler }); } };
    RED.auth = { needsPermission(permission) {
      return (request, _response, next) => { request.permission = permission; next(); };
    } };
    await withEnv({ REDKERN_ATLAS_ENABLED: 'true', REDKERN_ATLAS_ROLE: role,
      REDKERN_ATLAS_INSTANCE: 'api', REDKERN_ATLAS_DIR: 'atlas' }, () => start(RED));
    assert.equal(routes[0].path, '/redkern/atlas/status');
    return { RED, route: routes[0] };
  }
  async function request(route) {
    const req = { method: 'GET', path: route.path, query: {}, headers: {} };
    const res = new EventEmitter();
    Object.assign(res, {
      statusCode: 200, headersSent: false, writableEnded: false,
      status(code) { this.statusCode = code; return this; },
      json(body) { this.body = body; this.headersSent = true; this.writableEnded = true; }
    });
    route.permission(req, res, () => route.handler(req, res));
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(req.permission, 'redkern.atlas.read');
    return res;
  }
  const worker = await create('worker');
  const workerResponse = await request(worker.route);
  assert.equal(workerResponse.statusCode, 409);
  assert.equal(workerResponse.body.code, 'ATLAS_NOT_MASTER');
  const master = await create('master');
  assert.equal((await request(master.route)).body.state, 'idle');
  master.RED.events.emit('flows:started', { flows: [{ id: 'tab', type: 'tab' },
    { id: 'n', type: 'http in', z: 'tab', url: '/health', method: 'get' }] });
  assert.equal((await request(master.route)).body.state, 'analyzing');
  await waitFor(path.join(dir, 'atlas', 'atlas.json'));
  let response;
  for (let i = 0; i < 100; i += 1) {
    response = await request(master.route);
    if (response.body.state === 'complete') break;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.equal(response.body.state, 'complete');
  assert.ok(response.body.atlas.resources.some((item) => item.name === 'get /health'));
  const saved = await fs.readFile(path.join(dir, 'atlas', 'atlas.json'), 'utf8');
  await fs.writeFile(path.join(dir, '.config.redkern-splitter.json'), JSON.stringify({ destinationFolder: 'atlas' }));
  master.RED.events.emit('flows:started', { flows: [{ id: 'tab', type: 'tab' }] });
  for (let i = 0; i < 100; i += 1) {
    response = await request(master.route);
    if (response.body.state === 'error') break;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.equal(response.body.state, 'error');
  assert.equal(response.body.error.code, 'ATLAS_DIR_CONFLICT');
  assert.ok(response.body.atlas.resources.some((item) => item.name === 'get /health'));
  assert.equal(await fs.readFile(path.join(dir, 'atlas', 'atlas.json'), 'utf8'), saved);
  const unsecured = await create('worker', false);
  const rejected = await request(unsecured.route);
  assert.equal(rejected.statusCode, 503);
  assert.equal(rejected.body.code, 'ADMIN_AUTH_REQUIRED');
});
