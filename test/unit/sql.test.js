'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { extractSqlResources } = require('../../lib/sql.js');

test('ATL-RK-5: SQL extracts reads and writes without query text', () => {
  const result = extractSqlResources('SELECT * FROM db.public.orders o JOIN db.public.users u ON u.id=o.id; INSERT INTO db.public.audit (id) VALUES (1)');
  assert.deepEqual(result.map((item) => [item.kind, item.name, item.edge]), [
    ['snowflake-table', 'db.public.orders', 'reads'],
    ['snowflake-table', 'db.public.users', 'reads'],
    ['snowflake-table', 'db.public.audit', 'writes']
  ]);
});
