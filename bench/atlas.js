'use strict';

const { performance } = require('node:perf_hooks');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { runAtlasPass } = require('../lib/worker.js');

const tabs = 180;
const nodesPerTab = 50;
const flows = [{ id: 'kafka-config', type: 'kafka-broker' }];
for (let tab = 0; tab < tabs; tab += 1) {
  const tabId = `tab-${String(tab).padStart(3, '0')}`;
  flows.push({ id: tabId, type: 'tab', label: `Flow ${tab}` });
  for (let index = 0; index < nodesPerTab; index += 1) {
    const id = `${tabId}-node-${String(index).padStart(3, '0')}`;
    if (index < 12) {
      flows.push({ id, type: 'http request', z: tabId, url: `https://service-${index}.example.test/api` });
    } else if (index < 24) {
      flows.push({ id, type: 'function', z: tabId, func: `flow.set('key${index}', flow.get('key${index}'));` });
    } else if (index < 36) {
      flows.push({ id, type: 'inject', z: tabId, repeat: String(index) });
    } else {
      flows.push({ id, type: 'contrib-kafka', z: tabId, broker: 'kafka-config', topic: `orders-${index}` });
    }
  }
}

async function main() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-benchmark-'));
  let running = false;
  try {
    await fs.mkdir(path.join(dir, 'node_modules'));
    const start = performance.now();
    let last = start;
    let maxDelayMs = 0;
    running = true;
    const tick = () => {
      const now = performance.now();
      maxDelayMs = Math.max(maxDelayMs, now - last);
      last = now;
      if (running) setImmediate(tick);
    };
    setImmediate(tick);
    const atlas = await runAtlasPass({ flows, instance: 'bench', projectDir: dir, atlasDir: path.join(dir, 'atlas'), projectJs: false });
    running = false;
    await new Promise((resolve) => setImmediate(resolve));
    const elapsedMs = performance.now() - start;
    const minimumCoverage = Math.ceil(atlas.coverage.total * 0.95);
    if (elapsedMs > 2000) throw new Error(`180-tab benchmark took ${elapsedMs.toFixed(1)} ms (limit 2000 ms)`);
    if (maxDelayMs > 20) throw new Error(`event-loop delay ${maxDelayMs.toFixed(1)} ms exceeds 20 ms`);
    if (atlas.coverage.exact + atlas.coverage.inferred < minimumCoverage) {
      throw new Error(`coverage ${atlas.coverage.exact + atlas.coverage.inferred}/${atlas.coverage.total} below 95%`);
    }
    console.log(`benchmark: ${tabs} tabs, ${atlas.coverage.total} nodes, ${elapsedMs.toFixed(1)} ms, max delay ${maxDelayMs.toFixed(1)} ms, ${atlas.coverage.exact}/${atlas.coverage.total} exact and ${atlas.coverage.exact + atlas.coverage.inferred}/${atlas.coverage.total} including inferred`);
  } finally {
    running = false;
    await fs.rm(dir, { recursive: true, force: true });
  }
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });
