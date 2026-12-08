'use strict';

const { extractSqlResources } = require('./sql.js');
const { staticConnection, secretSafeUrl } = require('./core.js');

function resource(kind, name, edge, connection, expr = '[dynamic]') {
  const dynamic = typeof name !== 'string' || !name || /\$\{|\{\{/.test(name);
  return { kind, name: dynamic ? '*' : name, edge, source: 'builtin',
    ...(dynamic ? { dynamic: true, expr } : {}), ...(connection ? { connection } : {}) };
}

function databaseConnection(host, port, database) {
  const connection = staticConnection(host && `${host}:${port}`);
  if (!connection) return undefined;
  return typeof database === 'string' && /^[a-zA-Z0-9._-]+$/.test(database) ? `${connection}/${database}` : connection;
}

function describeContrib(node, ctx) {
  if (node.type === 'mongodb4') {
    const config = ctx.getNode(node.clientNode);
    const uri = config?.uriTabActive === 'tab-uri-simple'
      ? `${config.protocol}://${config.hostname}${config.port ? `:${config.port}` : ''}` : config?.uri;
    const host = secretSafeUrl(uri);
    const connection = host.name ? databaseConnection(new URL(host.name).hostname,
      new URL(host.name).port || (new URL(host.name).protocol === 'mongodb+srv:' ? undefined : 27017), config?.dbName) : undefined;
    const reads = ['find', 'findOne', 'aggregate', 'countDocuments', 'estimatedDocumentCount', 'distinct'];
    const writes = ['insertOne', 'insertMany', 'updateOne', 'updateMany', 'replaceOne', 'deleteOne', 'deleteMany',
      'findOneAndUpdate', 'findOneAndReplace', 'findOneAndDelete', 'bulkWrite', 'drop', 'createIndex'];
    const edge = reads.includes(node.operation) ? 'reads' : writes.includes(node.operation) ? 'writes' : 'uses';
    if (node.mode === 'db') return [];
    return [resource('mongo-collection', node.collection, edge, connection, 'msg.collection')];
  }
  if (node.type === 'mysql' || node.type === 'postgresql') {
    const postgres = node.type === 'postgresql';
    const config = ctx.getNode(postgres ? node.postgreSQLConfig : node.mydb);
    const hostStatic = !postgres || !config?.hostFieldType || config.hostFieldType === 'str';
    const portStatic = !postgres || !config?.portFieldType || ['str', 'num'].includes(config.portFieldType);
    const databaseStatic = !postgres || !config?.databaseFieldType || config.databaseFieldType === 'str';
    const connection = hostStatic && portStatic && databaseStatic
      ? databaseConnection(config?.host, config?.port || (postgres ? 5432 : 3306), postgres ? config?.database : config?.db)
      : undefined;
    const out = postgres && typeof node.query === 'string' && !/\{\{|\$\{/.test(node.query)
      ? extractSqlResources(node.query).map((item) => ({ ...item, kind: 'sql-table', ...(connection ? { connection } : {}) })) : [];
    out.push(resource('sql-table', '', 'uses', connection, postgres ? 'msg.query' : 'msg.topic'));
    return out;
  }
  if (node.type === 'e-mail' || node.type === 'e-mail in') {
    const incoming = node.type === 'e-mail in';
    const connection = staticConnection(`${node.server || (incoming ? 'imap.gmail.com' : '')}:${node.port || (incoming ? 993 : '')}`);
    return [resource('mail-server', connection, incoming ? 'reads' : 'writes', undefined)];
  }
  if (node.type === 'kafka-producer' || node.type === 'kafka-consumer') {
    const config = ctx.getNode(node.broker);
    const connection = staticConnection(config?.hosts);
    const out = [resource('kafka-topic', node.topic, node.type === 'kafka-producer' ? 'produces' : 'consumes', connection)];
    if (node.type === 'kafka-consumer') out.push(resource('kafka-group', node.groupid, 'uses', connection));
    return out;
  }
  if (['redis-in', 'redis-out', 'redis-command'].includes(node.type)) {
    const config = ctx.getNode(node.server);
    let options;
    if (config && (!config.optionsType || ['json', 'str'].includes(config.optionsType))) {
      try { options = typeof config.options === 'string' ? JSON.parse(config.options) : config.options; }
      catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        ctx.warn({ code: 'REDIS_OPTIONS_INVALID', node: node.id, message: 'Redis options are not valid JSON' });
      }
    }
    const connection = !config?.cluster && options && typeof options === 'object' && !Array.isArray(options)
      ? databaseConnection(options.host, options.port || 6379, String(options.db ?? 0)) : undefined;
    const command = typeof node.command === 'string' ? node.command.toLowerCase() : '';
    const channel = ['subscribe', 'psubscribe', 'publish'].includes(command);
    const kind = channel ? 'redis-channel' : 'redis-key';
    const edge = command === 'publish' ? 'produces' : channel ? 'consumes'
      : ['blpop', 'brpop'].includes(command) ? 'consumes'
        : ['get', 'mget', 'hget', 'hgetall', 'lrange', 'smembers'].includes(command) ? 'reads'
          : ['set', 'hset', 'lpush', 'rpush', 'del', 'sadd'].includes(command) ? 'writes' : 'uses';
    const out = [resource(kind, command === 'psubscribe' ? '' : node.topic, edge, connection)];
    if (node.type !== 'redis-in' && node.topic) out.push(resource(kind, '', edge, connection, 'msg.topic'));
    return out;
  }
  return null;
}

module.exports = { describeContrib };
