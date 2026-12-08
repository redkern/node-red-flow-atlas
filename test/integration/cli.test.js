'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const cli = path.resolve(__dirname, '../../bin/redkern-atlas.js');

test('ATL-CLI-1, ATL-CLI-2: installed CLI builds deterministic files and detects drift', async (t) => {
  const project = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-cli-'));
  t.after(() => fs.rm(project, { recursive: true, force: true }));
  await fs.mkdir(path.join(project, 'node_modules'));
  await fs.writeFile(path.join(project, 'flows.json'), JSON.stringify([
    { id: 'tab1', type: 'tab', label: 'API' },
    { id: 'n1', type: 'http in', z: 'tab1', url: '/health', method: 'get' }
  ]));

  const build = spawnSync(process.execPath, [cli, 'build', project], { encoding: 'utf8' });
  assert.equal(build.status, 0, build.stderr);
  const output = await fs.readFile(path.join(project, 'atlas', 'atlas.json'), 'utf8');
  const check = spawnSync(process.execPath, [cli, 'check', project], { encoding: 'utf8' });
  assert.equal(check.status, 0, check.stderr);

  const markdownFile = path.join(project, 'atlas', 'ATLAS.md');
  const markdown = await fs.readFile(markdownFile, 'utf8');
  await fs.writeFile(markdownFile, 'stale report\n');
  const markdownMismatch = spawnSync(process.execPath, [cli, 'check', project], { encoding: 'utf8' });
  assert.equal(markdownMismatch.status, 1, markdownMismatch.stderr);
  await fs.writeFile(markdownFile, markdown);

  await fs.writeFile(path.join(project, 'flows.json'), JSON.stringify([{ id: 'tab1', type: 'tab', label: 'Changed' }]));
  const mismatch = spawnSync(process.execPath, [cli, 'check', project], { encoding: 'utf8' });
  assert.equal(mismatch.status, 1);
  assert.match(mismatch.stderr, /MISMATCH/);
  assert.ok(output.endsWith('\n'));
});

test('ATL-CFG-3: CLI refuses output paths inside the splitter tree', async (t) => {
  const project = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-cli-path-'));
  t.after(() => fs.rm(project, { recursive: true, force: true }));
  await fs.mkdir(path.join(project, 'node_modules'));
  await fs.writeFile(path.join(project, 'flows.json'), '[]');
  await fs.writeFile(path.join(project, '.config.redkern-splitter.json'), JSON.stringify({ destinationFolder: 'generated' }));
  const result = spawnSync(process.execPath, [cli, 'build', project], {
    encoding: 'utf8',
    env: { ...process.env, REDKERN_ATLAS_DIR: 'generated/atlas' }
  });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /ATLAS_DIR_CONFLICT/);
});

test('ATL-RK-2: CLI reports missing dependencies instead of generating an incomplete atlas', async (t) => {
  const project = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-deps-'));
  t.after(() => fs.rm(project, { recursive: true, force: true }));
  await fs.writeFile(path.join(project, 'flows.json'), '[]');
  const result = spawnSync(process.execPath, [cli, 'build', project], { encoding: 'utf8' });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /ATLAS_DEPS_MISSING/);
  await assert.rejects(fs.stat(path.join(project, 'atlas', 'atlas.json')), { code: 'ENOENT' });
});

test('ATL-CLI-3, ATL-CLI-4: CLI diffs atlases and writes a deterministic platform map', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-platform-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const { analyze } = require('../../lib/analyze.js');
  const { resourceId } = require('../../lib/output.js');
  const make = (instance, method) => {
    const result = analyze([
      { id: 'tab', type: 'tab', label: instance },
      { id: 'node', type: 'function', z: 'tab', func: `global.${method}('orders')` }
    ], { instance });
    result.resources[0].kind = 'kafka-topic';
    result.edges[0].resource = resourceId(result.resources[0]);
    return result;
  };
  const files = ['old.json', 'new.json', 'reader.json'];
  await Promise.all([make('writer', 'get'), make('writer', 'set'), make('reader', 'get')]
    .map((atlas, i) => fs.writeFile(path.join(dir, files[i]), JSON.stringify(atlas))));
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd: dir, encoding: 'utf8' });
  const diff = run('diff', 'old.json', 'new.json');
  assert.equal(diff.status, 0, diff.stderr);
  assert.equal(JSON.parse(diff.stdout).edges.added[0].edge, 'writes');
  const merge = run('merge', 'new.json', 'reader.json');
  assert.equal(merge.status, 0, merge.stderr);
  const output = await fs.readFile(path.join(dir, 'platform-atlas.json'), 'utf8');
  assert.deepEqual(JSON.parse(output).crossInstance[0].links, [{ writer: 'writer', reader: 'reader' }]);
  assert.match(await fs.readFile(path.join(dir, 'PLATFORM-ATLAS.md'), 'utf8'), /writer \| reader/);
  assert.equal(run('merge', 'reader.json', 'new.json').status, 0);
  assert.equal(await fs.readFile(path.join(dir, 'platform-atlas.json'), 'utf8'), output);
  assert.notEqual(run('diff', 'old.json').status, 0);
});

test('ATL-SUG-1, ATL-SUG-2: suggest writes a reviewable draft without modifying project configuration or leaking values', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-suggest-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.mkdir(path.join(dir, 'node_modules'));
  const config = JSON.stringify({ describers: {} });
  await fs.writeFile(path.join(dir, '.config.redkern-atlas.json'), config);
  await fs.writeFile(path.join(dir, 'flows.json'), JSON.stringify([
    { id: 'tab', type: 'tab' }, { id: 'server', type: 'kafka-config' },
    { id: 'one', type: 'third-party', z: 'tab', broker: 'server', topic: 'private-topic' },
    { id: 'two', type: 'third-party', z: 'tab', broker: 'server', topic: 'other-topic' },
    { id: 'url', type: 'third-http', z: 'tab', url: 'https://user:secret@example.test/a?token=hidden' },
    { id: 'dynamic-url', type: 'third-dynamic-http', z: 'tab', url: 'payload.endpoint', urlType: 'msg' },
    { id: 'db', type: 'postgres-config' },
    { id: 'sql', type: 'third-sql', z: 'tab', server: 'db', query: "SELECT * FROM private_table WHERE password = 'sql-secret'" }
  ]));
  const result = spawnSync(process.execPath, [cli, 'suggest', dir], {
    encoding: 'utf8', env: { ...process.env, REDKERN_ATLAS_INFER: 'false' }
  });
  assert.equal(result.status, 0, result.stderr);
  const output = await fs.readFile(path.join(dir, 'atlas', 'suggested.config.json'), 'utf8');
  const draft = JSON.parse(output);
  assert.deepEqual(draft.describers['third-party']._evidence, { nodes: 2, tabs: 1, fields: ['topic'] });
  assert.equal(draft.describers['third-party'].resources[0].kind, 'kafka-topic');
  assert.deepEqual(draft.describers['third-sql'].resources, [{ kind: 'snowflake-table', nameFrom: 'query', sql: true, edge: 'uses' }]);
  assert.deepEqual(draft.describers['third-dynamic-http'].resources, [{ kind: 'http-host', nameFrom: 'url', edge: 'uses' }]);
  assert.doesNotMatch(output, /private-topic|private_table|secret|hidden/);
  assert.equal(await fs.readFile(path.join(dir, '.config.redkern-atlas.json'), 'utf8'), config);
  const Ajv = require('ajv/dist/2020');
  const schema = require('../../schema/config.schema.json');
  const validate = new Ajv().compile(schema);
  assert.equal(validate(draft), true, JSON.stringify(validate.errors));
});
