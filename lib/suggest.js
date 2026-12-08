'use strict';

const { inferNode } = require('./describers.js');

const fieldsByKind = {
  'kafka-topic': ['topic', 'topics'],
  'redis-key': ['key'],
  'redis-stream': ['stream'],
  'redis-channel': ['channel'],
  'mongo-collection': ['collection'],
  'snowflake-table': ['table'],
  'http-host': ['url', 'host', 'endpoint']
};

function suggest(flows, atlas) {
  const nodes = new Map(flows.filter((node) => node && typeof node.id === 'string').map((node) => [node.id, node]));
  const inferredIds = new Set(atlas.edges.filter((edge) => edge.source === 'inferred').map((edge) => edge.node));
  const grouped = new Map();
  for (const node of flows) {
    if (!node || !inferredIds.has(node.id)) continue;
    const descriptions = inferNode(node, { getNode: (id) => nodes.get(id) });
    const entry = grouped.get(node.type) || { nodes: new Set(), tabs: new Set(), fields: new Map() };
    entry.nodes.add(node.id);
    if (node.z) entry.tabs.add(node.z);
    for (const description of descriptions) {
      if (description.kind === 'snowflake-table') {
        for (const field of ['query', 'sql']) {
          if (typeof node[field] === 'string' && node[field]) {
            entry.fields.set(`${description.kind}\0${field}`, { kind: description.kind, nameFrom: field, sql: true, edge: 'uses' });
          }
        }
      }
      for (const field of fieldsByKind[description.kind] || []) {
        if (typeof node[field] !== 'string' || !node[field]) continue;
        if (description.kind === 'http-host' && !description.dynamic) {
          try {
            const url = new URL(node[field]);
            if (`${url.protocol}//${url.host}` !== description.name) continue;
          } catch { continue; }
        } else if (node[field] !== description.name && !description.dynamic) continue;
        entry.fields.set(`${description.kind}\0${field}`, { kind: description.kind, nameFrom: field, edge: 'uses' });
      }
    }
    grouped.set(node.type, entry);
  }
  const describers = Object.create(null);
  const omitted = [];
  for (const [type, entry] of [...grouped].sort(([a], [b]) => a.localeCompare(b, 'en'))) {
    const resources = [...entry.fields.values()].sort((a, b) => `${a.kind}:${a.nameFrom}`.localeCompare(`${b.kind}:${b.nameFrom}`, 'en'));
    if (!resources.length) {
      omitted.push(type);
      continue;
    }
    describers[type] = {
      resources,
      _evidence: { nodes: entry.nodes.size, tabs: entry.tabs.size, fields: [...new Set(resources.map((resource) => resource.nameFrom))].sort() }
    };
  }
  return { config: { describers }, omitted };
}

module.exports = { suggest };
