'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

function resourceId(resource) {
  const canonical = { kind: resource.kind, name: resource.name, connection: resource.connection || null };
  return `{${Object.keys(canonical).sort().map((key) => `${JSON.stringify(key)}:${JSON.stringify(canonical[key])}`).join(',')}}`;
}

function markdownEscape(value) {
  return String(value == null ? '' : value).replace(/[|\\]/g, '\\$&');
}

function toMarkdown(atlas) {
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
    const ids = new Set(atlas.edges.filter((edge) => edge.tab === flow.id).map((edge) => edge.resource));
    lines.push(`| ${markdownEscape(flow.name)} | ${[...ids].sort().map(markdownEscape).join(', ') || '-'} |`);
  }
  lines.push('', '## Resources', '', '| Kind | Name | Tabs | Nodes |', '| --- | --- | --- | --- |');
  for (const resource of [...atlas.resources].sort((a, b) => `${a.kind}:${a.name}`.localeCompare(`${b.kind}:${b.name}`, 'en'))) {
    const key = resourceId(resource);
    const related = atlas.edges.filter((edge) => edge.resource === key);
    const tabs = [...new Set(related.map((edge) => edge.tab).filter(Boolean))].sort();
    const nodes = [...new Set(related.map((edge) => edge.node).filter(Boolean))].sort();
    lines.push(`| ${markdownEscape(resource.kind)} | ${markdownEscape(resource.name)} | ${tabs.length ? tabs.map(markdownEscape).join(', ') : '-'} | ${nodes.length ? nodes.map(markdownEscape).join(', ') : '-'} |`);
  }
  lines.push('', '## Coverage', '', `- Exact: ${atlas.coverage?.exact ?? 0}`, `- Including inferred: ${(atlas.coverage?.exact || 0) + (atlas.coverage?.inferred || 0)}`, `- Total nodes: ${atlas.coverage?.total ?? 0}`);
  if (atlas.warnings?.length) {
    lines.push('', '## Warnings');
    for (const warning of atlas.warnings) lines.push(`- ${markdownEscape(warning.code || 'WARNING')}: ${markdownEscape(warning.message || '')}`);
  }
  return `${lines.join('\n')}\n`;
}

async function writeAtomic(file, text) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const previous = await fs.readFile(file, 'utf8').catch(() => null);
  if (previous === text) return false;
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, text, 'utf8');
  await fs.rename(tmp, file);
  return true;
}

async function writeAtlas(dir, atlas) {
  const json = `${JSON.stringify(atlas, null, 2)}\n`;
  const md = toMarkdown(atlas);
  const jsonChanged = await writeAtomic(path.join(dir, 'atlas.json'), json);
  const mdChanged = await writeAtomic(path.join(dir, 'ATLAS.md'), md);
  return { jsonChanged, mdChanged };
}

module.exports = { toMarkdown, writeAtomic, writeAtlas };
