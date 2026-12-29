// Notifications (roadmap: Notifications). In LAN or cloud mode alike Shapes watches the printer's own reports and keeps
// an activity feed of what happened: a print started, finished, failed, paused (for an insert or by an error), a new
// printer error (HMS code or print_error, filament run-out and AMS trouble among them), a calibration plate done. The page
// shows them as Chrome notifications through a service worker (viewer/sw.js), plays a sound per kind (urgent ones repeat
// until seen) and lists them in the notification centre. With NTFY_URL set (an ntfy topic URL, e.g. a self-hosted
// http://localhost:3111/shapes) each event is also pushed to the phone.
// State: projects/_app/events.json = { events: [{ id, at, kind, title, body, slug, urgent, read }], last: { state, job, errors } }.
//   GET  /api/events[?since=<id>]   -> { events (newest first, max 100), unread }
//   POST /api/events/read           { ids: [...] } or { all: true }
//   POST /api/events/test           { kind }   a made-up event of that kind, to try sounds and pop-ups
import { describe, describeText, isMuted, forgetGone, initHmsMute } from './hms.js';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { cooldown } from './cooldown.js';

export const KINDS = {
  started:   { title: 'Print started', urgent: false },
  finished:  { title: 'Print finished', urgent: false },
  cooled:    { title: 'Take the print out', urgent: false },   // the bed is down to the filament's release temperature (viewer/cooldown.js)
  failed:    { title: 'Print failed', urgent: true },
  paused:    { title: 'Print paused', urgent: true },
  insert:    { title: 'Paused for an insert', urgent: true },
  error:     { title: 'Printer error', urgent: true },
  notice:    { title: 'Printer notice', urgent: false },   // HMS level 3 / 4: reminders (lubricate the rods), information
  filament:  { title: 'Filament problem', urgent: true },
  calibrated:{ title: 'Calibration plate done', urgent: false },
  failure:   { title: 'Print may be failing', urgent: true },
  signin:    { title: 'New device signed in', urgent: false },   // viewer/auth.js
  request:   { title: 'Printer request waits', urgent: true },   // an MCP client asked to pause / stop / send (lib/proposals.js)
};
let FILE = '';
const load = () => { try { const d = JSON.parse(readFileSync(FILE, 'utf8')); return { events: d.events || [], last: d.last || null }; } catch { return { events: [], last: null }; } };
const save = d => { mkdirSync(dirname(FILE), { recursive: true }); writeFileSync(FILE, JSON.stringify(d, null, 1) + '\n'); };
let QUEUE_LINE = null;   // the print queue's "next up" line, added to finished / failed events
import('../lib/queue.js').then(q => { QUEUE_LINE = q.nextLine; }).catch(() => {});
export function initNotify(projectsDir) { FILE = join(projectsDir, '_app', 'events.json'); initHmsMute(projectsDir); }

const hex8 = n => (Number(n) >>> 0).toString(16).toUpperCase().padStart(8, '0');
const hmsCode = h => { const a = hex8(h.attr), c = hex8(h.code); return `HMS_${a.slice(0, 4)}_${a.slice(4)}_${c.slice(0, 4)}_${c.slice(4)}`; };
// Bambu's HMS module byte (the attr's first byte): 0x07 = AMS, 0x12 = AMS Lite, 0x05 / 0x0C mainboard / camera ...; run-out
// and AMS feeding errors are AMS module codes, and print_error 0x0700xxxx / 0x0701xxxx / 0x07FFxxxx are AMS / run-out ones
const isCamera = code => /^HMS_0C/.test(code);   // the printer's own camera / AI detections (spaghetti, nozzle clumping, first layer)
const isFilament = code => /^HMS_(07|12|18)/.test(code) || /^07/.test(code);
const jobSlug = name => String(name || '').toLowerCase().replace(/\.(gcode\.)?3mf$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

// compare the new report with the last one and return the events it means (pure, for tests)
// cool = cooldown(p): when a print has ended on a hot bed, `cooling` stays set until the bed is cool, then 'cooled' once
export function detect(last, p, cool = null) {
  if (!p?.gcode_state) return { events: [], last };
  const st = p.gcode_state, job = p.subtask_name || '', out = [];
  const errors = [...(p.hms || []).map(hmsCode), ...(p.print_error && +p.print_error ? [hex8(p.print_error)] : [])];
  const was = last?.state, layer = +p.layer_num || 0, layers = +p.total_layer_num || 0, slug = jobSlug(job);
  const ev = (kind, body, extra = {}) => out.push({ kind, title: KINDS[kind].title, body, slug, urgent: KINDS[kind].urgent, ...extra });
  if (last) {
    if (st === 'RUNNING' && !['RUNNING', 'PAUSE'].includes(was)) ev('started', `${job || 'A print'} started${layers ? `, ${layers} layers` : ''}.`);
    if (st === 'FINISH' && was !== 'FINISH') ev(/^calibration-/.test(slug) ? 'calibrated' : 'finished', `${job || 'The print'} is done.${/^calibration-/.test(slug) ? ' Read the plate and enter the results in Calibration.' : ''}`);
    if (st === 'FAILED' && was !== 'FAILED') ev('failed', `${job || 'The print'} failed at layer ${layer}${layers ? ` of ${layers}` : ''}${errors.length ? `: ${errors.map(describeText).join('; ')}` : ''}.`);
    if (st === 'PAUSE' && was !== 'PAUSE') {
      if (errors.length) ev(errors.some(isCamera) ? 'failure' : errors.some(isFilament) ? 'filament' : 'paused', `${job || 'The print'} paused at layer ${layer}: ${errors.map(describeText).join('; ')}.`, { codes: errors });
      else ev('insert', `${job || 'The print'} paused at layer ${layer}${layers ? ` of ${layers}` : ''}: drop in the insert (magnet, nut...) and resume.`);
    }
    const before = new Set(last.errors || []), fresh = errors.filter(e => !before.has(e) && !isMuted(e));   // snoozed / dismissed: quiet
    // Bambu's own words for each code (viewer/hms.js); reminders and info (level 3 / 4) are a quiet notice, not an error
    const minor = fresh.length && fresh.every(c => ['notice', 'info'].includes(describe(c).level)) && !fresh.some(isCamera) && !fresh.some(isFilament);
    if (fresh.length && st !== 'PAUSE' && st !== 'FAILED') ev(minor ? 'notice' : fresh.some(isCamera) ? 'failure' : fresh.some(isFilament) ? 'filament' : 'error', `${fresh.map(describeText).join('; ')}${job ? ` (after ${job})` : ''}${st === 'RUNNING' ? `, layer ${layer}` : ''}.`, { codes: fresh });
  }
  let cooling = !!last?.cooling;
  if (!['FINISH', 'FAILED', 'IDLE'].includes(st)) cooling = false;   // the next job started
  else if (cool && ['cooling', 'heating'].includes(cool.phase)) cooling ||= st !== 'IDLE';
  else if (cooling && p.bed_temper != null) { cooling = false; ev('cooled', `The bed is down to ${Math.round(+p.bed_temper)}°${cool?.type ? `, cool enough for ${cool.type}` : ''}: ${job || 'the print'} can come off the plate.`); }
  return { events: out, last: { state: st, job, errors, ...(cooling ? { cooling } : {}) } };
}

async function push(e) {
  const url = process.env.NTFY_URL; if (!url) return;
  try { await fetch(url, { method: 'POST', body: e.body, headers: { Title: `Shapes: ${e.title}`, Priority: e.urgent ? 'urgent' : 'default', Tags: e.urgent ? 'warning' : 'white_check_mark', ...(process.env.NTFY_TOKEN ? { Authorization: 'Bearer ' + process.env.NTFY_TOKEN } : {}) } }); }
  catch (err) { console.warn('ntfy:', err.message); }
}
export function record(list) {
  if (!list.length) return [];
  const d = load(), now = Date.now(), made = list.map((e, i) => ({ id: `${now.toString(36)}${i}`, at: new Date(now).toISOString(), read: false, ...e }));
  d.events = [...made.reverse(), ...d.events].slice(0, 300); save(d);
  for (const e of made) push(e);
  return made;
}
// called with every status report (the print watcher's 15 s tick)
export function onReport(p) {
  if (!FILE || !p?.gcode_state) return;
  const d = load(), r = detect(d.last, p, cooldown(p));
  forgetGone(r.last.errors || []);
  if (r.events.some(e => e.kind === 'finished' || e.kind === 'failed') && QUEUE_LINE) {
    const line = QUEUE_LINE(); if (line) for (const e of r.events) if (e.kind === 'finished' || e.kind === 'failed') e.body = `${e.body} ${line} Clear the bed, then Send next in the printer panel.`;
  }
  if (r.events.length) record(r.events);
  if (JSON.stringify(r.last) !== JSON.stringify(d.last)) { const d2 = load(); d2.last = r.last; save(d2); }
}
export function listEvents() { const d = load(); return { events: d.events.slice(0, 100).map(withLinks), unread: d.events.filter(e => !e.read).length }; }
// the codes an event is about, with their article links (the notifications window shows Bambu's article, snooze, dismiss)
const CODE_RE = /HMS_[0-9A-F]{4}(?:_[0-9A-F]{4}){3}/g;
const withLinks = e => {
  const codes = e.codes?.length ? e.codes : (String(e.body || '').match(CODE_RE) || []);   // older events: the code was in the text
  if (!codes.length) return e;
  return { ...e, body: String(e.body || '').replace(/\s*\(HMS_[0-9A-F_]{19}\)/g, ''), hms: codes.map(c => { const d = describe(c); return { code: d.code, text: d.text, url: d.url, muted: d.muted || null }; }) };
};
export function markRead({ ids, all }) { const d = load(), set = new Set(ids || []); for (const e of d.events) if (all || set.has(e.id)) e.read = true; save(d); return listEvents(); }
export function testEvent(kind) { const k = KINDS[kind] ? kind : 'finished'; return record([{ kind: k, title: KINDS[k].title, body: `A test of the "${KINDS[k].title}" notification.`, slug: '', urgent: KINDS[k].urgent, test: true }])[0]; }
