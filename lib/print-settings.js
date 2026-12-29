// Print and filament settings for the Bambu 3MF export (roadmap Phase 1). Presets and the per-part keys: lib/print-core.js.
//
// lib/bambu/project_settings.config  a project the user saved in Bambu Studio 2.9 for the X2D 0.4 (0.20 mm Standard, supports
//                                     on, Textured PEI): the printer and process settings, and the shape of a filament's
//                                     settings (per-filament keys, and per-filament x 6 nozzle-variant keys).
// lib/bambu/system_filaments.json    Bambu's system filaments for the X2D 0.4, resolved through their "inherits"/"include"
//                                     chains: `node lib/print-settings.js import-bambu` (needs Bambu Studio installed, so it
//                                     runs on the user's PC; the file is committed for the server).
// lib/bambu/filaments.json           the Shapes filament library: { id, name, base (a system filament), type, colour, note,
//                                     overrides: { key: value | [6 nozzle-variant values] } }. A profile with overrides is
//                                     written into the 3MF under its own name, inheriting from its base, so the tuning
//                                     travels with the file whatever is in the local Bambu Studio library.
//   node lib/print-settings.js filaments | show <id> | import-bambu
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadMine, overridesFor } from './filament-db.js';
import { calibrationFor, overridesFromCal } from './calibration-data.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const B = join(root, 'lib', 'bambu');
const VARIANTS = 6;   // X2D: Direct Drive / Bowden x Standard / High Flow / ... nozzle variants per filament
const SPECIAL = new Set(['filament_self_index', 'flush_volumes_matrix', 'filament_extruder_variant']);

let tpl = null;
function template() {
  if (tpl) return tpl;
  const t = JSON.parse(readFileSync(join(B, 'project_settings.config'), 'utf8')), n = t.filament_settings_id.length;
  const varKeys = Object.keys(t).filter(k => Array.isArray(t[k]) && t[k].length === VARIANTS * n && !SPECIAL.has(k));
  const perKeys = Object.keys(t).filter(k => Array.isArray(t[k]) && t[k].length === n && !SPECIAL.has(k) && !['different_settings_to_system', 'inherits_group'].includes(k));
  // defaults for keys a system profile leaves out (Bambu fills them per filament type): the template's filament of the same
  // type, else its PLA, else its first
  const slot = i => { const o = {}; for (const k of varKeys) o[k] = t[k].slice(VARIANTS * i, VARIANTS * i + VARIANTS); for (const k of perKeys) o[k] = t[k][i]; return o; };
  const byType = {}; t.filament_type.forEach((ty, i) => { byType[ty] ??= slot(i); });
  const first = byType.PLA || slot(0);
  return (tpl = { t, n, varKeys, perKeys, first, byType, variants: t.filament_extruder_variant.slice(0, VARIANTS) });
}

export const systemFilaments = () => { try { return JSON.parse(readFileSync(join(B, 'system_filaments.json'), 'utf8')).filaments; } catch { return {}; } };
export function filamentLibrary() {
  const sys = systemFilaments(), list = JSON.parse(readFileSync(join(B, 'filaments.json'), 'utf8')).filaments;
  const out = {};
  for (const f of list) {
    const base = sys[f.base] || {};
    out[f.id] = { id: f.id, name: f.name, base: f.base, type: f.type || base.filament_type?.[0], colour: f.colour || '#FFFFFF', note: f.note || '', overrides: f.overrides || {}, default: !!f.default, known: !!sys[f.base] };
  }
  // The user's own filaments, picked from the Open Filament Database (library/filaments.json, lib/filament-db.js)
  for (const f of loadMine()) {
    if (out[f.id]) continue;
    out[f.id] = { id: f.id, name: f.name, base: f.base, type: f.material, colour: f.colour || '#FFFFFF', colours: f.colours, brand: f.brand, line: f.line, ofd: f.ofd, mine: true,
      note: `${f.brand} ${f.line}${f.temps?.[0] ? ` · ${f.temps[0]}-${f.temps[1]} °C` : ''} · prints with ${String(f.base).replace(/ @BBL.*$/, '')}`, overrides: overridesFor(f, sys[f.base]), known: !!sys[f.base] };
  }
  // calibration results (lib/calibration.js, library/calibration.json): temperature and flow from the newest one
  for (const f of Object.values(out)) { const e = calibrationFor(f); if (e) { f.overrides = { ...f.overrides, ...overridesFromCal(e) }; f.calibrated = e.date.slice(0, 10); } }
  return out;
}
export const defaultFilament = lib => Object.values(lib).find(f => f.default)?.id || Object.keys(lib)[0];

// One filament's settings: template defaults < Bambu system profile < Shapes overrides. Values for nozzle-variant keys are
// arrays of VARIANTS; a single value in an override applies to every variant.
function filamentSection(f) {
  const { varKeys, perKeys, first, byType } = template(), sys = systemFilaments()[f.base];
  if (!sys) throw new Error(`filament "${f.id}": its base "${f.base}" is not in lib/bambu/system_filaments.json (run node lib/print-settings.js import-bambu)`);
  const s = JSON.parse(JSON.stringify(byType[sys.filament_type?.[0] ?? sys.filament_type] || first));
  for (const k of varKeys) if (sys[k]) s[k] = sys[k].length === VARIANTS ? sys[k].slice() : Array(VARIANTS).fill(sys[k][0]);
  for (const k of perKeys) if (k in sys) s[k] = Array.isArray(sys[k]) ? sys[k][0] : sys[k];
  const changed = [];
  for (const [k, v] of Object.entries(f.overrides || {})) {
    if (varKeys.includes(k)) s[k] = Array.isArray(v) ? v.map(String) : Array(VARIANTS).fill(String(v));
    else if (perKeys.includes(k)) s[k] = String(Array.isArray(v) ? v[0] : v);
    else throw new Error(`filament "${f.id}": "${k}" is not a filament setting`);
    changed.push(k);
  }
  const custom = changed.length > 0;
  s.filament_settings_id = custom ? f.name : f.base;
  s.filament_colour = s.filament_multi_colour = f.colour;
  return { s, custom, changed, base: f.base };
}

// project_settings.config for these filaments (ids from the library, in slot order).
export function projectSettings(ids, lib = filamentLibrary()) {
  const { t, varKeys, perKeys, variants } = template();
  const secs = ids.map(id => { if (!lib[id]) throw new Error(`unknown filament "${id}" (see lib/bambu/filaments.json)`); return filamentSection(lib[id]); });
  const n = secs.length, out = { ...t };
  for (const k of varKeys) out[k] = secs.flatMap(x => x.s[k]);
  for (const k of perKeys) out[k] = secs.map(x => x.s[k]);
  out.filament_extruder_variant = secs.flatMap(() => variants);
  out.filament_self_index = secs.flatMap((_, i) => Array(VARIANTS).fill(String(i + 1)));
  out.filament_map = secs.map(() => '1');
  out.filament_volume_map = secs.map(() => '0');
  out.filament_nozzle_map = secs.map((_, i) => i ? '0' : '1');
  const extruders = (t.nozzle_diameter || ['0.4']).length, flush = [];
  for (let e = 0; e < extruders; e++) for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) flush.push(a === b ? '0' : '280');
  out.flush_volumes_matrix = flush;
  const procDiff = (t.different_settings_to_system || [''])[0];
  out.different_settings_to_system = [procDiff, ...secs.map(x => x.changed.join(';')), ''];
  out.inherits_group = ['', ...secs.map(x => x.custom ? x.base : ''), ''];
  return out;
}

// For the inspector and the agent: presets + filaments without the raw settings.
export function catalogue() {
  const lib = filamentLibrary(), sys = systemFilaments();
  return { default: defaultFilament(lib), filaments: Object.values(lib).map(f => ({ id: f.id, name: f.name, base: f.base, type: f.type, colour: f.colour, colours: f.colours, brand: f.brand, ofd: f.ofd, mine: !!f.mine, note: f.note, known: f.known,
    tuned: Object.keys(f.overrides), temp: sys[f.base]?.nozzle_temperature?.[0], maxFlow: (f.overrides.filament_max_volumetric_speed ?? sys[f.base]?.filament_max_volumetric_speed?.[0]) })) };
}

// ---- import from the local Bambu Studio install ----
function importBambu(names) {
  const dir = ['C:/Program Files/Bambu Studio/resources/profiles/BBL/filament', '/Applications/BambuStudio.app/Contents/Resources/profiles/BBL/filament'].find(existsSync);
  if (!dir) throw new Error('Bambu Studio is not installed here');
  const idx = {};
  for (const f of readdirSync(dir)) if (f.endsWith('.json')) { try { const x = JSON.parse(readFileSync(join(dir, f), 'utf8')); idx[x.name || f.slice(0, -5)] = x; } catch {} }
  const res = n => { const x = idx[n]; if (!x) throw new Error('no Bambu profile ' + n); const o = {}; if (x.inherits) Object.assign(o, res(x.inherits)); for (const i of x.include || []) Object.assign(o, res(i)); return Object.assign(o, x); };
  const { varKeys, perKeys } = template(), out = {};
  // "*" = every Bambu and Generic filament for the X2D 0.4 (instantiable profiles, by their own names)
  if (names.includes('*')) names = [...new Set([...Object.keys(idx).filter(n => /^(Bambu|Generic) .* @BBL X2D 0\.4 nozzle$/.test(n) && idx[n].instantiation !== 'false'), ...names.filter(n => n !== '*')])];
  for (const n of names) {
    const r = res(n), keep = {};
    for (const k of [...varKeys, ...perKeys]) if (k in r) keep[k] = r[k];
    if (r.filament_id) keep.filament_ids = r.filament_id;
    keep.filament_settings_id = n;
    out[n] = keep;
  }
  return out;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, arg] = process.argv.slice(2);
  try {
    if (cmd === 'import-bambu') {
      const lib = JSON.parse(readFileSync(join(B, 'filaments.json'), 'utf8'));
      const names = [...new Set([...(lib.import || []), ...lib.filaments.map(f => f.base)])];
      const out = importBambu(names);
      writeFileSync(join(B, 'system_filaments.json'), JSON.stringify({ about: 'Bambu system filaments for the X2D 0.4, resolved through inherits/include: written by node lib/print-settings.js import-bambu. Do not edit; tune in filaments.json.', filaments: out }, null, 1) + '\n');
      console.log(`wrote ${Object.keys(out).length} filaments to lib/bambu/system_filaments.json`);
    } else if (cmd === 'filaments' || !cmd) {
      const c = catalogue();
      for (const f of c.filaments) console.log(`${f.id === c.default ? '*' : ' '} ${f.id.padEnd(16)} ${f.name.padEnd(28)} ${f.type || '?'}  ${f.temp || '?'} °C  max flow ${f.maxFlow ?? '?'}  ${f.tuned.length ? 'tuned: ' + f.tuned.join(', ') : 'Bambu stock'}${f.known ? '' : '  (base missing: run import-bambu)'}`);
    } else if (cmd === 'show' && arg) {
      const s = projectSettings([arg]), keys = ['filament_settings_id', 'filament_type', 'nozzle_temperature', 'filament_max_volumetric_speed', 'fan_min_speed', 'fan_max_speed', 'inherits_group', 'different_settings_to_system'];
      for (const k of keys) console.log(k.padEnd(32), JSON.stringify(s[k]));
    } else throw new Error('usage: node lib/print-settings.js filaments | show <id> | import-bambu');
  } catch (e) { console.error(e.message); process.exit(1); }
}
