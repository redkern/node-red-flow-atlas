'use strict';

function tokenize(sql) {
  const tokens = [];
  let i = 0;
  while (i < sql.length) {
    if (/\s/.test(sql[i])) { i += 1; continue; }
    if (sql.startsWith('--', i)) {
      const end = sql.indexOf('\n', i + 2);
      i = end === -1 ? sql.length : end + 1;
      continue;
    }
    if (sql.startsWith('/*', i)) {
      let depth = 1;
      i += 2;
      while (i < sql.length && depth) {
        if (sql.startsWith('/*', i)) { depth += 1; i += 2; }
        else if (sql.startsWith('*/', i)) { depth -= 1; i += 2; }
        else i += 1;
      }
      if (depth) return [];
      continue;
    }
    if (sql[i] === "'") {
      i += 1;
      let closed = false;
      while (i < sql.length) {
        if (sql[i] === '\\') { i += 2; continue; }
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") { i += 2; continue; }
          i += 1; closed = true; break;
        }
        i += 1;
      }
      if (!closed) return [];
      tokens.push({ type: 'literal' });
      continue;
    }
    if (sql[i] === '$') {
      const delimiter = sql.slice(i).match(/^\$(?:[a-zA-Z_][a-zA-Z0-9_]*)?\$/)?.[0];
      if (delimiter) {
        const end = sql.indexOf(delimiter, i + delimiter.length);
        if (end === -1) return [];
        i = end + delimiter.length;
        tokens.push({ type: 'literal' });
        continue;
      }
    }
    if (sql[i] === '"' || sql[i] === '`' || sql[i] === '[') {
      const close = sql[i] === '[' ? ']' : sql[i];
      i += 1;
      let value = '';
      let closed = false;
      while (i < sql.length) {
        if (sql[i] === close) {
          if (sql[i + 1] === close) { value += close; i += 2; continue; }
          i += 1; closed = true; break;
        }
        value += sql[i++];
      }
      if (!closed) return [];
      tokens.push({ type: 'identifier', value });
      continue;
    }
    const word = sql.slice(i).match(/^[a-zA-Z_][a-zA-Z0-9_$-]*/)?.[0];
    if (word) {
      tokens.push({ type: 'word', value: word });
      i += word.length;
      continue;
    }
    tokens.push({ type: 'symbol', value: sql[i++] });
  }
  return tokens;
}

function extractSqlResources(sql) {
  if (typeof sql !== 'string') return [];
  const tokens = tokenize(sql);
  const patterns = [
    { words: ['FROM'], edge: 'reads' },
    { words: ['JOIN'], edge: 'reads' },
    { words: ['INSERT', 'INTO'], edge: 'writes' },
    { words: ['UPDATE'], edge: 'writes' },
    { words: ['MERGE', 'INTO'], edge: 'writes' },
    { words: ['COPY', 'INTO'], edge: 'writes' },
    { words: ['DELETE', 'FROM'], edge: 'writes' }
  ];
  const resources = [];
  const seen = new Set();
  for (const pattern of patterns) {
    for (let index = 0; index < tokens.length; index += 1) {
      if (!pattern.words.every((word, offset) => tokens[index + offset]?.type === 'word' &&
          tokens[index + offset].value.toUpperCase() === word)) continue;
      if (pattern.words[0] === 'FROM' && tokens[index - 1]?.type === 'word' &&
          tokens[index - 1].value.toUpperCase() === 'DELETE') continue;
      let cursor = index + pattern.words.length;
      const parts = [];
      if (!['word', 'identifier'].includes(tokens[cursor]?.type)) continue;
      if (tokens[cursor].type === 'word' && ['SET', 'SELECT', 'VALUES', 'WHERE', 'FROM', 'JOIN'].includes(tokens[cursor].value.toUpperCase())) continue;
      parts.push(tokens[cursor++].value);
      while (tokens[cursor]?.value === '.' && ['word', 'identifier'].includes(tokens[cursor + 1]?.type)) {
        parts.push(tokens[cursor + 1].value);
        cursor += 2;
      }
      if (pattern.edge === 'reads' && tokens[cursor]?.value === '(') continue;
      const name = parts.join('.');
      const key = `${pattern.edge}\0${name}`;
      if (name && !seen.has(key)) {
        seen.add(key);
        resources.push({ kind: 'snowflake-table', name, edge: pattern.edge, source: 'builtin' });
      }
    }
  }
  return resources;
}

module.exports = { extractSqlResources };
