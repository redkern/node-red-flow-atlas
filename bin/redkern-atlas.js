#!/usr/bin/env node
'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const pkg = require('../package.json');
const { analyze } = require('../lib/analyze.js');
const { writeAtlas, writeAtomic, toMarkdown } = require('../lib/output.js');
const { resolveAtlasDir } = require('../lib/project.js');
const { diffAtlas, mergeAtlases, platformMarkdown } = require('../lib/platform.js');
const { loadProjectDescribers, loadProjectJsDescribers, loadPaletteDescribers } = require('../lib/describers.js');
const { suggest } = require('../lib/suggest.js');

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
  diff <old.json> <new.json>  Print resource and edge changes as JSON
  merge <atlas.json>...  Write platform-atlas.json and PLATFORM-ATLAS.md in the current directory
  suggest <projectDir>  Write draft project descriptions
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
  if (command === 'diff') {
    if (argv.length !== 5) throw new Error('diff requires exactly two atlas files');
    const [before, after] = await Promise.all(argv.slice(3).map(async (file) => JSON.parse(await fs.readFile(file, 'utf8'))));
    process.stdout.write(`${JSON.stringify(diffAtlas(before, after), null, 2)}\n`);
    return 0;
  }
  if (command === 'merge') {
    if (argv.length < 4) throw new Error('merge requires at least one atlas file');
    const atlases = await Promise.all(argv.slice(3).map(async (file) => JSON.parse(await fs.readFile(file, 'utf8'))));
    const platform = mergeAtlases(atlases);
    await writeAtomic(path.resolve('platform-atlas.json'), `${JSON.stringify(platform, null, 2)}\n`);
    await writeAtomic(path.resolve('PLATFORM-ATLAS.md'), platformMarkdown(platform));
    process.stdout.write('Built platform-atlas.json and PLATFORM-ATLAS.md\n');
    return 0;
  }
  if (!['build', 'check', 'suggest'].includes(command)) throw new Error(`unknown command: ${command}`);
  const projectDir = path.resolve(argv[3] || process.cwd());
  const flows = await readFlows(projectDir);
  let packageJson;
  try { packageJson = JSON.parse(await fs.readFile(path.join(projectDir, 'package.json'), 'utf8')); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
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
  const inferSetting = process.env.REDKERN_ATLAS_INFER?.trim().toLowerCase();
  if (inferSetting && !['true', 'false', '1', '0'].includes(inferSetting)) throw new Error('invalid REDKERN_ATLAS_INFER');
  const infer = !['false', '0'].includes(inferSetting);
  const projectJsSetting = process.env.REDKERN_ATLAS_PROJECT_JS?.trim().toLowerCase();
  if (projectJsSetting && !['true', 'false', '1', '0'].includes(projectJsSetting)) throw new Error('invalid REDKERN_ATLAS_PROJECT_JS');
  const [config, palettes, projectModules] = await Promise.all([
    loadProjectDescribers(projectDir),
    loadPaletteDescribers([projectDir], { requireDependencies: true }),
    loadProjectJsDescribers(dir, !['false', '0'].includes(projectJsSetting))
  ]);
  for (const warning of config.warnings) process.stderr.write(`${warning.code}: ${warning.message}\n`);
  for (const warning of palettes.warnings) process.stderr.write(`${warning.code}: ${warning.message}\n`);
  for (const warning of projectModules.warnings) process.stderr.write(`${warning.code}: ${warning.message}\n`);
  const atlas = analyze(flows, { instance, infer: command === 'suggest' || infer, ...config, paletteDescribers: palettes.describers,
    projectJsDescribers: projectModules.describers, warnings: [...config.warnings, ...palettes.warnings, ...projectModules.warnings] });
  for (const warning of atlas.warnings) {
    if (warning.type && ['PALETTE_DESCRIBER_INVALID', 'PROJECT_DESCRIBER_INVALID', 'PROJECT_OVERRIDES_PALETTE'].includes(warning.code)) {
      process.stderr.write(`${warning.code}: ${warning.type}: ${warning.message}\n`);
    }
  }
  if (command === 'suggest') {
    const result = suggest(flows, atlas);
    for (const type of result.omitted) process.stderr.write(`SUGGEST_UNSUPPORTED: ${type} has no safely expressible field\n`);
    await writeAtomic(path.join(dir, 'suggested.config.json'), `${JSON.stringify(result.config, null, 2)}\n`);
    process.stdout.write('Built suggested.config.json; review before adding descriptions to project configuration\n');
    return 0;
  }
  const json = `${JSON.stringify(atlas, null, 2)}\n`;

  if (command === 'check') {
    try {
      const [existing, markdown] = await Promise.all([
        fs.readFile(path.join(dir, 'atlas.json'), 'utf8'),
        fs.readFile(path.join(dir, 'ATLAS.md'), 'utf8')
      ]);
      if (existing !== json || markdown !== toMarkdown(atlas)) {
        process.stderr.write('MISMATCH: atlas output does not match flows.json\n');
        return 1;
      }
      process.stdout.write('OK: atlas.json matches flows.json\n');
      return 0;
    } catch (error) {
      if (error.code === 'ENOENT') {
        process.stderr.write('MISMATCH: atlas output is missing\n');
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
