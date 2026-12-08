'use strict';

const path = require('node:path');
const fs = require('node:fs/promises');
const pkg = require('../package.json');
const kit = require('@redkern/node-red-kit');
const { analyze } = require('./analyze.js');
const { writeAtlas } = require('./output.js');
const { resolveProject, resolveAtlasDir } = require('./project.js');

function start(RED) {
  const rk = kit.init(RED, {
    domain: 'atlas',
    settingsType: 'redkern-atlas-config',
    enabledByDefault: true,
    params: {
      role: { type: 'enum', values: ['master', 'worker'], default: 'worker' },
      instance: { type: 'str', default: '' },
      dir: { type: 'str', default: 'atlas' }
    }
  });
  const plugin = rk.plugin({ id: 'redkern-flow-atlas' });
  const log = plugin.log;
  RED.plugins.registerPlugin('redkern-flow-atlas', { type: 'redkern-flow-atlas', version: pkg.version });

  if (!rk.enabled) {
    const reason = rk.disabledReason;
    log.error(reason?.message || 'disabled by configuration', { key: reason?.code || 'ATLAS_DISABLED' });
    return { state: 'disabled', disabledReason: reason };
  }

  const { role, instance, dir: dirName } = rk.config.value;
  let pending = null;
  let running = false;

  async function pass(flows) {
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
    const atlas = analyze(flows, { instance });
    await writeAtlas(atlasDir, atlas);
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
        log.error(`${code}: ${error.message}`, { key: code });
      }
    }
    running = false;
  }

  const handler = (event) => {
    if (role !== 'master') return;
    if (Array.isArray(event?.config?.flows)) {
      pending = event.config.flows;
      setImmediate(() => plugin.track(drain(), { label: 'flow analysis', key: 'ATLAS_ANALYSIS' }));
    } else if (Array.isArray(event?.flows)) {
      pending = event.flows;
      setImmediate(() => plugin.track(drain(), { label: 'flow analysis', key: 'ATLAS_ANALYSIS' }));
    }
  };
  RED.events?.on?.('flows:started', handler);
  if (role === 'master') log.info(`plugin ${pkg.version} ready; instance=${instance}`);
  else log.info('worker mode: analysis disabled');

  return { role, instance, handler };
}

module.exports = { start };
