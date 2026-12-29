// Print log (roadmap Phase 1d): every print of a project and how it came out, in projects/<slug>/prints.json:
//   { "prints": [{ id, at, plate, models: ["a.stl"], revisions: { "a.stl": "<revision id>" }, settings: { preset,
//      filament, plate, process }, result: "ok" | "failed" | "partly", reasons: ["fit-tight", ...], note }] }
// Phase 3 (printer control) will fill entries in by itself; until then the user logs a print in the viewer's Print
// log (left strip) or `node lib/printlog.js add <slug> --plate 1 --result failed --reason warped --note "..."`.
// learn() turns the log into advice: fit clearances that keep coming out tight or loose, filaments / presets that
// fail, reasons that repeat.
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const PROJECTS = join(ROOT, 'projects');

export const RESULTS = { ok: 'Printed fine', partly: 'Usable, with problems', failed: 'Failed' };
export const REASONS = {
  'fit-tight': 'Fit too tight', 'fit-loose': 'Fit too loose', warped: 'Warped / lifted off the plate', stringing: 'Stringing',
  'support-scar': 'Rough where support was', 'layer-split': 'Split between layers', snapped: 'Snapped in use', weak: 'Too flexible / weak',
  'bad-surface': 'Poor surface on a show face', spaghetti: 'Spaghetti / detached', clog: 'Clog or under-extrusion', 'first-layer': 'First layer problem',
  'wrong-size': 'Wrong size / design mistake', other: 'Other',
};

const file = dir => join(dir, 'prints.json');
export function loadLog(dir) {
  try { const d = JSON.parse(readFileSync(file(dir), 'utf8')); return { prints: Array.isArray(d.prints) ? d.prints : [] }; } catch { return { prints: [] }; }
}
const saveLog = (dir, d) => writeFileSync(file(dir), JSON.stringify(d, null, 2) + '\n');
const str = (v, n) => typeof v === 'string' ? v.slice(0, n) : '';

export function normalizeEntry(e) {
  const out = {
    id: str(e.id, 40) || Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    at: str(e.at, 40) || new Date().toISOString(),
    plate: Number.isInteger(+e.plate) && +e.plate > 0 ? +e.plate : null,
    models: Array.isArray(e.models) ? e.models.filter(m => typeof m === 'string').slice(0, 60).map(m => m.slice(0, 120)) : [],
    result: RESULTS[e.result] ? e.result : 'ok',
    reasons: Array.isArray(e.reasons) ? e.reasons.filter(r => REASONS[r]) : [],
    note: str(e.note, 2000),
  };
  // per part of the plate (2.26.1): { 'model.stl': { result, reasons, notes: [{ at, text }] } } (a plate of 7 where one went wrong)
  if (e.items && typeof e.items === 'object') {
    const it = {};
    for (const [m, v] of Object.entries(e.items).slice(0, 60)) {
      if (!v || typeof v !== 'object') continue;
      const o = {}; if (RESULTS[v.result]) o.result = v.result;
      if (Array.isArray(v.reasons)) { const r = v.reasons.filter(r => REASONS[r]); if (r.length) o.reasons = r; }
      if (Array.isArray(v.notes)) { const n = v.notes.filter(x => x && typeof x.text === 'string' && x.text.trim()).slice(-50).map(x => ({ at: str(x.at, 40) || new Date().toISOString(), text: str(x.text.trim(), 2000) })); if (n.length) o.notes = n; }
      if (Object.keys(o).length) it[String(m).slice(0, 120)] = o;
    }
    if (Object.keys(it).length) out.items = it;
  }
  // later notes about the same print (2.25.1): [{ at, text }], added one at a time below the entry
  if (Array.isArray(e.notes)) { const n = e.notes.filter(x => x && typeof x.text === 'string' && x.text.trim()).slice(-50).map(x => ({ at: str(x.at, 40) || new Date().toISOString(), text: str(x.text.trim(), 2000) })); if (n.length) out.notes = n; }
  if (e.revisions && typeof e.revisions === 'object') out.revisions = Object.fromEntries(Object.entries(e.revisions).filter(([k, v]) => typeof v === 'string').slice(0, 60));
  if (e.settings && typeof e.settings === 'object') out.settings = JSON.parse(JSON.stringify(e.settings));
  // made by the print watcher (viewer/printwatch.js) when a print ends: waiting for the user's notes; printer = what the printer said
  if (e.pending) out.pending = true;
  if (e.printer && typeof e.printer === 'object') out.printer = JSON.parse(JSON.stringify(e.printer));
  // fixes applied after this print (lib/fixes.js): { fix id: what it set }
  if (e.fixed && typeof e.fixed === 'object') { const f = Object.fromEntries(Object.entries(e.fixed).filter(([, v]) => typeof v === 'string').slice(0, 30).map(([k, v]) => [k.slice(0, 60), v.slice(0, 200)])); if (Object.keys(f).length) out.fixed = f; }
  if (e.media && typeof e.media === 'object') out.media = JSON.parse(JSON.stringify(e.media));
  return out;
}
export function addEntry(dir, e) { const d = loadLog(dir), n = normalizeEntry(e); d.prints.unshift(n); d.prints = d.prints.slice(0, 500); saveLog(dir, d); return n; }
export function updateEntry(dir, id, patch) {
  const d = loadLog(dir), i = d.prints.findIndex(p => p.id === id); if (i < 0) throw new Error('no such print');
  d.prints[i] = normalizeEntry({ ...d.prints[i], ...patch, id }); saveLog(dir, d); return d.prints[i];
}
export function removeEntry(dir, id) { const d = loadLog(dir); d.prints = d.prints.filter(p => p.id !== id); saveLog(dir, d); }

// Advice from the log. all = entries from every project (fit and filament lessons carry across projects).
export function learn(entries) {
  entries = entries.filter(p => !p.pending);   // not filled in yet: the result is a placeholder
  const out = [], count = r => entries.filter(p => p.reasons?.includes(r)).length;
  const tight = count('fit-tight'), loose = count('fit-loose');
  if (tight >= 2 && tight > loose) out.push({ kind: 'fit', delta: +0.05, text: `${tight} prints came out too tight: raise the fit clearances by 0.05 mm (library/fit.json), or run the calibration plate` });
  if (loose >= 2 && loose > tight) out.push({ kind: 'fit', delta: -0.05, text: `${loose} prints came out too loose: lower the fit clearances by 0.05 mm (library/fit.json), or run the calibration plate` });
  const by = {};
  for (const p of entries) for (const k of [p.settings?.filament && `filament ${p.settings.filament}`, p.settings?.preset && `preset ${p.settings.preset}`].filter(Boolean)) {
    const b = by[k] ||= { n: 0, bad: 0, reasons: {} }; b.n++; if (p.result !== 'ok') { b.bad++; for (const r of p.reasons || []) b.reasons[r] = (b.reasons[r] || 0) + 1; }
  }
  for (const [k, b] of Object.entries(by)) if (b.n >= 3 && b.bad / b.n >= 0.5) {
    const top = Object.entries(b.reasons).sort((a, c) => c[1] - a[1])[0];
    out.push({ kind: 'settings', text: `${k}: ${b.bad} of ${b.n} prints had problems${top ? `, mostly ${REASONS[top[0]].toLowerCase()}` : ''}` });
  }
  for (const r of ['warped', 'layer-split', 'snapped', 'stringing', 'support-scar']) {
    const n = count(r); if (n >= 2) out.push({ kind: 'reason', reason: r, text: `${REASONS[r]}: ${n} times. ${{ warped: 'Use a brim, a cooler bed or Supertack for that filament.', 'layer-split': 'Turn the part so load runs along the layers, and use the Strong preset.', snapped: 'Mark the loaded pieces (Pieces › Takes load) so Shapes orients and strengthens them.', stringing: 'Dry the filament; tune retraction in its library entry.', 'support-scar': 'Mark show faces and orient so support stays off them.' }[r]}` });
  }
  return out;
}

export function allEntries() {
  const out = [];
  for (const s of existsSync(PROJECTS) ? readdirSync(PROJECTS) : []) if (!s.startsWith('_')) for (const p of loadLog(join(PROJECTS, s)).prints) out.push({ ...p, project: s });
  return out;
}

// For the chat agent: this project's last prints and the lessons from every project's log.
export function summary(dir) {
  const own = loadLog(dir).prints, all = allEntries(), lessons = learn(all);
  if (!own.length && !lessons.length) return '';
  const lines = own.slice(0, 6).map(p => `- ${p.at.slice(0, 10)} plate ${p.plate ?? '?'} (${p.models.join(', ') || 'whole project'}): ${RESULTS[p.result]}${p.reasons.length ? ' — ' + p.reasons.map(r => REASONS[r]).join(', ') : ''}${p.note ? ` — "${p.note}"` : ''}`);
  return [own.length ? `Print log of this project (projects/<slug>/prints.json, newest first; ${own.length} in all):\n${lines.join('\n')}` : '',
    lessons.length ? `Lessons from every project's print log:\n${lessons.map(l => '- ' + l.text).join('\n')}` : ''].filter(Boolean).join('\n');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [cmd, slug, ...rest] = process.argv.slice(2), arg = k => { const i = rest.indexOf('--' + k); return i >= 0 ? rest[i + 1] : undefined; };
  const dir = slug && join(PROJECTS, slug);
  if (cmd === 'show' && dir) {
    const d = loadLog(dir); if (!d.prints.length) console.log('no prints logged');
    for (const p of d.prints) console.log(`${p.id}  ${p.at.slice(0, 16)}  plate ${p.plate ?? '-'}  ${RESULTS[p.result]}${p.reasons.length ? '  [' + p.reasons.join(', ') + ']' : ''}  ${p.models.join(', ')}${p.note ? '  — ' + p.note : ''}`);
    for (const l of learn(allEntries())) console.log('lesson: ' + l.text);
  } else if (cmd === 'add' && dir) {
    const reasons = rest.flatMap((v, i) => rest[i - 1] === '--reason' ? [v] : []);
    const e = addEntry(dir, { plate: arg('plate'), result: arg('result'), reasons, note: arg('note'), models: (arg('models') || '').split(',').filter(Boolean) });
    console.log('logged', e.id);
  } else if (cmd === 'lessons') for (const l of learn(allEntries())) console.log(l.text);
  else console.log('node lib/printlog.js show <slug> | add <slug> [--plate n] [--result ok|partly|failed] [--reason r ...] [--note "..."] [--models a.stl,b.stl] | lessons\nreasons: ' + Object.keys(REASONS).join(', '));
}
