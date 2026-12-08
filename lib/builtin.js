'use strict';

const { extractSqlResources } = require('./sql.js');
const { secretSafeUrl, staticConnection, stableKey } = require('./core.js');
const { describeContrib } = require('./contrib.js');

function describeBuiltin(node, ctx) {
  if (['redkern-decl-inflect', 'redkern-decl-gender'].includes(node.type)) {
    return [{ kind: 'lib', name: 'shevchenko', edge: 'uses', source: 'builtin' }];
  }
  if (['redkern-flowctl-dedupe', 'redkern-flowctl-commit', 'redkern-flowctl-limit', 'redkern-flowctl-acquire',
    'redkern-flowctl-release', 'redkern-flowctl-retry', 'redkern-flowctl-meter'].includes(node.type)) {
    const config = ctx.getNode(node.config);
    const host = config?.redisMode === 'cluster' ? undefined
      : staticConnection(config?.redisHost && `${config.redisHost}:${config.redisPort || 6379}`);
    const db = Number(config?.redisDb || 0);
    const connection = host && Number.isInteger(db) && db >= 0 ? `${host}/db/${db}` : undefined;
    return [{ kind: 'redis-key', name: '*', dynamic: true, expr: '[flow-control state]', edge: 'uses', source: 'builtin',
      ...(connection ? { connection } : {}) }];
  }
  if (['redkern-gateway-call', 'redkern-gateway-out', 'redkern-gateway-in', 'redkern-gateway-adapter'].includes(node.type)) {
    const config = ctx.getNode(node.type === 'redkern-gateway-adapter' ? node.api : node.client);
    const host = secretSafeUrl(config?.url);
    return [{ kind: 'http-host', name: host.name || '*', edge: 'calls', source: 'builtin',
      ...(host.dynamic ? { dynamic: true, expr: '[gateway endpoint]' } : {}) }];
  }
  if (node.type === 'redkern-scheduler') {
    const out = [];
    const config = ctx.getNode(node.config);
    for (const schedule of Array.isArray(node.schedules) ? node.schedules : []) {
      if (!schedule || schedule.enabled === false || typeof schedule.id !== 'string') continue;
      const timing = {};
      for (const field of ['mode', 'cron', 'times', 'days', 'every', 'monthly', 'once']) {
        if (schedule[field] !== undefined) timing[field] = schedule[field];
      }
      timing.tz = schedule.tz || config?.timezone || '';
      out.push({ kind: 'schedule', name: `${node.id}/${schedule.id}`, expr: stableKey(timing), edge: 'produces', source: 'builtin' });
    }
    if (node.allowDynamic) out.push({ kind: 'schedule', name: '*', edge: 'produces', dynamic: true, expr: '[dynamic schedule]', source: 'builtin' });
    return out;
  }
  if (node.type === 'redkern-scheduler-done' && typeof node.scheduler === 'string' && node.scheduler) {
    const scheduler = ctx.getNode(node.scheduler);
    return (Array.isArray(scheduler?.schedules) ? scheduler.schedules : [])
      .filter((schedule) => schedule && schedule.enabled !== false && typeof schedule.id === 'string')
      .map((schedule) => ({ kind: 'schedule', name: `${node.scheduler}/${schedule.id}`, edge: 'uses', source: 'builtin' }));
  }
  const kafka = ['redkern-kafka-producer', 'redkern-kafka-consumer', 'redkern-kafka-history-reader'];
  if (kafka.includes(node.type)) {
    const config = ctx.getNode(node.broker);
    const connection = staticConnection(config?.brokers);
    const out = [];
    function add(kind, value, edge, dynamicExpr) {
      const dynamic = !value || /\$\{/.test(value);
      out.push({ kind, name: dynamic ? '*' : value, edge, source: 'builtin',
        ...(dynamic ? { dynamic: true, expr: dynamicExpr } : {}), ...(connection ? { connection } : {}) });
    }
    if (node.type === 'redkern-kafka-consumer') {
      if (node.subscription === 'pattern') add('kafka-topic', '', 'consumes', '[pattern]');
      else {
        const topics = typeof node.topics === 'string' ? node.topics.split(',').map((value) => value.trim()).filter(Boolean) : [];
        for (const topic of topics) add('kafka-topic', topic, 'consumes', '[dynamic]');
        if (!topics.length) add('kafka-topic', '', 'consumes', '[dynamic]');
      }
      if (node.groupId) add('kafka-group', `${node.groupIdPrefix || ''}${node.groupId}`, 'uses', '[dynamic]');
      if (node.dlqTopic && (node.onAckTimeout === 'dlq' || node.deserializeErrors === 'dlq')) add('kafka-topic', node.dlqTopic, 'produces', '[dynamic]');
    } else {
      add('kafka-topic', node.topic, node.type === 'redkern-kafka-producer' ? 'produces' : 'reads', 'msg.topic');
      if (node.type === 'redkern-kafka-producer' && node.legacyMsgFields && node.topic) add('kafka-topic', '', 'produces', 'msg.topic');
      if (node.type === 'redkern-kafka-history-reader' && node.topic) add('kafka-topic', '', 'reads', 'msg.payload.topic');
      if (node.subject) add('schema-subject', node.subject, 'uses', '[dynamic]');
    }
    return out;
  }
  if (['redkern-redis-list-in', 'redkern-redis-stream-in', 'redkern-redis-stream-out', 'redkern-redis-stream-ack'].includes(node.type)) {
    const config = ctx.getNode(node.server);
    const host = config?.mode === 'cluster'
      ? staticConnection(config.clusterNodes)
      : staticConnection(config?.host && `${config.host}:${config.port || 6379}`);
    const db = config?.db === undefined || config.db === '' ? 0 : Number(config.db);
    const connection = config?.mode === 'cluster' ? host
      : host && Number.isInteger(db) && db >= 0 && db <= 1024 ? `${host}/db/${db}` : undefined;
    const output = [];
    function add(kind, value, edge, expr) {
      const dynamic = typeof value !== 'string' || !value || /\$\{/.test(value);
      output.push({ kind, name: dynamic ? '*' : value, edge, source: 'builtin',
        ...(dynamic ? { dynamic: true, expr } : {}), ...(connection ? { connection } : {}) });
    }
    if (node.type === 'redkern-redis-list-in') {
      add('redis-key', node.key, 'consumes', '[dynamic]');
    } else {
      const edge = node.type === 'redkern-redis-stream-out' ? 'produces' : node.type === 'redkern-redis-stream-in' ? 'consumes' : 'uses';
      add('redis-stream', node.streamKey, edge, 'msg.stream');
      if ((node.type === 'redkern-redis-stream-out' && node.allowMsgStream && node.streamKey) ||
          (node.type === 'redkern-redis-stream-ack' && node.streamKey)) add('redis-stream', '', edge, 'msg.stream');
      if (node.type !== 'redkern-redis-stream-out') {
        add('redis-group', node.group, 'uses', '[dynamic]');
        if (node.type === 'redkern-redis-stream-ack' && node.group) add('redis-group', '', 'uses', '[dynamic]');
      }
      if (node.type === 'redkern-redis-stream-in' && node.deadLetterStream) add('redis-stream', node.deadLetterStream, 'produces', '[dynamic]');
    }
    return output;
  }
  const jobEdges = {
    'redkern-jobs-schedule': 'produces',
    'redkern-jobs-worker': 'consumes',
    'redkern-jobs-ack': 'uses',
    'redkern-jobs-cancel': 'writes',
    'redkern-jobs-inspect': 'reads'
  };
  if (Object.hasOwn(jobEdges, node.type)) {
    const config = ctx.getNode(node.queue);
    const name = config?.queueName;
    const host = config?.redisMode === 'cluster' ? undefined
      : staticConnection(config?.redisHost && `${config.redisHost}:${config.redisPort || 6379}`);
    const db = config?.redisDb === undefined || config.redisDb === '' ? 0 : Number(config.redisDb);
    const connection = host && Number.isInteger(db) && db >= 0 && db <= 15 ? `${host}/db/${db}` : undefined;
    const dynamic = typeof name !== 'string' || !name || /\$\{/.test(name);
    return [{ kind: 'job-queue', name: dynamic ? '*' : name, edge: jobEdges[node.type], source: 'builtin',
      ...(dynamic ? { dynamic: true, expr: '[dynamic]' } : {}), ...(connection ? { connection } : {}) }];
  }
  if (node.type === 'redkern-prom-metric') {
    const config = ctx.getNode(node.metric);
    const name = config?.metricName;
    const dynamic = typeof name !== 'string' || !name || /\$\{/.test(name);
    return [{ kind: 'metric', name: dynamic ? '*' : name, edge: 'writes', source: 'builtin',
      ...(dynamic ? { dynamic: true, expr: '[dynamic]' } : {}) }];
  }
  const journeyEdges = {
    'redkern-journey-enroll': 'writes',
    'redkern-journey-event': 'writes',
    'redkern-journey-actions': 'consumes',
    'redkern-journey-exit': 'writes',
    'redkern-journey-query': 'reads'
  };
  if (Object.hasOwn(journeyEdges, node.type)) {
    const config = ctx.getNode(node.def);
    let definition = config?.definition;
    if (typeof definition === 'string') {
      try { definition = JSON.parse(definition); }
      catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        ctx.warn({ code: 'JOURNEY_DEFINITION_INVALID', node: node.id, message: 'journey definition is not valid JSON' });
        definition = undefined;
      }
    }
    const id = definition?.id;
    const dynamic = typeof id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(id);
    const host = config?.redisMode === 'cluster' ? undefined
      : staticConnection(config?.redisHost && `${config.redisHost}:${config.redisPort || 6379}`);
    const db = config?.redisDb === undefined || config.redisDb === '' ? 0 : Number(config.redisDb);
    const connection = host && Number.isInteger(db) && db >= 0 && db <= 255 ? `${host}/db/${db}` : undefined;
    return [{ kind: 'journey', name: dynamic ? '*' : id, edge: journeyEdges[node.type], source: 'builtin',
      ...(dynamic ? { dynamic: true, expr: '[journey definition]' } : {}), ...(connection ? { connection } : {}) }];
  }
  if (node.type === 'redkern-snowflake-query' || node.type === 'redkern-snowflake-load') {
    const config = ctx.getNode(node.snowflakeConfig);
    const connection = staticConnection(config?.account);
    let descriptions;
    if (node.type === 'redkern-snowflake-query') {
      descriptions = extractSqlResources(node.sql);
      if ((!node.sql && node.allowMsgSql) || (node.allowMsgSql && node.legacyMsgFields)) {
        descriptions.push({ kind: 'snowflake-table', name: '*', edge: 'uses', dynamic: true, expr: 'msg.sqlText' });
      }
    } else {
      descriptions = node.table && node.mode !== 'snowpipe'
        ? [{ kind: 'snowflake-table', name: node.table, edge: 'writes' }] : [];
    }
    return descriptions.map((description) => ({ ...description, source: 'builtin', ...(connection ? { connection } : {}) }));
  }
  return describeContrib(node, ctx);
}

module.exports = { describeBuiltin };
