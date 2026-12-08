'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { analyze } = require('../../lib/analyze.js');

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

test('ATL-CORE-5: function context calls and env calls are detected', () => {
  const atlas = analyze([
    { id: 'tab1', type: 'tab', label: 'Functions' },
    { id: 'n1', type: 'function', z: 'tab1', func: "global.set('orders.total', 1); const x = flow.get('trace'); env.get('API_URL')" }
  ], { instance: 'api' });
  assert.ok(atlas.resources.some((resource) => resource.kind === 'context-global' && resource.name === 'orders.total'));
  assert.ok(atlas.resources.some((resource) => resource.kind === 'context-flow' && resource.name === 'trace'));
  assert.ok(atlas.resources.some((resource) => resource.kind === 'env' && resource.name === 'API_URL'));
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
    { id: 'instance1', type: 'sub1', z: 'tab1' },
    { id: 'instance2', type: 'sub1', z: 'tab2' },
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
