'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { writeAtlas, toMarkdown } = require('../../lib/output.js');
const { analyze } = require('../../lib/analyze.js');

test('ATL-MOD-2: markdown includes resources of subflows in their instance tabs', () => {
  const atlas = analyze([{ id: 'tab', type: 'tab', label: 'API' },
    { id: 'sub', type: 'subflow', name: 'Helper' },
    { id: 'instance', type: 'subflow:sub', z: 'tab' },
    { id: 'n', type: 'function', z: 'sub', func: "flow.get('orders'); return msg;" }]);
  const md = toMarkdown(atlas);
  assert.match(md, /\| API \| .*orders/);
  assert.match(md, /\| context-flow \| orders \| tab \| n \|/);
});

test('ATL-OUT-3: identical atlas output is not rewritten', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-output-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const atlas = analyze([{ id: 'tab1', type: 'tab', label: 'API' }], { instance: 'api' });
  assert.deepEqual(await writeAtlas(dir, atlas), { jsonChanged: true, mdChanged: true });
  const file = path.join(dir, 'atlas.json');
  const before = await fs.stat(file);
  assert.deepEqual(await writeAtlas(dir, atlas), { jsonChanged: false, mdChanged: false });
  const after = await fs.stat(file);
  assert.equal(after.ino, before.ino);
});

test('ATL-RT-4: a failed second output rename restores both previous files', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-output-rollback-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await writeAtlas(dir, analyze([{ id: 'tab', type: 'tab', label: 'Before' }]));
  const before = await Promise.all(['atlas.json', 'ATLAS.md'].map((name) => fs.readFile(path.join(dir, name), 'utf8')));
  const rename = fs.rename;
  t.mock.method(fs, 'rename', async (source, target) => {
    if (source.endsWith('.tmp') && path.basename(target) === 'ATLAS.md') {
      throw Object.assign(new Error('injected write failure'), { code: 'EIO' });
    }
    return rename(source, target);
  });
  await assert.rejects(writeAtlas(dir, analyze([{ id: 'tab', type: 'tab', label: 'After' }])), /injected write failure/);
  assert.deepEqual(await Promise.all(['atlas.json', 'ATLAS.md'].map((name) => fs.readFile(path.join(dir, name), 'utf8'))), before);
  assert.deepEqual((await fs.readdir(dir)).sort(), ['ATLAS.md', 'atlas.json']);
});

test('ATL-RT-4: staging failure does not replace the first output', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-output-stage-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const old = '{"previous":true}\n';
  await fs.writeFile(path.join(dir, 'atlas.json'), old);
  await fs.mkdir(path.join(dir, 'ATLAS.md'));
  await assert.rejects(writeAtlas(dir, analyze([])), { code: 'EISDIR' });
  assert.equal(await fs.readFile(path.join(dir, 'atlas.json'), 'utf8'), old);
  assert.deepEqual((await fs.readdir(dir)).sort(), ['ATLAS.md', 'atlas.json']);
});
