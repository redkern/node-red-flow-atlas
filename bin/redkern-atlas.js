#!/usr/bin/env node
'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const pkg = require('../package.json');
const { analyze } = require('../lib/analyze.js');
const { writeAtlas } = require('../lib/output.js');
const { resolveAtlasDir } = require('../lib/project.js');

async function readFlows(projectDir, flowFile = 'flows.json') {
  const value = JSON.parse(await fs.readFile(path.join(projectDir, flowFile), 'utf8'));
  if (Array.isArray(value)) return value;
  if (value && Array.isArray(value.flows)) return value.flows;
  throw new Error(`${flowFile} does not contain a flow array`);
}

function usage() {
  return `Usage: redkern-atlas <command> [projectDir]

Commands:
  build <projectDir>  Build atlas.json and ATLAS.md
  check <projectDir>  Check committed atlas against flows.json
  -v, --version
  -h, --help`;
}

async function main(argv) {
  const command = argv[2];
  if (!command || command === '-h' || command === '--help') {
    process.stdout.write(`${usage()}\n`);
    return 0;
  }
  if (command === '-v' || command === '--version') {
    process.stdout.write(`${pkg.version}\n`);
    return 0;
  }
  if (!['build', 'check'].includes(command)) throw new Error(`unknown command: ${command}`);
  const projectDir = path.resolve(argv[3] || process.cwd());
  const flows = await readFlows(projectDir);
  const packageJson = await fs.readFile(path.join(projectDir, 'package.json'), 'utf8').then(JSON.parse).catch(() => null);
  const instance = process.env.REDKERN_ATLAS_INSTANCE || packageJson?.redkern?.atlasInstance || '';
  const dirName = process.env.REDKERN_ATLAS_DIR || 'atlas';
  let splitterFolder = 'src';
  try {
    const config = JSON.parse(await fs.readFile(path.join(projectDir, '.config.redkern-splitter.json'), 'utf8'));
    if (typeof config.destinationFolder === 'string' && config.destinationFolder.trim()) splitterFolder = config.destinationFolder;
  } catch (error) {
    if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
  }
  const dir = await resolveAtlasDir(projectDir, dirName, splitterFolder);
  const atlas = analyze(flows, { instance });
  const json = `${JSON.stringify(atlas, null, 2)}\n`;

  if (command === 'check') {
    try {
      const existing = await fs.readFile(path.join(dir, 'atlas.json'), 'utf8');
      if (existing !== json) {
        process.stderr.write('MISMATCH: atlas.json does not match flows.json\n');
        return 1;
      }
      process.stdout.write('OK: atlas.json matches flows.json\n');
      return 0;
    } catch (error) {
      if (error.code === 'ENOENT') {
        process.stderr.write('MISMATCH: atlas.json is missing\n');
        return 1;
      }
      throw error;
    }
  }
  const changes = await writeAtlas(dir, atlas);
  process.stdout.write(`Built atlas: ${changes.jsonChanged ? 'updated' : 'unchanged'} atlas.json, ${changes.mdChanged ? 'updated' : 'unchanged'} ATLAS.md\n`);
  return 0;
}

main(process.argv).then((code) => process.exitCode = code).catch((error) => {
  process.stderr.write(`${error.code ? `${error.code}: ` : ''}${error.message}\n`);
  process.exitCode = 2;
});
