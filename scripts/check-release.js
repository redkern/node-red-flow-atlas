'use strict';

const fs = require('node:fs');
const path = require('node:path');
const pkg = require('../package.json');
const lock = require('../package-lock.json');
const changelog = fs.readFileSync(path.resolve(__dirname, '../CHANGELOG.md'), 'utf8');
const failures = [];

if (lock.version !== pkg.version || lock.packages?.['']?.version !== pkg.version) failures.push('package-lock.json version mismatch');
const stable = /^\d+\.\d+\.\d+$/.test(pkg.version);
const prerelease = /^\d+\.\d+\.\d+-alpha\.\d+$/.test(pkg.version);
if (!stable && !prerelease) failures.push('version must be stable semver or an alpha prerelease');
if (pkg.publishConfig?.access !== 'public' || pkg.publishConfig?.tag !== (stable ? 'latest' : 'alpha')) failures.push('npm publication must use public access and the matching dist-tag');
if (stable && !pkg.keywords?.includes('node-red')) failures.push('stable release must include the node-red keyword');
if (pkg.publishConfig?.provenance !== true) failures.push('npm provenance must be enabled');
if (!new RegExp(`^## ${pkg.version.replace(/\./g, '\\.')} - \\d{4}-\\d{2}-\\d{2}$`, 'm').test(changelog)) failures.push('changelog is missing the current version');
if (pkg.repository?.url !== 'git+https://github.com/redkern/node-red-flow-atlas.git') failures.push('repository metadata is incorrect');

if (failures.length) {
  console.error(failures.join('\n'));
  process.exitCode = 1;
} else {
  console.log(`release check: ${pkg.name}@${pkg.version}`);
}
