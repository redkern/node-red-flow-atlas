'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Ajv2020 = require('ajv/dist/2020');
const { analyze } = require('../../lib/analyze.js');

test('ATL-OUT-5: analyzer output satisfies the published JSON Schema', () => {
  const schema = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../schema/atlas.schema.json'), 'utf8'));
  const validate = new Ajv2020({ allErrors: true }).compile(schema);
  const atlas = analyze([
    { id: 'tab1', type: 'tab', label: 'API' },
    { id: 'n1', type: 'http in', z: 'tab1', url: '/health', method: 'get' }
  ], { instance: 'api' });
  assert.equal(validate(atlas), true, JSON.stringify(validate.errors));
});

test('ATL-OUT-5: schema rejects malformed resources, edges and subflow instances', () => {
  const schema = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../schema/atlas.schema.json'), 'utf8'));
  const validate = new Ajv2020().compile(schema);
  const atlas = analyze([{ id: 'tab', type: 'tab' }, { id: 'n', type: 'http in', z: 'tab', url: '/' }]);
  const invalidResource = structuredClone(atlas);
  invalidResource.resources[0].dynamic = true;
  assert.equal(validate(invalidResource), false);
  const invalidEdge = structuredClone(atlas);
  invalidEdge.edges[0].source = 'unknown';
  assert.equal(validate(invalidEdge), false);
  const invalidSubflow = structuredClone(atlas);
  invalidSubflow.subflows.push({ id: 's', name: 'S', instances: [{}] });
  assert.equal(validate(invalidSubflow), false);
});
