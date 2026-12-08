'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { analyze } = require('../../lib/analyze.js');

test('ATL-BI-1: mongodb4 honors collection operations without copying URI credentials', () => {
  const atlas = analyze([{ id: 'tab', type: 'tab' },
    { id: 'db', type: 'mongodb4-client', uriTabActive: 'tab-uri-advanced',
      uri: 'mongodb://user:secret@mongo.test:27018/orders?token=hidden', dbName: 'orders' },
    { id: 'read', type: 'mongodb4', z: 'tab', clientNode: 'db', mode: 'collection', collection: 'users', operation: 'find' },
    { id: 'write', type: 'mongodb4', z: 'tab', clientNode: 'db', mode: 'collection', collection: 'users', operation: 'updateMany' },
    { id: 'dynamic', type: 'mongodb4', z: 'tab', clientNode: 'db', mode: 'dynamic', operation: '' }]);
  assert.ok(atlas.resources.some((item) => item.name === 'users' && item.connection === 'mongo.test:27018/orders'));
  assert.ok(atlas.resources.some((item) => item.kind === 'mongo-collection' && item.dynamic));
  assert.ok(atlas.edges.some((item) => item.node === 'read' && item.edge === 'reads' && item.source === 'builtin'));
  assert.ok(atlas.edges.some((item) => item.node === 'write' && item.edge === 'writes'));
  assert.doesNotMatch(JSON.stringify(atlas), /secret|hidden/);
});

test('ATL-BI-1: PostgreSQL extracts configured SQL and includes overrides; MySQL is message-driven', () => {
  const atlas = analyze([{ id: 'tab', type: 'tab' },
    { id: 'pg', type: 'postgreSQLConfig', host: 'db.test', port: 5432, database: 'orders' },
    { id: 'mysql', type: 'MySQLdatabase', host: 'mysql.test', port: 3306, db: 'reports' },
    { id: 'query', type: 'postgresql', z: 'tab', postgreSQLConfig: 'pg', query: "INSERT INTO audit SELECT * FROM orders WHERE token = 'secret'" },
    { id: 'my', type: 'mysql', z: 'tab', mydb: 'mysql', topic: 'SELECT * FROM fake' }]);
  assert.ok(atlas.resources.some((item) => item.kind === 'sql-table' && item.name === 'orders' && item.connection === 'db.test:5432/orders'));
  assert.ok(atlas.edges.some((item) => item.node === 'query' && item.edge === 'writes'));
  assert.ok(atlas.resources.some((item) => item.dynamic && item.connection === 'mysql.test:3306/reports'));
  assert.ok(!atlas.resources.some((item) => item.name === 'fake'));
  assert.doesNotMatch(JSON.stringify(atlas), /secret|INSERT INTO/);
});

test('ATL-BI-1: email endpoints exclude recipients and Kafka uses its broker hosts', () => {
  const atlas = analyze([{ id: 'tab', type: 'tab' },
    { id: 'mail', type: 'e-mail', z: 'tab', server: 'smtp.test', port: 465, name: 'private@example.test', token: 'secret' },
    { id: 'mail-in', type: 'e-mail in', z: 'tab', server: 'imap.test', port: 993 },
    { id: 'broker', type: 'kafka-broker', hosts: 'b.test:9092,a.test:9092' },
    { id: 'producer', type: 'kafka-producer', z: 'tab', broker: 'broker', topic: 'orders' },
    { id: 'consumer', type: 'kafka-consumer', z: 'tab', broker: 'broker', topic: 'orders', groupid: 'workers' }]);
  assert.ok(atlas.resources.some((item) => item.kind === 'mail-server' && item.name === 'smtp.test:465'));
  assert.ok(atlas.edges.some((item) => item.node === 'mail-in' && item.edge === 'reads'));
  assert.ok(atlas.resources.some((item) => item.kind === 'kafka-topic' && item.connection === 'a.test:9092,b.test:9092'));
  assert.ok(atlas.resources.some((item) => item.kind === 'kafka-group' && item.name === 'workers'));
  assert.doesNotMatch(JSON.stringify(atlas), /secret|private@example/);
});

test('ATL-BI-1: Redis commands distinguish channels, keys and message-driven overrides', () => {
  const atlas = analyze([{ id: 'tab', type: 'tab' },
    { id: 'server', type: 'redis-config', optionsType: 'json', options: JSON.stringify({ host: 'redis.test', port: 6379, db: 2, password: 'secret' }) },
    { id: 'sub', type: 'redis-in', z: 'tab', server: 'server', command: 'subscribe', topic: 'events' },
    { id: 'pub', type: 'redis-out', z: 'tab', server: 'server', command: 'publish', topic: 'events' },
    { id: 'get', type: 'redis-command', z: 'tab', server: 'server', command: 'get', topic: 'orders' },
    { id: 'pattern', type: 'redis-in', z: 'tab', server: 'server', command: 'psubscribe', topic: 'user.*' }]);
  assert.ok(atlas.resources.some((item) => item.kind === 'redis-channel' && item.name === 'events' && item.connection === 'redis.test:6379/2'));
  assert.ok(atlas.edges.some((item) => item.node === 'pub' && item.edge === 'produces'));
  assert.ok(atlas.edges.some((item) => item.node === 'get' && item.edge === 'reads'));
  assert.ok(atlas.resources.some((item) => item.kind === 'redis-channel' && item.dynamic));
  assert.doesNotMatch(JSON.stringify(atlas), /secret|user\.\*/);
});
