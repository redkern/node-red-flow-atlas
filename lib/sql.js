'use strict';

function extractSqlResources(sql) {
  if (typeof sql !== 'string') return [];
  const resources = [];
  const patterns = [
    { re: /\bFROM\s+([`"\w.\[\]-]+)/gi, edge: 'reads' },
    { re: /\bJOIN\s+([`"\w.\[\]-]+)/gi, edge: 'reads' },
    { re: /\bINSERT\s+INTO\s+([`"\w.\[\]-]+)/gi, edge: 'writes' },
    { re: /\bUPDATE\s+([`"\w.\[\]-]+)/gi, edge: 'writes' },
    { re: /\bMERGE\s+INTO\s+([`"\w.\[\]-]+)/gi, edge: 'writes' },
    { re: /\bCOPY\s+INTO\s+([`"\w.\[\]-]+)/gi, edge: 'writes' }
  ];
  for (const pattern of patterns) {
    let match;
    while ((match = pattern.re.exec(sql))) {
      const name = match[1].replace(/[`"]/g, '');
      if (name) resources.push({ kind: 'snowflake-table', name, edge: pattern.edge, source: 'builtin' });
    }
  }
  return resources.filter((item, index, all) => all.findIndex((other) => other.kind === item.kind && other.name === item.name && other.edge === item.edge) === index);
}

module.exports = { extractSqlResources };
