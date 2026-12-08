'use strict';

const acorn = require('acorn');

function secretSafeUrl(value) {
  if (typeof value !== 'string') return { dynamic: true };
  try {
    const url = new URL(value);
    return { dynamic: false, name: `${url.protocol}//${url.host}` };
  } catch {
    return { dynamic: true };
  }
}

function envPlaceholders(value, sink) {
  if (typeof value === 'string') {
    for (const match of value.matchAll(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g)) {
      sink.push({ kind: 'env', name: match[1], edge: 'uses-env', source: 'builtin' });
    }
  } else if (Array.isArray(value)) value.forEach((item) => envPlaceholders(item, sink));
  else if (value && typeof value === 'object') Object.values(value).forEach((item) => envPlaceholders(item, sink));
}

function analyzeFunctionCode(code, output) {
  if (typeof code !== 'string') return { parsed: true };
  let ast;
  try {
    ast = acorn.parse(code, { ecmaVersion: 2022, sourceType: 'script' });
  } catch {
    return { parsed: false };
  }
  const memberName = (member) => {
    if (!member.computed && member.property.type === 'Identifier') return member.property.name;
    if (member.computed && member.property.type === 'Literal' && typeof member.property.value === 'string') return member.property.value;
    return null;
  };
  const literalArgument = (argument) => {
    if (argument?.type === 'Literal' && typeof argument.value === 'string') return argument.value;
    if (argument?.type === 'TemplateLiteral' && argument.expressions.length === 0) return argument.quasis[0].value.cooked;
    return null;
  };
  const safeExpression = (argument) => {
    const text = code.slice(argument.start, argument.end);
    return /^(?:(?:msg|flow|global)(?:\.[A-Za-z_$][\w$]*)*|[A-Za-z_$][\w$]*)$/.test(text) ? text : '[expression]';
  };
  const visit = (value) => {
    if (!value || typeof value !== 'object') return;
    if (value.type === 'CallExpression' && value.callee.type === 'MemberExpression' && value.callee.object.type === 'Identifier') {
      const owner = value.callee.object.name;
      const method = memberName(value.callee);
      if ((owner === 'global' || owner === 'flow') && ['get', 'set', 'keys'].includes(method)) {
        const argument = value.arguments[0];
        const name = literalArgument(argument);
        const kind = owner === 'global' ? 'context-global' : 'context-flow';
        output.push(name === null
          ? { kind, name: '*', edge: method === 'set' ? 'writes' : 'reads', dynamic: true, expr: argument ? safeExpression(argument) : '[missing key]', source: 'builtin' }
          : { kind, name, edge: method === 'set' ? 'writes' : 'reads', source: 'builtin' });
      } else if (owner === 'env' && method === 'get') {
        const name = literalArgument(value.arguments[0]);
        if (name !== null) output.push({ kind: 'env', name, edge: 'uses-env', source: 'builtin' });
      }
    }
    for (const [key, child] of Object.entries(value)) {
      if (key === 'parent') continue;
      if (Array.isArray(child)) child.forEach(visit);
      else if (child && typeof child === 'object') visit(child);
    }
  };
  visit(ast);
  return { parsed: true };
}

function typedContext(value) {
  if (!value || typeof value !== 'object') return null;
  if (value.type === 'global') return 'context-global';
  if (value.type === 'flow') return 'context-flow';
  return null;
}

function literalContextKey(property) {
  if (typeof property === 'string') return property;
  if (property && typeof property.key === 'string') return property.key;
  if (property && property.type === 'str') return property.value;
  return null;
}

function describeCoreNode(node, ctx) {
  const out = [];
  const envOut = [];
  envPlaceholders(node, envOut);
  out.push(...envOut);

  if (node.type === 'http in') {
    const method = String(node.method || 'all').toLowerCase();
    const route = String(node.url || '/').replace(/[?#].*$/, '');
    out.push({ kind: 'http-route', name: `${method} ${route}`, edge: 'serves', source: 'builtin' });
  }
  if (node.type === 'http request') {
    const value = node.url || node.urlType;
    const result = secretSafeUrl(typeof value === 'object' ? value.value : value);
    out.push({ kind: 'http-host', name: result.name || '*', edge: 'calls', dynamic: result.dynamic, ...(result.expr ? { expr: result.expr } : {}), source: 'builtin' });
  }
  if (node.type === 'link out' || node.type === 'link in' || node.type === 'link call') {
    const targets = Array.isArray(node.links) ? node.links : (node.linkType ? [node.linkType] : []);
    if (targets.length) {
      for (const target of targets) out.push({ kind: 'link', name: String(target), edge: 'links', source: 'builtin' });
    } else if (node.type === 'link out') ctx.warn({ code: 'LINK_OUT_NO_TARGET', node: node.id });
  }
  if (['change', 'switch', 'inject'].includes(node.type)) {
    const fields = ['rules', 'outputs', 'payload', 'payloadType', 'property', 'value', 'valueType'];
    for (const field of fields) {
      const value = node[field];
      if (!value) continue;
      const items = Array.isArray(value) ? value : [value];
      for (const item of items) {
        const kind = typedContext(item);
        const key = literalContextKey(item);
        if (kind) out.push({ kind, name: key || '*', edge: 'reads', dynamic: !key, source: 'builtin' });
      }
    }
  }
  if (node.type === 'inject' && (node.repeat || node.crontab)) {
    out.push({ kind: 'schedule', name: String(node.crontab || `${node.repeat}s`), edge: 'produces', source: 'builtin' });
  }
  if (node.type === 'function') {
    for (const field of ['func', 'initialize', 'finalize']) {
      if (typeof node[field] !== 'string') continue;
      const result = analyzeFunctionCode(node[field], out);
      if (!result.parsed) ctx.warn({ code: 'UNPARSED', node: node.id, field });
    }
    if (Array.isArray(node.libs)) {
      for (const lib of node.libs) if (lib?.var) out.push({ kind: 'lib', name: String(lib.module || lib.var), edge: 'uses', source: 'builtin' });
    }
  }
  if (node.type === 'catch' || node.type === 'status' || node.type === 'complete') {
    if (node.scope) out.push({ kind: 'link', name: String(node.scope), edge: 'links', source: 'builtin' });
  }

  const seen = new Set();
  return out.filter((item) => {
    const key = stableKey(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function stableKey(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableKey).join(',')}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableKey(value[key])}`).join(',')}}`;
}

module.exports = { describeCoreNode, secretSafeUrl, analyzeFunctionCode };
