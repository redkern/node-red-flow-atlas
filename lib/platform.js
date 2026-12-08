'use strict';

const { stableKey } = require('./analyze.js');
const { resourceId } = require('./output.js');

const instanceLocalKinds = new Set(['context-flow', 'context-global', 'env', 'http-route', 'lib', 'link', 'schedule']);

function validateAtlas(atlas, label) {
  const fail = (message) => { throw new Error(`${label}: ${message}`); };
  if (!atlas || typeof atlas !== 'object' || Array.isArray(atlas) || atlas.schemaVersion !== 1) fail('unsupported or missing schemaVersion');
  if (typeof atlas.instance !== 'string') fail('instance must be a string');
  for (const field of ['flows', 'subflows', 'resources', 'edges', 'undescribed', 'warnings']) {
    if (!Array.isArray(atlas[field])) fail(`${field} must be an array`);
  }
  const resources = new Map();
  for (const resource of atlas.resources) {
    if (!resource || typeof resource.kind !== 'string' || !resource.kind || typeof resource.name !== 'string' || !resource.name ||
        (resource.connection !== undefined && typeof resource.connection !== 'string') ||
        (resource.dynamic !== undefined && typeof resource.dynamic !== 'boolean') ||
        (resource.dynamic && resource.name !== '*')) fail('invalid resource');
    const id = resourceId(resource);
    if (resources.has(id)) fail(`duplicate resource ${id}`);
    resources.set(id, resource);
  }
  for (const edge of atlas.edges) {
    if (!edge || typeof edge.resource !== 'string' || !resources.has(edge.resource) ||
        typeof edge.edge !== 'string' || !edge.edge || typeof edge.node !== 'string' || !edge.node ||
        typeof edge.tab !== 'string' || (edge.subflow !== undefined && typeof edge.subflow !== 'string') ||
        !['palette', 'project', 'builtin', 'inferred'].includes(edge.source)) fail('invalid edge or unknown resource');
  }
  for (const flow of atlas.flows) {
    if (!flow || typeof flow.id !== 'string' || !flow.id || typeof flow.name !== 'string') fail('invalid flow');
  }
  for (const subflow of atlas.subflows) {
    if (!subflow || typeof subflow.id !== 'string' || !Array.isArray(subflow.instances) ||
        subflow.instances.some((item) => !item || typeof item.tab !== 'string')) fail('invalid subflow');
  }
  const subflowIds = new Set(atlas.subflows.map((subflow) => subflow.id));
  if (atlas.edges.some((edge) => edge.subflow && !subflowIds.has(edge.subflow))) fail('edge refers to an unknown subflow');
  return resources;
}

function difference(before, after) {
  const oldItems = new Map(before.map((item) => [stableKey(item), item]));
  const newItems = new Map(after.map((item) => [stableKey(item), item]));
  return {
    added: [...newItems.keys()].filter((key) => !oldItems.has(key)).sort().map((key) => newItems.get(key)),
    removed: [...oldItems.keys()].filter((key) => !newItems.has(key)).sort().map((key) => oldItems.get(key))
  };
}

function diffAtlas(before, after) {
  validateAtlas(before, 'old atlas');
  validateAtlas(after, 'new atlas');
  if (before.instance !== after.instance) throw new Error('cannot diff atlases for different instances');
  return {
    instance: before.instance,
    resources: difference(before.resources, after.resources),
    edges: difference(before.edges, after.edges)
  };
}

function mergeAtlases(atlases) {
  if (!Array.isArray(atlases) || atlases.length === 0) throw new Error('at least one atlas is required');
  const seen = new Set();
  const resources = new Map();
  for (const atlas of [...atlases].sort((a, b) => String(a?.instance).localeCompare(String(b?.instance), 'en'))) {
    const byId = validateAtlas(atlas, 'atlas');
    if (!atlas.instance) throw new Error('atlas: instance must be a non-empty string for merge');
    if (seen.has(atlas.instance)) throw new Error(`duplicate instance: ${atlas.instance}`);
    seen.add(atlas.instance);
    const flows = new Map(atlas.flows.map((flow) => [flow.id, flow.name]));
    const subflows = new Map(atlas.subflows.map((subflow) => [subflow.id, subflow]));
    for (const [id, resource] of byId) {
      const key = instanceLocalKinds.has(resource.kind) ? stableKey({ id, instance: atlas.instance }) : id;
      if (!resources.has(key)) resources.set(key, { resource, instances: [] });
      const entries = [];
      for (const edge of atlas.edges.filter((item) => item.resource === id)) {
        const tabs = edge.subflow
          ? (subflows.get(edge.subflow)?.instances || []).map((item) => item.tab)
          : [edge.tab];
        for (const tab of new Set(tabs)) {
          entries.push({ tab, tabName: flows.get(tab) || tab, node: edge.node, edge: edge.edge, source: edge.source,
            ...(edge.subflow ? { subflow: edge.subflow } : {}) });
        }
      }
      entries.sort((a, b) => stableKey(a).localeCompare(stableKey(b), 'en'));
      resources.get(key).instances.push({ instance: atlas.instance, uses: entries });
    }
  }
  const result = [...resources.entries()].sort(([a], [b]) => a.localeCompare(b, 'en')).map(([, item]) => ({
    ...item, instances: item.instances.sort((a, b) => a.instance.localeCompare(b.instance, 'en'))
  }));
  const crossInstance = [];
  for (const item of result) {
    if (item.resource.dynamic || item.resource.name === '*' || instanceLocalKinds.has(item.resource.kind)) continue;
    const writers = item.instances.filter((instance) => instance.uses.some((use) => ['writes', 'produces'].includes(use.edge))).map((instance) => instance.instance);
    const readers = item.instances.filter((instance) => instance.uses.some((use) => ['reads', 'consumes'].includes(use.edge))).map((instance) => instance.instance);
    const links = writers.flatMap((writer) => readers.filter((reader) => reader !== writer).map((reader) => ({ writer, reader })));
    if (links.length) crossInstance.push({ resource: item.resource, links });
  }
  return { schemaVersion: 1, instances: [...seen].sort(), resources: result, crossInstance };
}

function platformMarkdown(atlas) {
  const escape = (value) => String(value).replace(/[|\\]/g, '\\$&').replace(/[\r\n]+/g, ' ');
  const lines = ['# Platform Atlas', '', '## Resources', '', '| Kind | Name | Connection | Instance | Tabs |', '| --- | --- | --- | --- | --- |'];
  for (const item of atlas.resources) {
    for (const instance of item.instances) {
      const tabs = [...new Set(instance.uses.map((use) => use.tabName).filter(Boolean))].sort();
      lines.push(`| ${escape(item.resource.kind)} | ${escape(item.resource.name)} | ${escape(item.resource.connection || '-')} | ${escape(instance.instance)} | ${tabs.map(escape).join(', ') || '-'} |`);
    }
  }
  lines.push('', '## Cross-instance dependencies', '', '| Kind | Name | Connection | Writer | Reader |', '| --- | --- | --- | --- | --- |');
  for (const item of atlas.crossInstance) {
    for (const link of item.links) lines.push(`| ${escape(item.resource.kind)} | ${escape(item.resource.name)} | ${escape(item.resource.connection || '-')} | ${escape(link.writer)} | ${escape(link.reader)} |`);
  }
  return `${lines.join('\n')}\n`;
}

module.exports = { diffAtlas, mergeAtlases, platformMarkdown };
