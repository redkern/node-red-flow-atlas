'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

async function resolveProject(RED, override) {
  if (override) return { dir: path.resolve(override), flowFile: 'flows.json', project: null };
  const settings = RED?.settings || {};
  const userDir = settings.userDir || process.cwd();
  const projects = settings.editorTheme?.projects;
  let active = null;
  if (projects?.enabled) {
    try { active = typeof settings.get === 'function' ? settings.get('projects')?.activeProject || null : null; } catch {}
  }
  if (active) {
    const projectsDir = projects.path ? path.resolve(projects.path) : path.join(userDir, 'projects');
    const dir = path.join(projectsDir, active);
    return { dir, flowFile: 'flows.json', project: active };
  }
  const flowFile = settings.flowFile;
  if (typeof flowFile === 'string' && path.isAbsolute(flowFile)) return { dir: path.dirname(flowFile), flowFile: path.basename(flowFile), project: null };
  return { dir: userDir, flowFile: flowFile || `flows_${os.hostname()}.json`, project: null };
}

async function readFlowFile(projectDir, flowFile = 'flows.json') {
  const file = path.resolve(projectDir, flowFile);
  const value = JSON.parse(await fs.readFile(file, 'utf8'));
  if (Array.isArray(value)) return value;
  if (value && Array.isArray(value.flows)) return value.flows;
  throw new Error(`${file} does not contain a flow array`);
}

async function resolveAtlasDir(projectDir, dirName, splitterFolder = 'src') {
  const projectRoot = await fs.realpath(projectDir);
  if (typeof dirName !== 'string' || !dirName.trim() || path.isAbsolute(dirName)) {
    throw Object.assign(new Error('atlas dir must be a non-empty relative path'), { code: 'ATLAS_DIR_CONFLICT' });
  }
  const atlasDir = path.resolve(projectRoot, dirName);
  const splitterDir = path.resolve(projectRoot, splitterFolder);
  const inside = (parent, candidate) => {
    const relative = path.relative(parent, candidate);
    return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
  };
  if (!inside(projectRoot, atlasDir) || inside(splitterDir, atlasDir) || inside(atlasDir, splitterDir)) {
    throw Object.assign(new Error('atlas dir is outside the project or conflicts with splitter'), { code: 'ATLAS_DIR_CONFLICT' });
  }

  async function canonicalize(target) {
    let existing = target;
    const remainder = [];
    while (true) {
      try {
        return path.resolve(await fs.realpath(existing), ...remainder);
      } catch (error) {
        if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
        const parent = path.dirname(existing);
        if (parent === existing) throw error;
        remainder.unshift(path.basename(existing));
        existing = parent;
      }
    }
  }
  const [canonicalTarget, canonicalSplitter] = await Promise.all([canonicalize(atlasDir), canonicalize(splitterDir)]);
  if (!inside(projectRoot, canonicalTarget) || inside(canonicalSplitter, canonicalTarget) || inside(canonicalTarget, canonicalSplitter)) {
    throw Object.assign(new Error('atlas dir resolves outside the project or conflicts with splitter'), { code: 'ATLAS_DIR_CONFLICT' });
  }
  return atlasDir;
}

module.exports = { resolveProject, readFlowFile, resolveAtlasDir };
