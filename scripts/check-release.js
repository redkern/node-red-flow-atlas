'use strict';

const fs = require('node:fs');
const path = require('node:path');
const pkg = require('../package.json');
const lock = require('../package-lock.json');
const changelog = fs.readFileSync(path.resolve(__dirname, '../CHANGELOG.md'), 'utf8');
const failures = [];

if (lock.version !== pkg.version || lock.packages?.['']?.version !== pkg.version) failures.push('package-lock.json version mismatch');
if (!/^0\.\d+\.\d+-alpha\.\d+$/.test(pkg.version)) failures.push('version must be a 0.x.y alpha prerelease');
if (pkg.publishConfig?.access !== 'public' || pkg.publishConfig?.tag !== 'alpha') failures.push('npm publication must use public access and alpha dist-tag');
if (pkg.publishConfig?.provenance !== true) failures.push('npm provenance must be enabled');
if (!new RegExp(`^## ${pkg.version.replace(/\./g, '\\.')} - \\d{4}-\\d{2}-\\d{2}$`, 'm').test(changelog)) failures.push('changelog is missing the current version');
if (pkg.repository?.url !== 'git+https://github.com/redkern/node-red-flow-atlas.git') failures.push('repository metadata is incorrect');

if (failures.length) {
  console.error(failures.join('\n'));
  process.exitCode = 1;
} else {
  console.log(`release check: ${pkg.name}@${pkg.version}`);
}
