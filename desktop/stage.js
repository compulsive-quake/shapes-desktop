// The parts of the app folder that are not plain copies (desktop/build.ps1 runs it): build.json, the shared library's
// files from git, and the notes and docs that the app's own Claude reads.
import { execFileSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const [repo, app] = process.argv.slice(2);
const git = (...a) => execFileSync('git', a, { cwd: repo }).toString().trim();
writeFileSync(join(app, 'build.json'), JSON.stringify({ build: +git('rev-list', '--count', 'HEAD'), commit: git('rev-parse', '--short', 'HEAD') }) + '\n');

// library: new files are added, shipped ones updated unless the user changed them since (sha1 of what was shipped)
const listFile = join(app, 'library', '_shipped.json'), sha = f => createHash('sha1').update(readFileSync(f)).digest('hex');
let shipped = {}; try { shipped = JSON.parse(readFileSync(listFile, 'utf8')); } catch {}
for (const f of git('ls-files', '-z', 'library').split('\0').filter(Boolean)) {
  const from = join(repo, f), to = join(app, f); if (!existsSync(from)) continue;
  if (existsSync(to) ? sha(to) !== shipped[f] : shipped[f]) continue;   // changed, or deleted, by the user
  mkdirSync(dirname(to), { recursive: true }); copyFileSync(from, to); shipped[f] = sha(to);
}
writeFileSync(listFile, JSON.stringify(shipped, null, 1));

copyFileSync(join(repo, 'CLAUDE.md'), join(app, 'CLAUDE.md'));
rmSync(join(app, 'docs'), { recursive: true, force: true }); cpSync(join(repo, 'docs'), join(app, 'docs'), { recursive: true });
// Bambu's error texts, so the printer's messages can be read without the internet from the first day
if (!existsSync(join(app, 'library', '_hms.json'))) { const { hmsReady } = await import(pathToFileURL(join(app, 'viewer', 'hms.js'))); hmsReady(); }   // the download ends before this process does
