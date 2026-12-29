// Backups (Everyday essentials): a project, or the shared library, packed into one zip; what changed since the last
// backup; restoring a zip into a project folder. The Google Drive side (connect, upload, list, prune) is viewer/drive.js.
//
// Left out because they come back by themselves or are huge: _trash/, _print/ (sliced plates), _fea/ (simulation
// results), timelapse videos and layer frames under prints/, publish/ (release packages), top-level .3mf exports, and in
// the library the downloaded caches (_filament-db.json, _hms.json) and _trash/. Model history (_revisions/), the chat,
// print logs, notes, pictures and reference files go in.
//
//   node lib/backup.js pack <slug|library> [out.zip]    node lib/backup.js status    node lib/backup.js unpack <in.zip> <slug>
import { readdirSync, statSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname, resolve, relative, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { zip } from './plates.js';
import { unzipEntries } from './printsend.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const PROJECTS = process.env.SHAPES_PROJECTS || join(ROOT, 'projects');
export const LIBRARY = join(ROOT, 'library');
const SKIP_PROJECT = [/^_trash\//, /^_print\//, /^_fea\//, /^publish\//, /^prints\/.*\.(mp4|avi|mkv)$/i, /^prints\/frames-[^/]+\//, /^prints\/_raw-/, /^[^/]+\.3mf$/i, /(^|\/)\.git\//];
const SKIP_LIBRARY = [/^_trash\//, /(^|\/)_trash\//, /^_filament-db\.json$/, /^_hms\.json$/, /^_seeded\.txt$/];
export const MAX_FILE = 200 * 1024 * 1024;

// the files a backup of this folder takes: [{ name (with /), path, size, mtime }]
export function filesOf(dir, kind = 'project') {
  const skip = kind === 'library' ? SKIP_LIBRARY : SKIP_PROJECT, out = [];
  const walk = d => {
    let list; try { list = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      const p = join(d, e.name), name = relative(dir, p).split(sep).join('/');
      if (e.isDirectory()) { if (!skip.some(r => r.test(name + '/'))) walk(p); continue; }
      if (!e.isFile() || skip.some(r => r.test(name))) continue;
      const s = statSync(p); if (s.size > MAX_FILE) continue;
      out.push({ name, path: p, size: s.size, mtime: Math.round(s.mtimeMs) });
    }
  };
  walk(dir);
  return out.sort((a, b) => a.name < b.name ? -1 : 1);
}
// a fingerprint of what a backup would hold (names, sizes, times): a backup is due when it changes
export const fingerprint = files => createHash('sha1').update(files.map(f => `${f.name}\0${f.size}\0${f.mtime}`).join('\n')).digest('hex').slice(0, 16);

export const dirOf = slug => slug === 'library' ? LIBRARY : join(PROJECTS, slug);
export function sources() {
  const projects = readdirSync(PROJECTS, { withFileTypes: true }).filter(e => e.isDirectory() && !e.name.startsWith('_') && !e.name.startsWith('.')).map(e => e.name);
  return [...projects, ...(existsSync(LIBRARY) ? ['library'] : [])];
}
export function pack(slug) {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) throw new Error('bad project name');
  const dir = dirOf(slug); if (!existsSync(dir)) throw new Error(`no ${slug}`);
  const files = filesOf(dir, slug === 'library' ? 'library' : 'project');
  const manifest = { shapes: 1, slug, kind: slug === 'library' ? 'library' : 'project', at: new Date().toISOString(), files: files.length, bytes: files.reduce((a, f) => a + f.size, 0), hash: fingerprint(files) };
  const buf = zip([{ name: '.shapes-backup.json', data: JSON.stringify(manifest, null, 2) }, ...files.map(f => ({ name: f.name, data: readFileSync(f.path) }))]);
  return { buf, manifest };
}

// a backup zip back into a folder: only plain relative names, nothing outside the target; the target must be new or
// empty unless `into` is allowed (then existing files are overwritten and others stay)
export function unpack(buf, target, { into = false } = {}) {
  const files = unzipEntries(buf, () => true), root = resolve(target);
  const manifest = (() => { try { return JSON.parse(files['.shapes-backup.json']?.toString() || 'null'); } catch { return null; } })();
  if (!manifest?.shapes) throw new Error('not a Shapes backup');
  if (existsSync(root) && readdirSync(root).length && !into) throw new Error(`${target} already has files`);
  let n = 0, bytes = 0;
  for (const [name, data] of Object.entries(files)) {
    if (name === '.shapes-backup.json' || name.endsWith('/')) continue;
    if (/^\/|\\|(^|\/)\.\.(\/|$)|^[a-z]:/i.test(name)) throw new Error(`refused a file name in the backup: ${name}`);
    const p = resolve(root, name); if (!p.startsWith(root + sep)) throw new Error(`refused a file name in the backup: ${name}`);
    mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, data); n++; bytes += data.length;
  }
  return { manifest, files: n, bytes };
}

if (resolve(process.argv[1] || '') === fileURLToPath(import.meta.url)) {
  const [cmd, a, b] = process.argv.slice(2);
  if (cmd === 'pack' && a) { const { buf, manifest } = pack(a); const out = b || `${a}-backup.zip`; writeFileSync(out, buf); console.log(`${out}: ${manifest.files} files, ${(manifest.bytes / 1e6).toFixed(1)} MB packed into ${(buf.length / 1e6).toFixed(1)} MB (fingerprint ${manifest.hash})`); }
  else if (cmd === 'status') for (const s of sources()) { const f = filesOf(dirOf(s), s === 'library' ? 'library' : 'project'); console.log(`${s.padEnd(28)} ${String(f.length).padStart(5)} files ${(f.reduce((x, y) => x + y.size, 0) / 1e6).toFixed(1).padStart(8)} MB  ${fingerprint(f)}`); }
  else if (cmd === 'unpack' && a && b) { const r = unpack(readFileSync(a), join(PROJECTS, b)); console.log(`restored ${r.files} files (${(r.bytes / 1e6).toFixed(1)} MB) of ${r.manifest.slug} from ${r.manifest.at} into projects/${b}`); }
  else { console.log('node lib/backup.js pack <slug|library> [out.zip] | status | unpack <in.zip> <new-slug>'); process.exit(1); }
}
