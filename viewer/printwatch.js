// Print watcher: Shapes follows a print it sent to the printer and asks how it came out when it ends.
// Print in Bambu marks the project as sent (noteSent). Every 15 s the watcher reads the printer's status report
// (viewer/printer.js, MQTT): when a job starts whose name is a sent project's (Bambu names the job after the .3mf,
// "<slug>" or "<slug> plate 2"), it becomes the active print; when the printer reports FINISH or FAILED (or goes idle, or
// starts another job), a print-log entry is made for it with `pending: true` (lib/printlog.js) and the page shows the
// "How did it come out?" window. State lives in projects/_app/printwatch.json, so a server restart mid-print loses nothing.
//
//   GET  /printer/watch          -> { configured, connected, job: { name, slug | null, state, percent, layer, layers, remaining } | null
//                                     (whatever the printer is printing, wherever it was started), active: { slug, plate, name, percent, layer, layers, remaining, started }, unseen: [...] }
//   POST /printer/watch/seen     { id }   the window was shown (the entry stays pending in the print log until filled in)
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { configured, currentReport, onStateChange, ftpClient, maskMedia, initCameraMask } from './printer.js';
import { spawn } from 'node:child_process';
import { statSync, rmSync, readdirSync } from 'node:fs';
import { loadLog, updateEntry } from '../lib/printlog.js';
import { onReport, initNotify } from './notify.js';
import { initCooldown } from './cooldown.js';
import { onActive, initMonitor, framesDir } from './monitor.js';

let FILE = '', PROJECTS = '', makeEntry = null, timer = null, busy = false;
const RUNNING = new Set(['RUNNING', 'PAUSE', 'PREPARE', 'SLICING']);
const ENDED = { FINISH: 'finished', FAILED: 'failed' };
const norm = s => String(s || '').toLowerCase().replace(/\.(3mf|gcode)(\.3mf)?$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

function load() { try { const d = JSON.parse(readFileSync(FILE, 'utf8')); return { sent: d.sent || [], active: d.active || null, done: d.done || [], fetches: d.fetches || [] }; } catch { return { sent: [], active: null, done: [], fetches: [] }; } }
function save(w) { mkdirSync(dirname(FILE), { recursive: true }); writeFileSync(FILE, JSON.stringify(w, null, 2) + '\n'); }

export function noteSent(slug) {
  const w = load();
  w.sent = [{ slug, at: new Date().toISOString() }, ...w.sent.filter(s => s.slug !== slug)].slice(0, 30);
  save(w);
}

// which Shapes project a printer job belongs to: a project sent in the last 14 days whose slug starts the job's name
// (longest wins), else any project whose slug is exactly the job's name (opened in Bambu Studio by hand)
export function matchJob(name, w = load()) {
  const n = norm(name); if (!n) return null;
  const recent = w.sent.filter(s => Date.now() - Date.parse(s.at) < 14 * 864e5 && (n === s.slug || n.startsWith(s.slug + '-'))).sort((a, b) => b.slug.length - a.slug.length)[0];
  if (recent) return recent.slug;
  return existsSync(join(PROJECTS, n, 'README.md')) ? n : null;
}
const plateOf = (p, name) => +(/plate_(\d+)/i.exec(p.gcode_file || '')?.[1] || /plate[- ]?(\d+)/i.exec(name || '')?.[1] || 1);

// one step of the state machine on a status report (exported for tests)
export function step(p, w = load(), now = Date.now()) {
  if (!p?.gcode_state) return { w, changed: false };
  const st = p.gcode_state, name = p.subtask_name || '', a = w.active;
  let changed = false;
  const end = state => {
    const minutes = Math.round((now - Date.parse(a.started)) / 60000);
    let entry = null;
    try { entry = makeEntry?.(a.slug, { plate: a.plate, pending: true, printer: { state, job: a.name, started: a.started, ended: new Date(now).toISOString(), minutes, layers: a.layers || null, ...(a.checks?.length ? { checks: a.checks } : {}) }, ...(a.lastFrame ? { media: { frames: framesDir(a) } } : {}) }); } catch (e) { console.warn('printwatch: could not log the print:', e.message); }
    w.done = [{ id: entry?.id || String(now), slug: a.slug, plate: a.plate, name: a.name, state, minutes, at: new Date(now).toISOString(), seen: false }, ...w.done].slice(0, 20);
    if (entry?.id) w.fetches = [...(w.fetches || []), { slug: a.slug, id: entry.id, since: a.started, ended: new Date(now).toISOString(), tries: 0 }];
    w.active = null; changed = true;
  };
  if (a) {
    const other = RUNNING.has(st) && ((p.task_id && a.taskId && String(p.task_id) !== a.taskId) || (name && norm(name) !== norm(a.name)));
    if (ENDED[st]) end(ENDED[st]);
    else if (st === 'IDLE' && a.seenRunning) end('stopped');
    else if (other) end('stopped');
    else {
      const upd = { percent: +p.mc_percent || 0, layer: +p.layer_num || 0, layers: +p.total_layer_num || a.layers || 0, remaining: +p.mc_remaining_time || 0, state: st, seenRunning: a.seenRunning || st === 'RUNNING' };
      if (Object.entries(upd).some(([k, v]) => a[k] !== v)) { Object.assign(a, upd); changed = true; }
    }
  }
  if (!w.active && RUNNING.has(st)) {
    const slug = matchJob(name, w);
    if (slug && !(w.done[0] && w.done[0].name === name && String(w.done[0].taskId || '') === String(p.task_id || '') && now - Date.parse(w.done[0].at) < 120e3)) {
      w.active = { slug, name, plate: plateOf(p, name), taskId: p.task_id ? String(p.task_id) : '', started: new Date(now).toISOString(), percent: +p.mc_percent || 0, layer: +p.layer_num || 0, layers: +p.total_layer_num || 0, remaining: +p.mc_remaining_time || 0, state: st, seenRunning: st === 'RUNNING' };
      changed = true;
    }
  }
  return { w, changed };
}

async function tick() {
  if (busy || !configured()) return; busy = true;
  try { const r = await currentReport(); if (r?.report) { const { w, changed } = step(r.report); let ch = changed; if (w.active) { const before = JSON.stringify(w.active); await onActive(w.active); if (JSON.stringify(w.active) !== before) ch = true; } if (ch) save(w); try { onReport(r.report); } catch (e) { console.warn('notify:', e.message); } } await fetchTimelapses(); }
  catch (e) { console.warn('printwatch:', e.message); }
  finally { busy = false; }
}

export function startWatch({ projectsDir, entry }) {
  PROJECTS = projectsDir; FILE = join(projectsDir, '_app', 'printwatch.json'); makeEntry = entry; initNotify(projectsDir); initMonitor(projectsDir); initCameraMask(projectsDir); initCooldown(projectsDir);
  if (timer || !configured()) return;
  onStateChange(tick); timer = setInterval(tick, 15000); setTimeout(tick, 3000);
}

// ---- timelapse: after a print ends the printer writes the video to its storage (/timelapse, an SD card or USB drive);
// look for the one this print made every minute for 20 minutes, download it to projects/<slug>/prints/<id>.mp4
// (an .avi, as some models write, is turned into mp4 with ffmpeg so the browser can play it) and put it on the entry
const VIDEO = /\.(mp4|avi|mov)$/i;
let fetching = false;

// When a file on the printer was last written, in ms (UTC, as the X2D lists it), or null. basic-ftp leaves modifiedAt
// empty for a Unix style listing ("Dec 22 03:33", or "Dec 18 2025" for old files), so its text is read here.
export function listedAt(x, now = Date.now()) {
  if (x.modifiedAt) return x.modifiedAt.getTime();
  const m = /^([A-Z][a-z]{2})\s+(\d{1,2})\s+(?:(\d{1,2}):(\d{2})|(\d{4}))$/.exec(String(x.rawModifiedAt || '').trim()); if (!m) return null;
  const mon = 'JanFebMarAprMayJunJulAugSepOctNovDec'.indexOf(m[1]) / 3; if (!Number.isInteger(mon) || mon < 0) return null;
  if (m[5]) return Date.UTC(+m[5], mon, +m[2]);
  const y = new Date(now).getUTCFullYear(), t = Date.UTC(y, mon, +m[2], +m[3], +m[4]);
  return t > now + 864e5 ? Date.UTC(y - 1, mon, +m[2], +m[3], +m[4]) : t;   // no year in the listing: never in the future
}
// The video of one print: last written while it ran or within 10 minutes after its end, the closest to the end. The
// listing has whole minutes, so a minute of slack at the start. A file without a readable date is never taken: no video
// is better than another print's.
export function pickVideo(files, { since, ended }, now = Date.now()) {
  const from = Date.parse(since) - 60e3, end = Date.parse(ended);
  return files.map(x => ({ x, t: listedAt(x, now) })).filter(({ t }) => t != null && t >= from && t <= end + 10 * 60e3)
    .sort((a, b) => Math.abs(a.t - end) - Math.abs(b.t - end))[0]?.x || null;
}
// updateEntry replaces media as a whole: keep what is there (the monitor's frames)
function addMedia(f, media) { const dir = join(PROJECTS, f.slug); updateEntry(dir, f.id, { media: { ...loadLog(dir).prints.find(p => p.id === f.id)?.media, ...media } }); }
export async function fetchTimelapses() {
  const w = load(); if (fetching || !w.fetches?.length) return;
  const now = Date.now(), f = w.fetches.find(x => !x.next || Date.parse(x.next) <= now); if (!f) return;
  fetching = true;
  const finish = (patch, keep) => { const w2 = load(); const x = w2.fetches.find(y => y.id === f.id); if (x) { if (keep) Object.assign(x, patch); else w2.fetches = w2.fetches.filter(y => y.id !== f.id); } save(w2); };
  let c;
  try {
    c = await ftpClient();
    let files = [];
    for (const d of ['/timelapse', '/timelapse/video', '/sdcard/timelapse']) { try { files.push(...(await c.list(d)).filter(x => x.isFile && VIDEO.test(x.name)).map(x => ({ ...x, path: d + '/' + x.name }))); } catch {} }
    const cand = pickVideo(files, f);
    if (!cand) {
      const tries = (f.tries || 0) + 1, reason = files.length ? 'the printer has no video from this print (timelapse off?)' : 'no timelapse folder on the printer (no SD card / USB drive, or timelapse off)';
      if (tries >= 20) { finish(); try { addMedia(f, { timelapseError: reason }); } catch {} }
      else finish({ tries, next: new Date(now + 60e3).toISOString(), reason }, true);
      return;
    }
    // still being written? wait until its size stops growing
    if (f.lastSize !== cand.size) { finish({ lastSize: cand.size, tries: (f.tries || 0) + 1, next: new Date(now + 30e3).toISOString() }, true); return; }
    const dir = join(PROJECTS, f.slug, 'prints'); mkdirSync(dir, { recursive: true });
    // downloaded under a hidden name, then 4:3 and the blocked zones (printer.js cameraFilter) into the kept mp4: the
    // printer's own copy (squeezed, nothing blacked out) is never kept
    const ext = cand.name.slice(cand.name.lastIndexOf('.')).toLowerCase(), raw = join(dir, `_raw-${f.id}${ext}`);
    await c.downloadTo(raw, cand.path);
    const rel = `prints/${f.id}.mp4`;
    try { await maskMedia(raw, join(dir, f.id + '.mp4')); } finally { try { rmSync(raw); } catch {} }
    addMedia(f, { timelapse: rel, source: cand.path, bytes: statSync(join(PROJECTS, f.slug, rel)).size });
    console.log(`printwatch: timelapse ${cand.path} -> projects/${f.slug}/${rel}`);
    finish();
  } catch (e) { finish({ tries: (f.tries || 0) + 1, next: new Date(now + 120e3).toISOString(), reason: e.message }, true); if ((f.tries || 0) > 20) finish(); }
  finally { c?.close(); fetching = false; }
}
// the blocked zones changed: run every kept timelapse and monitor frame through the camera filter again (in the
// background, one file at a time); a picture that already is 4:3 only gets the zones
let remask = null;
export function remaskStatus() { return remask ? { running: !remask.done, done: remask.n, total: remask.total, errors: remask.errors } : { running: false }; }
export function remaskAll() {
  if (remask && !remask.done) return remaskStatus();
  const files = [];
  for (const slug of readdirSync(PROJECTS)) {
    if (slug.startsWith('_')) continue;
    const pd = join(PROJECTS, slug, 'prints'); if (!existsSync(pd)) continue;
    for (const n of readdirSync(pd)) {
      const fp = join(pd, n);
      if (/\.mp4$/i.test(n) && !n.startsWith('_')) files.push(fp);
      else if (n.startsWith('frames-')) try { for (const j of readdirSync(fp)) if (/\.jpe?g$/i.test(j)) files.push(join(fp, j)); } catch {}
    }
  }
  remask = { n: 0, total: files.length, errors: 0, done: false };
  (async () => { for (const f of files) { try { await maskMedia(f); } catch { remask.errors++; } remask.n++; } remask.done = true; })();
  return remaskStatus();
}

// What the printer is printing right now, also when it was started from Bambu Studio, Handy or the printer's own screen
// (slug = the Shapes project when it is one). A report older than 3 minutes does not count: the printer went off.
export function jobOf(r, active = null, now = Date.now()) {
  const p = r?.report; if (!r?.connected || !p || !RUNNING.has(p.gcode_state) || now - r.updated > 180e3) return null;
  return { name: p.subtask_name || 'a print', slug: active?.slug || null, plate: active?.plate || null, state: p.gcode_state, percent: +p.mc_percent || 0, layer: +p.layer_num || 0, layers: +p.total_layer_num || 0, remaining: +p.mc_remaining_time || 0 };
}

export async function watchStatus() {
  const w = load(), r = configured() ? await currentReport(1500).catch(() => null) : null;
  return { configured: configured(), connected: !!r?.connected, job: jobOf(r, w.active), active: w.active, unseen: w.done.filter(d => !d.seen), fetching: (w.fetches || []).map(f => ({ slug: f.slug, id: f.id, tries: f.tries || 0, reason: f.reason || '' })) };
}
export function markSeen(id) { const w = load(); for (const d of w.done) if (d.id === id) d.seen = true; save(w); return w.done.filter(d => !d.seen); }
