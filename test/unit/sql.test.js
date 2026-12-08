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

test('ATL-OUT-4: SQL strings, comments and quoted columns cannot create fake resources', () => {
  const sql = `SELECT 'FROM secret', "FROM hidden" FROM "DB"."SCHEMA"."orders"
    -- JOIN token_secret
    WHERE value = $$UPDATE private$$ /* nested /* comment */ INSERT INTO password */`;
  const result = extractSqlResources(sql);
  assert.deepEqual(result.map((item) => item.name), ['DB.SCHEMA.orders']);
  assert.doesNotMatch(JSON.stringify(result), /secret|hidden|private|password/);
  assert.deepEqual(extractSqlResources("SELECT 'unterminated FROM secret"), []);
});

test('ATL-RK-5, ATL-BI-1: deletes are writes and conflict clauses or table functions are not table names', () => {
  const result = extractSqlResources(`INSERT INTO audit VALUES (1) ON CONFLICT DO UPDATE SET value=1;
    DELETE FROM obsolete WHERE id=1;
    SELECT * FROM jsonb_array_elements('[1,2]');`);
  assert.deepEqual(result.map((item) => [item.name, item.edge]), [['audit', 'writes'], ['obsolete', 'writes']]);
});
