'use strict';

const { describeCoreNode } = require('./core.js');

function stableKey(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableKey).join(',')}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableKey(value[key])}`).join(',')}}`;
}

function compareStrings(a, b) {
  return String(a).localeCompare(String(b), 'en');
}

/**
 * Pure flow analyzer. It never reads credentials or executes flow code.
 * ATL-MOD-1, ATL-MOD-2, ATL-MOD-4, ATL-CORE-1..6.
 */
function analyze(flows, options = {}) {
  if (!Array.isArray(flows)) throw new TypeError('flows must be an array');
  const nodes = flows.slice();
  const byId = new Map(nodes.filter((node) => node && typeof node === 'object' && typeof node.id === 'string').map((node) => [node.id, node]));
  const flowsById = new Map(nodes.filter((node) => node.type === 'tab').map((node) => [node.id, { id: node.id, name: node.label || node.name || node.id }]));
  const subflows = new Map();
  const subflowIds = new Set(nodes.filter((node) => node?.type === 'subflow').map((node) => node.id));
  const tabById = new Map([...flowsById.keys()].map((id) => [id, id]));
  const resources = new Map();
  const edges = [];
  const undescribed = new Map();
  const warnings = [];
  let covered = 0;
  let inferred = 0;

  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue;
    if (node.type === 'subflow') subflows.set(node.id, { id: node.id, name: node.name || node.id, instances: [] });
  }
  for (const node of nodes) {
    if (subflowIds.has(node.type)) {
      subflows.get(node.type).instances.push({ id: node.id, tab: tabById.get(node.z) || node.z || '' });
    }
  }

  for (const node of nodes) {
    if (!node || typeof node !== 'object' || !node.type) continue;
    if (node.type === 'tab' || node.type === 'subflow' || subflowIds.has(node.type)) continue;

    let descriptions;
    try {
      descriptions = describeCoreNode(node, {
        getNode: (id) => byId.get(id),
        nodes,
        warn: (warning) => warnings.push(warning)
      });
    } catch (error) {
      descriptions = [];
      warnings.push({ code: 'DESCRIBER_ERROR', node: node.id, message: error.message });
    }

    if (!descriptions || descriptions.length === 0) {
      const count = undescribed.get(node.type) || { type: node.type, count: 0, tabs: new Set() };
      count.count += 1;
      count.tabs.add(tabById.get(node.z) || (subflowIds.has(node.z) ? '' : node.z || ''));
      undescribed.set(node.type, count);
      continue;
    }
    covered += 1;
    if (descriptions.some((description) => description?.source === 'inferred')) inferred += 1;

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
  const resourceKeys = new Map([...resources.entries()].map(([key, value]) => [key, stableKey({ kind: value.kind, name: value.name, connection: value.connection || null })]));
  const sortedEdges = edges.map((edge) => ({ ...edge, resource: resourceKeys.get(edge.resource) || edge.resource }))
    .sort((a, b) => compareStrings(stableKey(a), stableKey(b)));

  const outputUndescribed = [...undescribed.values()].sort((a, b) => compareStrings(a.type, b.type)).map((entry) => ({
    type: entry.type,
    count: entry.count,
    tabs: [...entry.tabs].filter(Boolean).sort(compareStrings)
  }));

  const totalNodes = nodes.filter((node) => node && typeof node === 'object' && node.type && !['tab', 'subflow'].includes(node.type)).length;
  return {
    schemaVersion: 1,
    instance: options.instance || '',
    flows: [...flowsById.values()].sort((a, b) => compareStrings(a.id, b.id)),
    subflows: [...subflows.values()].map((subflow) => ({
      ...subflow,
      instances: subflow.instances.sort((a, b) => compareStrings(a.id, b.id))
    })).sort((a, b) => compareStrings(a.id, b.id)),
    resources: sortedResources,
    edges: sortedEdges,
    undescribed: outputUndescribed,
    warnings: [...warnings].sort((a, b) => compareStrings(stableKey(a), stableKey(b))),
    coverage: {
      total: totalNodes,
      described: covered,
      inferred,
      exact: covered - inferred
    }
  };
}

module.exports = { analyze, stableKey };
