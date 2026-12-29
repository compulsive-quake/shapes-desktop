// The Shapes build: which version of the app is running, and the stamps it leaves in each project (roadmap Phase 0).
//
// Version = package.json "version" (bump it for every release and add its entry to CHANGELOG.json). The build number is
// the git commit count and the commit its short hash; desktop/stage.js writes them to build.json. Each project's project.json gets
//   "build": { "created": stamp | null, "lastOpened": stamp, "lastEvaluated": stamp | null, "log": [{ at, event, ...stamp }] }
// with stamp = { version, build, commit, at }. A project without "build" was made before stamps ("unversioned").
// "lastEvaluated" is only set when a review has actually run its checks (lib/checks.js) and been marked done.
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execSync } from 'node:child_process';

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const MAX_LOG = 100;

let cached = null;
export function currentBuild() {
  if (cached) return cached;
  const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
  let build = 0, commit = '';
  // a checkout asks git: the build.json a deploy left here is older than the code
  if (!existsSync(join(root, '.git'))) try { const b = JSON.parse(readFileSync(join(root, 'build.json'), 'utf8')); build = b.build || 0; commit = b.commit || ''; } catch {}
  if (!commit) {
    try {
      const git = c => execSync('git ' + c, { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
      build = Number(git('rev-list --count HEAD')) || 0; commit = git('rev-parse --short HEAD');
    } catch {}
  }
  return (cached = { version, build, commit, label: `${version} (build ${build}${commit ? ' · ' + commit : ''})` });
}

export function changelog() {
  try { return JSON.parse(readFileSync(join(root, 'CHANGELOG.json'), 'utf8')).releases || []; } catch { return []; }
}

// semver-ish compare of "2.1.0" style versions: < 0 when a is older
export function compareVersions(a, b) {
  const pa = String(a || '0').split('.').map(Number), pb = String(b || '0').split('.').map(Number);
  for (let i = 0; i < 3; i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d; }
  return 0;
}
const newer = (s, cur) => !s || compareVersions(cur.version, s.version) > 0 || (compareVersions(cur.version, s.version) === 0 && cur.build > (s.build || 0));

const settingsFile = dir => join(dir, 'project.json');
const settingsOf = dir => { try { return JSON.parse(readFileSync(settingsFile(dir), 'utf8')); } catch { return {}; } };
const save = (dir, s) => writeFileSync(settingsFile(dir), JSON.stringify(s, null, 2) + '\n');
const stampNow = () => { const b = currentBuild(); return { version: b.version, build: b.build, commit: b.commit, at: new Date().toISOString() }; };

export function stampsOf(dir) {
  const b = settingsOf(dir).build;
  return b && typeof b === 'object' ? { created: b.created || null, lastOpened: b.lastOpened || null, lastEvaluated: b.lastEvaluated || null, log: Array.isArray(b.log) ? b.log : [] } : null;
}
function update(dir, fn) {
  const s = settingsOf(dir), b = s.build && typeof s.build === 'object' ? s.build : { created: null, lastOpened: null, lastEvaluated: null, log: [] };
  if (!Array.isArray(b.log)) b.log = [];
  const changed = fn(b);
  if (!changed) return stampsOf(dir);
  b.log = b.log.slice(-MAX_LOG);
  save(dir, { ...s, build: b });
  return stampsOf(dir);
}
export const stampCreated = dir => update(dir, b => { const t = stampNow(); b.created = t; b.lastOpened = t; b.lastEvaluated = t; b.log.push({ event: 'created', ...t }); return true; });
// Opening with a newer build than the last one (or the first time ever) stamps "last opened"; the same build again changes nothing.
export const stampOpened = dir => update(dir, b => {
  const cur = currentBuild(); if (!newer(b.lastOpened, cur)) return false;
  const t = stampNow(); b.lastOpened = t; b.log.push({ event: 'opened', ...t }); return true;
});
export const stampEvaluated = (dir, checks) => update(dir, b => { const t = stampNow(); b.lastEvaluated = t; b.log.push({ event: 'reviewed', checks, ...t }); return true; });
