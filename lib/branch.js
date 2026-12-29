// Copies of projects that remember where they came from (2.40.0).
// copyProject makes projects/<new>/ from projects/<from>/ without its history, chats, print log, releases and exports, and
// writes _branch.json: { from, title, owner, at, base: { path: sha1 } }, base = every file as it was in the original.
// updates() compares three versions of each file (base, the original now, the copy now):
//   changed  the original changed it, the copy did not → take it
//   new      a file the original got since
//   both     changed on both sides → the copy's owner picks (take theirs, or keep mine = do not offer it again)
//   removed  gone from the original (only said; nothing is deleted)
// takeUpdates(paths) copies those over; a file changed on both sides is first kept in _before-update/<time>/.
// CLI: node lib/branch.js copy <from> "<name>" | updates <slug> | take <slug> [path ...] | keep <slug> <path ...>
import { readdirSync, statSync, lstatSync, readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync, rmSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const FILE = '_branch.json';
const skip = (rel, name) => name.startsWith('_') || name.startsWith('.') || /^(prints|publish)$/i.test(rel) || /^(prints|releases)\.json$/i.test(rel) || (!rel.includes('/') && /\.3mf$/i.test(name));
function walk(dir, sub = '', out = []) {
  for (const name of readdirSync(join(dir, sub))) {
    const rel = sub ? sub + '/' + name : name; if (skip(rel, name)) continue;
    const st = lstatSync(join(dir, rel));   // links are left out
    if (st.isDirectory()) walk(dir, rel, out); else if (st.isFile()) out.push(rel);
  }
  return out;
}
// project.json without the version stamps, which change by themselves
const projectJson = buf => { try { const { build, ...o } = JSON.parse(buf.toString()); return JSON.stringify(o); } catch { return buf; } };
const hashes = new Map();   // file → [mtime, size, sha1]
function hashOf(dir, rel) {
  const f = join(dir, rel); let st; try { st = statSync(f); } catch { return null; }
  const h = hashes.get(f); if (h && h[0] === st.mtimeMs && h[1] === st.size) return h[2];
  const b = readFileSync(f), v = createHash('sha1').update(rel === 'project.json' ? projectJson(b) : rel === 'README.md' ? b.toString().replace(/^#\s+.+$/m, '') : b).digest('hex');
  hashes.set(f, [st.mtimeMs, st.size, v]); return v;
}
const titleOf = dir => { try { return /^#\s+(.+)$/m.exec(readFileSync(join(dir, 'README.md'), 'utf8'))?.[1].trim() || basename(dir); } catch { return basename(dir); } };
export function branchOf(dir) { try { const b = JSON.parse(readFileSync(join(dir, FILE), 'utf8')); return b && typeof b.from === 'string' && /^[a-z0-9-]+$/.test(b.from) && b.base ? b : null; } catch { return null; } }
const saveBranch = (dir, b) => writeFileSync(join(dir, FILE), JSON.stringify(b, null, 1));
const inside = rel => typeof rel === 'string' && rel && !/^[\\/]|\\|\0|:/.test(rel) && !rel.split('/').some((p, i) => !p || p === '..' || skip(rel.split('/').slice(0, i + 1).join('/'), p));

export const copySize = dir => walk(dir).reduce((n, f) => n + statSync(join(dir, f)).size, 0);
export function copyProject(projectsDir, from, slug, { title, owner = '' } = {}) {
  const src = join(projectsDir, from), dst = join(projectsDir, slug);
  if (existsSync(dst)) throw new Error('a project with that name already exists');
  const srcTitle = titleOf(src), base = {}, files = walk(src);
  mkdirSync(join(dst, 'previews'), { recursive: true });
  try {
    for (const rel of files) { mkdirSync(dirname(join(dst, rel)), { recursive: true }); copyFileSync(join(src, rel), join(dst, rel)); base[rel] = hashOf(src, rel); }
    const rd = join(dst, 'README.md'), text = existsSync(rd) ? readFileSync(rd, 'utf8') : '';
    writeFileSync(rd, /^#\s+.+$/m.test(text) ? text.replace(/^#\s+.+$/m, () => `# ${title || slug}`) : `# ${title || slug}\n\n${text}`);
    const pj = join(dst, 'project.json'); if (existsSync(pj)) try { const { build, ...o } = JSON.parse(readFileSync(pj, 'utf8')); writeFileSync(pj, JSON.stringify(o, null, 2) + '\n'); } catch {}
    saveBranch(dst, { from, title: srcTitle, owner, at: new Date().toISOString(), base });
  } catch (e) { rmSync(dst, { recursive: true, force: true }); throw e; }
  return { slug, files: files.length };
}
export function updates(projectsDir, dir) {
  const b = branchOf(dir); if (!b) return null;
  const src = join(projectsDir, b.from), out = { from: b.from, title: b.title, owner: b.owner, at: b.at, gone: !existsSync(src), files: [] };
  if (out.gone) return out;
  out.title = titleOf(src);
  for (const rel of [...new Set([...Object.keys(b.base), ...walk(src)])].sort()) {
    if (!inside(rel)) continue;
    const was = b.base[rel] || null, theirs = hashOf(src, rel), mine = hashOf(dir, rel);
    if (theirs === was || theirs === mine) continue;
    out.files.push({ path: rel, kind: !theirs ? 'removed' : !was && !mine ? 'new' : mine === was ? 'changed' : 'both', deletedHere: !mine && !!was });
  }
  return out;
}
export function takeUpdates(projectsDir, dir, paths, { keep = false } = {}) {
  const b = branchOf(dir), u = updates(projectsDir, dir); if (!u || u.gone) throw new Error('the original project is gone');
  const src = join(projectsDir, b.from), want = new Set(paths), done = [], stamp = new Date().toISOString().replace(/[:.]/g, '-');
  for (const f of u.files) {
    if (!want.has(f.path)) continue;
    const to = join(dir, f.path);
    if (!keep && f.kind !== 'removed') {
      if (f.kind === 'both' && existsSync(to)) { const k = join(dir, '_before-update', stamp, f.path); mkdirSync(dirname(k), { recursive: true }); copyFileSync(to, k); }
      const mine = f.path === 'README.md' ? titleOf(dir) : null;
      mkdirSync(dirname(to), { recursive: true }); copyFileSync(join(src, f.path), to);
      if (mine) writeFileSync(to, readFileSync(to, 'utf8').replace(/^#\s+.+$/m, () => '# ' + mine));   // the copy keeps its own title
    }
    const h = hashOf(src, f.path); if (h) b.base[f.path] = h; else delete b.base[f.path];
    done.push(f.path);
  }
  saveBranch(dir, b);
  return done;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const P = fileURLToPath(new URL('../projects', import.meta.url)), [cmd, slug, ...rest] = process.argv.slice(2);
  const ok = s => /^[a-z0-9-]+$/.test(s || '') && existsSync(join(P, s));
  if (!ok(slug)) { console.log('node lib/branch.js copy <from> "<name>" | updates <slug> | take <slug> [path ...] | keep <slug> <path ...>'); process.exit(1); }
  if (cmd === 'copy') { const name = rest.join(' '), to = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); if (!to) throw new Error('a name is needed'); console.log(copyProject(P, slug, to, { title: name })); }
  else {
    const u = updates(P, join(P, slug)); if (!u) { console.log(`${slug} is not a copy of another project`); process.exit(0); }
    if (cmd === 'take' || cmd === 'keep') console.log((cmd === 'take' ? 'taken: ' : 'kept mine: ') + (takeUpdates(P, join(P, slug), rest.length ? rest : u.files.filter(f => cmd === 'take' && ['changed', 'new'].includes(f.kind)).map(f => f.path), { keep: cmd === 'keep' }).join(', ') || 'nothing'));
    else { console.log(`copy of ${u.title} (${u.from}), ${u.gone ? 'which is gone' : u.files.length ? u.files.length + ' difference(s) since' : 'up to date'}`); for (const f of u.files) console.log(`  ${f.kind.padEnd(8)} ${f.path}`); }
  }
}
