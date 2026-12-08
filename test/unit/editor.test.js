'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');

test('ATL-UI-5: editor script parses and both catalogs contain every displayed message', () => {
  const html = fs.readFileSync(path.join(root, 'plugin.html'), 'utf8');
  const script = html.match(/<script type="text\/javascript">([\s\S]*?)<\/script>/);
  assert.ok(script);
  assert.doesNotThrow(() => new vm.Script(script[1]));
  const keys = [...script[1].matchAll(/\bt\('([^']+)'\)/g)].map((match) => match[1]);
  keys.push(...['idle', 'analyzing', 'complete', 'error', 'worker', 'disabled'].map((state) => `state.${state}`));
  for (const locale of ['en-US', 'uk']) {
    const catalog = JSON.parse(fs.readFileSync(path.join(root, 'locales', locale, 'plugin.json'), 'utf8')).atlas;
    for (const key of keys) {
      const value = key.split('.').reduce((result, part) => result?.[part], catalog);
      assert.equal(typeof value, 'string', `${locale}: ${key}`);
      assert.ok(value.length, `${locale}: ${key}`);
    }
  }
});
