'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

function resourceId(resource) {
  const canonical = { kind: resource.kind, name: resource.name, connection: resource.connection || null };
  return `{${Object.keys(canonical).sort().map((key) => `${JSON.stringify(key)}:${JSON.stringify(canonical[key])}`).join(',')}}`;
}

function markdownEscape(value) {
  return String(value == null ? '' : value).replace(/[|\\]/g, '\\$&').replace(/[\r\n]+/g, ' ');
}

function toMarkdown(atlas) {
  const byTab = new Map();
  const byResource = new Map();
  const subflows = new Map(atlas.subflows.map((subflow) => [subflow.id, subflow]));
  const tabsForEdge = (edge) => edge.subflow
    ? [...new Set((subflows.get(edge.subflow)?.instances || []).map((instance) => instance.tab))]
    : [edge.tab];
  for (const edge of atlas.edges) {
    for (const tab of tabsForEdge(edge)) {
      if (!byTab.has(tab)) byTab.set(tab, new Set());
      byTab.get(tab).add(edge.resource);
    }
    if (!byResource.has(edge.resource)) byResource.set(edge.resource, []);
    byResource.get(edge.resource).push(edge);
  }
  const lines = [
    '# Flow Atlas',
    '',
    `Instance: ${atlas.instance || '(unspecified)'}`,
    '',
    '## Tabs',
    '',
    '| Tab | Resources |',
    '| --- | --- |'
  ];
  for (const flow of atlas.flows) {
    const ids = byTab.get(flow.id) || new Set();
    lines.push(`| ${markdownEscape(flow.name)} | ${[...ids].sort().map(markdownEscape).join(', ') || '-'} |`);
  }
  lines.push('', '## Resources', '', '| Kind | Name | Tabs | Nodes |', '| --- | --- | --- | --- |');
  for (const resource of [...atlas.resources].sort((a, b) => `${a.kind}:${a.name}`.localeCompare(`${b.kind}:${b.name}`, 'en'))) {
    const key = resourceId(resource);
    const related = byResource.get(key) || [];
    const tabs = [...new Set(related.flatMap(tabsForEdge).filter(Boolean))].sort();
    const nodes = [...new Set(related.map((edge) => edge.node).filter(Boolean))].sort();
    lines.push(`| ${markdownEscape(resource.kind)} | ${markdownEscape(resource.name)} | ${tabs.length ? tabs.map(markdownEscape).join(', ') : '-'} | ${nodes.length ? nodes.map(markdownEscape).join(', ') : '-'} |`);
  }
  lines.push('', '## Coverage', '', `- Exact: ${atlas.coverage?.exact ?? 0}`, `- Including inferred: ${(atlas.coverage?.exact || 0) + (atlas.coverage?.inferred || 0)}`, `- Total nodes: ${atlas.coverage?.total ?? 0}`);
  const total = atlas.coverage?.total || 0;
  for (const [source, count] of Object.entries(atlas.coverage?.bySource || {})) {
    lines.push(`- ${source}: ${count} (${total ? (100 * count / total).toFixed(1) : '0.0'}%)`);
  }
  if (atlas.warnings?.length) {
    lines.push('', '## Warnings');
    for (const warning of atlas.warnings) {
      const detail = [warning.message, warning.kind, warning.resource, warning.type, warning.node, warning.tab,
        ...(warning.tabs || [])].filter(Boolean).map(markdownEscape).join(' · ');
      lines.push(`- ${markdownEscape(warning.code || 'WARNING')}${detail ? `: ${detail}` : ''}`);
    }
  }
  return `${lines.join('\n')}\n`;
}

async function writeAtomic(file, text) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  let previous;
  try { previous = await fs.readFile(file, 'utf8'); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (previous === text) return false;
  const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  await fs.writeFile(tmp, text, { encoding: 'utf8', flag: 'wx' });
  try { await fs.rename(tmp, file); }
  catch (error) {
    try { await fs.unlink(tmp); }
    catch (cleanupError) {
      if (cleanupError.code !== 'ENOENT') throw new AggregateError([error, cleanupError], 'atomic write and temporary file cleanup failed');
    }
    throw error;
  }
  return true;
}

async function writeAtlas(dir, atlas) {
  const json = `${JSON.stringify(atlas, null, 2)}\n`;
  const md = toMarkdown(atlas);
  await fs.mkdir(dir, { recursive: true });
  const staged = [];
  const committed = [];
  const errors = [];
  try {
    for (const [name, text] of [['atlas.json', json], ['ATLAS.md', md]]) {
      const file = path.join(dir, name);
      let previous;
      try { previous = await fs.readFile(file, 'utf8'); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      if (previous === text) continue;
      const suffix = `${process.pid}.${randomUUID()}`;
      const entry = { file, tmp: `${file}.${suffix}.tmp`, backup: previous === undefined ? null : `${file}.${suffix}.bak` };
      staged.push(entry);
      await fs.writeFile(entry.tmp, text, { encoding: 'utf8', flag: 'wx' });
      if (entry.backup) await fs.writeFile(entry.backup, previous, { encoding: 'utf8', flag: 'wx' });
    }
    for (const entry of staged) {
      await fs.rename(entry.tmp, entry.file);
      committed.push(entry);
    }
  } catch (error) {
    errors.push(error);
    for (const entry of committed.reverse()) {
      try {
        if (entry.backup) await fs.rename(entry.backup, entry.file);
        else await fs.unlink(entry.file);
      } catch (rollbackError) {
        entry.retainBackup = true;
        errors.push(rollbackError);
      }
    }
  }
  for (const entry of staged) {
    for (const file of [entry.tmp, entry.retainBackup ? null : entry.backup].filter(Boolean)) {
      try { await fs.unlink(file); }
      catch (error) { if (error.code !== 'ENOENT') errors.push(error); }
    }
  }
  if (errors.length === 1) throw errors[0];
  if (errors.length) throw new AggregateError(errors, 'atlas write, rollback or cleanup failed');
  return { jsonChanged: staged.some((entry) => path.basename(entry.file) === 'atlas.json'),
    mdChanged: staged.some((entry) => path.basename(entry.file) === 'ATLAS.md') };
}

module.exports = { resourceId, toMarkdown, writeAtomic, writeAtlas };
