'use strict';

const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');

function runAtlasPass(data, { timeoutMs = 30000 } = {}) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) throw new TypeError('worker timeout must be a positive integer');
  return new Promise((resolve, reject) => {
    const worker = new Worker(__filename, { workerData: data });
    let settled = false;
    const finish = async (error, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { await worker.terminate(); }
      catch (terminationError) {
        reject(error ? new AggregateError([error, terminationError], 'atlas worker and termination failed') : terminationError);
        return;
      }
      if (error) reject(error);
      else resolve(result);
    };
    const timer = setTimeout(() => finish(Object.assign(new Error('atlas worker timed out'), { code: 'ATLAS_TIMEOUT' })), timeoutMs);
    worker.once('message', (message) => {
      if (message.error) finish(Object.assign(new Error(message.error.message), { code: message.error.code }));
      else finish(null, message.atlas);
    });
    worker.once('error', (error) => finish(error));
    worker.once('exit', (code) => {
      if (!settled) finish(Object.assign(new Error(`atlas worker exited without a result (${code})`), { code: 'ATLAS_WORKER_EXIT' }));
    });
  });
}

async function pass(data) {
  const { analyze } = require('./analyze.js');
  const { writeAtlas } = require('./output.js');
  const { loadProjectDescribers, loadProjectJsDescribers, loadPaletteDescribers } = require('./describers.js');
  const fs = require('node:fs/promises');
  const path = require('node:path');
  const packageDirs = [];
  for (const name of data.registeredModules || []) {
    if (typeof name !== 'string' || !/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i.test(name)) {
      throw Object.assign(new Error('invalid module name in Node-RED registry'), { code: 'ATLAS_REGISTRY_INVALID' });
    }
    for (const modulesDir of data.modulePaths || []) {
      const dir = path.join(modulesDir, name);
      try { await fs.access(path.join(dir, 'package.json')); }
      catch (error) { if (error.code === 'ENOENT' || error.code === 'ENOTDIR') continue; throw error; }
      packageDirs.push(dir);
      break;
    }
  }
  const [config, palettes, projectModules] = await Promise.all([
    loadProjectDescribers(data.projectDir),
    loadPaletteDescribers([data.projectDir, data.userDir || data.projectDir], { packageDirs }),
    loadProjectJsDescribers(data.atlasDir, data.projectJs)
  ]);
  const atlas = analyze(data.flows, { instance: data.instance, infer: data.infer, ...config,
    paletteDescribers: palettes.describers, projectJsDescribers: projectModules.describers,
    warnings: [...config.warnings, ...palettes.warnings, ...projectModules.warnings] });
  await writeAtlas(data.atlasDir, atlas);
  return atlas;
}

if (!isMainThread) {
  pass(workerData).then((atlas) => parentPort.postMessage({ atlas }), (error) => {
    parentPort.postMessage({ error: { code: error.code || 'ATLAS_ERROR', message: error.message } });
  });
}

module.exports = { runAtlasPass };
