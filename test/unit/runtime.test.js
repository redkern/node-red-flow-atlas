'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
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
