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
