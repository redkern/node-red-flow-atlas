'use strict';

const path = require('node:path');
const fs = require('node:fs/promises');
const pkg = require('../package.json');
const kit = require('@redkern/node-red-kit');
const { runAtlasPass } = require('./worker.js');
const { resolveProject, resolveAtlasDir } = require('./project.js');

function start(RED) {
  const rk = kit.init(RED, {
    domain: 'atlas',
    settingsType: 'redkern-atlas-config',
    enabledByDefault: true,
    params: {
      role: { type: 'enum', values: ['master', 'worker'], default: 'worker' },
      instance: { type: 'str', default: '' },
      dir: { type: 'str', default: 'atlas' },
      infer: { type: 'bool', default: true },
      projectJs: { type: 'bool', default: true }
    }
  });
  const plugin = rk.plugin({ id: 'redkern-flow-atlas' });
  const log = plugin.log;
  RED.plugins.registerPlugin('redkern-flow-atlas', { type: 'redkern-flow-atlas', version: pkg.version });
  let state = rk.enabled ? (rk.config.value.role === 'master' ? 'idle' : 'worker') : 'disabled';
  let lastAtlas = null;
  let lastError = null;
  const route = rk.createRouteRegistry({
    method: 'GET',
    path: '/status',
    permission: rk.names.permRead,
    handler: (_req, res) => {
      if (state === 'worker') return res.status(409).json({ code: 'ATLAS_NOT_MASTER', state });
      return res.json({ state, atlas: lastAtlas, error: lastError });
    }
  });
  route.add('atlas', true);

  if (!rk.enabled) {
    const reason = rk.disabledReason;
    log.error(reason?.message || 'disabled by configuration', { key: reason?.code || 'ATLAS_DISABLED' });
    return { state: 'disabled', disabledReason: reason };
  }

  const { role, instance, dir: dirName, infer, projectJs } = rk.config.value;
  let pending = null;
  let running = false;

  async function pass(flows) {
    state = 'analyzing';
    lastError = null;
    const project = await resolveProject(RED);
    if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(instance)) throw Object.assign(new Error('REDKERN_ATLAS_INSTANCE is required'), { code: 'ATLAS_INSTANCE_REQUIRED' });
    let splitterFolder = 'src';
    try {
      const splitterConfig = JSON.parse(await fs.readFile(path.join(project.dir, '.config.redkern-splitter.json'), 'utf8'));
      if (typeof splitterConfig.destinationFolder === 'string' && splitterConfig.destinationFolder.trim()) splitterFolder = splitterConfig.destinationFolder;
    } catch (error) {
      if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
      if (error instanceof SyntaxError) log.warn('invalid splitter config; protecting default src/ folder', { key: 'SPLITTER_CONFIG_INVALID' });
    }
    const atlasDir = await resolveAtlasDir(project.dir, dirName, splitterFolder);
    const atlas = await runAtlasPass({ flows, instance, infer, projectJs, projectDir: project.dir,
      userDir: RED.settings?.userDir || project.dir, atlasDir,
      registeredModules: Object.keys(RED.settings?.get?.('nodes') || {}), modulePaths: require.main?.paths || [] });
    for (const warning of atlas.warnings) {
      if (warning.code === 'ATLAS_CONFIG_INVALID') {
        log.error(`${warning.code}: ${warning.message}`, { key: warning.code });
      } else if (warning.message) {
        log.warn(`${warning.code}: ${warning.message}`, { key: `${warning.code}:${warning.type || ''}` });
      }
    }
    lastAtlas = atlas;
    state = 'complete';
  }

  async function drain() {
    if (running) return;
    running = true;
    while (pending) {
      const flows = pending;
      pending = null;
      try { await pass(flows); }
      catch (error) {
        const code = error.code || 'ATLAS_ERROR';
        state = 'error';
        lastError = { code };
        log.error(`${code}: ${error.message}`, { key: code });
      }
    }
    running = false;
  }

  const handler = (event) => {
    if (role !== 'master') return;
    if (Array.isArray(event?.config?.flows)) {
      pending = event.config.flows;
      state = 'analyzing';
      setImmediate(() => plugin.track(drain(), { label: 'flow analysis', key: 'ATLAS_ANALYSIS' }));
    } else if (Array.isArray(event?.flows)) {
      pending = event.flows;
      state = 'analyzing';
      setImmediate(() => plugin.track(drain(), { label: 'flow analysis', key: 'ATLAS_ANALYSIS' }));
    }
  };
  RED.events?.on?.('flows:started', handler);
  if (role === 'master') log.info(`plugin ${pkg.version} ready; instance=${instance}`);
  else log.info('worker mode: analysis disabled');

  return { role, instance, handler };
}

module.exports = { start };
