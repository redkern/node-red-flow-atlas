'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { analyze } = require('../../lib/analyze.js');

test('ATL-RK-4: flow-control state remains dynamic and includes its Redis database', () => {
  const atlas = analyze([{ id: 'tab', type: 'tab' },
    { id: 'config', type: 'redkern-flowctl-config', redisHost: 'redis.test', redisPort: 6379, redisDb: 2 },
    { id: 'limit', type: 'redkern-flowctl-limit', z: 'tab', config: 'config', limiter: 'orders', key: 'payload.secret', keyType: 'msg' }]);
  assert.ok(atlas.resources.some((item) => item.kind === 'redis-key' && item.dynamic && item.connection === 'redis.test:6379/db/2'));
  assert.doesNotMatch(JSON.stringify(atlas), /payload\.secret/);
});

test('ATL-RK-4: gateway endpoints omit credentials and declension only identifies its library', () => {
  const atlas = analyze([{ id: 'tab', type: 'tab' },
    { id: 'client', type: 'redkern-gateway-client-config', url: 'wss://user:secret@gateway.test/path?token=hidden' },
    { id: 'call', type: 'redkern-gateway-call', z: 'tab', client: 'client' },
    { id: 'dynamic', type: 'redkern-gateway-in', z: 'tab' },
    { id: 'declension', type: 'redkern-decl-inflect', z: 'tab', name: 'private person' }]);
  assert.ok(atlas.resources.some((item) => item.kind === 'http-host' && item.name === 'wss://gateway.test'));
  assert.ok(atlas.resources.some((item) => item.kind === 'http-host' && item.dynamic));
  assert.ok(atlas.resources.some((item) => item.kind === 'lib' && item.name === 'shevchenko'));
  assert.doesNotMatch(JSON.stringify(atlas), /secret|hidden|private person|path/);
});

test('ATL-RK-4: scheduler and done share schedule IDs, excluding disabled schedules and payloads', () => {
  const atlas = analyze([{ id: 'tab', type: 'tab' },
    { id: 'scheduler', type: 'redkern-scheduler', z: 'tab', schedules: [
      { id: 'morning', enabled: true, mode: 'daily', times: ['10:00'] },
      { id: 'off', enabled: false, mode: 'cron', cron: '* * * * *' }], allowDynamic: true, payload: 'secret' },
    { id: 'done', type: 'redkern-scheduler-done', z: 'tab', scheduler: 'scheduler' }]);
  const resource = atlas.resources.find((item) => item.name === 'scheduler/morning');
  assert.ok(resource);
  assert.match(resource.expr, /10:00/);
  assert.ok(atlas.edges.some((item) => item.node === 'scheduler' && item.edge === 'produces'));
  assert.ok(atlas.edges.some((item) => item.node === 'done' && item.resource.includes('scheduler/morning')));
  assert.ok(atlas.resources.some((item) => item.kind === 'schedule' && item.dynamic));
  assert.doesNotMatch(JSON.stringify(atlas), /secret|scheduler\/off/);
});

test('ATL-RK-4: Kafka fallback maps topics, group and broker without credentials', () => {
  const result = analyze([
    { id: 'tab', type: 'tab' },
    { id: 'broker', type: 'redkern-kafka-broker', brokers: 'b:9092,a:9092', credentials: { password: 'secret' } },
    { id: 'consumer', type: 'redkern-kafka-consumer', z: 'tab', broker: 'broker', topics: 'orders,payments',
      groupId: 'group', groupIdPrefix: 'prod-', onAckTimeout: 'dlq', dlqTopic: 'dead' },
    { id: 'producer', type: 'redkern-kafka-producer', z: 'tab', broker: 'broker', topic: 'orders', legacyMsgFields: true }
  ]);
  assert.ok(result.resources.some((item) => item.name === 'orders' && item.connection === 'a:9092,b:9092'));
  assert.ok(result.resources.some((item) => item.kind === 'kafka-group' && item.name === 'prod-group'));
  assert.ok(result.resources.some((item) => item.name === 'dead'));
  assert.ok(result.resources.some((item) => item.kind === 'kafka-topic' && item.dynamic));
  assert.ok(result.edges.some((item) => item.node === 'consumer' && item.edge === 'consumes' && item.source === 'builtin'));
  assert.ok(result.edges.some((item) => item.node === 'producer' && item.edge === 'produces'));
  assert.doesNotMatch(JSON.stringify(result), /secret/);
});

test('ATL-RK-4: Snowflake fallback identifies query reads, writes and dynamic SQL', () => {
  const result = analyze([
    { id: 'tab', type: 'tab' },
    { id: 'config', type: 'redkern-snowflake-config', account: 'account.region' },
    { id: 'query', type: 'redkern-snowflake-query', z: 'tab', snowflakeConfig: 'config',
      sql: 'INSERT INTO audit SELECT * FROM orders', allowMsgSql: false },
    { id: 'dynamic', type: 'redkern-snowflake-query', z: 'tab', snowflakeConfig: 'config', allowMsgSql: true },
    { id: 'load', type: 'redkern-snowflake-load', z: 'tab', snowflakeConfig: 'config', mode: 'copy', table: 'sales' }
  ]);
  for (const name of ['orders', 'audit', 'sales']) {
    assert.ok(result.resources.some((item) => item.name === name && item.connection === 'account.region'), name);
  }
  assert.ok(result.resources.some((item) => item.dynamic && item.kind === 'snowflake-table'));
  assert.ok(result.edges.some((item) => item.node === 'load' && item.edge === 'writes'));
  assert.doesNotMatch(JSON.stringify(result), /INSERT INTO/);
});

test('ATL-RK-4: Redis stream and list fallbacks include dynamic overrides and connection identity', () => {
  const result = analyze([{ id: 'tab', type: 'tab' },
    { id: 'redis', type: 'redkern-redis-config', host: 'redis.example', port: 6379, credentials: { password: 'secret' } },
    { id: 'in', type: 'redkern-redis-stream-in', z: 'tab', server: 'redis', streamKey: 'events', group: 'workers', deadLetterStream: 'dead' },
    { id: 'out', type: 'redkern-redis-stream-out', z: 'tab', server: 'redis', streamKey: 'events', allowMsgStream: true },
    { id: 'list', type: 'redkern-redis-list-in', z: 'tab', server: 'redis', key: 'jobs' }]);
  assert.ok(result.resources.some((item) => item.name === 'events' && item.connection === 'redis.example:6379/db/0'));
  assert.ok(result.resources.some((item) => item.kind === 'redis-group' && item.name === 'workers'));
  assert.ok(result.resources.some((item) => item.kind === 'redis-stream' && item.dynamic));
  assert.ok(result.edges.some((item) => item.node === 'in' && item.edge === 'consumes' && item.source === 'builtin'));
  assert.ok(result.edges.some((item) => item.node === 'out' && item.edge === 'produces'));
  assert.ok(result.resources.some((item) => item.kind === 'redis-key' && item.name === 'jobs'));
  assert.doesNotMatch(JSON.stringify(result), /secret/);
});

test('ATL-RK-4: jobs and Prometheus fallbacks use configuration identities', () => {
  const result = analyze([{ id: 'tab', type: 'tab' },
    { id: 'queue', type: 'redkern-jobs-queue', queueName: 'reports', redisHost: 'redis.example', redisPort: 6380 },
    { id: 'schedule', type: 'redkern-jobs-schedule', z: 'tab', queue: 'queue' },
    { id: 'worker', type: 'redkern-jobs-worker', z: 'tab', queue: 'queue' },
    { id: 'metric-config', type: 'redkern-prom-metric-config', metricName: 'orders_total' },
    { id: 'metric', type: 'redkern-prom-metric', z: 'tab', metric: 'metric-config' }]);
  assert.ok(result.resources.some((item) => item.kind === 'job-queue' && item.name === 'reports' && item.connection === 'redis.example:6380/db/0'));
  assert.ok(result.edges.some((item) => item.node === 'schedule' && item.edge === 'produces'));
  assert.ok(result.edges.some((item) => item.node === 'worker' && item.edge === 'consumes'));
  assert.ok(result.resources.some((item) => item.kind === 'metric' && item.name === 'orders_total'));
});

test('ATL-RK-4: Redis streams and job queues in different databases remain distinct', () => {
  const flows = [{ id: 'tab', type: 'tab' }];
  for (const db of [0, 2]) {
    flows.push(
      { id: `redis-${db}`, type: 'redkern-redis-config', host: 'redis.example', db },
      { id: `stream-${db}`, type: 'redkern-redis-stream-in', z: 'tab', server: `redis-${db}`, streamKey: 'events' },
      { id: `queue-${db}`, type: 'redkern-jobs-queue', redisHost: 'redis.example', redisDb: db, queueName: 'reports' },
      { id: `worker-${db}`, type: 'redkern-jobs-worker', z: 'tab', queue: `queue-${db}` });
  }
  const result = analyze(flows);
  for (const name of ['events', 'reports']) {
    const resources = result.resources.filter((item) => item.name === name);
    assert.deepEqual(resources.map((item) => item.connection).sort(),
      ['redis.example:6379/db/0', 'redis.example:6379/db/2']);
    const prefix = name === 'events' ? 'stream-' : 'worker-';
    assert.equal(new Set(result.edges.filter((item) => item.node.startsWith(prefix) && item.edge === 'consumes')
      .map((item) => item.resource)).size, 2);
  }
});

test('ATL-RK-4: journey operations use definition IDs and distinguish Redis databases', () => {
  const result = analyze([{ id: 'tab', type: 'tab' },
    { id: 'def', type: 'redkern-journey-def', definition: JSON.stringify({ id: 'onboarding', description: 'secret' }),
      redisHost: 'redis.example', redisPort: 6379, redisDb: 2 },
    { id: 'bad-def', type: 'redkern-journey-def', definition: '{bad secret' },
    { id: 'enroll', type: 'redkern-journey-enroll', z: 'tab', def: 'def' },
    { id: 'query', type: 'redkern-journey-query', z: 'tab', def: 'def' },
    { id: 'actions', type: 'redkern-journey-actions', z: 'tab', def: 'def' },
    { id: 'bad', type: 'redkern-journey-event', z: 'tab', def: 'bad-def' }]);
  assert.ok(result.resources.some((item) => item.kind === 'journey' && item.name === 'onboarding' && item.connection === 'redis.example:6379/db/2'));
  assert.ok(result.resources.some((item) => item.kind === 'journey' && item.dynamic));
  assert.ok(result.edges.some((item) => item.node === 'enroll' && item.edge === 'writes'));
  assert.ok(result.edges.some((item) => item.node === 'query' && item.edge === 'reads'));
  assert.ok(result.edges.some((item) => item.node === 'actions' && item.edge === 'consumes'));
  assert.ok(result.warnings.some((item) => item.code === 'JOURNEY_DEFINITION_INVALID' && item.node === 'bad'));
  assert.doesNotMatch(JSON.stringify(result), /secret/);
});
