// Tiny static server for the viewer plus a small JSON API over projects/.
//
// A project is a folder projects/<slug>/ holding any number of STL models, the shape scripts that make them,
// a README.md (title on the first "# " line, then description and preview pictures) and previews/*.png.
//
//   GET  /api/projects                       -> [{ slug, title, models: n, updated }]
//   POST /api/projects            {name}     -> create projects/<slug>/README.md
//   GET  /api/projects/:slug                 -> { slug, title, readme, models: [{ name, mtime }] }   (polled for live reload)
//   PUT  /api/projects/:slug/readme  text    -> save README.md
//   PUT  /api/projects/:slug/order   [names] -> save the model order (project.json)
//   PUT  /api/projects/:slug/features?name= [..] -> save the named pieces of a model (project.json)
//   GET  /api/projects/:slug/revisions?name=       -> revision log of a model (see revisions.js)
//   POST /api/projects/:slug/revisions/restore?name=&id=  -> put that revision back (current state is kept as a revision)
//   POST /api/projects/:slug/revisions/preview?name=&id=  -> raw PNG body saved as the revision's thumbnail
//   POST /api/projects/:slug/upload?name=    -> raw STL body saved into the project (the Open… button)
//   POST /api/projects/:slug/preview?name=   -> raw PNG body saved to previews/<name>.png and linked from the README
//   GET  /api/projects/:slug/files           -> every project file except hidden "_" ones: [{ path, size, mtime }]
//   DELETE /api/projects/:slug/files?path=   -> move a file to projects/<slug>/_trash/<id>/ (a model takes its preview,
//                                               README preview link and project.json entries along) -> { trash: id, removed }
//   POST /api/projects/:slug/files/restore?id= -> undo that delete
//   GET  /api/projects/:slug/files/refs?path= -> the project's text files that name that file (scripts, assembly, notes)
//   POST /api/projects/:slug/files/rename?path=&to= -> rename / move a file (a model takes its preview, order, pieces, revisions)
//   GET  /api/projects/:slug/plates          -> print plate layout (plates.json, null if none), footprints of all models, problems
//   PUT  /api/projects/:slug/plates   layout -> save plates.json
//   POST /api/projects/:slug/plates/arrange {models?, spacing?, all?} -> auto arrange onto as few plates as needed, save
//   POST /api/projects/:slug/plates/export   -> write projects/<slug>/<slug>.3mf (Bambu Studio project, all plates)
//   GET  /api/projects/:slug/assembly[?file=assembly-<variant>.json] -> { assembly (assembly.json as written, null if none), errors, mtime }: the Assembly view
//   GET  /api/projects/:slug/shopping        -> { shopping (shopping.json as written, null if none), errors, mtime }: the Shopping tab
//   PUT  /api/projects/:slug/shopping  list  -> save shopping.json (cleaned by lib/shopping-core.js), same answer as GET
//   GET  /api/projects/:slug/wiring          -> { wiring (wiring.json as written, null if none), components (the library entries it uses), errors, mtime }
//   PUT  /api/projects/:slug/wiring?base=<mtime>   diagram -> save wiring.json (409 when it changed since base) (the Wiring tab: positions, turns, links, wire ends), same answer
//   POST /api/projects/:slug/wiring/add {component} -> put a library component into the diagram (and its STL into components/)
//   GET  /api/library                        -> { components: [{ id, name, category, description, pins, thumb, files, usedIn }], mtime }
//   POST /api/library             {name, category} -> new empty component library/<id>/component.json
//   GET  /api/library/:id                    -> { raw, component, errors, files, usedIn }
//   PUT  /api/library/:id            json    -> save component.json
//   POST /api/library/:id/files?name=&kind=&caption= -> raw body saved as library/<id>/<name> (pinout, photo, texture, STL, PDF...)
//   DELETE /api/library/:id/files?name=      -> move that file to library/<id>/_trash/
//   GET  /api/projects/:slug/firmware[?version=n] -> { files (firmware/*.py, the files that get flashed), sim (firmware/sim.json), versions,
//                                               wiring, components, mtime }: the Software tab runs this in its emulator (lib/firmware-sim.js)
//   POST /api/projects/:slug/firmware/save {note} -> copy firmware/ to firmware-versions/<n>/ -> the new version
//   GET  /api/micropython/<board>.bin         -> MicroPython for that board from micropython.org, cached (the Software tab flashes it)
//   GET  /projects/<slug>/<file>, /library/<id>/<file> -> static (STL, PNG, README)
//   /printer/status, /printer/snapshot -> the user's Bambu printer on the LAN (status text, one camera frame), see printer.js
//   /bridge/... -> boards on the user's PC through the bridge app (bridge/shapes_bridge.py), see bridge.js
//   /chat, /chat/events, /chat/abort, /chat/dismiss, /chat/reset, /chat/sessions, /chat/restore, /chat/model, /chat/queue -> chat agent, see agent.js
import { staticFile, uploadHeaders, asText, pageWithPolicy, workerPolicy } from './static-fence.js';
import { initOwners, ownerInfo, setOwner, isAdmin, refuse, privateInside, canEdit, ownedBy, MAX_PROJECTS, MAX_MB } from './owners.js';
import { branchOf, copyProject, copySize, updates, takeUpdates } from '../lib/branch.js';
import { DESKTOP, guard, followShell } from './desktop.js';
import { createServer } from 'node:http';
import { handoffLink, handleHandoff } from './handoff.js';
import { readFileSync, readdirSync, statSync, existsSync, mkdirSync, writeFileSync, renameSync, rmSync, createReadStream } from 'node:fs';
import { createGzip } from 'node:zlib';
import { pipeline } from 'node:stream';
import { join, extname, basename, resolve, sep, dirname, relative } from 'node:path';
import { handleChat, handleAbort, handleEvents, handleDismiss, handleReset, handleSessions, handleRestore, handleModel, handleQueue, handleUsage, startLimitWatch } from './agent.js';
import { handleLoginStatus, handleLoginStart, handleLoginCode, handleLoginCancel } from './login.js';
import { capture, listRevisions, restore, savePreview, noteNextChange } from './revisions.js';
import { handlePrinter } from './printer.js';
import { startWatch, noteSent, watchStatus, markSeen, remaskAll, remaskStatus } from './printwatch.js';
import { cameraMask, setCameraMask } from './printer.js';
import { scan as storageScan, clear as storageClear } from '../lib/storage.js';   // also loads the repo's .env (BAMBU_*), if there is one
import { handleBridge, appRequest, summary as bridgeSummary } from './bridge.js';
import { PAINT, normalisePaint, paintFaces } from '../lib/paint-core.js';
import { loadLayout, saveLayout, modelInfos, arrangeProject, exportProject } from '../lib/plates.js';
import { checkLayout } from '../lib/plates-geom.js';
import { currentBuild, changelog, stampsOf, stampCreated, stampOpened, stampEvaluated } from '../lib/build.js';
import { pendingChecks, runChecks } from '../lib/checks.js';
import { report as printabilityReport, BAMBU } from '../lib/printability.js';
import { catalogue, systemFilaments } from '../lib/print-settings.js';
import * as fb from '../lib/feedback.js';
import { loadInventory, saveInventory, swapNozzle, nozzleCheck, nozzleKey } from '../lib/inventory.js';
import { make as makeCalibration, save as saveCalibration, calStatus, loadCal, calKey, TESTS as CAL_TESTS, MOIST } from '../lib/calibration.js';
import { fitTable } from '../lib/hardware.js';
import { DEFAULT_FIT } from '../lib/hardware-core.js';
import { loadLog, addEntry, updateEntry, removeEntry, learn, allEntries, RESULTS, REASONS } from '../lib/printlog.js';
import { fixesFor, applyFix } from '../lib/fixes.js';
import { resolveSettings, plateOf as buildPlateOf } from '../lib/print-core.js';
import { addToLibrary, removeFromLibrary, dbFile, dbStatus, updateLocal } from '../lib/filament-db.js';
import { loadAssembly, assemblyMtime, assemblyFiles, assemblyList } from '../lib/assembly.js';
import { assemblyLoads } from '../lib/loads.js';
import { loadFrame, frameMtime, frameReport, frameFile } from '../lib/tslot.js';
import { loadShopping, saveShopping, shoppingMtime } from '../lib/shopping.js';
import { listBoards, saveBoard, deleteBoard, boardsMtime } from '../lib/boards.js';
import { loadWiring, saveWiring, wiringMtime, loadComponent, saveComponent, createComponent, componentDir, componentFiles, libraryIds, libraryMtime, trashComponentFile, usage, libraryDir } from '../lib/wiring.js';
import { firmwareFiles, firmwareMtime, simConfig, listVersions, saveVersion, listConfigs, activeConfigName, readConfig, autoParts, saveConfig, deleteConfig, setActiveConfig, wiringForConfig, configName } from '../lib/firmware.js';
import { freeSpot, diagramParts, normalizeWiring, partSize, CATEGORIES, FILE_KINDS } from '../lib/wiring-core.js';
// files Shapes writes stay writable for the users group, so the user can save over them from the share (Bambu Studio, editors)
process.umask(0o002);

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const projectsDir = join(root, 'projects');
import('./sandbox.js').then(m => m.migratePrivate(projectsDir)).catch(e => console.error('private files:', e.message));   // projects/_app/private (viewer/sandbox.js)
const types = { '.3mf': 'application/vnd.ms-package.3dmanufacturing-3dmodel+xml', '.html': 'text/html', '.js': 'text/javascript', '.stl': 'application/octet-stream', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.json': 'application/json', '.md': 'text/markdown', '.webp': 'image/webp', '.gif': 'image/gif', '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.py': 'text/plain; charset=utf-8', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime' };

const PORT = Number(process.env.PORT) || 3111;
const MAX_UPLOAD = 200 * 1024 * 1024;

const slugify = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);
const safeName = (s, ext) => {
  let n = basename(s || '').replace(/[\\/:*?"<>|]/g, '_').replace(/^_+/, '').trim();
  if (!n.toLowerCase().endsWith(ext)) n += ext;
  return n === ext ? 'import' + ext : n;
};
const readBody = (req, res, hdr) => new Promise(r => {
  const chunks = []; let size = 0;
  req.on('data', c => { size += c.length; if (size > MAX_UPLOAD) { res.writeHead(413, hdr).end('file too large'); req.destroy(); } else chunks.push(c); });
  req.on('end', () => r(res.headersSent ? null : Buffer.concat(chunks)));
});
const json = (res, hdr, data, code = 200) => res.writeHead(code, { ...hdr, 'Content-Type': 'application/json' }).end(JSON.stringify(data));

function projectDir(slug) {
  if (!slug || slug !== slugify(slug)) return null;
  const d = join(projectsDir, slug);
  return existsSync(d) && statSync(d).isDirectory() ? d : null;
}
function readmeOf(dir) { const f = join(dir, 'README.md'); return existsSync(f) ? readFileSync(f, 'utf8') : ''; }
function titleOf(readme, slug) { return /^#\s+(.+)$/m.exec(readme)?.[1].trim() || slug; }
// project.json holds settings that are not prose: the hand-arranged model order and the named pieces of each model.
function settingsOf(dir) { try { return JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8')); } catch { return {}; } }
function saveSettings(dir, s) { writeFileSync(join(dir, 'project.json'), JSON.stringify(s, null, 2) + '\n'); }
// Each model carries the mtime of its preview picture (0 if none) so the viewer can tell when a thumbnail is stale.
// Ordered as arranged in the viewer (project.json "order"); anything not listed there follows alphabetically.
function modelsOf(dir) {
  const order = settingsOf(dir).order || [];
  const rank = name => { const i = order.indexOf(name); return i < 0 ? order.length : i; };
  const slug = basename(dir);
  return readdirSync(dir).filter(f => f.toLowerCase().endsWith('.stl') && !f.startsWith('_'))
    .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
    .map(name => {
      try { capture(slug, dir, name); } catch (e) { console.error('revision capture', e.message); }   // the 1 s poll doubles as the change watcher
      const png = join(dir, 'previews', name.replace(/\.stl$/i, '') + '.png');
      return { name, mtime: statSync(join(dir, name)).mtimeMs, preview: existsSync(png) ? statSync(png).mtimeMs : 0 };
    });
}
// null when someone who is not the admin may add `bytes` more, else why not
function overLimit(who, bytes = 0, project = false) {
  if (isAdmin(who) || !who?.user) return null;
  const mine = ownedBy(who.user.id); if (project && mine.length >= MAX_PROJECTS) return `you have ${mine.length} projects, the most this server allows`;
  const sizes = new Map(storageScan(projectsDir).projects.map(p => [p.slug, p.bytes ?? p.size ?? 0])), used = mine.reduce((n, s) => n + (sizes.get(s) || 0), 0);
  return used + bytes > MAX_MB * 1e6 ? `your projects would take more than the ${MAX_MB} MB this server allows` : null;
}
function listProjects(who) {
  if (!existsSync(projectsDir)) return [];
  return readdirSync(projectsDir).filter(s => statSync(join(projectsDir, s)).isDirectory() && !s.startsWith('.') && !s.startsWith('_')).sort().map(slug => {
    const dir = join(projectsDir, slug), models = modelsOf(dir);
    // the Open window's picture: the assembly, else the first model (in the hand-arranged order) that has a preview
    const order = settingsOf(dir).order || [], names = [...order.filter(n => models.some(m => m.name === n)), ...models.map(m => m.name).filter(n => !order.includes(n))];
    const pngs = ['assembly.png', ...names.map(n => n.replace(/\.stl$/i, '.png'))].filter(f => existsSync(join(dir, 'previews', f)));
    const thumb = pngs[0] ? 'previews/' + pngs[0] : '', desc = (readmeOf(dir).split('\n').slice(1).find(l => l.trim() && !/^[#!|<]/.test(l.trim())) || '').trim().slice(0, 140);
    const stamps = stampsOf(dir), pending = pendingChecks(dir).map(c => c.id), set = settingsOf(dir), tags = Array.isArray(set.tags) ? set.tags : [];
    // what the Open window's search looks through: title, README, model and reference file names, tags
    const refs = (() => { try { return readdirSync(join(dir, 'reference'), { recursive: true }).map(String); } catch { return []; } })();
    const text = [titleOf(readmeOf(dir), slug), slug, readmeOf(dir).slice(0, 4000), ...models.map(m => m.name), ...refs.slice(0, 200), ...tags].join(' ').toLowerCase().replace(/\s+/g, ' ');
    const br = branchOf(dir);
    return { slug, owner: ownerInfo(who, slug), branch: br ? { from: br.from, title: br.title } : null, tags, text, stamps: stamps && { created: stamps.created, lastOpened: stamps.lastOpened, lastEvaluated: stamps.lastEvaluated }, pending, title: titleOf(readmeOf(dir), slug), models: models.length, updated: Math.max(statSync(dir).mtimeMs, ...models.map(m => m.mtime)), thumb, thumbMtime: thumb ? statSync(join(dir, thumb)).mtimeMs : 0, desc };
  });
}

// ---- print plates (the viewer's Plates mode; lib/plates.js does the work) ----
// Everything the page needs in one answer: the layout, each model's footprint (convex hull around its x/y bounding box
// centre) and size, the problems, plates.json's mtime (the page polls it) and the last exported .3mf.
const platesMtime = dir => { const f = join(dir, 'plates.json'); return existsSync(f) ? statSync(f).mtimeMs : 0; };
function platesOf(dir) {
  const all = modelInfos(dir), layout = loadLayout(dir), out = join(dir, basename(dir) + '.3mf');
  const infos = Object.fromEntries(Object.entries(all).map(([k, v]) => [k, { hull: v.hull, size: v.size, center: v.center, zmin: v.zmin, mtime: v.mtime }]));
  const file = existsSync(out) ? { name: basename(out), mtime: statSync(out).mtimeMs, bytes: statSync(out).size } : null;
  return { layout, infos, issues: layout ? checkLayout(layout, all) : [], mtime: platesMtime(dir), file };
}

// ---- project files (the Files tab of the Details panel) ----
// Everything in the project folder except hidden "_" entries (chat, revisions, trash, scratch output) and dot files.
function filesOf(dir, sub = '') {
  const out = [];
  for (const e of readdirSync(join(dir, sub), { withFileTypes: true })) {
    if (e.name.startsWith('_') || e.name.startsWith('.')) continue;
    const rel = sub ? sub + '/' + e.name : e.name;
    if (e.isDirectory()) out.push(...filesOf(dir, rel));
    else if (e.isFile()) { const st = statSync(join(dir, rel)); out.push({ path: rel, size: st.size, mtime: st.mtimeMs }); }
  }
  return out;
}
// A project-relative path that is safe to touch: inside the folder, no hidden "_" or dot segment. Returns the absolute path or null.
function projectFile(dir, rel) {
  if (typeof rel !== 'string' || !rel || rel.split(/[\\/]/).some(p => !p || p.startsWith('_') || p.startsWith('.'))) return null;
  const abs = resolve(dir, rel);
  return abs.startsWith(resolve(dir) + sep) ? abs : null;
}
// What POST …/files (and library files) may write: any file with an extension except programs and pages the browser would
// run (the project folder is served on this origin). At the top level of a project the bookkeeping .json and the shape
// scripts (.js) are left to their own editors; uploads normally land under reference/.
const BLOCKED_TYPES = /\.(exe|dll|msi|msix|appx|bat|cmd|com|scr|cpl|ps1|psm1|vbs|vbe|wsf|wsh|jar|lnk|url|reg|hta|html?|xhtml|xht|mht|svgz)$/i;
const fileTypeOk = (rel, top = false) => /\.[a-z0-9]{1,10}$/i.test(rel) && !BLOCKED_TYPES.test(rel) && !(top && !rel.includes('/') && /\.(json|js|mjs|cjs)$/i.test(rel));
const MAX_TRASH = 30;
const dropLinks = (readme, png) => readme.split('\n').filter(l => !l.includes(`(previews/${png})`) && !l.includes(`(previews/${encodeURIComponent(png)})`)).join('\n');
// Deleting moves files into _trash/<id>/files/ and keeps the README.md / project.json as they were, so Undo is exact.
function trashFile(dir, rel) {
  const id = String(Date.now()), tdir = join(dir, '_trash', id);
  const removed = [rel];
  let readme = readmeOf(dir), settings = settingsOf(dir);
  const readmeBefore = readme, settingsBefore = JSON.stringify(settings);
  const lower = rel.toLowerCase();
  if (lower.endsWith('.stl') && !rel.includes('/')) {   // a model: its thumbnail and bookkeeping go with it
    const png = rel.replace(/\.stl$/i, '') + '.png';
    if (existsSync(join(dir, 'previews', png))) removed.push('previews/' + png);
    readme = dropLinks(readme, png);
    if (Array.isArray(settings.order)) settings.order = settings.order.filter(n => n !== rel);
    if (settings.features?.[rel]) { settings.features = { ...settings.features }; delete settings.features[rel]; }
  } else if (lower.startsWith('previews/') && lower.endsWith('.png')) {
    readme = dropLinks(readme, rel.slice('previews/'.length));
  }
  for (const r of removed) { const to = join(tdir, 'files', r); mkdirSync(dirname(to), { recursive: true }); renameSync(join(dir, r), to); }
  const meta = { removed, readme: null, settings: null };
  if (readme !== readmeBefore) { writeFileSync(join(dir, 'README.md'), readme); meta.readme = { before: readmeBefore, after: readme }; }
  if (JSON.stringify(settings) !== settingsBefore) { saveSettings(dir, settings); meta.settings = { before: JSON.parse(settingsBefore), after: JSON.stringify(settings) }; }
  writeFileSync(join(tdir, 'trash.json'), JSON.stringify(meta));
  const all = readdirSync(join(dir, '_trash')).filter(f => /^\d+$/.test(f)).sort().reverse();
  for (const old of all.slice(MAX_TRASH)) rmSync(join(dir, '_trash', old), { recursive: true, force: true });
  return { trash: id, removed };
}
function untrash(dir, id) {
  const tdir = join(dir, '_trash', String(id));
  if (!/^\d+$/.test(String(id)) || !existsSync(join(tdir, 'trash.json'))) return null;
  const meta = JSON.parse(readFileSync(join(tdir, 'trash.json'), 'utf8')), restored = [], skipped = [];
  for (const r of meta.removed) {
    if (existsSync(join(dir, r))) { skipped.push(r); continue; }   // something new took its place meanwhile: keep that
    mkdirSync(dirname(join(dir, r)), { recursive: true }); renameSync(join(tdir, 'files', r), join(dir, r)); restored.push(r);
  }
  // Put README.md / project.json back only if nobody changed them since the delete; otherwise leave the newer version.
  if (meta.readme && readmeOf(dir) === meta.readme.after) writeFileSync(join(dir, 'README.md'), meta.readme.before);
  if (meta.settings && JSON.stringify(settingsOf(dir)) === meta.settings.after) saveSettings(dir, meta.settings.before);
  if (!skipped.length) rmSync(tdir, { recursive: true, force: true });
  return { restored, skipped };
}

// Which other project files name this one (a script that writes or imports it, assembly / plates / wiring / shopping
// entries, README links, notes): the Files tab shows them before a delete or rename. Only text files are searched.
const TEXT_TYPES = /\.(js|mjs|cjs|py|json|md|txt|scad|csv|config|xml|ya?ml|ini|toml)$/i;
function fileRefs(dir, rel) {
  const name = rel.split('/').pop(), stem = name.replace(/\.[^.]+$/, ''), isModel = /\.stl$/i.test(rel) && !rel.includes('/');
  const out = [];
  for (const f of filesOf(dir)) {
    if (f.path === rel || !TEXT_TYPES.test(f.path) || f.size > 2e6) continue;
    if (isModel && f.path === 'project.json') continue;   // order / named pieces: delete and rename take care of those
    const lines = readFileSync(join(dir, f.path), 'utf8').split('\n'), hits = [];
    lines.forEach((l, i) => {
      if (!l.includes(name) && !l.includes(encodeURIComponent(name))) return;
      if (isModel && f.path === 'README.md' && l.includes(`(previews/${stem}.png)`) && !l.replace(`(previews/${stem}.png)`, '').includes(name)) return;
      hits.push({ line: i + 1, text: l.trim().slice(0, 160) });
    });
    if (hits.length) out.push({ path: f.path, made: isModel && f.path === stem + '.js', hits: hits.slice(0, 5), more: Math.max(0, hits.length - 5) });
  }
  return out;
}
// Rename a file inside the project. A model takes its preview, README picture link, project.json order / named pieces,
// revision history and the entries in plates.json / assembly*.json with it; other references (scripts, notes) are
// listed in the answer, not edited.
function renameFile(dir, rel, to) {
  const abs = join(dir, rel), dest = join(dir, to);
  mkdirSync(dirname(dest), { recursive: true }); renameSync(abs, dest);
  const moved = [[rel, to]], updated = [];
  const isModel = p => /\.stl$/i.test(p) && !p.includes('/');
  if (isModel(rel) && isModel(to)) {
    const a = rel.replace(/\.stl$/i, ''), b = to.replace(/\.stl$/i, '');
    if (existsSync(join(dir, 'previews', a + '.png')) && !existsSync(join(dir, 'previews', b + '.png'))) { renameSync(join(dir, 'previews', a + '.png'), join(dir, 'previews', b + '.png')); moved.push([`previews/${a}.png`, `previews/${b}.png`]); }
    if (existsSync(join(dir, '_revisions', rel)) && !existsSync(join(dir, '_revisions', to))) renameSync(join(dir, '_revisions', rel), join(dir, '_revisions', to));
    const readme = readmeOf(dir), r2 = readme.split(`(previews/${a}.png)`).join(`(previews/${b}.png)`).split(`![${a}](`).join(`![${b}](`);
    if (r2 !== readme) { writeFileSync(join(dir, 'README.md'), r2); updated.push('README.md'); }
    const st = settingsOf(dir); let ch = false;
    if (Array.isArray(st.order) && st.order.includes(rel)) { st.order = st.order.map(n => n === rel ? to : n); ch = true; }
    if (st.features?.[rel]) { st.features[to] = st.features[rel]; delete st.features[rel]; ch = true; }
    if (ch) { saveSettings(dir, st); updated.push('project.json'); }
    for (const f of readdirSync(dir).filter(f => /^(plates|assembly(-[\w-]+)?)\.json$/i.test(f))) {
      const t = readFileSync(join(dir, f), 'utf8'), t2 = t.split(JSON.stringify(rel)).join(JSON.stringify(to));
      if (t2 !== t) { writeFileSync(join(dir, f), t2); updated.push(f); }
    }
  }
  return { moved, updated };
}

// ---- the component library (library/<id>/, shared by every project; lib/wiring.js) ----
const thumbOf = files => files.find(f => f.kind === 'photo' && /\.(png|jpe?g|webp|gif|svg)$/i.test(f.name)) || files.find(f => /\.(png|jpe?g|webp|gif|svg)$/i.test(f.name));
async function libraryApi(req, res, url, hdr, parts) {
  const id = parts[2], sub = parts[3];
  if (!id && req.method === 'GET') {
    const used = usage();
    const components = libraryIds().map(id => {
      const { component: c, errors, raw } = loadComponent(id); if (!c) return { id, name: id, category: 'other', errors, pins: 0, files: 0, usedIn: used[id] || [] };
      const files = componentFiles(id, c);
      return { id, name: c.name, category: c.category, description: c.description, pins: c.pins.length, files: files.length, thumb: thumbOf(files)?.name || '', usedIn: used[id] || [], errors, pcb: c.pcb ? c.pcb.size : c.pcb === false ? false : null, ...(raw?.body?.holes?.length ? { body: { holes: raw.body.holes } } : {}) };
    });
    return json(res, hdr, { components, mtime: libraryMtime(), categories: CATEGORIES, kinds: FILE_KINDS });
  }
  if (!id && req.method === 'POST') {
    const body = await readBody(req, res, hdr); if (!body) return;
    const { name, category } = JSON.parse(body.toString() || '{}');
    if (!String(name || '').trim()) return res.writeHead(400, hdr).end('name required');
    mkdirSync(libraryDir, { recursive: true });
    const nid = createComponent(String(name).slice(0, 120), CATEGORIES.includes(category) ? category : 'other');
    console.log(`library: created ${nid}`);
    return json(res, hdr, { id: nid }, 201);
  }
  if (!componentDir(id)) return json(res, hdr, { error: 'no such component' }, 404);
  const one = () => { const c = loadComponent(id); return { ...c, files: c.component ? componentFiles(id, c.component) : [], usedIn: usage()[id] || [] }; };
  if (!sub && req.method === 'GET') return json(res, hdr, one());
  if (!sub && req.method === 'PUT') {
    const body = await readBody(req, res, hdr); if (!body) return;
    let raw; try { raw = JSON.parse(body.toString()); } catch { raw = null; }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return res.writeHead(400, hdr).end('expected the component as an object');
    saveComponent(id, raw);
    return json(res, hdr, one());
  }
  if (sub === 'files') {
    const name = (url.searchParams.get('name') || '').replace(/[\\/:*?"<>|]/g, '_').replace(/^[_.]+/, '').trim();
    if (req.method === 'DELETE') {
      if (!trashComponentFile(id, name)) return res.writeHead(404, hdr).end('no such file');
      const c = loadComponent(id); if (c.raw?.files?.[name]) { delete c.raw.files[name]; saveComponent(id, c.raw); }
      console.log(`library: ${id}/${name} moved to its _trash`);
      return json(res, hdr, one());
    }
    if (req.method === 'POST') {
      if (!name || name === 'component.json' || !fileTypeOk(name)) return res.writeHead(400, hdr).end('that kind of file is not accepted (programs and web pages are not)');
      const body = await readBody(req, res, hdr); if (!body) return;
      if (!body.length) return res.writeHead(400, hdr).end('empty file');
      writeFileSync(join(componentDir(id), name), body);
      const c = loadComponent(id), kind = url.searchParams.get('kind'), caption = url.searchParams.get('caption');
      if (c.raw && (FILE_KINDS.includes(kind) || caption)) {
        c.raw.files = { ...(c.raw.files || {}), [name]: { ...(c.raw.files?.[name] || {}), ...(FILE_KINDS.includes(kind) ? { kind } : {}), ...(caption ? { caption: caption.slice(0, 300) } : {}) } };
        if (kind === 'model' && /\.stl$/i.test(name) && !c.raw.model) c.raw.model = name;
        saveComponent(id, c.raw);
      }
      console.log(`library: wrote ${id}/${name} (${(body.length / 1024).toFixed(0)} kB)`);
      return json(res, hdr, one());
    }
  }
  return json(res, hdr, { error: 'not found' }, 404);
}

// MicroPython images the Software tab can flash, fetched from micropython.org once (the browser cannot: no CORS there).
const MICROPYTHON = { 'esp32s3.bin': 'https://micropython.org/resources/firmware/ESP32_GENERIC_S3-20260824-v1.29.0.bin' };
async function micropython(res, hdr, name) {
  const url = MICROPYTHON[name]; if (!url) return json(res, hdr, { error: 'unknown board', boards: Object.keys(MICROPYTHON) }, 404);
  const cache = join(root, 'node_modules', '.cache', 'micropython', basename(url));
  if (!existsSync(cache)) {
    const r = await fetch(url); if (!r.ok) return res.writeHead(502, hdr).end(`micropython.org answered ${r.status}`);
    mkdirSync(dirname(cache), { recursive: true }); writeFileSync(cache, Buffer.from(await r.arrayBuffer()));
  }
  res.writeHead(200, { ...hdr, 'Content-Type': 'application/octet-stream', 'X-Firmware': basename(url) }).end(readFileSync(cache));
}

async function api(req, res, url, hdr, who) {
  const parts = url.pathname.split('/').filter(Boolean);   // ['api','projects',slug?,action?]
  if (parts[1] === 'library') return libraryApi(req, res, url, hdr, parts);
  if (parts[1] === 'micropython' && req.method === 'GET') return micropython(res, hdr, parts[2]);
  // Filament color picker (lib/filament-db.js): the Open Filament Database (1 MB, cached by the browser) and the user's library
  if (parts[1] === 'filament-db' && parts[2] === 'status' && req.method === 'GET') return json(res, hdr, await dbStatus(url.searchParams.get('force') === '1'));
  if (parts[1] === 'filament-db' && parts[2] === 'update' && req.method === 'POST') {
    try { const r = await updateLocal(); console.log(`filament database updated to ${r.version}`); return json(res, hdr, { ...r, status: await dbStatus() }); }
    catch (e) { return json(res, hdr, { error: 'update failed: ' + e.message }, 502); }
  }
  if (parts[1] === 'filament-db' && !parts[2] && req.method === 'GET') {
    const f = dbFile();
    if (!existsSync(f)) return json(res, hdr, { error: 'no filament database: node lib/filament-db.js update' }, 404);
    res.writeHead(200, { ...hdr, 'Content-Type': 'application/json', 'Cache-Control': 'max-age=3600' }); return res.end(readFileSync(f));
  }
  // favourite filament makers (the picker's ☆), shared by every project: library/filament-favorites.json { brands: [slug] }
  if (parts[1] === 'filament-favorites') {
    const f = join(libraryDir, 'filament-favorites.json');
    if (req.method === 'GET') { let d = { brands: [] }; try { d = JSON.parse(readFileSync(f, 'utf8')); } catch {} return json(res, hdr, d); }
    if (req.method === 'PUT') {
      const body = await readBody(req, res, hdr); if (!body) return;
      try { const b = JSON.parse(body.toString()); const brands = [...new Set((b.brands || []).filter(x => typeof x === 'string' && /^[a-z0-9][a-z0-9_-]{0,80}$/i.test(x)))].slice(0, 200); mkdirSync(libraryDir, { recursive: true }); writeFileSync(f, JSON.stringify({ brands }, null, 2) + '\n'); return json(res, hdr, { brands }); }
      catch (e) { return json(res, hdr, { error: e.message }, 400); }
    }
  }
  if (parts[1] === 'filament-library' && (req.method === 'POST' || req.method === 'DELETE')) {
    try {
      if (req.method === 'DELETE') { removeFromLibrary(url.searchParams.get('id') || ''); return json(res, hdr, catalogue()); }
      const body = await readBody(req, res, hdr); if (!body) return;
      const { path } = JSON.parse(body.toString() || '{}');
      const entry = addToLibrary(String(path || ''), new Set(Object.keys(systemFilaments())));
      console.log(`filament library: added ${entry.id}`);
      return json(res, hdr, { added: entry.id, ...catalogue() });
    } catch (e) { return json(res, hdr, { error: e.message }, 400); }
  }
  if (parts[1] === 'print-settings' && req.method === 'GET') { try { return json(res, hdr, catalogue()); } catch (e) { return json(res, hdr, { error: e.message }, 500); } }
  // Inventory (lib/inventory.js, library/inventory.json): spools and nozzles on hand, which nozzle is installed
  if (parts[1] === 'inventory') {
    try {
      const { filamentLibrary } = await import('../lib/print-settings.js');
      const view = () => { const i = loadInventory(); return { stock: i.filaments, nozzles: i.nozzles, installed: i.installed, check: nozzleCheck({}), key: nozzleKey(), library: Object.values(filamentLibrary()).map(f => ({ id: f.id, name: f.name, type: f.type, colour: f.colour, mine: !!f.mine, calibrated: f.calibrated || null })) }; };
      if (req.method === 'GET') return json(res, hdr, view());
      const body = await readBody(req, res, hdr); if (!body) return;
      const b = JSON.parse(body.toString() || '{}');
      if (req.method === 'PUT') { saveInventory(b); return json(res, hdr, view()); }
      if (req.method === 'POST' && parts[2] === 'swap') { swapNozzle(b.side === 'right' ? 'right' : 'left', String(b.id || '')); return json(res, hdr, view()); }
    } catch (e) { return json(res, hdr, { error: e.message }, 400); }
  }
  // Calibration plate (lib/calibration.js): filaments with their state, make a plate, save the read-back
  if (parts[1] === 'calibration') {
    try {
      const { filamentLibrary } = await import('../lib/print-settings.js');
      const lib = filamentLibrary(), recent = allEntries().filter(p => Date.now() - Date.parse(p.at) < 60 * 864e5);
      const list = () => Object.values(lib).map(f => ({ id: f.id, name: f.name, type: f.type, colour: f.colour, mine: !!f.mine,
        project: existsSync(join(projectsDir, 'calibration-' + f.id, 'calibration.json')) ? 'calibration-' + f.id : null,
        ...calStatus(f, { failures: recent.filter(p => p.settings?.filament === f.id && p.result !== 'ok').length }),
        history: (loadCal()[calKey(f)] || []).slice(0, 10) }));
      if (req.method === 'GET' && !parts[2]) return json(res, hdr, { filaments: list(), tests: CAL_TESTS, moist: MOIST.source });
      if (req.method === 'GET' && parts[2] === 'plate') { const d = join(projectsDir, 'calibration-' + url.searchParams.get('filament'), 'calibration.json'); return json(res, hdr, existsSync(d) ? JSON.parse(readFileSync(d, 'utf8')) : { error: 'no calibration plate made for this filament yet' }); }
      const body = await readBody(req, res, hdr); if (!body) return;
      const b = JSON.parse(body.toString() || '{}');
      if (req.method === 'POST' && parts[2] === 'make') { const r = await makeCalibration(String(b.filament || '')); return json(res, hdr, { slug: r.slug, moist: r.moist, filaments: list() }); }
      if (req.method === 'POST' && parts[2] === 'save') { const e = saveCalibration(String(b.filament || ''), b.values || {}, { roll: b.roll, lib }); return json(res, hdr, { entry: e, filaments: list() }); }
    } catch (e) { return json(res, hdr, { error: e.message }, 400); }
  }
  // Fit clearances (lib/hardware.js, library/fit.json): GET the table; POST { delta } shifts every clearance (the
  // print log's "too tight / too loose" lesson) or { set: { press, snug, slide, loose } }
  if (parts[1] === 'fit') {
    const f = join(libraryDir, 'fit.json');
    if (req.method === 'POST') {
      const body = await readBody(req, res, hdr); if (!body) return;
      const b = JSON.parse(body.toString() || '{}'); let d = {}; try { d = JSON.parse(readFileSync(f, 'utf8')); } catch {}
      const use = d.use || 'default', cur = { ...DEFAULT_FIT, ...(d.profiles?.default || {}), ...(d.profiles?.[use] || {}) };
      const next = b.set ? Object.fromEntries(Object.keys(DEFAULT_FIT).map(k => [k, Number.isFinite(+b.set[k]) ? +b.set[k] : cur[k]]))
        : Object.fromEntries(Object.entries(cur).map(([k, v]) => [k, Math.max(0, +(v + (+b.delta || 0)).toFixed(3))]));
      d.profiles = { ...(d.profiles || {}), [use]: next }; d.use = use; mkdirSync(libraryDir, { recursive: true }); writeFileSync(f, JSON.stringify(d, null, 2) + '\n');
      return json(res, hdr, { fit: next });
    }
    return json(res, hdr, { fit: fitTable(), defaults: DEFAULT_FIT });
  }
  // The user's checklist (things to confirm work) and to-do list (lib/feedback.js; projects/_app/*.json)
  if (parts[1] === 'feedback') {
    try {
      const kind = parts[2], id = parts[3] ? decodeURIComponent(parts[3]) : '';
      if (!kind && req.method === 'GET') return json(res, hdr, fb.both());
      let body = {};
      if (req.method === 'POST' || req.method === 'PUT') { const b = await readBody(req, res, hdr); if (!b) return; body = JSON.parse(b.toString() || '{}'); }
      if (kind === 'checklist') {
        if (req.method === 'POST' && !id) return json(res, hdr, { item: fb.addCheck(body), ...fb.both() });
        if (req.method === 'PUT' && id) return json(res, hdr, { item: fb.setCheck(id, body), ...fb.both() });
        if (req.method === 'DELETE' && id) { fb.removeCheck(id); return json(res, hdr, fb.both()); }
      }
      if (kind === 'todo') {
        if (req.method === 'POST' && !id) return json(res, hdr, { item: fb.addTodo(body), ...fb.both() });
        if (req.method === 'PUT' && id) return json(res, hdr, { item: fb.setTodo(id, body), ...fb.both() });
        if (req.method === 'DELETE' && id) { fb.removeTodo(id); return json(res, hdr, fb.both()); }
      }
      return json(res, hdr, { error: 'not found' }, 404);
    } catch (e) { return json(res, hdr, { error: e.message }, 400); }
  }
  if (parts[1] === 'build' && req.method === 'GET') return json(res, hdr, { ...currentBuild(), changelog: changelog() });
  if (parts[1] !== 'projects') return json(res, hdr, { error: 'not found' }, 404);
  if (parts.length === 2) {
    if (req.method === 'GET') return json(res, hdr, listProjects(who));
    if (req.method === 'POST') {
      const body = await readBody(req, res, hdr); if (!body) return;
      const { name } = JSON.parse(body.toString() || '{}');
      const slug = slugify(name || '');
      if (!slug) return res.writeHead(400, hdr).end('name required');
      const dir = join(projectsDir, slug), full = overLimit(who, 0, true); if (full) return res.writeHead(413, hdr).end(full);
      if (existsSync(dir)) return res.writeHead(409, hdr).end('a project with that name already exists');
      mkdirSync(join(dir, 'previews'), { recursive: true });
      writeFileSync(join(dir, 'README.md'), `# ${name.trim()}\n\n`);
      stampCreated(dir); if (!isAdmin(who)) setOwner(slug, who.user);
      console.log(`created project ${slug}`);
      return json(res, hdr, { slug, title: name.trim() }, 201);
    }
  }
  const dir = projectDir(parts[2]);
  if (!dir) return json(res, hdr, { error: 'no such project' }, 404);
  const slug = parts[2], action = parts[3];
  if (!action && req.method === 'GET') {
    const readme = readmeOf(dir);
    const br = branchOf(dir);
    return json(res, hdr, { slug, owner: ownerInfo(who, slug), branch: br ? { from: br.from, title: br.title, at: br.at } : null, title: titleOf(readme, slug), readme, models: modelsOf(dir), features: settingsOf(dir).features || {}, dims: settingsOf(dir).dims || {}, asmDims: settingsOf(dir).asmDims || [], frame: frameMtime(dir), plates: platesMtime(dir), assembly: assemblyMtime(dir), assemblies: assemblyList(dir), shopping: shoppingMtime(dir), wiring: wiringMtime(dir), boards: boardsMtime(dir), library: libraryMtime(), firmware: firmwareMtime(dir), bridge: bridgeSummary() });
  }
  // Copy a project into one of your own, and later take what changed in the original (lib/branch.js)
  if (action === 'copy' && req.method === 'POST') {
    const b = JSON.parse((await readBody(req, res, hdr))?.toString() || '{}'), name = String(b.name || '').trim().slice(0, 80), to = slugify(name);
    if (!to) return json(res, hdr, { error: 'the copy needs a name' }, 400);
    const full = overLimit(who, copySize(dir), true); if (full) return json(res, hdr, { error: full }, 413);
    if (existsSync(join(projectsDir, to))) return json(res, hdr, { error: 'a project with that name already exists' }, 409);
    const r = copyProject(projectsDir, slug, to, { title: name, owner: ownerInfo(who, slug).name });
    if (!isAdmin(who)) setOwner(to, who.user);
    stampCreated(join(projectsDir, to)); return json(res, hdr, r, 201);
  }
  if (action === 'updates') {
    if (req.method === 'POST') { const b = JSON.parse((await readBody(req, res, hdr))?.toString() || '{}'); try { takeUpdates(projectsDir, dir, (b.paths || []).map(String), { keep: !!b.keep }); } catch (e) { return json(res, hdr, { error: e.message }, 400); } }
    return json(res, hdr, updates(projectsDir, dir) || { files: [] });
  }
  // Named pieces of a model (holes, cutouts...) picked in the viewer's Pieces mode: project.json "features": { "<model>.stl": [{ name, kind, center, size }] }
  if (action === 'features' && req.method === 'PUT') {
    const name = safeName(url.searchParams.get('name'), '.stl');
    const body = await readBody(req, res, hdr); if (!body) return;
    const list = JSON.parse(body.toString() || '[]');
    const ok = Array.isArray(list) && list.every(f => f && typeof f.name === 'string' && Array.isArray(f.center) && f.center.length === 3 && f.center.every(Number.isFinite));
    if (!ok) return res.writeHead(400, hdr).end('array of {name, kind, center:[x,y,z], size:[w,h,d]} expected');
    const s = settingsOf(dir), features = { ...(s.features || {}) };
    // show: a face people see once the part is in use (Phase 1c), with the way it faces (normal) in the STL's frame
    const nrm = f => Array.isArray(f.normal) && f.normal.length === 3 && f.normal.every(Number.isFinite) ? { normal: f.normal.map(v => +(+v).toFixed(3)) } : {};
    if (list.length) features[name] = list.map(f => ({ name: f.name.slice(0, 80), kind: String(f.kind || '').slice(0, 120), center: f.center.map(v => +v.toFixed(2)), size: Array.isArray(f.size) ? f.size.slice(0, 3).map(v => +(+v).toFixed(2)) : [], ...(f.show ? { show: true, ...nrm(f) } : {}), ...(f.load ? { load: true } : {}) }));
    else delete features[name];
    saveSettings(dir, { ...s, features });
    return json(res, hdr, { ok: true, features });
  }
  // Pinned dimensions (Phase 1h, lib/measure-core.js): project.json "dims": { "<model>.stl": [{ id, name, a, b, type, value, vec, target }] }
  // pinned measurements across parts in the Assembly view: project.json asmDims [{ id, name, file, a: { id, name, f }, b, value,
  // unit }] (features in each part's own frame, so they follow the joints); PUT replaces the list
  if (action === 'asmdims' && req.method === 'PUT') {
    const body = await readBody(req, res, hdr); if (!body) return;
    let list; try { list = JSON.parse(body.toString() || '[]'); } catch { list = null; }
    if (!Array.isArray(list) || !list.every(d => d && d.a?.id && d.b?.id && d.a.f && d.b.f)) return res.writeHead(400, hdr).end('array of { name, a: { id, f }, b: { id, f } } expected');
    const s = settingsOf(dir), clean = list.slice(0, 50).map(d => ({ id: String(d.id || Math.random().toString(36).slice(2, 10)), name: String(d.name || '').slice(0, 80), file: String(d.file || 'assembly.json').slice(0, 80),
      a: { id: String(d.a.id), name: String(d.a.name || '').slice(0, 80), f: d.a.f }, b: { id: String(d.b.id), name: String(d.b.name || '').slice(0, 80), f: d.b.f }, value: +d.value || 0, unit: d.unit === '°' ? '°' : 'mm', label: String(d.label || '').slice(0, 80) }));
    saveSettings(dir, { ...s, asmDims: clean });
    return json(res, hdr, { ok: true, asmDims: clean });
  }
  if (action === 'dims' && req.method === 'PUT') {
    const name = safeName(url.searchParams.get('name'), '.stl');
    const body = await readBody(req, res, hdr); if (!body) return;
    const list = JSON.parse(body.toString() || '[]');
    if (!Array.isArray(list) || !list.every(d => d && d.a && d.b && Array.isArray(d.a.p) && Array.isArray(d.b.p))) return res.writeHead(400, hdr).end('array of { name, a, b, value } expected');
    const s = settingsOf(dir), dims = { ...(s.dims || {}) };
    if (list.length) dims[name] = list.map(d => ({ id: String(d.id || Math.random().toString(36).slice(2, 10)), name: String(d.name || '').slice(0, 80), type: String(d.type || ''), label: String(d.label || '').slice(0, 80), value: +d.value || 0, vec: Array.isArray(d.vec) ? d.vec.map(Number) : undefined, ...(Number.isFinite(+d.target) && d.target !== null && d.target !== '' ? { target: +d.target } : {}), a: d.a, b: d.b }));
    else delete dims[name];
    saveSettings(dir, { ...s, dims });
    return json(res, hdr, { ok: true, dims });
  }
  // Printability report (lib/printability.js): overhangs, support, better orientation, splits, filament changes;
  // ?slice=1 also slices the plates with Bambu Studio's command line when it is installed here
  if (action === 'printability' && req.method === 'GET') {
    try {
      const models = url.searchParams.getAll('model').filter(Boolean);
      const r = await printabilityReport(dir, { models, doSlice: url.searchParams.get('slice') === '1' });
      return json(res, hdr, { ...r, canSlice: !!BAMBU });
    } catch (e) { return json(res, hdr, { error: e.message }, 500); }
  }
  // Print log (lib/printlog.js): prints.json. A new entry gets the plate's resolved settings and the models'
  // current revision ids filled in here, so it records exactly what was printed.
  if (action === 'prints') {
    const id = url.searchParams.get('id');
    try {
      if (req.method === 'GET') return json(res, hdr, { ...logView(dir), results: RESULTS, reasons: REASONS });
      if (req.method === 'DELETE' && id) { removeEntry(dir, id); return json(res, hdr, { ...logView(dir) }); }
      // ?fix=<fix id>: one of the fixes offered for that print (lib/fixes.js), written into plates.json
      if (req.method === 'POST' && id && url.searchParams.get('fix')) { const f = applyFix(dir, loadLog(dir).prints.find(p => p.id === id), url.searchParams.get('fix')); return json(res, hdr, { ...logView(dir), applied: f.does }); }
      const body = await readBody(req, res, hdr); if (!body) return;
      const e = JSON.parse(body.toString() || '{}');
      // ?addNote=1: append { text } to the entry's notes (several separate notes about one print)
      if (req.method === 'POST' && id && url.searchParams.get('addNote')) { const cur = loadLog(dir).prints.find(p => p.id === id); if (!cur) return json(res, hdr, { error: 'no such print' }, 404); const note = { at: new Date().toISOString(), text: String(e.text || '') }, m = typeof e.model === 'string' && e.model ? e.model : null;
        const item = updateEntry(dir, id, m ? { items: { ...(cur.items || {}), [m]: { ...(cur.items?.[m] || {}), notes: [...(cur.items?.[m]?.notes || []), note] } } } : { notes: [...(cur.notes || []), note] }); /* { model }: a note about one part */ return json(res, hdr, { ...logView(dir), item }); }
      if (req.method === 'PUT' && id) { const item = updateEntry(dir, id, e); return json(res, hdr, { ...logView(dir), item }); }
      if (req.method === 'POST') { const item = newPrintEntry(dir, e); return json(res, hdr, { ...logView(dir), item }); }
    } catch (err) { return json(res, hdr, { error: err.message }, 400); }
  }
  // Build stamps (lib/build.js) and the review of checks added since the project was last reviewed (lib/checks.js)
  if (action === 'opened' && req.method === 'POST') return json(res, hdr, { stamps: stampOpened(dir), pending: pendingChecks(dir).map(c => c.id) });
  if (action === 'review' && req.method === 'GET') {
    const all = url.searchParams.get('all') === '1';
    return json(res, hdr, { build: currentBuild(), stamps: stampsOf(dir), results: runChecks(dir, slug, { all }) });
  }
  if (action === 'review' && parts[4] === 'done' && req.method === 'POST') {
    const body = await readBody(req, res, hdr); if (!body) return;
    let checks = []; try { checks = JSON.parse(body.toString() || '{}').checks || []; } catch {}
    console.log(`reviewed ${slug} with ${currentBuild().label}`);
    return json(res, hdr, { stamps: stampEvaluated(dir, checks.slice(0, 50).map(String)), pending: pendingChecks(dir).map(c => c.id) });
  }
  if (action === 'files') {
    if (!parts[4] && req.method === 'GET') return json(res, hdr, { files: filesOf(dir) });
    if (!parts[4] && req.method === 'DELETE') {
      const rel = url.searchParams.get('path'), abs = projectFile(dir, rel);
      if (!abs || !existsSync(abs) || !statSync(abs).isFile()) return res.writeHead(404, hdr).end('no such file');
      if (rel === 'README.md') return res.writeHead(400, hdr).end('README.md is the project itself: edit it instead of deleting it');
      const r = trashFile(dir, relative(dir, abs).split(sep).join('/'));
      console.log(`deleted ${r.removed.join(', ')} from ${slug} (trash ${r.trash})`);
      return json(res, hdr, r);
    }
    if (!parts[4] && req.method === 'POST') {   // write one file anywhere in the project (pictures and notes out of a dropped zip, say)
      const rel = (url.searchParams.get('path') || '').split(/[\\/]/).map(p => p.replace(/[:*?"<>|]/g, '_').trim()).join('/'), abs = projectFile(dir, rel);
      if (!abs || !fileTypeOk(rel, true) || /^README\.md$/i.test(rel)) return res.writeHead(400, hdr).end('path must be a file with an extension inside the project (not README.md, a top-level .json/.js, a program or a web page; nothing starting with _)');
      const body = await readBody(req, res, hdr); if (!body) return;
      if (!body.length) return res.writeHead(400, hdr).end('empty file');
      mkdirSync(dirname(abs), { recursive: true });
      if (/\.stl$/i.test(rel) && !rel.includes('/')) noteNextChange(slug, rel, (url.searchParams.get('note') || 'imported').slice(0, 160));
      writeFileSync(abs, body);
      console.log(`wrote ${rel} into ${slug} (${(body.length / 1024).toFixed(0)} kB)`);
      return json(res, hdr, { path: rel, bytes: body.length });
    }
    if (parts[4] === 'refs' && req.method === 'GET') {
      const rel = url.searchParams.get('path') || '', abs = projectFile(dir, rel);
      if (!abs || !existsSync(abs)) return res.writeHead(404, hdr).end('no such file');
      return json(res, hdr, { path: rel, refs: fileRefs(dir, rel) });
    }
    if (parts[4] === 'rename' && req.method === 'POST') {
      const rel = url.searchParams.get('path') || '', abs = projectFile(dir, rel);
      const to = (url.searchParams.get('to') || '').split(/[\\/]/).map(p => p.replace(/[:*?"<>|]/g, '_').trim()).join('/'), dest = projectFile(dir, to);
      if (!abs || !existsSync(abs) || !statSync(abs).isFile()) return res.writeHead(404, hdr).end('no such file');
      if (rel === 'README.md') return res.writeHead(400, hdr).end('README.md keeps its name');
      if (!dest || !fileTypeOk(to) || /^README\.md$/i.test(to)) return res.writeHead(400, hdr).end('not a usable name (needs an extension; no program or web page; nothing starting with _ or .)');
      if (to === rel) return json(res, hdr, { moved: [], updated: [], refs: [] });
      if (existsSync(dest) && dest.toLowerCase() !== abs.toLowerCase()) return res.writeHead(409, hdr).end(`${to} already exists`);
      const r = renameFile(dir, rel, to);
      console.log(`renamed ${rel} -> ${to} in ${slug}`);
      return json(res, hdr, { ...r, refs: fileRefs(dir, rel).filter(x => !r.updated.includes(x.path)) });
    }
    if (parts[4] === 'restore' && req.method === 'POST') {
      const r = untrash(dir, url.searchParams.get('id'));
      if (!r) return res.writeHead(404, hdr).end('nothing to undo');
      console.log(`restored ${r.restored.join(', ')} in ${slug}`);
      return json(res, hdr, r);
    }
  }
  // How the parts fit together (assembly.json, written by a shape script or by Claude; format in lib/assembly-core.js).
  // The page normalises it again itself; the errors here are the ones that need the file system (not JSON, STL missing).
  if (action === 'assembly' && req.method === 'GET') {
    const want = url.searchParams.get('file'), file = assemblyFiles(dir).includes(want) ? want : 'assembly.json';   // a variant: assembly-<variant>.json
    const a = loadAssembly(dir, file);
    // Phase 1j: part weights and centres, joint loads against their actuators, build order, stack-up (lib/loads.js)
    let loads = null; try { loads = a.raw ? assemblyLoads(dir, file) : null; } catch (e) { loads = { error: e.message }; }
    return json(res, hdr, { assembly: a.raw, errors: a.errors, mtime: assemblyMtime(dir, file), loads });
  }
  // Send a plate straight to the printer (Phase 3, lib/printsend.js): GET …/send?plate=n slices it (Bambu Studio's CLI,
  // the PC only) and answers the estimates plus a suggested AMS mapping; POST …/send { plate, useAms, amsMapping,
  // timelapse, bedLeveling } uploads and starts it.
  // G-code layer preview (lib/gcode.js): the plate sliced (cached by prepare) and read into layers of paths
  // MakerWorld publishing (lib/publish.js): GET status + release log; POST …/publish/release {version, changes, force},
  // …/publish/published {version, url}, …/publish/url {url}, …/publish/check (reads the public page once, on a click)
  if (action === 'publish') {
    const P = await import('../lib/publish.js'), sub = parts[4] || '';
    try {
      if (req.method === 'GET') return json(res, hdr, P.status(dir));
      if (req.method === 'POST') {
        const b = await readBody(req, res, hdr); if (b === undefined) return; const o = b && b.length ? JSON.parse(b.toString()) : {};
        if (sub === 'release') { const r = P.release(dir, { version: o.version || undefined, changes: String(o.changes || '').slice(0, 2000), force: !!o.force }); return json(res, hdr, { release: r, status: P.status(dir) }); }
        if (sub === 'published') return json(res, hdr, P.markPublished(dir, String(o.version), o.url ? String(o.url) : ''));
        if (sub === 'url') return json(res, hdr, P.setUrl(dir, String(o.url || '')));
        if (sub === 'check') return json(res, hdr, await P.checkPublic(dir));
      }
    } catch (e) { return json(res, hdr, { error: e.message }, 400); }
  }
  // Stress simulation (lib/fea.js, CalculiX): GET ?model= = the last result (stale when the STL is newer), POST runs one
  if (action === 'fea') {
    const name = String(url.searchParams.get('model') || '');
    if (!/^[^/\\]+\.stl$/i.test(name) || !existsSync(join(dir, name))) return json(res, hdr, { error: 'model must be a model of the project' }, 400);
    const out = join(dir, '_fea', name.replace(/\.stl$/i, '.json'));
    if (req.method === 'GET') {
      if (!existsSync(out)) return json(res, { ...hdr, 'Cache-Control': 'no-store' }, { none: true });
      const r = JSON.parse(readFileSync(out, 'utf8')); r.stale = statSync(join(dir, name)).mtimeMs > Date.parse(r.at); return json(res, { ...hdr, 'Cache-Control': 'no-store' }, r);
    }
    if (req.method === 'POST') {
      const b = await readBody(req, res, hdr); if (b === undefined) return;
      try {
        const o = JSON.parse(b || '{}'), { simulate } = await import('../lib/fea.js');
        const r = await simulate(dir, name, { fixed: o.fixed, load: o.load, force: +o.force || undefined, direction: Array.isArray(o.direction) ? o.direction.map(Number) : undefined, material: o.material, solid: !!o.solid, infill: o.infill == null ? undefined : Math.max(0, Math.min(100, +o.infill)), walls: o.walls == null ? undefined : Math.max(1, Math.min(10, +o.walls | 0)), pattern: typeof o.pattern === 'string' ? o.pattern.slice(0, 20) : undefined });
        return json(res, hdr, { ...JSON.parse(readFileSync(out, 'utf8')), stale: false });
      } catch (e) { return json(res, hdr, { error: e.message }, 400); }
    }
  }
  // Repair a model (lib/repair.js): weld, drop broken triangles, turn faces, close holes; ?check=1 only reports
  if (action === 'repair' && req.method === 'POST') {
    try {
      const name = String(url.searchParams.get('name') || ''), check = url.searchParams.get('check') === '1';
      if (!/^[^/\\]+\.stl$/i.test(name)) throw new Error('name must be a model of the project');
      const { repairFile } = await import('../lib/repair.js');
      if (!check) noteNextChange(slug, name, 'repaired (holes closed, faces turned)');
      return json(res, hdr, repairFile(join(dir, name), { check }));
    } catch (e) { return json(res, hdr, { error: e.message }, 400); }
  }
  // place a library component on a model (lib/mounts.js attach): POST { model, component, at, rot, type, height, apply }
  // preview (no apply): the board ghost, the mount's added parts and its cuts as triangle lists (STL frame) plus the report;
  // apply: writes the model with the mount added and the port openings cut (History keeps the old one)
  if (action === 'mount' && req.method === 'POST') {
    const b = await readBody(req, res, hdr); if (b === undefined) return;
    try {
      const o = JSON.parse(b || '{}'), name = basename(String(o.model || ''));
      if (!/\.stl$/i.test(name) || !existsSync(join(dir, name))) throw new Error('model must be a model of the project');
      const comp = String(o.component || ''); if (!/^[\w.-]+$/.test(comp)) throw new Error('component must be a library id');
      const num3 = v => Array.isArray(v) && v.length === 3 && v.every(x => Number.isFinite(+x)) ? v.map(Number) : [0, 0, 0];
      const at = num3(o.at), rot = num3(o.rot), opts = { at, rot, ...(o.type ? { type: String(o.type) } : {}), ...(Number.isFinite(+o.height) && o.height !== '' && o.height != null ? { height: +o.height } : {}) };
      const M = await import('../lib/mounts.js'), { fromSTL } = await import('../lib/importStl.js');
      const r = M.attach(fromSTL(join(dir, name)), comp, opts);
      const script = existsSync(join(dir, name.replace(/\.stl$/i, '.js')));
      if (o.apply) {
        const { toSTL } = await import('../lib/shape.js');
        noteNextChange(slug, name, `placed ${r.report.component} (${r.report.type} mount)`);
        toSTL(r.shape, join(dir, name));
        return json(res, hdr, { report: r.report, script, written: name });
      }
      const tris = m => { if (!m) return []; const g = m.getMesh(), out = []; for (let t = 0; t < g.numTri; t++) for (let k = 0; k < 3; k++) { const i = g.triVerts[3 * t + k] * g.numProp; out.push(+g.vertProperties[i].toFixed(3), +g.vertProperties[i + 1].toFixed(3), +g.vertProperties[i + 2].toFixed(3)); } return out; };
      const m = M.mount(comp, opts), place = x => x && x.rotate(rot).translate(at);
      return json(res, hdr, { report: r.report, script, ghost: tris(M.ghost(comp, { at, rot, height: r.report.height })), add: tris(place(m.add)), cut: tris(place(m.cut)), types: M.TYPES });
    } catch (e) { return json(res, hdr, { error: e.message }, 400); }
  }
  // STEP export (lib/step-export.js): GET ?name=model.stl downloads the model as a CAD solid (planar B-rep, not kept on disk)
  if (action === 'step-export' && req.method === 'GET') {
    try {
      const name = String(url.searchParams.get('name') || '');
      if (!/^[^/\\]+\.stl$/i.test(name) || !existsSync(join(dir, name))) throw new Error('name must be a model of the project');
      const { meshToStep } = await import('../lib/step-export.js'), { readStlVerts } = await import('../lib/repair.js');
      const base = name.replace(/\.stl$/i, ''), r = meshToStep(readStlVerts(readFileSync(join(dir, name))), { name: base });
      res.writeHead(200, { ...hdr, 'Content-Type': 'model/step', 'Content-Disposition': `attachment; filename="${base.replace(/[^\w .-]/g, '_')}.step"`, 'X-Shapes-Faces': String(r.faces), 'X-Shapes-Solids': String(r.solids) });
      return res.end(r.text);
    } catch (e) { return json(res, hdr, { error: e.message }, 400); }
  }
  // STEP import (lib/step.js): a .step / .stp file already in the project (reference/...) becomes one model per part
  if (action === 'step' && req.method === 'POST') {
    try {
      const rel = String(url.searchParams.get('path') || '');
      if (!/\.(step|stp)$/i.test(rel) || rel.split(/[\\/]/).some(x => x === '..' || x.startsWith('_'))) throw new Error('path must be a .step / .stp file of the project');
      const { importStep } = await import('../lib/step.js');
      return json(res, hdr, { models: await importStep(dir, join(dir, rel)) });
    } catch (e) { return json(res, hdr, { error: e.message }, 400); }
  }
  // Text on a face (lib/emboss.js): raised or sunk letters at a point of a flat face, written into the STL (History
  // keeps the version before) or into a new model with `as`
  if (action === 'emboss' && req.method === 'POST') {
    const b = await readBody(req, res, hdr); if (b === undefined) return;
    try {
      const o = JSON.parse(b || '{}'), { emboss } = await import('../lib/emboss.js');
      const model = String(o.model || ''), as = o.as ? String(o.as).replace(/[^\w.-]/g, '-') : undefined;
      noteNextChange(slug, as || model, `text "${String(o.text || '').slice(0, 40)}" ${o.mode === 'deboss' ? 'sunk into' : 'raised on'} a face`);
      const r = emboss(dir, model, { text: String(o.text || '').slice(0, 200), at: o.at, normal: o.normal, up: o.up, size: +o.size, depth: +o.depth, mode: o.mode, angle: +o.angle || 0, weight: +o.weight || undefined, as });
      return json(res, hdr, r);
    } catch (e) { return json(res, hdr, { error: e.message }, 400); }
  }
  // Cut tool (lib/cut.js): split a model at a plane into two halves laid cut face down, optional dowel holes
  if (action === 'cut' && req.method === 'POST') {
    const b = await readBody(req, res, hdr); if (b === undefined) return;
    try {
      const o = JSON.parse(b || '{}'), { cut } = await import('../lib/cut.js');
      const r = cut(dir, String(o.model || ''), { axis: o.axis, at: +o.at, normal: o.normal, point: o.point, connector: o.connector, dowels: +o.dowels || 0, dowelD: +o.dowelD || 4, dowelLen: +o.dowelLen || 12 });
      // note it in the README so the halves are explained (and the chat knows where they came from)
      try {
        const rp = join(dir, 'README.md'); let md = existsSync(rp) ? readFileSync(rp, 'utf8') : '';
        const line = `- ${r.files.slice(0, 2).map(f => '`' + f.model + '`').join(' / ')}: \`${r.from}\` cut ${r.axis ? `at ${r.axis} = ${r.at} mm` : `along a tilted plane (normal ${r.normal.join(', ')})`}${r.dowels ? `, ${r.dowels} dowel holes Ø${r.holeD} for \`${r.files[2].model}\` (print ${r.dowels}, or Ø${r.dowelD} x ${r.dowelLen} mm pins)` : ''}${r.pegs ? `, ${r.pegs} pegs Ø${r.dowelD} on the first half` : ''}${r.dovetail ? `, a dovetail rail ${r.dovetail.width} x ${r.dovetail.depth} mm (along ${r.dovetail.along}) on the first half` : ''}.`;
        md = /^## Cut parts$/m.test(md) ? md.replace(/^## Cut parts\n/m, m => m + line + '\n') : md.replace(/\s*$/, '') + '\n\n## Cut parts\n' + line + '\n';
        writeFileSync(rp, md);
      } catch {}
      // cut on a plate (the Plates view): the halves take the part's place, the first where it was, the rest (and
      // printed dowels) in free spots
      if (o.onPlate && Number.isInteger(o.onPlate.plate) && Number.isInteger(o.onPlate.index)) {
        try {
          const P = await import('../lib/plates.js'), G = await import('../lib/plates-geom.js'), L = P.loadLayout(dir);
          const it = L?.plates[o.onPlate.plate]?.items[o.onPlate.index];
          if (it && it.model === r.from) {
            const halves = r.files.filter(f => !/-dowel\.stl$/.test(f.model)), extra = r.files.filter(f => /-dowel\.stl$/.test(f.model));
            it.model = halves[0].model;
            const infos = P.modelInfos(dir);
            for (const f of [...halves.slice(1), ...extra.flatMap(f => Array(f.count || 1).fill(f))]) {
              const spot = G.findSpot(L, infos, f.model, { spacing: L.spacing, from: o.onPlate.plate });
              const n = { model: f.model, x: spot ? spot.x : 128, y: spot ? spot.y : 128, rot: spot ? spot.rot : 0 };
              if (spot) L.plates[spot.plate].items.push(n); else L.plates.push({ name: '', items: [n] });
            }
            P.saveLayout(dir, L); r.plated = true;
          }
        } catch (e) { r.plateError = e.message; }
      }
      return json(res, hdr, r);
    } catch (e) { return json(res, hdr, { error: e.message }, 400); }
  }
  if (action === 'gcode' && req.method === 'GET') {
    try {
      const G = await import('../lib/gcode.js'), plate = +url.searchParams.get('plate') || 1, { text, info } = await G.plateGcode(dir, plate);
      return json(res, hdr, { plate, info, ...G.parseGcode(text) });
    } catch (e) { return json(res, hdr, { error: e.message }); }
  }
  if (action === 'send' && (req.method === 'GET' || req.method === 'POST')) {
    const ps = await import('../lib/printsend.js'), pr = await import('./printer.js');
    if (req.method === 'GET') {
      const plate = +url.searchParams.get('plate') || 1, r = await ps.prepare(dir, plate);
      if (r.error) return json(res, hdr, { error: r.error, canSlice: ps.canSlice() });
      const info = r.plates.find(p => p.plate === plate) || r.plates[0], d = pr.configured() ? pr.details((await pr.currentReport(3000))?.report) : null;
      return json(res, hdr, { ...r, path: undefined, plate: info, trays: d?.trays || [], state: d?.state || null, mapping: ps.autoMap(info?.filaments || [], d?.trays || []), configured: pr.configured(), cost: info ? (await import('../lib/cost.js')).planCost(info) : null });
    }
    const body = await readBody(req, res, hdr); if (!body) return;
    let o; try { o = JSON.parse(body.toString()); } catch { return res.writeHead(400, hdr).end('JSON expected'); }
    try { return json(res, hdr, await ps.send(dir, +o.plate || 1, { useAms: o.useAms !== false, amsMapping: Array.isArray(o.amsMapping) ? o.amsMapping.map(Number) : undefined, timelapse: o.timelapse !== false, bedLeveling: o.bedLeveling !== false })); }
    catch (e) { return json(res, hdr, { ok: false, reason: e.message }); }
  }
  // T-slot frame (Phase 1k, lib/tslot-core.js): frame.json plus the report the Frame view shows (joints, connectors,
  // bill of materials, cut list against the inventory's bars, what to buy, deflection, assembly order). PUT ?base=<mtime>
  // answers 409 when the file changed on disk since the page loaded it (an edit by Claude or a script).
  if (action === 'frame' && (req.method === 'GET' || req.method === 'PUT')) {
    if (req.method === 'PUT') {
      const base = +url.searchParams.get('base') || 0, now = frameMtime(dir);
      if (base && now && Math.abs(now - base) > 1) return json(res, hdr, { error: 'frame.json changed on disk', mtime: now }, 409);
      const body = await readBody(req, res, hdr); if (!body) return;
      let raw; try { raw = JSON.parse(body.toString()); } catch { return res.writeHead(400, hdr).end('JSON expected'); }
      if (!raw || !Array.isArray(raw.members)) return res.writeHead(400, hdr).end('{ members: [...] } expected');
      writeFileSync(frameFile(dir), JSON.stringify(raw, null, 2) + '\n');
    }
    const f = loadFrame(dir), kerf = +url.searchParams.get('kerf') || 3, load = +url.searchParams.get('load') || 0;
    return json(res, hdr, { frame: f?.raw || null, errors: f?.errors || [], mtime: frameMtime(dir), report: f ? frameReport(f, { kerf, load }) : null });
  }
  // Cricut designs (lib/cricut.js): GET lists them with the machines and materials; POST …/cricut/labels | face makes one;
  // DELETE ?file= removes one.
  if (action === 'cricut') {
    const C = await import('../lib/cricut.js'), core = await import('../lib/cricut-core.js');
    const sub = parts[4];
    if (req.method === 'GET') return json(res, hdr, { designs: [...C.listDesigns(dir), ...C.looseSvgs(dir)], machines: core.MACHINES, materials: core.MATERIALS, settings: C.cricutSettings() });
    if (req.method === 'DELETE') { try { C.deleteDesign(dir, url.searchParams.get('file') || ''); } catch (e) { return json(res, hdr, { error: e.message }, 400); } return json(res, hdr, { ok: true }); }
    if (req.method === 'POST' && sub === 'picture') {   // the PNG of an image design (&original=1: the picture it came from)
      const body = await readBody(req, res, hdr); if (!body) return;
      try { return json(res, hdr, C.savePicture(dir, url.searchParams.get('file') || '', body, { original: url.searchParams.get('original') === '1' })); } catch (e) { return json(res, hdr, { error: e.message }, 400); }
    }
    if (req.method === 'POST' && ['labels', 'face', 'image'].includes(sub)) {
      const body = await readBody(req, res, hdr); if (!body) return;
      let b; try { b = JSON.parse(body.toString()); } catch { return res.writeHead(400, hdr).end('JSON expected'); }
      try {
        let d; const num = (v, lo, hi, def) => Number.isFinite(+v) && v !== null && v !== '' ? Math.min(hi, Math.max(lo, +v)) : def;
        if (sub === 'image') d = C.imageDesign(b.mask || {}, { width: num(b.width, 10, 600, 50), border: num(b.border, 0, 15, 2), material: b.material, machine: b.machine, name: b.name || 'sticker', mode: b.mode, tolerance: num(b.tolerance, 0, 200, 30) });
        else if (sub === 'labels') {
          const labels = (Array.isArray(b.labels) ? b.labels : []).map(l => ({ text: String(l.text ?? l).slice(0, 200), size: +l.size || undefined })).filter(l => l.text.trim()).slice(0, 200);
          if (!labels.length) return json(res, hdr, { error: 'no labels' }, 400);
          d = C.labelDesign(labels, { size: Math.min(60, Math.max(2, +b.size || 6)), material: b.material, machine: b.machine, name: b.name || 'labels', font: b.font, weed: !!b.weed });
        } else if (b.file) {   // another material or inset for a saved cut-out, from the outline kept with it
          if (!/^[a-z0-9-]{1,64}$/.test(b.file)) return json(res, hdr, { error: 'bad design name' }, 400);
          const old = JSON.parse(readFileSync(join(dir, 'cricut', b.file + '.json'), 'utf8')), s = old.source || {};
          if (!s.loops) return json(res, hdr, { error: 'this design was made before outlines were kept: cut it again from the Pieces box' }, 400);
          d = C.outlineDesign(s, { material: b.material || old.material, machine: b.machine || old.machine, inset: num(b.inset, 0, 5, s.inset), name: old.name, model: s.model, piece: s.piece });
        } else {
          const model = String(b.model || ''); if (!/^[^/\\]+\.stl$/i.test(model) || !existsSync(join(dir, model))) return json(res, hdr, { error: 'no such model' }, 400);
          const pos = C.stlPositions(join(dir, model)), n = pos.length / 9, tris = (b.tris || []).map(Number).filter(t => Number.isInteger(t) && t >= 0 && t < n);
          if (!tris.length) return json(res, hdr, { error: 'pick a face first' }, 400);
          d = C.faceDesign(pos, tris, { material: b.material, machine: b.machine, inset: b.inset === undefined ? 0.5 : Math.min(5, Math.max(0, +b.inset || 0)), name: b.name || `${model.replace(/\.stl$/i, '')}-${b.piece || 'face'}`, model, piece: b.piece || null });
        }
        if (b.file) d.replace = String(b.file);
        return json(res, hdr, { ...C.saveDesign(dir, d), ...(sub === 'image' ? { cut: d.layers[0].groups.flat(), picture: d.picture } : {}) });
      } catch (e) { return json(res, hdr, { error: e.message }, 400); }
    }
  }
  // What has to be bought for the project and where (shopping.json; format in lib/shopping-core.js). The page sends the whole list.
  if (action === 'shopping' && (req.method === 'GET' || req.method === 'PUT')) {
    if (req.method === 'PUT') {
      const body = await readBody(req, res, hdr); if (!body) return;
      let list; try { list = JSON.parse(body.toString()); } catch { list = null; }
      if (!list || !Array.isArray(list.items)) return res.writeHead(400, hdr).end('expected { currency, items: [...] }');
      saveShopping(dir, list);
    }
    const s = loadShopping(dir);
    return json(res, hdr, { shopping: s.raw, errors: s.errors, mtime: shoppingMtime(dir) });
  }
  // The project's firmware (firmware/, lib/firmware.js) with what the emulator needs to run it: the wiring and sim.json.
  if (action === 'firmware') {
    if (parts[4] === 'save' && req.method === 'POST') {
      const body = await readBody(req, res, hdr); if (!body) return;
      let v; try { v = saveVersion(dir, JSON.parse(body.toString() || '{}').note || ''); } catch (e) { return res.writeHead(400, hdr).end(e.message); }
      console.log(`firmware version ${v.n} saved in ${slug}`);
      return json(res, hdr, v);
    }
    // configs (lib/firmware.js): PUT ?name= {json} saves a variant, DELETE ?name= removes it, POST /active {name} picks it
    if (parts[4] === 'config') {
      try {
        if (parts[5] === 'active' && req.method === 'POST') { const b = JSON.parse((await readBody(req, res, hdr))?.toString() || '{}'); setActiveConfig(dir, b.name); return json(res, hdr, { ok: true, active: activeConfigName(dir) }); }
        if (req.method === 'PUT') {
          const body = await readBody(req, res, hdr); if (!body) return;
          let data; try { data = JSON.parse(body.toString()); } catch (e) { return json(res, hdr, { error: 'not valid JSON: ' + e.message }, 400); }
          const name = saveConfig(dir, url.searchParams.get('name'), data);
          if (url.searchParams.get('activate') === '1' || listConfigs(dir).length === 1) setActiveConfig(dir, name);
          return json(res, hdr, { ok: true, name, active: activeConfigName(dir) });
        }
        if (req.method === 'DELETE') { deleteConfig(dir, url.searchParams.get('name')); return json(res, hdr, { ok: true, active: activeConfigName(dir) }); }
      } catch (e) { return json(res, hdr, { error: e.message }, 400); }
    }
    if (!parts[4] && req.method === 'GET') {
      const version = url.searchParams.get('version'), w = loadWiring(dir);
      if (version && !listVersions(dir).some(v => String(v.n) === version)) return json(res, hdr, { error: 'no such version' }, 404);
      const files = firmwareFiles(dir, version); let cfg = null; try { cfg = files['config.json'] ? JSON.parse(files['config.json']) : null; } catch {}
      const names = listConfigs(dir);
      const configs = { names, active: activeConfigName(dir), auto: autoParts(dir), data: Object.fromEntries(names.map(n => [n, readConfig(dir, n)])), handWritten: !!firmwareFiles(dir, version)['config.json'] && existsSync(join(dir, 'firmware', 'config.json')) };
      return json(res, hdr, { files, sim: simConfig(dir), versions: listVersions(dir), wiring: wiringForConfig(w.raw, cfg), components: w.components, mtime: firmwareMtime(dir), configs });
    }
  }
  // How the electronics are wired (wiring.json; format in lib/wiring-core.js, parts from the component library).
  // saved perfboards (lib/boards.js): GET -> { boards, mtime }, PUT ?name= {board}, DELETE ?name=
  if (action === 'boards') {
    try {
      if (req.method === 'PUT') { const body = await readBody(req, res, hdr); if (!body) return; return json(res, hdr, { board: saveBoard(dir, url.searchParams.get('name'), JSON.parse(body.toString() || '{}')), mtime: boardsMtime(dir) }); }
      if (req.method === 'DELETE') { deleteBoard(dir, url.searchParams.get('name')); return json(res, hdr, { ok: true, mtime: boardsMtime(dir) }); }
      if (req.method === 'GET') return json(res, hdr, { boards: listBoards(dir), mtime: boardsMtime(dir) });
    } catch (e) { return json(res, hdr, { error: e.message }, 400); }
  }
  if (action === 'wiring') {
    const answer = () => { const w = loadWiring(dir); return { wiring: w.raw, components: w.components, errors: w.errors, mtime: wiringMtime(dir) }; };
    if (!parts[4] && req.method === 'GET') return json(res, hdr, answer());
    if (!parts[4] && req.method === 'PUT') {
      const body = await readBody(req, res, hdr); if (!body) return;
      let raw; try { raw = JSON.parse(body.toString()); } catch { raw = null; }
      if (!raw || !Array.isArray(raw.parts) || !Array.isArray(raw.wires)) return res.writeHead(400, hdr).end('expected { parts: [...], wires: [...], links: [...] }');
      // the page sends the mtime it loaded: refuse to save over a file changed since (Claude, a script, another tab)
      const base = url.searchParams.get('base');
      if (base !== null && Number(base) !== wiringMtime(dir)) return res.writeHead(409, hdr).end('wiring.json changed on disk');
      saveWiring(dir, raw);
      return json(res, hdr, answer());
    }
    if (parts[4] === 'add' && req.method === 'POST') {
      const body = await readBody(req, res, hdr); if (!body) return;
      const { component: id } = JSON.parse(body.toString() || '{}'), c = loadComponent(id).component;
      if (!c) return res.writeHead(404, hdr).end('no such component in the library');
      const w = loadWiring(dir), raw = w.raw || { parts: [], wires: [], links: [] };
      raw.parts ||= []; raw.wires ||= []; raw.links ||= [];
      const base = id.split('-')[0]; let pid = base, n = 2;
      while (raw.parts.some(p => p?.id === pid)) pid = `${base}${n++}`;
      const d = normalizeWiring(raw, { ...w.components, [id]: c }), placed = diagramParts(d);
      const probe = diagramParts(normalizeWiring({ parts: [{ id: pid, component: id }], wires: [] }, { [id]: c }))[0];
      raw.parts.push({ id: pid, component: id, name: c.name, ...freeSpot(placed, partSize(probe)), rot: 0, flip: false, hidden: false });
      saveWiring(dir, raw);
      // its STL goes along into components/, so assembly.json can place it ("model": "components/<id>.stl")
      if (c.model && existsSync(join(libraryDir, id, c.model)) && !existsSync(join(dir, 'components', id + '.stl'))) {
        mkdirSync(join(dir, 'components'), { recursive: true }); writeFileSync(join(dir, 'components', id + '.stl'), readFileSync(join(libraryDir, id, c.model)));
      }
      console.log(`added ${id} to the wiring of ${slug} as ${pid}`);
      return json(res, hdr, { ...answer(), added: pid });
    }
  }
  // modifier volumes (plates.json modifiers, lib/plates.js): POST { model, name, center, size, preset?, process? } adds or
  // replaces one (arranging the plates first when there is no plates.json), DELETE ?model=&name= removes it
  if (action === 'modifiers' && (req.method === 'POST' || req.method === 'DELETE')) {
    try {
      let l = loadLayout(dir) || arrangeProject(dir, { all: true });
      const mods = { ...(l.modifiers || {}) };
      if (req.method === 'DELETE') { const m = String(url.searchParams.get('model') || ''), n = String(url.searchParams.get('name') || ''); mods[m] = (mods[m] || []).filter(x => x.name !== n); }
      else {
        const b = await readBody(req, res, hdr); if (b === undefined) return;
        const o = JSON.parse(b || '{}'), m = basename(String(o.model || ''));
        if (!/\.stl$/i.test(m) || !existsSync(join(dir, m))) throw new Error('model must be a model of the project');
        const list = mods[m] || [], name = String(o.name || `Modifier ${list.length + 1}`).slice(0, 60);
        // an update (same name) keeps its place in the list and whatever the body leaves out
        const was = list.find(x => x.name === name), next = { ...(was || {}), name, center: o.center ?? was?.center, size: o.size ?? was?.size, shape: o.shape ?? was?.shape, preset: o.preset ?? was?.preset, process: o.process ?? was?.process };
        mods[m] = was ? list.map(x => x === was ? next : x) : [...list, next];
      }
      l = saveLayout(dir, { ...l, modifiers: mods });
      return json(res, hdr, { modifiers: l.modifiers || {} });
    } catch (e) { return json(res, hdr, { error: e.message }, 400); }
  }
  // paint supports / seam / a filament onto faces of a model (lib/paint-core.js): { model, faces, kind, filament }
  if (action === 'paint' && req.method === 'POST') {
    try {
      const b = await readBody(req, res, hdr); if (b === undefined) return;
      const o = JSON.parse(b || '{}'), m = basename(String(o.model || ''));
      if (!/\.stl$/i.test(m) || !existsSync(join(dir, m))) throw new Error('model must be a model of the project');
      if (o.kind !== 'none' && !PAINT[o.kind]) throw new Error('unknown paint');
      const faces = normalisePaint({ [m]: [{ kind: 'seam-on', faces: o.faces }] })[m]?.[0]?.faces; if (!faces) throw new Error('pick a face first');
      const l = loadLayout(dir) || arrangeProject(dir, { all: true });
      const saved = saveLayout(dir, { ...l, paint: { ...(l.paint || {}), [m]: paintFaces(l.paint?.[m], faces, o.kind, o.kind === 'colour' ? String(o.filament || '') : undefined) } });
      return json(res, hdr, { paint: saved.paint || {} });
    } catch (e) { return json(res, hdr, { error: e.message }, 400); }
  }
  if (action === 'plates') {
    const sub = parts[4];
    if (!sub && req.method === 'GET') return json(res, hdr, platesOf(dir));
    try {
      if (!sub && req.method === 'PUT') {
        const body = await readBody(req, res, hdr); if (!body) return;
        saveLayout(dir, JSON.parse(body.toString() || '{}'));
      } else if (sub === 'arrange' && req.method === 'POST') {
        const body = await readBody(req, res, hdr); if (!body) return;
        const { models, spacing, all } = JSON.parse(body.toString() || '{}');
        arrangeProject(dir, { models: Array.isArray(models) ? models.map(String) : null, spacing, all: !!all });
        console.log(`arranged plates of ${slug}`);
      } else if (sub === 'export' && req.method === 'POST') {
        const r = exportProject(dir);
        if (url.searchParams.get('send') === '1') noteSent(slug);   // Print in Bambu: the print watcher looks out for this job
        console.log(`exported ${r.file} (${r.parts} parts, ${r.plates} plates)`);
        return json(res, hdr, { ...platesOf(dir), exported: { name: basename(r.file), plates: r.plates, parts: r.parts, bytes: r.bytes, ...(url.searchParams.get('send') === '1' ? { link: handoffLink(r.file) } : {}) } });
      } else return json(res, hdr, { error: 'not found' }, 404);
    } catch (e) { return res.writeHead(400, hdr).end(e.message); }
    return json(res, hdr, platesOf(dir));
  }
  if (action === 'readme' && req.method === 'PUT') {
    const body = await readBody(req, res, hdr); if (!body) return;
    writeFileSync(join(dir, 'README.md'), body);
    return json(res, hdr, { ok: true, title: titleOf(body.toString(), slug) });
  }
  if (action === 'tags' && req.method === 'PUT') {
    const body = await readBody(req, res, hdr); if (!body) return;
    let tags; try { tags = JSON.parse(body.toString() || '[]'); } catch { tags = null; }
    if (!Array.isArray(tags)) return res.writeHead(400, hdr).end('array of tags expected');
    tags = [...new Set(tags.map(t => String(t).toLowerCase().trim().replace(/\s+/g, ' ').slice(0, 30)).filter(Boolean))].slice(0, 20);
    saveSettings(dir, { ...settingsOf(dir), tags });
    return json(res, hdr, { tags });
  }
  if (action === 'order' && req.method === 'PUT') {
    const body = await readBody(req, res, hdr); if (!body) return;
    const order = JSON.parse(body.toString() || '[]');
    if (!Array.isArray(order) || !order.every(n => typeof n === 'string')) return res.writeHead(400, hdr).end('array of file names expected');
    saveSettings(dir, { ...settingsOf(dir), order });
    return json(res, hdr, { ok: true, models: modelsOf(dir) });
  }
  if (action === 'upload' && req.method === 'POST') {
    const name = safeName(url.searchParams.get('name'), '.stl');
    const body = await readBody(req, res, hdr); if (!body) return;
    if (!body.length) return res.writeHead(400, hdr).end('empty file');
    noteNextChange(slug, name, (url.searchParams.get('note') || 'imported via Open…').slice(0, 160));
    writeFileSync(join(dir, name), body);
    console.log(`imported ${name} into ${slug} (${(body.length / 1024).toFixed(0)} kB)`);
    return json(res, hdr, { name, bytes: body.length });
  }
  if (action === 'preview' && req.method === 'POST') {
    const name = safeName(url.searchParams.get('name'), '.png');
    const body = await readBody(req, res, hdr); if (!body) return;
    if (!body.length) return res.writeHead(400, hdr).end('empty image');
    mkdirSync(join(dir, 'previews'), { recursive: true });
    writeFileSync(join(dir, 'previews', name), body);
    // Link it from the README once, under a "## Previews" heading, so the picture is part of the project's notes.
    let readme = readmeOf(dir); const link = `![${name.replace(/\.png$/i, '')}](previews/${name})`;
    if (!readme.includes(`(previews/${name})`)) {
      if (!/^## Previews\s*$/m.test(readme)) readme = readme.replace(/\s*$/, '\n\n## Previews\n');
      readme = readme.replace(/\s*$/, '\n' + link + '\n');
      writeFileSync(join(dir, 'README.md'), readme);
    }
    return json(res, hdr, { name, readme });
  }
  if (action === 'revisions') {
    const name = safeName(url.searchParams.get('name'), '.stl'), sub = parts[4], id = url.searchParams.get('id') || '';
    if (!sub && req.method === 'GET') return json(res, hdr, { revisions: listRevisions(dir, name) });
    if (sub === 'restore' && req.method === 'POST') {
      if (!restore(slug, dir, name, id)) return res.writeHead(404, hdr).end('no such revision');
      console.log(`restored ${slug}/${name} to revision ${id}`);
      return json(res, hdr, { ok: true, revisions: listRevisions(dir, name) });
    }
    if (sub === 'preview' && req.method === 'POST') {
      const body = await readBody(req, res, hdr); if (!body) return;
      if (!body.length || !savePreview(dir, name, id, body)) return res.writeHead(400, hdr).end('bad revision preview');
      return json(res, hdr, { ok: true });
    }
  }
  return json(res, hdr, { error: 'not found' }, 404);
}

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const hdr = { 'Cache-Control': 'no-store' };
  if (!guard(req, PORT)) return res.writeHead(403, hdr).end('only the Shapes window may use this');
  try {
    if (url.pathname.startsWith('/handoff/')) return handleHandoff(req, res, url);
    const who = { password: true };   // one user on their own computer; guard() let only our own window in
    if (url.pathname.startsWith('/api/')) {
      const parts = url.pathname.split('/').filter(Boolean), no = refuse(who, req.method, parts);   // someone else's project: look only (viewer/owners.js)
      if (no === 'quiet') { req.resume(); return json(res, hdr, { ok: true, pending: [], stamps: null }); }
      if (no) { req.resume(); return json(res, { ...hdr, 'X-Shapes-Readonly': '1' }, { error: no }, 403); }
      if (!isAdmin(who) && !['GET', 'HEAD', 'DELETE'].includes(req.method)) { const full = overLimit(who, +req.headers['content-length'] || 0); if (full) { req.resume(); return json(res, hdr, { error: full }, 413); } }
    }
    // chat: one persistent conversation per project (see agent.js)
    if (url.pathname === '/chat' && req.method === 'POST') return await handleChat(req, res);
    if (url.pathname === '/chat/events' && req.method === 'GET') return handleEvents(req, res, url);
    if (url.pathname === '/chat/abort' && req.method === 'POST') return handleAbort(req, res);
    if (url.pathname === '/chat/dismiss' && req.method === 'POST') return await handleDismiss(req, res);
    if (url.pathname === '/chat/reset' && req.method === 'POST') return await handleReset(req, res);
    if (url.pathname === '/chat/sessions' && req.method === 'GET') return handleSessions(req, res, url);
    if (url.pathname === '/chat/usage' && req.method === 'GET') return await handleUsage(req, res, url);
    if (url.pathname === '/chat/login' && req.method === 'GET') return handleLoginStatus(req, res);
    if (url.pathname === '/chat/login/start' && req.method === 'POST') return await handleLoginStart(req, res);
    if (url.pathname === '/chat/login/code' && req.method === 'POST') return await handleLoginCode(req, res);
    if (url.pathname === '/chat/login/cancel' && req.method === 'POST') return handleLoginCancel(req, res);
    if (url.pathname === '/chat/restore' && req.method === 'POST') return await handleRestore(req, res);
    if (url.pathname === '/chat/model' && req.method === 'POST') return await handleModel(req, res);
    if (url.pathname === '/chat/queue' && req.method === 'POST') return await handleQueue(req, res);
    if (url.pathname.startsWith('/bridge/')) return await handleBridge(req, res, url);
    // notifications (viewer/notify.js): the activity feed the page turns into pop-ups, sounds and the notification centre
    if (url.pathname === '/api/monitor') {
      const m = await import('./monitor.js');
      if (req.method === 'PUT') { const b = JSON.parse((await readBody(req, res, {}))?.toString() || '{}'); res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(m.saveMonitorSettings(b))); }
      if (url.searchParams.get('frames')) { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(m.listFrames(url.searchParams.get('slug') || '', url.searchParams.get('frames')))); }
      res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(m.monitorSettings()));
    }
    // Print queue (lib/queue.js): GET list; POST {slug, plate, note} adds; DELETE ?id=; POST /api/queue/move {id, by};
    // POST /api/queue/send {id} sends that plate (Bambu's engine slices it, AMS mapped automatically) when someone clicks
    if (url.pathname.startsWith('/api/queue')) {
      const Q = await import('../lib/queue.js'), out = (o, code = 200) => { res.writeHead(code, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(o)); };
      const body = async () => { try { return JSON.parse((await readBody(req, res, {}))?.toString() || '{}'); } catch { return {}; } };
      try {
        if (url.pathname === '/api/queue' && req.method === 'GET') return out(Q.queueView());
        if (url.pathname === '/api/queue' && req.method === 'POST') { const b = await body(); Q.addToQueue({ slug: b.slug, plate: b.plate, note: b.note }); return out(Q.queueView()); }
        if (url.pathname === '/api/queue' && req.method === 'DELETE') { Q.removeFromQueue(url.searchParams.get('id')); return out(Q.queueView()); }
        if (url.pathname === '/api/queue/group' && req.method === 'POST') { Q.groupQueue(); return out(Q.queueView()); }
        if (url.pathname === '/api/queue/move' && req.method === 'POST') { const b = await body(); Q.moveInQueue(b.id, +b.by); return out(Q.queueView()); }
        if (url.pathname === '/api/queue/send' && req.method === 'POST') {
          const b = await body(), it = Q.loadQueue().items.find(i => i.id === b.id); if (!it) return out({ ok: false, reason: 'not in the queue' }, 404);
          const ps = await import('../lib/printsend.js'); let r;
          try { r = await ps.send(join(projectsDir, it.slug), it.plate, { useAms: true }); } catch (e) { r = { ok: false, reason: e.message }; }
          Q.noteQueueSend(it.id, r); return out({ ...r, queue: Q.queueView() });
        }
      } catch (e) { return out({ error: e.message }, 400); }
      return out({ error: 'unknown queue route' }, 404);
    }
    if (url.pathname === '/api/costs') { const C = await import('../lib/cost.js'); if (req.method === 'PUT') { const b = JSON.parse((await readBody(req, res, hdr))?.toString() || '{}'); return json(res, hdr, C.saveCosts(b)); } return json(res, hdr, C.loadCosts()); }
    if (url.pathname === '/api/fonts' || url.pathname === '/api/fonts/file') {   // TrueType fonts for labels (lib/fonts.js); POST ?name= adds one to library/fonts
      const F = await import('../lib/fonts.js');
      if (url.pathname === '/api/fonts/file') { const f = F.listFonts().find(f => f.id === url.searchParams.get('id')); if (!f) return res.writeHead(404, hdr).end('no such font'); return res.writeHead(200, { ...hdr, 'Content-Type': 'font/ttf', 'Cache-Control': 'private, max-age=86400' }).end(readFileSync(f.file)); }
      if (req.method === 'POST') { const body = await readBody(req, res, hdr); if (!body) return; try { return json(res, hdr, F.addFont(url.searchParams.get('name'), body)); } catch (e) { return json(res, hdr, { error: e.message }, 400); } }
      return json(res, hdr, { fonts: F.fontList() });
    }
    if (url.pathname === '/api/cricut-settings') { const C = await import('../lib/cricut.js'); if (req.method === 'PUT') { const b = JSON.parse((await readBody(req, res, hdr))?.toString() || '{}'); return json(res, hdr, C.saveCricutSettings(b)); } return json(res, hdr, C.cricutSettings()); }
    if (url.pathname === '/api/events' && req.method === 'GET') { const { listEvents } = await import('./notify.js'); res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); return res.end(JSON.stringify(listEvents())); }
    // snooze (a day) or dismiss (until the printer clears it) a printer message: no more alerts, hidden in the panel
    if (url.pathname === '/api/events/mute' && req.method === 'POST') {
      const { mute } = await import('./hms.js'), b = JSON.parse((await readBody(req, res, {}))?.toString() || '{}');
      let r; try { r = { ok: true, ...mute(b.code, b.kind) }; } catch (e) { r = { error: e.message }; }
      res.writeHead(r.error ? 400 : 200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(r));
    }
    if ((url.pathname === '/api/events/read' || url.pathname === '/api/events/test') && req.method === 'POST') {
      const n = await import('./notify.js'), b = JSON.parse((await readBody(req, res, {}))?.toString() || '{}');
      const out = url.pathname.endsWith('/read') ? n.markRead(b) : { event: n.testEvent(b.kind) };
      res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(out));
    }
    if (url.pathname === '/printer/watch' && req.method === 'GET') { res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); return res.end(JSON.stringify(await watchStatus())); }
    if (url.pathname === '/printer/watch/seen' && req.method === 'POST') { const b = JSON.parse((await readBody(req, res, {}))?.toString() || '{}'); res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ unseen: markSeen(String(b.id || '')) })); }
    // disk space of the projects folder (lib/storage.js): GET [?fresh=1], POST /clear { kind, slug? }
    if (url.pathname === '/api/storage' && req.method === 'GET') return json(res, { 'Cache-Control': 'no-store' }, storageScan(projectsDir, { fresh: url.searchParams.get('fresh') === '1' }));
    if (url.pathname === '/api/storage/clear' && req.method === 'POST') {
      const b = JSON.parse((await readBody(req, res, {}))?.toString() || '{}');
      try { return json(res, {}, storageClear(projectsDir, b.kind, b.slug || null)); } catch (e) { return json(res, {}, { error: e.message }, 400); }
    }
    // blocked zones of the camera picture (printer.js cameraFilter): GET, PUT { zones }, POST /apply = black them out in kept media too
    if (url.pathname === '/printer/mask') {
      if (req.method === 'PUT') { const b = JSON.parse((await readBody(req, res, {}))?.toString() || '{}'); try { return json(res, {}, setCameraMask(b.zones)); } catch (e) { return json(res, {}, { error: e.message }, 400); } }
      return json(res, { 'Cache-Control': 'no-store' }, { ...cameraMask(), apply: remaskStatus() });
    }
    if (url.pathname === '/printer/mask/apply' && req.method === 'POST') return json(res, {}, remaskAll());
    if (url.pathname.startsWith('/printer/') && (req.method === 'GET' || ['/printer/control', '/printer/setup', '/printer/forget'].includes(url.pathname))) return await handlePrinter(req, res, url);
    if (url.pathname.startsWith('/api/')) return await api(req, res, url, hdr, who);
    const p = url.pathname === '/' ? '/viewer/index.html' : url.pathname;
    let sf = null; try { sf = staticFile(root, decodeURIComponent(p)); } catch {}   // what may be served: viewer/static-fence.js
    if (!sf || statSync(sf.file).isDirectory()) return res.writeHead(404, hdr).end('not found');
    if (sf.slug && privateInside(sf.rest) && !canEdit(who, sf.slug)) return res.writeHead(403, hdr).end('only the owner sees this');   // pictures from the chat, the print log's camera pictures
    const file = sf.file; Object.assign(hdr, uploadHeaders(sf.top, file));
    // Bambu Studio (the viewer's Bambu button, bambustudio://open?file=<url>) takes the file name, and so the format, from Content-Disposition.
    // That goes for the plates' .3mf project as well as single STLs.
    const name = basename(file), disp = ['.stl', '.3mf'].includes(extname(file).toLowerCase()) ? { 'Content-Disposition': `inline; filename="${name.replace(/[^\x20-\x7e]|"/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}` } : {};
    const type = asText(sf.top, file) ? 'text/plain; charset=utf-8' : types[extname(file).toLowerCase()] || 'application/octet-stream';
    if (sf.top === 'viewer' && name === 'index.html') { const pg = pageWithPolicy(readFileSync(file, 'utf8')); return res.writeHead(200, { ...hdr, 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': pg.policy }).end(pg.html); }
    if (sf.top === 'viewer' && name === 'sim-worker.js') hdr['Content-Security-Policy'] = workerPolicy('http://' + req.headers.host);
    if (type.startsWith('video/')) {   // videos (print timelapses) stream in ranges so the browser can loop and seek them
      const size = statSync(file).size, m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
      if (m) { const a = m[1] ? +m[1] : size - +m[2], b = m[1] && m[2] ? Math.min(+m[2], size - 1) : size - 1; res.writeHead(206, { ...hdr, 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${a}-${b}/${size}`, 'Content-Length': b - a + 1 }); return createReadStream(file, { start: a, end: b }).pipe(res); }
      res.writeHead(200, { ...hdr, 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Length': size }); return createReadStream(file).pipe(res);
    }
    // Models are big (10 MB and more) and the page asks for the same one each time its project is opened: the browser
    // keeps its copy and only asks whether it changed (ETag: size and mtime), and a new copy travels gzipped (about half).
    if (extname(file).toLowerCase() === '.stl') {
      const st = statSync(file), etag = `W/"${st.size}-${Math.round(st.mtimeMs)}"`;
      const h = { ...hdr, ...disp, 'Content-Type': type, 'Cache-Control': 'private, no-cache', ETag: etag, Vary: 'Accept-Encoding' };
      if (req.headers['if-none-match'] === etag) return res.writeHead(304, h).end();
      if (/\bgzip\b/.test(req.headers['accept-encoding'] || '')) { res.writeHead(200, { ...h, 'Content-Encoding': 'gzip' }); return pipeline(createReadStream(file), createGzip({ level: 1 }), res, () => {}); }
      res.writeHead(200, { ...h, 'Content-Length': st.size }); return pipeline(createReadStream(file), res, () => {});
    }
    res.writeHead(200, { ...hdr, ...disp, 'Content-Type': type }).end(readFileSync(file));
  } catch (e) { console.error(e); if (!res.headersSent) res.writeHead(500, hdr); res.end('error'); }
}).listen(PORT, DESKTOP ? '127.0.0.1' : '0.0.0.0', () => console.log(`viewer at http://localhost:${PORT}`));

// a print-log entry with the plate's parts, the settings it was exported with and the model versions (the print log's
// POST and the print watcher both use it)
// the log as the page shows it: each print that went wrong carries what to change (lib/fixes.js), for the newest ten
function logView(dir) {
  const d = loadLog(dir); let n = 0;
  for (const p of d.prints) { if (p.pending || (p.result === 'ok' && !p.reasons.length)) continue; if (++n > 10) break; try { const f = fixesFor(dir, p); if (f.length) p.fixes = f; } catch {} }
  return { ...d, lessons: learn(allEntries()) };
}
function newPrintEntry(dir, e) {
  const L = loadLayout(dir), pi = (+e.plate || 1) - 1, plate = L?.plates?.[pi];
  if (!e.models?.length && plate) e.models = [...new Set(plate.items.map(it => it.model))];
  if (L && !e.settings) { const r = resolveSettings(L, pi, null); e.settings = { preset: r.preset, filament: r.filament, plate: buildPlateOf(L), process: r.process }; }
  e.revisions = Object.fromEntries((e.models || []).map(m => [m, listRevisions(dir, m)[0]?.id]).filter(([, v]) => v));
  return addEntry(dir, e);
}
followShell();   // the desktop app: end with its window
startLimitWatch();   // chats stopped by the plan's usage limit carry on when it resets
startWatch({ projectsDir, entry: (slug, e) => newPrintEntry(join(projectsDir, slug), e) });
