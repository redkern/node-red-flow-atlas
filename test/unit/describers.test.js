'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { loadProjectDescribers, loadProjectJsDescribers, loadPaletteDescribers } = require('../../lib/describers.js');
const { analyze } = require('../../lib/analyze.js');

const spec = {
  resources: [{
    kind: 'mongo-collection',
    nameFrom: 'collection',
    edgeFrom: { field: 'operation', map: { find: 'reads', insert: 'writes' }, default: 'uses' }
  }],
  connectionFrom: { configNode: 'connection', field: 'uri', keep: 'host' }
};

test('ATL-EXT-1, ATL-SUG-1: declarative SQL descriptions extract tables and never expose query text', () => {
  const atlas = analyze([{ id: 'tab', type: 'tab' },
    { id: 'n', type: 'custom-sql', z: 'tab', query: "SELECT * FROM orders WHERE token = 'secret'" },
    { id: 'dynamic', type: 'custom-sql', z: 'tab', query: 'payload.sql', queryType: 'msg' }], {
    describers: new Map([['custom-sql', { resources: [{ kind: 'sql-table', nameFrom: 'query', sql: true, edge: 'uses' }] }]])
  });
  assert.ok(atlas.resources.some((item) => item.kind === 'sql-table' && item.name === 'orders'));
  assert.ok(atlas.resources.some((item) => item.kind === 'sql-table' && item.dynamic));
  assert.ok(atlas.edges.every((item) => item.source === 'project' && item.edge === 'uses'));
  assert.doesNotMatch(JSON.stringify(atlas), /secret|SELECT|payload\.sql/);
});

test('ATL-EXT-1, ATL-EXT-2: valid project entries survive invalid neighbors and strip connection credentials', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-describers-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.writeFile(path.join(dir, '.config.redkern-atlas.json'), JSON.stringify({
    describers: { mongo: spec, bad: { resources: [{ kind: 'mongo-collection' }] } }
  }));
  const config = await loadProjectDescribers(dir);
  assert.equal(config.describers.size, 1);
  assert.ok(config.warnings.some((warning) => warning.code === 'ATLAS_CONFIG_INVALID'));
  const atlas = analyze([
    { id: 'tab', type: 'tab' },
    { id: 'config', type: 'mongo-config', uri: 'mongodb://user:secret@db.example:27017/db?token=hidden' },
    { id: 'node', type: 'mongo', z: 'tab', collection: 'orders', connection: 'config', operation: 'find' },
    { id: 'dynamic', type: 'mongo', z: 'tab', collection: 'payload.secret', collectionType: 'msg', connection: 'config', operation: 'unknown' }
  ], { instance: 'api', ...config });
  assert.ok(atlas.resources.some((item) => item.name === 'orders' && item.connection === 'db.example:27017'));
  assert.ok(atlas.resources.some((item) => item.name === '*' && item.dynamic));
  assert.equal(atlas.edges.find((item) => item.node === 'node').edge, 'reads');
  assert.equal(atlas.edges.find((item) => item.node === 'dynamic').edge, 'uses');
  assert.doesNotMatch(JSON.stringify(atlas), /secret|hidden|payload/);
});

test('ATL-INF-1, ATL-INF-2, ATL-INF-3: inference requires paired signals and strips URLs', () => {
  const flows = [
    { id: 'tab', type: 'tab' },
    { id: 'k', type: 'kafka-broker' }, { id: 'r', type: 'redis-config' }, { id: 'm', type: 'mongo-config' },
    { id: 's', type: 'postgres-config' },
    { id: 'k1', type: 'unknown-kafka', z: 'tab', broker: 'k', topic: 'orders' },
    { id: 'r1', type: 'unknown-redis', z: 'tab', server: 'r', key: 'a', stream: 'b', channel: 'c' },
    { id: 'm1', type: 'unknown-mongo', z: 'tab', server: 'm', collection: 'orders' },
    { id: 's1', type: 'unknown-sql', z: 'tab', server: 's', sql: 'SELECT * FROM orders' },
    { id: 'url', type: 'unknown-http', z: 'tab', url: 'https://user:secret@example.test/path?token=hidden' },
    { id: 'unpaired', type: 'unknown', z: 'tab', topic: 'not-kafka' }
  ];
  const result = analyze(flows, { instance: 'api' });
  for (const kind of ['kafka-topic', 'redis-key', 'redis-stream', 'redis-channel', 'mongo-collection', 'snowflake-table', 'http-host']) {
    assert.ok(result.resources.some((resource) => resource.kind === kind), kind);
  }
  assert.ok(result.edges.filter((edge) => edge.source === 'inferred').every((edge) => edge.edge === 'uses'));
  assert.ok(!result.resources.some((resource) => resource.name === 'not-kafka'));
  assert.doesNotMatch(JSON.stringify(result), /secret|hidden|SELECT/);
  assert.equal(analyze(flows, { infer: false }).edges.filter((edge) => edge.source === 'inferred').length, 0);
});

test('ATL-INF-4: a project description replaces inference for the node type', () => {
  const flows = [{ id: 'tab', type: 'tab' }, { id: 'k', type: 'kafka-config' },
    { id: 'n', type: 'custom', z: 'tab', broker: 'k', topic: 'orders' }];
  const inferred = analyze(flows);
  assert.equal(inferred.edges[0].source, 'inferred');
  const project = analyze(flows, { describers: new Map([['custom', {
    resources: [{ kind: 'kafka-topic', nameFrom: 'topic', edge: 'writes' }]
  }]]) });
  assert.equal(project.edges[0].source, 'project');
  assert.equal(project.edges[0].edge, 'writes');
  assert.equal(project.edges.filter((edge) => edge.source === 'inferred').length, 0);
});

test('ATL-COV-1, ATL-UNK-1: valid empty descriptions mean no dependencies, not unknown nodes', () => {
  const atlas = analyze([{ id: 'tab', type: 'tab' },
    { id: 'known', type: 'known', z: 'tab' }, { id: 'unknown', type: 'unknown', z: 'tab' },
    { id: 'function', type: 'function', z: 'tab', func: 'return msg;' }], {
    paletteDescribers: new Map([['known', { version: 1, types: ['known'], describe: () => [] }]])
  });
  assert.deepEqual(atlas.undescribed, [{ type: 'unknown', count: 1, tabs: ['tab'] }]);
  assert.equal(atlas.coverage.exact, 2);
  assert.equal(atlas.coverage.bySource.palette, 1);
  assert.equal(atlas.coverage.bySource.builtin, 1);
  assert.equal(atlas.edges.length, 0);
});

test('ATL-INF-1: dynamic table and URL typed inputs are not treated as static names', () => {
  const atlas = analyze([{ id: 'tab', type: 'tab' }, { id: 'db', type: 'postgres-config' },
    { id: 'table', type: 'custom-db', z: 'tab', server: 'db', table: 'payload.table', tableType: 'msg' },
    { id: 'url', type: 'custom-http', z: 'tab', url: 'https://secret.example', urlType: 'msg' }]);
  assert.ok(atlas.resources.some((item) => item.kind === 'snowflake-table' && item.dynamic));
  assert.ok(atlas.resources.some((item) => item.kind === 'http-host' && item.dynamic));
  assert.doesNotMatch(JSON.stringify(atlas), /payload\.table|secret\.example/);
});

test('ATL-RK-2, ATL-RK-3, ATL-SRC-1: scoped palette discovery, precedence and safe fallback', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-palettes-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await assert.rejects(loadPaletteDescribers([dir], { requireDependencies: true }), { code: 'ATLAS_DEPS_MISSING' });
  const pkg = path.join(dir, 'node_modules', '@example', 'palette');
  await fs.mkdir(pkg, { recursive: true });
  await fs.writeFile(path.join(pkg, 'package.json'), JSON.stringify({ redkern: { atlas: './atlas.js' } }));
  await fs.writeFile(path.join(pkg, 'atlas.js'), `module.exports = {
    version: 1, types: ['custom', 'broken'],
    describe(node, ctx) {
      if (node.credentials || ctx.getNode(node.config)?.credentials) throw Error('credentials exposed');
      if (node.type === 'broken') throw Error('secret exception contents');
      return [{ kind: 'kafka-topic', name: node.topic, edge: 'writes', connection: 'https://user:secret@broker.example:443/a?token=x' }];
    }
  };`);
  const palettes = await loadPaletteDescribers([dir], { requireDependencies: true });
  const flows = [{ id: 'tab', type: 'tab' }, { id: 'config', type: 'kafka-config', credentials: { password: 'hidden' } },
    { id: 'n', type: 'custom', z: 'tab', topic: 'orders', config: 'config', credentials: { password: 'hidden' } },
    { id: 'b1', type: 'broken', z: 'tab', topic: 'fallback', config: 'config' },
    { id: 'b2', type: 'broken', z: 'tab', topic: 'fallback', config: 'config' }];
  const project = { resources: [{ kind: 'kafka-topic', nameFrom: 'topic', edge: 'reads' }] };
  const result = analyze(flows, { paletteDescribers: palettes.describers, describers: new Map([['custom', project], ['broken', project]]) });
  assert.equal(result.edges.find((edge) => edge.node === 'n').source, 'palette');
  assert.equal(result.edges.find((edge) => edge.node === 'n').edge, 'writes');
  assert.equal(result.resources.find((resource) => resource.name === 'orders').connection, 'broker.example');
  assert.equal(result.edges.find((edge) => edge.node === 'b1').source, 'project');
  assert.equal(result.warnings.filter((warning) => warning.code === 'PALETTE_DESCRIBER_INVALID').length, 1);
  assert.ok(result.warnings.some((warning) => warning.code === 'PROJECT_OVERRIDES_PALETTE'));
  assert.doesNotMatch(JSON.stringify(result), /secret|hidden|token=/);
});

test('ATL-RK-3: palette entry cannot escape its package directory', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-palette-path-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const pkg = path.join(dir, 'node_modules', 'palette');
  await fs.mkdir(pkg, { recursive: true });
  await fs.writeFile(path.join(dir, 'node_modules', 'outside.js'), "throw Error('must not execute');");
  await fs.writeFile(path.join(pkg, 'package.json'), JSON.stringify({ redkern: { atlas: '../outside.js' } }));
  const result = await loadPaletteDescribers([dir]);
  assert.equal(result.describers.size, 0);
  assert.ok(result.warnings.some((warning) => warning.code === 'PALETTE_DESCRIBER_INVALID'));
});

test('ATL-EXT-3: project JS is opt-out and lower priority than declarative project descriptions', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-js-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const describeDir = path.join(dir, 'describers');
  await fs.mkdir(describeDir);
  await fs.writeFile(path.join(describeDir, 'custom.js'),
    "module.exports = { version: 1, types: ['custom'], describe: n => [{kind:'kafka-topic', name:n.topic, edge:'writes'}] };\n");
  const loaded = await loadProjectJsDescribers(dir);
  assert.equal(loaded.describers.size, 1);
  assert.equal((await loadProjectJsDescribers(dir, false)).describers.size, 0);
  const flows = [{ id: 'tab', type: 'tab' }, { id: 'node', type: 'custom', z: 'tab', topic: 'orders' }];
  const atlas = analyze(flows, { projectJsDescribers: loaded.describers });
  assert.equal(atlas.edges[0].source, 'project');
  assert.equal(atlas.edges[0].edge, 'writes');
  const overridden = analyze(flows, { projectJsDescribers: loaded.describers, describers: new Map([['custom', {
    resources: [{ kind: 'kafka-topic', nameFrom: 'topic', edge: 'reads' }]
  }]]) });
  assert.equal(overridden.edges[0].edge, 'reads');
  await fs.writeFile(path.join(describeDir, 'custom.js'),
    "module.exports = { version: 1, types: ['custom'], describe: n => [{kind:'kafka-topic', name:n.topic, edge:'reads'}] };\n");
  const reloaded = await loadProjectJsDescribers(dir);
  assert.equal(analyze(flows, { projectJsDescribers: reloaded.describers }).edges[0].edge, 'reads');
});
