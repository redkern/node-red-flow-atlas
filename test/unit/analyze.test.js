'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { analyze, analyzeAsync } = require('../../lib/analyze.js');

test('ATL-MOD-2: nested subflows resolve to every owning tab and report cycles', () => {
  const flows = [{ id: 'a', type: 'tab' }, { id: 'b', type: 'tab' },
    { id: 'outer', type: 'subflow' }, { id: 'inner', type: 'subflow' },
    { id: 'one', type: 'subflow:outer', z: 'a' }, { id: 'two', type: 'subflow:outer', z: 'b' },
    { id: 'nested', type: 'subflow:inner', z: 'outer' },
    { id: 'n', type: 'function', z: 'inner', func: "flow.get('orders'); return msg;" }];
  const atlas = analyze(flows);
  assert.deepEqual(atlas.subflows.find((item) => item.id === 'inner').instances,
    [{ id: 'nested', tab: 'a' }, { id: 'nested', tab: 'b' }]);
  assert.deepEqual(analyze([...flows].reverse()), atlas);
  const cycle = analyze([{ id: 'sub', type: 'subflow' }, { id: 'recursive', type: 'subflow:sub', z: 'sub' }]);
  assert.ok(cycle.warnings.some((item) => item.code === 'SUBFLOW_CYCLE'));
  assert.deepEqual(cycle.subflows[0].instances, []);
});

test('ATL-CORE-5: function bodies with top-level returns still expose dependencies', () => {
  const atlas = analyze([{ id: 'tab', type: 'tab' },
    { id: 'n', type: 'function', z: 'tab', func: "msg.payload = flow.get('orders'); return msg;",
      initialize: "global.set('ready', true); return;", finalize: "flow.set('closed', true);" }]);
  assert.ok(atlas.resources.some((item) => item.name === 'orders'));
  assert.ok(atlas.resources.some((item) => item.name === 'ready'));
  assert.ok(atlas.resources.some((item) => item.name === 'closed'));
  assert.ok(!atlas.warnings.some((item) => item.code === 'UNPARSED'));
});

test('ATL-CORE-2, ATL-CORE-6: links share target identities and scope lists create separate edges', () => {
  const atlas = analyze([{ id: 'a', type: 'tab' }, { id: 'b', type: 'tab' },
    { id: 'out', type: 'link out', z: 'a', links: ['in'] },
    { id: 'in', type: 'link in', z: 'b', links: ['out'] },
    { id: 'catch', type: 'catch', z: 'a', scope: ['out', 'other'] },
    { id: 'all', type: 'status', z: 'a', scope: null }]);
  const target = atlas.edges.find((edge) => edge.node === 'out').resource;
  assert.ok(atlas.edges.some((edge) => edge.node === 'in' && edge.resource === target));
  assert.equal(atlas.edges.filter((edge) => edge.node === 'catch').length, 2);
  assert.ok(!atlas.resources.some((item) => item.name === 'out,other'));
  assert.ok(!atlas.edges.some((edge) => edge.node === 'all'));
});

test('ATL-CORE-1: http nodes create route and host resources', () => {
  const atlas = analyze([
    { id: 'tab1', type: 'tab', label: 'API' },
    { id: 'n1', type: 'http in', z: 'tab1', url: '/orders', method: 'post' },
    { id: 'n2', type: 'http request', z: 'tab1', url: 'https://user:secret@example.com/v1?token=x' }
  ], { instance: 'api' });
  assert.ok(atlas.resources.some((resource) => resource.kind === 'http-route' && resource.name === 'post /orders'));
  assert.ok(atlas.resources.some((resource) => resource.kind === 'http-host' && resource.name === 'https://example.com'));
  assert.doesNotMatch(JSON.stringify(atlas), /secret|token=x|v1/);
});

test('ATL-OUT-4: credential placeholders are not interpreted as flow configuration', () => {
  const atlas = analyze([{ id: 'tab', type: 'tab' },
    { id: 'n', type: 'http request', z: 'tab', url: 'https://${HOST}/path',
      credentials: { password: '${SECRET_PASSWORD}' } }]);
  assert.ok(atlas.resources.some((item) => item.kind === 'http-host' && item.dynamic));
  assert.ok(atlas.resources.some((item) => item.kind === 'env' && item.name === 'HOST'));
  assert.doesNotMatch(JSON.stringify(atlas), /SECRET_PASSWORD/);
});

test('ATL-CORE-5: function context calls and env calls are detected', () => {
  const atlas = analyze([
    { id: 'tab1', type: 'tab', label: 'Functions' },
    { id: 'n1', type: 'function', z: 'tab1', func: "global.set('orders.total', 1); const x = flow.get('trace'); env.get('API_URL')" }
  ], { instance: 'api' });
  assert.ok(atlas.resources.some((resource) => resource.kind === 'context-global' && resource.name === 'orders.total'));
  assert.ok(atlas.resources.some((resource) => resource.kind === 'context-flow' && resource.name === 'trace'));
  assert.ok(atlas.resources.some((resource) => resource.kind === 'env' && resource.name === 'API_URL'));
});

test('ATL-CORE-3: Node-RED typed inputs distinguish context reads and writes', () => {
  const atlas = analyze([{ id: 'tab', type: 'tab' },
    { id: 'change', type: 'change', z: 'tab', rules: [
      { t: 'set', p: 'target', pt: 'global', to: 'source', tot: 'flow' },
      { t: 'move', p: 'old', pt: 'flow', to: 'new', tot: 'global' }
    ] },
    { id: 'switch', type: 'switch', z: 'tab', property: 'selected', propertyType: 'global',
      rules: [{ t: 'eq', v: 'LIMIT', vt: 'env' }] },
    { id: 'inject', type: 'inject', z: 'tab', props: [{ p: 'payload', v: 'initial', vt: 'flow' }] }
  ]);
  const edge = (node, kind, name, direction) => atlas.edges.some((item) => item.node === node && item.edge === direction &&
    atlas.resources.some((resource) => resource.kind === kind && resource.name === name && item.resource.includes(`"name":"${name}"`)));
  assert.ok(edge('change', 'context-global', 'target', 'writes'));
  assert.ok(edge('change', 'context-flow', 'source', 'reads'));
  assert.ok(edge('change', 'context-flow', 'old', 'reads'));
  assert.ok(edge('change', 'context-global', 'new', 'writes'));
  assert.ok(edge('switch', 'context-global', 'selected', 'reads'));
  assert.ok(edge('switch', 'env', 'LIMIT', 'uses-env'));
  assert.ok(edge('inject', 'context-flow', 'initial', 'reads'));
});

test('ATL-CORE-5: dynamic env keys do not expose expressions', () => {
  const atlas = analyze([{ id: 'tab', type: 'tab' },
    { id: 'function', type: 'function', z: 'tab', func: "env.get('prefix' + msg.secret)" }]);
  assert.ok(atlas.resources.some((item) => item.kind === 'env' && item.dynamic && item.name === '*'));
  assert.doesNotMatch(JSON.stringify(atlas), /prefix|secret/);
});

test('ATL-WARN-1..4: missing links, isolated context, duplicate routes and cross-tab context are reported', () => {
  const atlas = analyze([{ id: 'a', type: 'tab' }, { id: 'b', type: 'tab' },
    { id: 'out', type: 'link out', z: 'a', links: [] }, { id: 'in', type: 'link in', z: 'b', links: [] },
    { id: 'api1', type: 'http in', z: 'a', method: 'get', url: '/health' },
    { id: 'api2', type: 'http in', z: 'b', method: 'get', url: '/health' },
    { id: 'writer', type: 'function', z: 'a', func: "global.set('shared', 1); flow.set('local', 1)" },
    { id: 'reader', type: 'function', z: 'b', func: "global.get('shared'); flow.get('local')" }
  ]);
  for (const code of ['LINK_OUT_NO_TARGET', 'LINK_IN_NO_SOURCE', 'HTTP_ROUTE_DUPLICATE',
    'CONTEXT_NEVER_WRITTEN', 'CONTEXT_NEVER_READ', 'GLOBAL_CONTEXT_LINK']) {
    assert.ok(atlas.warnings.some((warning) => warning.code === code), code);
  }
  assert.deepEqual(atlas.warnings.find((warning) => warning.code === 'GLOBAL_CONTEXT_LINK').tabs, ['a', 'b']);
});

test('ATL-CORE-2: dynamic link calls do not invent a static target', () => {
  const atlas = analyze([{ id: 'tab', type: 'tab' },
    { id: 'n', type: 'link call', z: 'tab', links: [], linkType: 'dynamic' }]);
  assert.ok(atlas.resources.some((item) => item.kind === 'link' && item.name === '*' && item.dynamic));
  assert.ok(!atlas.resources.some((item) => item.name === 'dynamic'));
});

test('ATL-OUT-1: node order and object key order do not affect output', () => {
  const flows = [
    { id: 'n2', type: 'inject', z: 'tab1', payload: 'b' },
    { id: 'tab1', type: 'tab', label: 'Tab' },
    { id: 'n1', type: 'inject', z: 'tab1', payload: 'a' }
  ];
  const reordered = [flows[1], flows[2], flows[0]];
  assert.deepEqual(analyze(flows, { instance: 'api' }), analyze(reordered, { instance: 'api' }));
});

test('ATL-OUT-1: multiple dynamic expressions remain deterministic when node order changes', () => {
  const flows = [{ id: 'tab', type: 'tab' },
    { id: 'b', type: 'function', z: 'tab', func: 'global.get(msg.second)' },
    { id: 'a', type: 'function', z: 'tab', func: 'global.get(msg.first)' }];
  assert.deepEqual(analyze(flows), analyze([...flows].reverse()));
});

test('ATL-RT-3: incremental analysis yields and produces the same result as synchronous analysis', async () => {
  const flows = [{ id: 'tab', type: 'tab' }];
  for (let i = 0; i < 1000; i += 1) flows.push({ id: `n${i}`, type: 'function', z: 'tab', func: `flow.get('key${i}')` });
  let yielded = false;
  setImmediate(() => { yielded = true; });
  const result = await analyzeAsync(flows, { instance: 'api' });
  assert.equal(yielded, true);
  assert.deepEqual(result, analyze(flows, { instance: 'api' }));
});

test('ATL-MOD-1: dynamic context keys are represented by wildcard resources', () => {
  const atlas = analyze([
    { id: 'tab1', type: 'tab', label: 'Functions' },
    { id: 'n1', type: 'function', z: 'tab1', func: "global.set(msg.topic, 1); flow.get(msg.key)" }
  ], { instance: 'api' });
  assert.ok(atlas.resources.some((resource) => resource.dynamic === true && resource.name === '*'));
});

test('ATL-CORE-5: syntax errors are reported but do not stop analysis', () => {
  const atlas = analyze([
    { id: 'tab1', type: 'tab', label: 'Functions' },
    { id: 'n1', type: 'function', z: 'tab1', func: 'function {' }
  ], { instance: 'api' });
  assert.ok(atlas.warnings.some((warning) => warning.code === 'UNPARSED'));
});

test('ATL-CORE-5: AST analysis ignores context-like strings and comments', () => {
  const atlas = analyze([
    { id: 'tab1', type: 'tab', label: 'Functions' },
    { id: 'n1', type: 'function', z: 'tab1', func: "const text = \"global.get('fake')\"; // flow.set('fake', 1)\nglobal.get('real'); env.get('REGION')" }
  ], { instance: 'api' });
  assert.ok(atlas.resources.some((resource) => resource.kind === 'context-global' && resource.name === 'real'));
  assert.ok(atlas.resources.some((resource) => resource.kind === 'env' && resource.name === 'REGION'));
  assert.ok(!atlas.resources.some((resource) => resource.name === 'fake'));
});

test('ATL-MOD-2: subflow resources point to the template and list instance tabs', () => {
  const atlas = analyze([
    { id: 'tab1', type: 'tab', label: 'First' },
    { id: 'tab2', type: 'tab', label: 'Second' },
    { id: 'sub1', type: 'subflow', name: 'HTTP helper' },
    { id: 'instance1', type: 'subflow:sub1', z: 'tab1' },
    { id: 'instance2', type: 'subflow:sub1', z: 'tab2' },
    { id: 'http1', type: 'http request', z: 'sub1', url: 'https://api.example.test' }
  ], { instance: 'api' });
  const subflow = atlas.subflows.find((entry) => entry.id === 'sub1');
  assert.deepEqual(subflow.instances, [{ id: 'instance1', tab: 'tab1' }, { id: 'instance2', tab: 'tab2' }]);
  assert.equal(atlas.edges.find((edge) => edge.node === 'http1').subflow, 'sub1');
  assert.equal(atlas.edges.find((edge) => edge.node === 'http1').tab, '');
});

test('ATL-OUT-4: URL credentials and query data never leak into the atlas', () => {
  const secret = 'https://user:do-not-leak@example.com/path?token=token-secret';
  const atlas = analyze([
    { id: 'tab1', type: 'tab', label: 'API' },
    { id: 'n1', type: 'http request', z: 'tab1', url: secret }
  ], { instance: 'api' });
  assert.doesNotMatch(JSON.stringify(atlas), /user|do-not-leak|token-secret|\?token/);
  assert.ok(atlas.resources.some((resource) => resource.kind === 'http-host' && resource.name === 'https://example.com'));
});

test('ATL-OUT-4: unparseable URL values are represented without copying their contents', () => {
  const atlas = analyze([
    { id: 'tab1', type: 'tab', label: 'API' },
    { id: 'n1', type: 'http request', z: 'tab1', url: 'https://user:secret-token@/path?key=hidden' }
  ], { instance: 'api' });
  assert.doesNotMatch(JSON.stringify(atlas), /secret-token|hidden/);
});
