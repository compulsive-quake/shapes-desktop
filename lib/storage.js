// Disk space of the projects folder (2.31.0): how big it is, which projects and which kinds of files take the room,
// and clearing the big, replaceable kinds (timelapses, monitor layer frames, old revisions, trash).
// Kinds by path inside a project: timelapses = prints/*.mp4|avi|mov, frames = prints/frames-*/, revisions =
// _revisions/, trash = _trash/, chat = _chat*.json, _chats/, _chat-images/, sliced = _print/ and *.3mf, models = *.stl
// outside components/, reference = reference/, other = the rest. projects/_app (Shapes' own state) is one entry.
// CLI: node lib/storage.js [projectsDir] | clear <kind> [slug]
import { readdirSync, statSync, rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadLog, updateEntry } from './printlog.js';

export const KINDS = {
  timelapses: { name: 'Timelapses', clear: true, warn: 'The timelapse videos will be deleted and can no longer be watched in the print log.' },
  frames: { name: 'Layer frames', clear: true, warn: 'The monitor\'s per-layer camera pictures will be deleted and can no longer be scrubbed in the print log.' },
  revisions: { name: 'Model history', clear: true, warn: 'Every saved revision in History will be deleted: older versions of the models can no longer be restored or compared.' },
  trash: { name: 'Deleted files', clear: true, warn: 'Files deleted in the Files tab will be gone for good: Undo can no longer bring them back.' },
  sliced: { name: 'Sliced and exported', clear: false },
  models: { name: 'Models', clear: false },
  reference: { name: 'Reference files', clear: false },
  chat: { name: 'Chats', clear: false },
  other: { name: 'Other', clear: false },
};

function kindOf(rel) {
  const p = rel.replace(/\\/g, '/'), low = p.toLowerCase();
  if (/^prints\/frames-[^/]+\//.test(p)) return 'frames';
  if (/^prints\/[^/]+\.(mp4|avi|mov)$/.test(low)) return 'timelapses';
  if (p.startsWith('_revisions/')) return 'revisions';
  if (p.startsWith('_trash/')) return 'trash';
  if (/^_chat[^/]*\.json$/.test(p) || p.startsWith('_chats/') || p.startsWith('_chat-images/')) return 'chat';
  if (p.startsWith('_print/') || low.endsWith('.3mf') || p.startsWith('publish/')) return 'sliced';
  if (p.startsWith('reference/')) return 'reference';
  if (low.endsWith('.stl')) return 'models';
  return 'other';
}

function walk(dir, base, fn) {
  let list; try { list = readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of list) {
    const fp = join(dir, e.name), rel = base ? base + '/' + e.name : e.name;
    if (e.isDirectory()) walk(fp, rel, fn);
    else if (e.isFile()) { try { fn(rel, statSync(fp).size); } catch {} }
  }
}

let cache = null;
export function scan(projectsDir, { fresh = false } = {}) {
  if (!fresh && cache && cache.dir === projectsDir && Date.now() - cache.at < 60e3) return cache.data;
  const projects = [];
  let total = 0;
  const byKind = Object.fromEntries(Object.keys(KINDS).map(k => [k, 0]));
  for (const e of readdirSync(projectsDir, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    const p = { slug: e.name, bytes: 0, kinds: {}, files: 0 };
    if (e.name === '_app') walk(join(projectsDir, e.name), '', (rel, n) => { p.bytes += n; p.files++; p.kinds.other = (p.kinds.other || 0) + n; });
    else walk(join(projectsDir, e.name), '', (rel, n) => { const k = kindOf(rel); p.bytes += n; p.files++; p.kinds[k] = (p.kinds[k] || 0) + n; });
    if (!p.files) continue;
    p.app = e.name === '_app'; p.hidden = e.name.startsWith('_') && !p.app;
    for (const [k, n] of Object.entries(p.kinds)) byKind[k] += n;
    total += p.bytes; projects.push(p);
  }
  projects.sort((a, b) => b.bytes - a.bytes);
  const data = { at: new Date().toISOString(), total, byKind, projects, kinds: KINDS };
  cache = { dir: projectsDir, at: Date.now(), data };
  return data;
}

// delete one kind in one project (slug) or in all of them; timelapses and frames are also taken off their print-log
// entries (media.timelapseCleared / framesCleared = when), so the log says they were cleared instead of missing
export function clear(projectsDir, kind, slug = null) {
  if (!KINDS[kind]?.clear) throw new Error('that kind of file cannot be cleared here');
  const slugs = slug ? [slug] : readdirSync(projectsDir, { withFileTypes: true }).filter(e => e.isDirectory() && !e.name.startsWith('_')).map(e => e.name);
  let bytes = 0, files = 0;
  const now = new Date().toISOString();
  for (const s of slugs) {
    if (!/^[a-z0-9][a-z0-9._-]*$/i.test(s) || s.startsWith('_')) continue;
    const dir = join(projectsDir, s); if (!existsSync(dir)) continue;
    const gone = [];
    walk(dir, '', (rel, n) => { if (kindOf(rel) === kind) { gone.push(rel); bytes += n; files++; } });
    if (!gone.length) continue;
    if (kind === 'frames' || kind === 'revisions' || kind === 'trash') {
      const tops = new Set(gone.map(r => kind === 'frames' ? r.split('/').slice(0, 2).join('/') : r.split('/')[0]));
      for (const t of tops) rmSync(join(dir, t), { recursive: true, force: true });
    } else for (const r of gone) rmSync(join(dir, r), { force: true });
    if (kind === 'timelapses' || kind === 'frames') {
      for (const p of loadLog(dir).prints) {
        const m = p.media || {}, key = kind === 'timelapses' ? 'timelapse' : 'frames';
        if (!m[key] || !gone.some(r => r === m[key] || r.startsWith(m[key].replace(/\/$/, '') + '/'))) continue;
        const media = { ...m }; delete media[key]; if (kind === 'timelapses') delete media.bytes;
        media[key + 'Cleared'] = now;
        try { updateEntry(dir, p.id, { media }); } catch {}
      }
    }
  }
  cache = null;
  return { kind, slug, files, bytes };
}

export const gb = n => (n / 1024 ** 3).toFixed(n >= 10 * 1024 ** 3 ? 1 : 2) + ' GB';

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'projects');
  const [cmd, a, b] = process.argv.slice(2);
  if (cmd === 'clear') console.log(clear(root, a, b || null));
  else {
    const d = scan(cmd || root, { fresh: true });
    console.log(`projects folder: ${gb(d.total)}`);
    for (const [k, n] of Object.entries(d.byKind)) if (n) console.log(`  ${KINDS[k].name.padEnd(20)} ${gb(n)}`);
    for (const p of d.projects.slice(0, 15)) console.log(`${p.slug.padEnd(30)} ${gb(p.bytes)}`);
  }
}
