// Print queue (Bambu Studio parity): plates waiting for the printer, in order. Nothing starts by itself (someone has to
// clear the bed): when a print ends the notification names the next one, and the printer panel's queue has Send next.
// projects/_app/queue.json = { items: [{ id, slug, plate, note, added, by }], done: [{ ...item, sent, ok, reason }] }
//   node lib/queue.js show | add <slug> [plate] [note] | remove <id> | move <id> up|down | group
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadLayout } from './plates.js';
import { resolveSettings, filamentsUsed, plateOf, PLATES } from './print-core.js';
import { filamentLibrary, defaultFilament } from './print-settings.js';
import { installed, ABRASIVE } from './inventory.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const projectsDir = () => process.env.SHAPES_PROJECTS || join(ROOT, 'projects');
const FILE = () => join(projectsDir(), '_app', 'queue.json');

export function loadQueue() {
  try { const d = JSON.parse(readFileSync(FILE(), 'utf8')); return { items: Array.isArray(d.items) ? d.items : [], done: Array.isArray(d.done) ? d.done : [] }; }
  catch { return { items: [], done: [] }; }
}
function save(d) { mkdirSync(dirname(FILE()), { recursive: true }); writeFileSync(FILE(), JSON.stringify(d, null, 2) + '\n'); return d; }
function title(slug) { try { return readFileSync(join(projectsDir(), slug, 'README.md'), 'utf8').match(/^#\s+(.+)/m)?.[1]?.trim() || slug; } catch { return slug; } }

// with titles, for the page and the notification
// what a queued plate needs on the printer: its build plate, filaments, and the hardened nozzle for an abrasive filament
function needsOf(i, lib, def) {
  try {
    const dir = join(projectsDir(), i.slug), L = loadLayout(dir), p = L?.plates?.[i.plate - 1]; if (!p) return null;
    const fil = filamentsUsed({ paint: L.paint, settings: { ...(L.settings || {}), filament: undefined }, plates: [{ ...p, items: p.items.map(it => { const r = resolveSettings(L, i.plate - 1, it); return { model: it.model, settings: { filament: r.filament || def, process: { enable_support: r.process.enable_support ?? '1' }, ...(r.supportInterface ? { supportInterface: r.supportInterface } : {}) } }; }) }] }, null);
    return { plate: plateOf(L), filaments: fil, hard: fil.some(f => ABRASIVE.test(`${lib[f]?.type} ${lib[f]?.name}`)) };
  } catch { return null; }
}
// hands-on changes between two plates in a row: another build plate, each filament the one before did not use, and the nozzle
// when an abrasive filament comes up with a stainless one installed
const stainless = () => { const n = installed(); return [n.left, n.right].some(x => x?.material === 'stainless'); };
const changes = (a, b, st) => !a || !b ? 0 : (a.plate !== b.plate ? 1 : 0) + b.filaments.filter(f => !a.filaments.includes(f)).length + (st && b.hard && !a.hard ? 1 : 0);
const total = (l, st) => l.reduce((s, x, k) => s + (k ? changes(l[k - 1], x, st) : 0), 0);
// the order with the fewest changes: the first plate stays first, then always the one that needs the least, earliest first
function grouped(items, needs, st) {
  const left = items.map((i, k) => k), out = left.splice(0, 1);
  while (left.length) { let b = 0; left.forEach((k, n) => { if (changes(needs[out[out.length - 1]], needs[k], st) < changes(needs[out[out.length - 1]], needs[left[b]], st)) b = n; }); out.push(...left.splice(b, 1)); }
  return out;
}
function plan(items) { const lib = filamentLibrary(), def = defaultFilament(lib), needs = items.map(i => needsOf(i, lib, def)), st = stainless(), order = grouped(items, needs, st), saves = total(needs, st) - total(order.map(k => needs[k]), st); return { lib, needs, st, order, saves: Math.max(0, saves) }; }
export function groupQueue() { const d = loadQueue(), p = plan(d.items); if (p.saves > 0) { d.items = p.order.map(k => d.items[k]); save(d); } return p.saves; }

export function queueView() {
  const d = loadQueue(), p = plan(d.items), nm = f => p.lib[f]?.name || f;
  const items = d.items.map((i, k) => {
    const n = p.needs[k], a = k && p.needs[k - 1], ch = [];
    if (n && a) { if (n.plate !== a.plate) ch.push(`the ${PLATES[n.plate].name} plate`); const f = n.filaments.filter(x => !a.filaments.includes(x)); if (f.length) ch.push(f.map(nm).join(', ')); if (p.st && n.hard && !a.hard) ch.push('the hardened nozzle'); }
    return { ...i, title: title(i.slug), ...(n ? { needs: `${n.filaments.map(nm).join(', ')} · ${PLATES[n.plate].name}` } : {}), ...(ch.length ? { change: 'change to ' + ch.join(' and ') } : {}) };
  });
  return { items, saves: p.saves, done: d.done.slice(0, 10).map(i => ({ ...i, title: title(i.slug) })) };
}

export function addToQueue({ slug, plate = 1, note = '', by = 'page' }) {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(slug || '') || !existsSync(join(projectsDir(), slug))) throw new Error(`no project ${slug}`);
  const d = loadQueue(), item = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5), slug, plate: Math.max(1, +plate | 0), note: String(note || '').slice(0, 200), added: new Date().toISOString(), by };
  if (d.items.length >= 50) throw new Error('the queue is full (50)');
  d.items.push(item); save(d); return item;
}
export function removeFromQueue(id) { const d = loadQueue(), n = d.items.length; d.items = d.items.filter(i => i.id !== id); save(d); return n !== d.items.length; }
export function moveInQueue(id, by) {
  const d = loadQueue(), i = d.items.findIndex(x => x.id === id); if (i < 0) return false;
  const j = Math.max(0, Math.min(d.items.length - 1, i + (by < 0 ? -1 : 1))); const [it] = d.items.splice(i, 1); d.items.splice(j, 0, it); save(d); return true;
}
// after a send through the queue: take it off (when it went) and keep a short history either way
export function noteQueueSend(id, r) {
  const d = loadQueue(), it = d.items.find(x => x.id === id); if (!it) return;
  if (r.ok) d.items = d.items.filter(x => x.id !== id);
  d.done = [{ ...it, sent: new Date().toISOString(), ok: !!r.ok, reason: r.ok ? '' : r.reason || 'failed' }, ...d.done].slice(0, 30); save(d);
}
export function nextLine() { const v = queueView(); if (!v.items.length) return ''; const n = v.items[0]; return `Next in the queue: ${n.title} plate ${n.plate}${n.note ? ` (${n.note})` : ''}${n.needs ? `, needs ${n.needs}` : ''}${v.items.length > 1 ? `, then ${v.items.length - 1} more` : ''}.`; }

if (resolve(process.argv[1] || '') === fileURLToPath(import.meta.url)) {
  const [cmd = 'show', a, b, ...rest] = process.argv.slice(2);
  try {
    if (cmd === 'add') { const it = addToQueue({ slug: a, plate: +b || 1, note: rest.join(' '), by: 'cli' }); console.log(`queued ${it.slug} plate ${it.plate} (${it.id})`); }
    else if (cmd === 'remove') console.log(removeFromQueue(a) ? 'removed' : 'no such item');
    else if (cmd === 'group') { const n = groupQueue(); console.log(n ? `reordered: ${n} change${n === 1 ? '' : 's'} fewer` : 'the order is fine as it is'); }
    else if (cmd === 'move') console.log(moveInQueue(a, b === 'up' ? -1 : 1) ? 'moved' : 'no such item');
    else { const v = queueView(); if (!v.items.length) console.log('the queue is empty'); v.items.forEach((i, k) => console.log(`${k + 1}. ${i.title} (${i.slug}) plate ${i.plate}${i.note ? ' · ' + i.note : ''}${i.needs ? ' · ' + i.needs : ''}${i.change ? ' · ' + i.change : ''}  [${i.id}]`)); if (v.done.length) console.log('\nsent: ' + v.done.map(i => `${i.slug} p${i.plate} ${i.ok ? 'ok' : 'failed: ' + i.reason}`).join('; ')); }
  } catch (e) { console.log('error: ' + e.message); process.exit(1); }
}
