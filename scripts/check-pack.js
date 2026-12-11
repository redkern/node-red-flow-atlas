'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const pkg = require('../package.json');
const lock = require('../package-lock.json');
const root = path.resolve(__dirname, '..');
const pack = JSON.parse(execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: root, encoding: 'utf8' }));
const files = pack[0].files.map((file) => file.path);
const problems = [];
if (pkg.name !== '@redkern/node-red-flow-atlas') problems.push('wrong package name');
if (pkg['node-red']?.nodes) problems.push('atlas must not register node types');
if (pkg['node-red']?.version !== '>=4.1.0 <6.0.0') problems.push('wrong Node-RED version range');
if (pkg.engines?.node !== '>=22') problems.push('wrong Node.js range');
const stable = /^\d+\.\d+\.\d+$/.test(pkg.version);
if (stable && !pkg.keywords?.includes('node-red')) problems.push('stable package must use the node-red keyword');
if (!stable && pkg.keywords?.includes('node-red')) problems.push('pre-stable package must not use the node-red keyword');
if (!pkg.bin?.['redkern-atlas']) problems.push('missing redkern-atlas bin');
if (!pkg.dependencies?.['@redkern/node-red-kit']) problems.push('missing runtime dependency on node-red-kit');
if (pkg.redkern?.atlas) problems.push('plugin package must not advertise a palette describer');
if (!pkg.repository?.url?.includes('redkern/node-red-flow-atlas')) problems.push('missing repository metadata');
if (!pkg.publishConfig?.provenance) problems.push('missing npm provenance config');
if (pkg.publishConfig?.tag !== (stable ? 'latest' : 'alpha')) problems.push('wrong publication dist-tag');
if (lock.version !== pkg.version || lock.packages?.['']?.version !== pkg.version) problems.push('package-lock version differs from package.json');
if (!(fs.statSync(path.join(root, 'bin', 'redkern-atlas.js')).mode & 0o111)) problems.push('CLI entry point is not executable');
if (!new RegExp(`^## ${pkg.version.replace(/\./g, '\\.')} - \\d{4}-\\d{2}-\\d{2}$`, 'm').test(fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8'))) {
  problems.push('CHANGELOG.md has no dated entry for this package version');
}
for (const required of ['plugin.js', 'plugin.html', 'locales/en-US/plugin.json', 'package.json', 'LICENSE', 'README.md', 'CHANGELOG.md', 'SECURITY.md', 'bin/redkern-atlas.js', 'lib/analyze.js', 'lib/builtin.js', 'lib/contrib.js', 'lib/core.js', 'lib/describers.js', 'lib/output.js', 'lib/platform.js', 'lib/suggest.js', 'schema/atlas.schema.json', 'schema/config.schema.json', 'bench/atlas.js']) {
  if (!files.includes(required)) problems.push(`missing ${required}`);
}
if (files.some((file) => file.startsWith('locales/uk/'))) problems.push('Ukrainian locale must not be included');
if (!fs.existsSync(path.join(root, 'CHANGELOG.md'))) problems.push('missing CHANGELOG.md');
if (!files.includes('lib/worker.js')) problems.push('missing runtime worker');
if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`pack check: ${files.length} files`);
