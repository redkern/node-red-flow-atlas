'use strict';

const { describeCoreNode } = require('./core.js');
const { describePaletteNode, describeProjectNode, inferNode } = require('./describers.js');
const { describeBuiltin } = require('./builtin.js');
const { performance } = require('node:perf_hooks');

function stableKey(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableKey).join(',')}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableKey(value[key])}`).join(',')}}`;
}

function compareStrings(a, b) {
  return String(a).localeCompare(String(b), 'en');
}

/**
 * The analyzer never executes flow code; supplied describers execute as trusted project or palette code.
 * ATL-MOD-1, ATL-MOD-2, ATL-MOD-4, ATL-CORE-1..6.
 */
function* analyzeSteps(flows, options = {}) {
  if (!Array.isArray(flows)) throw new TypeError('flows must be an array');
  const nodes = flows.slice().sort((a, b) => compareStrings(a?.id || '', b?.id || ''));
  const byId = new Map(nodes.filter((node) => node && typeof node === 'object' && typeof node.id === 'string').map((node) => [node.id, node]));
  const flowsById = new Map(nodes.filter((node) => node?.type === 'tab').map((node) => [node.id, { id: node.id, name: node.label || node.name || node.id }]));
  const subflows = new Map();
  const subflowIds = new Set(nodes.filter((node) => node?.type === 'subflow').map((node) => node.id));
  const instanceSubflow = (node) => {
    const type = node?.type;
    const id = typeof type === 'string' && type.startsWith('subflow:') ? type.slice('subflow:'.length) : type;
    return subflowIds.has(id) ? id : null;
  };
  const tabById = new Map([...flowsById.keys()].map((id) => [id, id]));
  const resources = new Map();
  const edges = [];
  const undescribed = new Map();
  const warnings = [...(options.warnings || [])];
  const warnedTypes = new Set();
  const bySource = { palette: 0, project: 0, builtin: 0, inferred: 0, undescribed: 0 };
  let covered = 0;
  let inferred = 0;

  yield;
  for (const node of nodes) {
    yield;
    if (!node || typeof node !== 'object') continue;
    if (node.type === 'subflow') subflows.set(node.id, { id: node.id, name: node.name || node.id, instances: [] });
  }
  for (const node of nodes) {
    yield;
    const id = instanceSubflow(node);
    if (id) {
      subflows.get(id).instances.push({ id: node.id, tab: tabById.get(node.z) || node.z || '' });
    }
  }
  const directInstances = new Map([...subflows].map(([id, subflow]) => [id, subflow.instances]));
  const resolveTabs = (owner, visited = new Set()) => {
    if (!directInstances.has(owner)) return owner ? [owner] : [];
    if (visited.has(owner)) {
      if (!warnedTypes.has(`cycle:${owner}`)) {
        warnings.push({ code: 'SUBFLOW_CYCLE', subflow: owner });
        warnedTypes.add(`cycle:${owner}`);
      }
      return [];
    }
    const next = new Set(visited).add(owner);
    return [...new Set(directInstances.get(owner).flatMap((instance) => resolveTabs(instance.tab, next)))];
  };
  for (const subflow of subflows.values()) {
    yield;
    subflow.instances = subflow.instances.flatMap((instance) => resolveTabs(instance.tab)
      .map((tab) => ({ id: instance.id, tab })));
  }

  for (const node of nodes) {
    yield;
    if (!node || typeof node !== 'object' || !node.type) continue;
    if (node.type === 'tab' || node.type === 'subflow') continue;
    if (instanceSubflow(node)) {
      covered += 1;
      bySource.builtin += 1;
      continue;
    }

    let descriptions;
    let emptySource;
    try {
      const ctx = {
        getNode: (id) => byId.get(id),
        nodes,
        warn: (warning) => warnings.push(warning)
      };
      const core = describeCoreNode(node, ctx);
      const spec = options.describers?.get(node.type);
      const projectJs = options.projectJsDescribers?.get(node.type);
      const palette = options.paletteDescribers?.get(node.type);
      if (palette && (spec || projectJs) && !warnedTypes.has(`override:${node.type}`)) {
        warnings.push({ code: 'PROJECT_OVERRIDES_PALETTE', type: node.type, message: 'palette describer takes precedence over project configuration' });
        warnedTypes.add(`override:${node.type}`);
      }
      if (palette) {
        try {
          descriptions = [...core.filter((item) => item.kind === 'env'), ...describePaletteNode(node, ctx, palette)];
          emptySource = 'palette';
        } catch {
          if (!warnedTypes.has(`palette:${node.type}`)) {
            warnings.push({ code: 'PALETTE_DESCRIBER_INVALID', type: node.type, message: 'palette describer failed or returned invalid data' });
            warnedTypes.add(`palette:${node.type}`);
          }
        }
      }
      if (!descriptions && spec) {
        descriptions = [...core.filter((item) => item.kind === 'env'), ...describeProjectNode(node, ctx, spec)];
        emptySource = 'project';
      } else if (!descriptions && projectJs) {
        try {
          descriptions = [...core.filter((item) => item.kind === 'env'),
            ...describePaletteNode(node, ctx, projectJs).map((item) => ({ ...item, source: 'project' }))];
          emptySource = 'project';
        } catch {
          if (!warnedTypes.has(`project:${node.type}`)) {
            warnings.push({ code: 'PROJECT_DESCRIBER_INVALID', type: node.type, message: 'project describer failed or returned invalid data' });
            warnedTypes.add(`project:${node.type}`);
          }
        }
      }
      if (!descriptions) {
        const builtin = describeBuiltin(node, ctx);
        const substantive = core.some((item) => item.kind !== 'env');
        if (builtin !== null || ['http in', 'http request', 'link in', 'link out', 'link call', 'change', 'switch',
          'inject', 'function', 'catch', 'status', 'complete'].includes(node.type)) emptySource = 'builtin';
        descriptions = builtin !== null ? [...core, ...builtin]
          : substantive || options.infer === false ? core : [...core, ...inferNode(node, ctx)];
      }
    } catch (error) {
      descriptions = [];
      warnings.push({ code: 'DESCRIBER_ERROR', node: node.id, message: error.message });
    }

    if (!descriptions || descriptions.length === 0) {
      if (emptySource) {
        covered += 1;
        bySource[emptySource] += 1;
        continue;
      }
      const count = undescribed.get(node.type) || { type: node.type, count: 0, tabs: new Set() };
      bySource.undescribed += 1;
      count.count += 1;
      count.tabs.add(tabById.get(node.z) || (subflowIds.has(node.z) ? '' : node.z || ''));
      undescribed.set(node.type, count);
      continue;
    }
    covered += 1;
    if (descriptions.some((description) => description?.source === 'inferred')) inferred += 1;
    const source = ['palette', 'project', 'inferred', 'builtin'].find((name) => descriptions.some((item) => item.source === name));
    if (source) bySource[source] += 1;

    for (const description of descriptions) {
      if (!description || typeof description.kind !== 'string') continue;
      const dynamic = description.dynamic === true;
      const name = dynamic ? '*' : String(description.name || '');
      if (!name) continue;
      const key = stableKey({ kind: description.kind, name, connection: description.connection || null });
      if (!resources.has(key)) {
        resources.set(key, {
          kind: description.kind,
          name,
          ...(description.connection ? { connection: description.connection } : {}),
          ...(dynamic ? { dynamic: true } : {}),
          ...(description.expr ? { expr: String(description.expr).slice(0, 1000) } : {})
        });
      } else if (description.expr && !resources.get(key).expr) {
        resources.get(key).expr = String(description.expr).slice(0, 1000);
      }
      const source = description.source || 'builtin';
      const inSubflow = subflowIds.has(node.z);
      const tab = inSubflow ? '' : (node.z && flowsById.has(node.z) ? node.z : node.z || '');
      edges.push({
        edge: description.edge,
        resource: key,
        node: node.id,
        tab,
        ...(inSubflow ? { subflow: node.z } : {}),
        source
      });
    }
  }

  const sortedResources = [...resources.entries()].sort(([a], [b]) => compareStrings(a, b)).map(([, value]) => value);
  yield;
  const resourceKeys = new Map([...resources.entries()].map(([key, value]) => [key, stableKey({ kind: value.kind, name: value.name, connection: value.connection || null })]));
  yield;
  const keyedEdges = [];
  for (const edge of edges) {
    yield;
    const value = { ...edge, resource: resourceKeys.get(edge.resource) || edge.resource };
    keyedEdges.push({ value, key: stableKey(value) });
  }
  const sortedEdges = keyedEdges.sort((a, b) => compareStrings(a.key, b.key)).map((item) => item.value);

  yield;
  const incomingLinks = new Set(nodes.filter((node) => node && ['link out', 'link call'].includes(node.type))
    .flatMap((node) => Array.isArray(node.links) ? node.links : (typeof node.links === 'string' ? [node.links] : [])));
  const edgesByResource = new Map();
  for (const edge of sortedEdges) {
    yield;
    if (!edgesByResource.has(edge.resource)) edgesByResource.set(edge.resource, []);
    edgesByResource.get(edge.resource).push(edge);
  }
  for (const node of nodes) {
    yield;
    if (node?.type === 'link in' && !incomingLinks.has(node.id) && !(Array.isArray(node.links) && node.links.length)) {
      warnings.push({ code: 'LINK_IN_NO_SOURCE', node: node.id });
    }
  }
  for (const [key, resource] of resources) {
    yield;
    const related = edgesByResource.get(key) || [];
    if (resource.kind === 'http-route' && new Set(related.map((edge) => edge.node)).size > 1) {
      warnings.push({ code: 'HTTP_ROUTE_DUPLICATE', resource: resource.name });
    }
    if (!['context-flow', 'context-global'].includes(resource.kind) || resource.dynamic) continue;
    const groups = new Map();
    for (const edge of related) {
      yield;
      const tab = resource.kind === 'context-flow' ? edge.subflow || edge.tab : '';
      if (!groups.has(tab)) groups.set(tab, { reads: false, writes: false });
      if (edge.edge === 'reads') groups.get(tab).reads = true;
      if (edge.edge === 'writes') groups.get(tab).writes = true;
    }
    for (const [tab, group] of groups) {
      yield;
      const { reads, writes } = group;
      if (reads !== writes) warnings.push({ code: reads ? 'CONTEXT_NEVER_WRITTEN' : 'CONTEXT_NEVER_READ',
        kind: resource.kind, resource: resource.name, ...(tab ? { tab } : {}) });
    }
    if (resource.kind === 'context-global') {
      const tabs = [...new Set(related.map((edge) => edge.tab).filter(Boolean))].sort(compareStrings);
      for (let i = 0; i < tabs.length; i += 1) {
        for (let j = i + 1; j < tabs.length; j += 1) {
          yield;
          warnings.push({ code: 'GLOBAL_CONTEXT_LINK', resource: resource.name, tabs: [tabs[i], tabs[j]] });
        }
      }
    }
  }

  const outputUndescribed = [...undescribed.values()].sort((a, b) => compareStrings(a.type, b.type)).map((entry) => ({
    type: entry.type,
    count: entry.count,
    tabs: [...entry.tabs].filter(Boolean).sort(compareStrings)
  }));

  yield;
  const totalNodes = nodes.filter((node) => node && typeof node === 'object' && node.type && !['tab', 'subflow'].includes(node.type)).length;
  return {
    schemaVersion: 1,
    instance: options.instance || '',
    flows: [...flowsById.values()].sort((a, b) => compareStrings(a.id, b.id)),
    subflows: [...subflows.values()].map((subflow) => ({
      ...subflow,
      instances: subflow.instances.sort((a, b) => compareStrings(a.id, b.id) || compareStrings(a.tab, b.tab))
    })).sort((a, b) => compareStrings(a.id, b.id)),
    resources: sortedResources,
    edges: sortedEdges,
    undescribed: outputUndescribed,
    warnings: [...warnings].sort((a, b) => compareStrings(stableKey(a), stableKey(b))),
    coverage: {
      total: totalNodes,
      described: covered,
      inferred,
      exact: covered - inferred,
      bySource
    }
  };
}

function analyze(flows, options = {}) {
  const iterator = analyzeSteps(flows, options);
  let step;
  do { step = iterator.next(); } while (!step.done);
  return step.value;
}

async function analyzeAsync(flows, options = {}) {
  const iterator = analyzeSteps(flows, options);
  let started = performance.now();
  let step = iterator.next();
  while (!step.done) {
    if (performance.now() - started >= 5) {
      await new Promise((resolve) => setImmediate(resolve));
      started = performance.now();
    }
    step = iterator.next();
  }
  return step.value;
}

module.exports = { analyze, analyzeAsync, stableKey };
