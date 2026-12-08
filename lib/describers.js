'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const Ajv = require('ajv/dist/2020');
const schema = require('../schema/config.schema.json');
const { secretSafeUrl } = require('./core.js');
const { extractSqlResources } = require('./sql.js');

const ajv = new Ajv({ allErrors: true });
const validateConfig = ajv.compile(schema);
const validateDescriber = ajv.compile({ ...schema.$defs.describer, $defs: schema.$defs });

async function loadPaletteDescribers(roots, { requireDependencies = false, packageDirs = [] } = {}) {
  const describers = new Map();
  const warnings = [];
  let foundModules = false;
  const seenPackages = new Set();
  const locations = new Set(packageDirs);
  for (const root of [...new Set(roots.map((item) => path.resolve(item)))]) {
    const modulesDir = path.join(root, 'node_modules');
    let entries;
    try { entries = await fs.readdir(modulesDir, { withFileTypes: true }); }
    catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    foundModules = true;
    const packages = [];
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
      if (entry.name.startsWith('.')) continue;
      const location = path.join(modulesDir, entry.name);
      if (entry.name.startsWith('@')) {
        let scoped;
        try { scoped = await fs.readdir(location, { withFileTypes: true }); }
        catch (error) {
          if (error.code === 'ENOTDIR') continue;
          throw error;
        }
        for (const child of scoped.sort((a, b) => a.name.localeCompare(b.name, 'en'))) packages.push(path.join(location, child.name));
      } else packages.push(location);
    }
    for (const location of packages) locations.add(location);
  }
  for (const location of locations) {
    let pkg;
    try { pkg = JSON.parse(await fs.readFile(path.join(location, 'package.json'), 'utf8')); }
    catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') continue;
      warnings.push({ code: 'PALETTE_DESCRIBER_INVALID', message: 'invalid package metadata' });
      continue;
    }
    if (pkg?.redkern?.atlas === undefined) continue;
    try {
      if (typeof pkg.redkern.atlas !== 'string' || path.isAbsolute(pkg.redkern.atlas)) throw new Error('invalid path');
      const packageDir = await fs.realpath(location);
      if (seenPackages.has(packageDir)) continue;
      seenPackages.add(packageDir);
      const modulePath = await fs.realpath(path.resolve(packageDir, pkg.redkern.atlas));
      const relative = path.relative(packageDir, modulePath);
      if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error('path outside package');
      const module = require(modulePath);
      if (!module || module.version !== 1 || !Array.isArray(module.types) || !module.types.length ||
          module.types.some((type) => typeof type !== 'string' || !type) || typeof module.describe !== 'function') throw new Error('invalid contract');
      for (const type of module.types) {
        if (describers.has(type)) {
          warnings.push({ code: 'PALETTE_DESCRIBER_CONFLICT', type, message: 'multiple palette describers' });
          continue;
        }
        describers.set(type, module);
      }
    } catch {
      warnings.push({ code: 'PALETTE_DESCRIBER_INVALID', message: 'palette describer could not be loaded' });
    }
  }
  if (requireDependencies && !foundModules) throw Object.assign(new Error('node_modules is missing; install project dependencies first'), { code: 'ATLAS_DEPS_MISSING' });
  return { describers, warnings };
}

function describePaletteNode(node, ctx, module) {
  const withoutCredentials = (value) => {
    if (!value || typeof value !== 'object') return value;
    const { credentials, ...rest } = value;
    return rest;
  };
  const descriptions = module.describe(withoutCredentials(node), { getNode: (id) => withoutCredentials(ctx.getNode(id)) });
  if (!Array.isArray(descriptions)) throw new Error('invalid palette result');
  return descriptions.map((description) => {
    if (!description || typeof description.kind !== 'string' || !description.kind ||
        typeof description.name !== 'string' || !description.name ||
        typeof description.edge !== 'string' || !description.edge ||
        (description.connection !== undefined && typeof description.connection !== 'string') ||
        (description.dynamic !== undefined && typeof description.dynamic !== 'boolean') ||
        (description.expr !== undefined && typeof description.expr !== 'string')) throw new Error('invalid palette result');
    const result = { kind: description.kind, name: description.name, edge: description.edge, source: 'palette' };
    if (description.connection) {
      const safe = secretSafeUrl(description.connection);
      if (safe.dynamic) {
        if (!/^[a-zA-Z0-9._-]+(?::[0-9]+)?$/.test(description.connection)) throw new Error('unsafe connection');
        result.connection = description.connection;
      } else result.connection = new URL(safe.name).host;
    }
    if (description.dynamic) {
      result.name = '*';
      result.dynamic = true;
      result.expr = '[dynamic]';
    } else if (result.kind === 'http-host') {
      const safe = secretSafeUrl(result.name);
      if (safe.dynamic) throw new Error('unsafe URL');
      result.name = safe.name;
    }
    return result;
  });
}

async function loadProjectJsDescribers(atlasDir, enabled = true) {
  const describers = new Map();
  const warnings = [];
  if (!enabled) return { describers, warnings };
  const dir = path.join(atlasDir, 'describers');
  let entries;
  try { entries = await fs.readdir(dir, { withFileTypes: true }); }
  catch (error) {
    if (error.code === 'ENOENT') return { describers, warnings };
    throw error;
  }
  const realDir = await fs.realpath(dir);
  const relativeToAtlas = path.relative(await fs.realpath(atlasDir), realDir);
  if (relativeToAtlas === '..' || relativeToAtlas.startsWith(`..${path.sep}`) || path.isAbsolute(relativeToAtlas)) {
    throw Object.assign(new Error('project describer directory resolves outside atlas directory'), { code: 'ATLAS_DIR_CONFLICT' });
  }
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
    if (!entry.name.endsWith('.js')) continue;
    const type = entry.name.slice(0, -3);
    try {
      const file = await fs.realpath(path.join(dir, entry.name));
      const relative = path.relative(realDir, file);
      if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error('path outside describer directory');
      delete require.cache[require.resolve(file)];
      const module = require(file);
      if (!type || !module || module.version !== 1 || !Array.isArray(module.types) ||
          !module.types.includes(type) || typeof module.describe !== 'function') throw new Error('invalid contract');
      describers.set(type, module);
    } catch {
      warnings.push({ code: 'PROJECT_DESCRIBER_INVALID', type, message: 'project describer could not be loaded' });
    }
  }
  return { describers, warnings };
}

async function loadProjectDescribers(projectDir) {
  const file = path.join(projectDir, '.config.redkern-atlas.json');
  let config;
  try {
    config = JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return { describers: new Map(), warnings: [] };
    if (!(error instanceof SyntaxError)) throw error;
    return { describers: new Map(), warnings: [{ code: 'ATLAS_CONFIG_INVALID', message: 'invalid JSON' }] };
  }
  const warnings = [];
  const describers = new Map();
  if (!validateConfig(config)) warnings.push({ code: 'ATLAS_CONFIG_INVALID', message: 'project configuration does not match schema' });
  if (!config || typeof config !== 'object' || Array.isArray(config) ||
      !config.describers || typeof config.describers !== 'object' || Array.isArray(config.describers)) {
    return { describers, warnings };
  }
  for (const [type, spec] of Object.entries(config.describers)) {
    if (validateDescriber(spec)) describers.set(type, spec);
    else warnings.push({ code: 'ATLAS_CONFIG_INVALID', type, message: 'invalid describer' });
  }
  return { describers, warnings };
}

function describeProjectNode(node, ctx, spec) {
  let connection;
  if (spec.connectionFrom) {
    const config = ctx.getNode(node[spec.connectionFrom.configNode]);
    const result = secretSafeUrl(config?.[spec.connectionFrom.field]);
    if (!result.dynamic) connection = new URL(result.name).host;
  }
  return spec.resources.flatMap((resource) => {
    const value = node[resource.nameFrom];
    if (value === undefined || value === null || value === '') return [];
    const type = node[`${resource.nameFrom}Type`];
    const dynamic = (typeof type === 'string' && type !== 'str') || typeof value !== 'string' || /\$\{|\{\{/.test(value);
    const edge = resource.edge || (Object.hasOwn(resource.edgeFrom.map, node[resource.edgeFrom.field])
      ? resource.edgeFrom.map[node[resource.edgeFrom.field]] : resource.edgeFrom.default);
    if (resource.sql && !dynamic) {
      return extractSqlResources(value).map((item) => ({ ...item, kind: resource.kind, edge, source: 'project',
        ...(connection ? { connection } : {}) }));
    }
    let name = dynamic ? '*' : value;
    if (!dynamic && resource.kind === 'http-host') {
      const url = secretSafeUrl(value);
      if (url.dynamic) return [{ kind: resource.kind, name: '*', edge, dynamic: true, source: 'project', ...(connection ? { connection } : {}) }];
      name = url.name;
    }
    return [{ kind: resource.kind, name, edge, source: 'project', ...(dynamic ? { dynamic: true, expr: '[dynamic]' } : {}), ...(connection ? { connection } : {}) }];
  });
}

function inferNode(node, ctx) {
  const configTypes = Object.values(node).filter((value) => typeof value === 'string')
    .map((value) => ctx.getNode(value))
    .filter((config) => config && typeof config.type === 'string' && !config.z)
    .map((config) => config.type.toLowerCase());
  const has = (pattern) => configTypes.some((type) => pattern.test(type));
  const rules = [
    ['topic', 'kafka-topic', /kafka/], ['topics', 'kafka-topic', /kafka/],
    ['key', 'redis-key', /redis/], ['stream', 'redis-stream', /redis/], ['channel', 'redis-channel', /redis/],
    ['collection', 'mongo-collection', /mongo/]
  ];
  const output = [];
  for (const [field, kind, pattern] of rules) {
    const value = node[field];
    if (!has(pattern) || typeof value !== 'string' || !value) continue;
    const type = node[`${field}Type`];
    const dynamic = (typeof type === 'string' && type !== 'str') || /\$\{|\{\{/.test(value);
    output.push({ kind, name: dynamic ? '*' : value, edge: 'uses', source: 'inferred',
      ...(dynamic ? { dynamic: true, expr: '[dynamic]' } : {}) });
  }
  if (has(/snowflake|sql|postgres|mysql/)) {
    for (const field of ['query', 'sql']) {
      if (typeof node[field] === 'string' && node[field] && node[`${field}Type`] && node[`${field}Type`] !== 'str') {
        output.push({ kind: 'snowflake-table', name: '*', edge: 'uses', source: 'inferred', dynamic: true, expr: '[dynamic]' });
      } else if (typeof node[field] === 'string') {
        output.push(...extractSqlResources(node[field]).map((resource) => ({ ...resource, edge: 'uses', source: 'inferred' })));
      }
    }
    if (typeof node.table === 'string' && node.table) {
      const dynamic = typeof node.tableType === 'string' && node.tableType !== 'str';
      output.push({ kind: 'snowflake-table', name: dynamic ? '*' : node.table, edge: 'uses', source: 'inferred',
        ...(dynamic ? { dynamic: true, expr: '[dynamic]' } : {}) });
    }
  }
  for (const field of ['url', 'host', 'endpoint']) {
    if (typeof node[field] !== 'string' || !node[field]) continue;
    if (typeof node[`${field}Type`] === 'string' && node[`${field}Type`] !== 'str') {
      output.push({ kind: 'http-host', name: '*', edge: 'uses', source: 'inferred', dynamic: true, expr: '[dynamic]' });
      continue;
    }
    const result = secretSafeUrl(node[field]);
    if (!result.dynamic) output.push({ kind: 'http-host', name: result.name, edge: 'uses', source: 'inferred' });
    else if (/\$\{|\{\{/.test(node[field])) output.push({ kind: 'http-host', name: '*', edge: 'uses',
      source: 'inferred', dynamic: true, expr: '[dynamic]' });
  }
  return output;
}

module.exports = { loadPaletteDescribers, describePaletteNode, loadProjectJsDescribers, loadProjectDescribers, describeProjectNode, inferNode };
