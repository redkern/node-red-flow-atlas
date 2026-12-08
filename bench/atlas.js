'use strict';

const { performance } = require('node:perf_hooks');
const { analyze } = require('../lib/analyze.js');

const tabs = 180;
const nodesPerTab = 50;
const flows = [];
for (let tab = 0; tab < tabs; tab += 1) {
  const tabId = `tab-${String(tab).padStart(3, '0')}`;
  flows.push({ id: tabId, type: 'tab', label: `Flow ${tab}` });
  for (let index = 0; index < nodesPerTab; index += 1) {
    flows.push({
      id: `${tabId}-http-${String(index).padStart(3, '0')}`,
      type: 'http request',
      z: tabId,
      url: `https://service-${index % 20}.example.test/api`
    });
  }
}

const start = performance.now();
const atlas = analyze(flows, { instance: 'bench' });
const elapsedMs = performance.now() - start;
const minimumCoverage = Math.ceil(atlas.coverage.total * 0.95);
if (elapsedMs > 2000) throw new Error(`180-tab benchmark took ${elapsedMs.toFixed(1)} ms (limit 2000 ms)`);
if (atlas.coverage.exact + atlas.coverage.inferred < minimumCoverage) {
  throw new Error(`coverage ${atlas.coverage.exact + atlas.coverage.inferred}/${atlas.coverage.total} below 95%`);
}
console.log(`benchmark: ${tabs} tabs, ${atlas.coverage.total} nodes, ${elapsedMs.toFixed(1)} ms, ${atlas.coverage.exact}/${atlas.coverage.total} exact coverage`);
