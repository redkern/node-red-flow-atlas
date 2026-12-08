'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { analyze } = require('../../lib/analyze.js');
const { resourceId } = require('../../lib/output.js');
const { diffAtlas, mergeAtlases, platformMarkdown } = require('../../lib/platform.js');

function atlas(instance, method, connection) {
  const result = analyze([
    { id: 'tab', type: 'tab', label: instance },
    { id: 'node', type: 'function', z: 'tab', func: `global.${method}('orders', 1)` }
  ], { instance });
  result.resources[0].kind = 'kafka-topic';
  result.resources[0].connection = connection;
  result.edges[0].resource = resourceId(result.resources[0]);
  return result;
}

test('ATL-CLI-3: diff reports added and removed resources and their edges', () => {
  const before = atlas('api', 'get', 'one');
  const after = atlas('api', 'set', 'two');
  const diff = diffAtlas(before, after);
  assert.equal(diff.resources.removed[0].connection, 'one');
  assert.equal(diff.resources.added[0].connection, 'two');
  assert.equal(diff.edges.removed[0].edge, 'reads');
  assert.equal(diff.edges.added[0].edge, 'writes');
  assert.throws(() => diffAtlas(before, atlas('other', 'get', 'one')), /different instances/);
});

test('ATL-CLI-4: four instances merge by connection and show cross-instance traffic', () => {
  const inputs = [
    atlas('producer', 'set', 'cluster-a'),
    atlas('consumer', 'get', 'cluster-a'),
    atlas('other-producer', 'set', 'cluster-b'),
    atlas('other-consumer', 'get', 'cluster-c')
  ];
  const merged = mergeAtlases(inputs);
  assert.equal(merged.resources.length, 3);
  assert.deepEqual(merged.crossInstance.map((entry) => [entry.resource.connection, entry.links]), [
    ['cluster-a', [{ writer: 'producer', reader: 'consumer' }]]
  ]);
  assert.deepEqual(mergeAtlases([...inputs].reverse()), merged);
  assert.match(platformMarkdown(merged), /cluster-a \| producer \| consumer/);
  assert.throws(() => mergeAtlases([inputs[0], inputs[0]]), /duplicate instance/);
});

test('ATL-CLI-4: subflow dependencies resolve to instance tabs, dynamic resources are not cross-instance matches', () => {
  const input = analyze([
    { id: 'tab', type: 'tab', label: 'API' },
    { id: 'sub', type: 'subflow', name: 'Helper' },
    { id: 'instance', type: 'subflow:sub', z: 'tab' },
    { id: 'node', type: 'function', z: 'sub', func: 'global.set(msg.key, 1)' }
  ], { instance: 'api' });
  const reader = analyze([{ id: 't', type: 'tab', label: 'Reader' },
    { id: 'n', type: 'function', z: 't', func: 'global.get(msg.key)' }], { instance: 'reader' });
  for (const atlas of [input, reader]) {
    atlas.resources[0].kind = 'kafka-topic';
    atlas.edges[0].resource = resourceId(atlas.resources[0]);
  }
  const merged = mergeAtlases([input, reader]);
  assert.equal(merged.resources.find((entry) => entry.instances[0].instance === 'api').instances[0].uses[0].tabName, 'API');
  assert.deepEqual(merged.crossInstance, []);
});

test('ATL-CLI-4: local context is not treated as a shared platform resource', () => {
  const input = (instance, method) => analyze([{ id: 'tab', type: 'tab' },
    { id: 'node', type: 'function', z: 'tab', func: `global.${method}('orders')` }], { instance });
  const merged = mergeAtlases([input('writer', 'set'), input('reader', 'get')]);
  assert.equal(merged.resources.length, 2);
  assert.deepEqual(merged.crossInstance, []);
});

test('ATL-CLI-4: malformed or incomplete input is rejected rather than silently merged', () => {
  const input = atlas('api', 'get', 'one');
  input.edges[0].resource = 'missing';
  assert.throws(() => mergeAtlases([input]), /unknown resource/);
  assert.throws(() => mergeAtlases([{ schemaVersion: 2 }]), /schemaVersion/);
  assert.throws(() => mergeAtlases([atlas('', 'get', 'one')]), /non-empty string/);
});
