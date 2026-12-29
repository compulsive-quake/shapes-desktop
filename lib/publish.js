// MakerWorld publishing (roadmap Phase 5): a ready-to-upload folder per release and a release log. There is no public
// upload API, so the last step is the user's drag and drop on makerworld.com; Shapes keeps the version, a content hash of
// what was released, the public URL and whether the public page shows the current version.
//   projects/<slug>/publish/v<version>/  <slug>-v<version>.3mf (tuned settings inside; Title "<title> v<version>",
//     Description, Designer, Shapes:Version, Shapes:Hash metadata), cover.png, <model>.png, listing.md
//   projects/<slug>/releases.json  { url, releases: [{ version, hash, date, changes, folder, files, published, publishedAt }] }
//   node lib/publish.js status <slug> | release <slug> [--version 1.2] [--changes "..."] [--force] | published <slug> <version> [url] | check <slug>
import { existsSync, readFileSync, writeFileSync, mkdirSync, copyFileSync, readdirSync, statSync } from 'node:fs';
import { join, basename, resolve, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { loadLayout, exportProject, projectsDir } from './plates.js';
import { resolveSettings, filamentsUsed } from './print-core.js';
import { filamentLibrary } from './print-settings.js';

const relFile = dir => join(dir, 'releases.json');
export function loadReleases(dir) {
  try { const d = JSON.parse(readFileSync(relFile(dir), 'utf8')); return { url: d.url || '', releases: Array.isArray(d.releases) ? d.releases : [] }; }
  catch { return { url: '', releases: [] }; }
}
const saveReleases = (dir, d) => writeFileSync(relFile(dir), JSON.stringify(d, null, 2) + '\n');
const readme = dir => existsSync(join(dir, 'README.md')) ? readFileSync(join(dir, 'README.md'), 'utf8') : '';
const titleOf = dir => /^#\s+(.+)$/m.exec(readme(dir))?.[1].trim() || basename(dir);
// the README's description: the text between the title and the first ## heading, without pictures
function descriptionOf(dir) {
  const md = readme(dir).replace(/^#\s+.+$/m, ''), cut = md.search(/^##\s/m);
  return (cut >= 0 ? md.slice(0, cut) : md).replace(/!\[[^\]]*\]\([^)]*\)/g, '').trim();
}
const modelsOf = layout => [...new Set(layout.plates.flatMap(p => p.items.map(i => i.model)))];

// what a release is made of: the plate layout (with its settings) and every model file on it
export function contentHash(dir) {
  const layout = loadLayout(dir); if (!layout) return null;
  const h = createHash('sha256');
  h.update(readFileSync(join(dir, 'plates.json')));
  for (const m of modelsOf(layout).sort()) { const f = join(dir, m); h.update(m); if (existsSync(f)) h.update(readFileSync(f)); }
  return h.digest('hex').slice(0, 12);
}
const bump = v => { const [a, b] = String(v || '0.9').split('.').map(n => +n || 0); return `${a}.${b + 1}`; };
const vOk = v => /^\d{1,3}\.\d{1,3}(\.\d{1,3})?$/.test(v);

// none: never released · current: the newest release is this content and published · unpublished: released, not yet
// marked as uploaded · ready: the design changed since the newest release · behind: the public page shows a newer version
export function status(dir) {
  const d = loadReleases(dir), hash = contentHash(dir), last = d.releases[0] || null, pub = d.releases.find(r => r.published) || null;
  let state = 'none';
  if (last) state = last.hash !== hash ? 'ready' : last.published ? 'current' : 'unpublished';
  if (d.publicVersion && pub && cmpV(d.publicVersion, pub.version) > 0) state = 'behind';
  return { state, hash, last, published: pub, url: d.url, publicVersion: d.publicVersion || '', checkedAt: d.checkedAt || '', next: last ? bump(last.version) : '1.0', releases: d.releases, hasLayout: !!hash };
}
const cmpV = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d; } return 0; };

function printNotes(dir, layout) {
  const lib = filamentLibrary(), name = id => lib[id]?.name || id;
  const lines = [], fil = [...new Set(filamentsUsed(layout, 'pla'))];
  lines.push(`Filament: ${fil.map(name).join(', ')}`);
  layout.plates.forEach((p, pi) => {
    const items = p.items; if (!items.length) return;
    const s = resolveSettings(layout, pi, items[0]) || {}, pr = s.process || {};
    const bits = [s.preset && s.preset !== 'standard' ? `${s.preset} preset` : '', pr.layer_height ? `${pr.layer_height} mm layers` : '', pr.wall_loops ? `${pr.wall_loops} walls` : '', pr.sparse_infill_density ? `${pr.sparse_infill_density} infill` : '', pr.enable_support === '1' || pr.enable_support === true ? 'supports on' : ''].filter(Boolean);
    const counts = {}; for (const i of items) counts[i.model] = (counts[i.model] || 0) + 1;
    lines.push(`Plate ${pi + 1}${p.name ? ` (${p.name})` : ''}: ${Object.entries(counts).map(([m, n]) => `${n > 1 ? n + ' x ' : ''}${m.replace(/\.stl$/i, '')}`).join(', ')}${bits.length ? ' · ' + bits.join(', ') : ''}${(p.pauses || []).length ? ` · pauses at ${p.pauses.map(x => x.z + ' mm' + (x.note ? ` (${x.note})` : '')).join(', ')}` : ''}`);
  });
  return lines;
}

export function release(dir, { version, changes = '', force = false, designer = '' } = {}) {
  const layout = loadLayout(dir); if (!layout) throw new Error('no plates.json yet: lay the parts out in the Plates view first');
  const d = loadReleases(dir), hash = contentHash(dir), last = d.releases[0];
  if (last && last.hash === hash && !force) throw new Error(`nothing changed since v${last.version} (${hash}); use force to release it again`);
  version = version || (last ? bump(last.version) : '1.0');
  if (!vOk(version)) throw new Error('the version looks like 1.0 or 1.2.3');
  if (d.releases.some(r => r.version === version) && !force) throw new Error(`v${version} exists already`);
  const slug = basename(dir), title = titleOf(dir), folder = join('publish', `v${version}`), out = join(dir, folder);
  mkdirSync(out, { recursive: true });
  const desc = descriptionOf(dir);
  const three = `${slug}-v${version}.3mf`;
  const ex = exportProject(dir, join(out, three), { title: `${title} v${version}`, meta: { Description: desc.slice(0, 2000), Designer: designer, 'Shapes:Version': version, 'Shapes:Hash': hash } });
  // pictures: the assembly (or the first model) as the cover, then each model's preview
  const files = [three], prev = join(dir, 'previews'), models = modelsOf(layout);
  const cover = [join(prev, 'assembly.png'), ...models.map(m => join(prev, m.replace(/\.stl$/i, '.png')))].find(existsSync);
  if (cover) { copyFileSync(cover, join(out, 'cover.png')); files.push('cover.png'); }
  for (const m of models) { const p = join(prev, m.replace(/\.stl$/i, '.png')); if (existsSync(p)) { const n = basename(p); copyFileSync(p, join(out, n)); files.push(n); } }
  const notes = printNotes(dir, layout);
  const listing = [`# ${title} v${version}`, '', desc || '(add a description to the README)', '', '## Print notes', ...notes.map(l => `- ${l}`),
    `- The 3MF carries the tuned print and filament settings: open it in Bambu Studio and print the plates as they are.`, '',
    ...(changes ? ['## What changed', changes, ''] : []), `Version ${version} · ${new Date().toLocaleDateString('sv')} · ${hash}`, ''].join('\n');
  writeFileSync(join(out, 'listing.md'), listing); files.push('listing.md');
  const entry = { version, hash, date: new Date().toISOString(), changes, folder: folder.replace(/\\/g, '/'), files, plates: ex.plates, parts: ex.parts, issues: (ex.issues || []).map(i => i.text || i.message || String(i)).slice(0, 10), published: false };
  d.releases = [entry, ...d.releases.filter(r => r.version !== version)].slice(0, 50); saveReleases(dir, d);
  return { ...entry, title, listing };
}

export function markPublished(dir, version, url) {
  const d = loadReleases(dir), r = d.releases.find(x => x.version === version); if (!r) throw new Error(`no release v${version}`);
  if (url && !/^https?:\/\//.test(url)) throw new Error('the link must start with http(s)://');
  r.published = true; r.publishedAt = new Date().toISOString(); if (url) d.url = url;
  d.publicVersion = d.publicVersion && cmpV(d.publicVersion, version) > 0 ? d.publicVersion : version;
  saveReleases(dir, d); return status(dir);
}
export function setUrl(dir, url) { if (url && !/^https?:\/\//.test(url)) throw new Error('the link must start with http(s)://'); const d = loadReleases(dir); d.url = url || ''; saveReleases(dir, d); return status(dir); }

// read the public page and look for "v1.2" in its title or description (best effort: the site may refuse robots)
export async function checkPublic(dir) {
  const d = loadReleases(dir); if (!d.url) throw new Error('no public link saved yet');
  const r = await fetch(d.url, { headers: { 'User-Agent': 'Mozilla/5.0 (Shapes release check)' }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`the page answered ${r.status}`);
  const html = await r.text(), title = /<title[^>]*>([^<]*)/i.exec(html)?.[1] || '', meta = /<meta[^>]+(?:og:title|og:description|name="description")[^>]+content="([^"]*)"/gi;
  let text = title; for (const m of html.matchAll(meta)) text += ' ' + m[1];
  const v = [...text.matchAll(/\bv(\d{1,3}\.\d{1,3}(?:\.\d{1,3})?)\b/gi)].map(m => m[1]).sort(cmpV).pop() || '';
  d.publicVersion = v || d.publicVersion || ''; d.checkedAt = new Date().toISOString(); saveReleases(dir, d);
  return { found: v, title: title.trim(), ...status(dir) };
}

if (resolve(process.argv[1] || '') === fileURLToPath(import.meta.url)) {
  const a = process.argv.slice(2), flag = n => { const i = a.indexOf(n); if (i < 0) return false; a.splice(i, 1); return true; }, opt = n => { const i = a.indexOf(n); return i >= 0 ? a.splice(i, 2)[1] : undefined; };
  const force = flag('--force'), version = opt('--version'), changes = opt('--changes') || '';
  const [cmd, slug, v, url] = a, dir = slug && join(projectsDir, slug);
  try {
    if (!dir || !existsSync(dir)) throw new Error('usage: node lib/publish.js status|release|published|check <slug> ...');
    if (cmd === 'release') { const r = release(dir, { version, changes, force }); console.log(`v${r.version} (${r.hash}) in projects/${slug}/${r.folder}: ${r.files.join(', ')}`); if (r.issues.length) console.log('issues: ' + r.issues.join('; ')); }
    else if (cmd === 'published') { const s = markPublished(dir, v, url); console.log(`v${v} marked as published${s.url ? ' at ' + s.url : ''}`); }
    else if (cmd === 'check') { const s = await checkPublic(dir); console.log(`public page: ${s.title || '(no title)'} · version ${s.found || 'not found'} · state ${s.state}`); }
    else { const s = status(dir); console.log(`${s.state}${s.last ? ` · newest v${s.last.version} ${s.last.hash}${s.last.published ? ' published' : ''}` : ''} · now ${s.hash || 'no layout'}${s.url ? ' · ' + s.url : ''}`); for (const r of s.releases) console.log(`  v${r.version}  ${r.date.slice(0, 10)}  ${r.hash}  ${r.published ? 'published' : 'not uploaded'}${r.changes ? '  ' + r.changes : ''}`); }
  } catch (e) { console.log('error: ' + e.message); process.exit(1); }
}
