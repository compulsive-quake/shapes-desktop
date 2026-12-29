// Project checks for the review that runs when a project is opened with a newer Shapes build (roadmap Phase 0).
// Each check names the version that added it ("since", which also has an entry in CHANGELOG.json). A project last
// reviewed with version V gets the checks whose "since" is newer than V; an unversioned or never-reviewed project gets
// all of them. A check only reports: nothing changes until the user (or the chat, when asked) fixes what it found.
//   node lib/checks.js <slug> [--all]   runs them and prints the results
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { compareVersions, stampsOf } from './build.js';

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const has = f => dir => existsSync(join(dir, f));

// run: [script, ...args] (the slug is appended); issues: which output lines are problems
export const CHECKS = [
  { id: 'plates', name: 'Print plates', since: '2.0.0', applies: has('plates.json'), run: ['lib/plates.js', 'show'], issues: l => /^\s+- /.test(l) },
  { id: 'assembly', name: 'Assembly fit', since: '2.0.0', applies: dir => readdirSync(dir).some(f => /^assembly(-.+)?\.json$/i.test(f)), run: ['lib/assembly.js', 'check'], issues: l => /^\s*(overlap:|not in the assembly:|error|!)/i.test(l) },
  { id: 'wiring', name: 'Wiring', since: '2.0.0', applies: has('wiring.json'), run: ['lib/wiring.js', 'check'], issues: l => /^\s+!|^\s*error/i.test(l) },
  { id: 'shopping', name: 'Shopping list', since: '2.0.0', applies: dir => readdirSync(dir).some(f => /^assembly\.json$|^shopping\.json$/.test(f)), run: ['lib/shopping.js', 'show'], issues: l => /not on the list|no shopping\.json|^\s*!|error/i.test(l) },
  { id: 'printability', name: 'Printability', since: '2.3.0', applies: dir => readdirSync(dir).some(f => /\.stl$/i.test(f) && !f.startsWith('_')), run: ['lib/printability.js'], issues: l => /^\s+! |^Plate .*prime tower/.test(l) },
  { id: 'print-settings', name: 'Tuned print settings', since: '2.1.0', applies: has('plates.json'), run: ['lib/plates.js', 'settings'], issues: l => /^\s+- /.test(l) },
];

// The checks this project has not been reviewed with yet.
export function pendingChecks(dir) {
  const s = stampsOf(dir), last = s?.lastEvaluated?.version;
  return CHECKS.filter(c => c.applies(dir) && (!last || compareVersions(c.since, last) > 0));
}

export function runChecks(dir, slug, { all = false } = {}) {
  const list = all ? CHECKS.filter(c => c.applies(dir)) : pendingChecks(dir);
  return list.map(c => {
    let out = '', failed = false;
    try { out = execFileSync(process.execPath, [join(root, c.run[0]), ...c.run.slice(1), slug], { cwd: root, timeout: 120000, stdio: ['ignore', 'pipe', 'pipe'] }).toString(); }
    catch (e) { out = String(e.stdout || '') + String(e.stderr || e.message); failed = true; }
    const lines = out.split('\n').map(l => l.replace(/\s+$/, '')).filter(Boolean);
    const issues = lines.filter(c.issues).map(l => l.trim().replace(/^[-!] /, ''));
    if (failed && !issues.length) issues.push('the check could not run: ' + (lines.at(-1) || 'no output'));
    return { id: c.id, name: c.name, since: c.since, issues, output: lines.slice(-60).join('\n') };
  });
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
  const slug = process.argv[2], dir = slug && join(root, 'projects', slug);
  if (!dir || !existsSync(dir)) { console.log('usage: node lib/checks.js <project-slug> [--all]'); process.exit(1); }
  const res = runChecks(dir, slug, { all: process.argv.includes('--all') });
  if (!res.length) console.log('no checks pending (reviewed with the current version); --all runs every check');
  for (const r of res) { console.log(`${r.name} (since ${r.since}): ${r.issues.length ? r.issues.length + ' to look at' : 'fine'}`); for (const i of r.issues) console.log('  - ' + i); }
}
