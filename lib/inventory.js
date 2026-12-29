// Inventory (roadmap Phase 1f): the spools and nozzles on hand, shared by every project, in library/inventory.json:
//   { "filaments": { "<filament id>": { spools, slot: "A1".."D4" | "ext" | "", note } },
//     "nozzles": [{ id, d, material: "stainless" | "hardened", type: "standard" | "highflow", count, hours, abrasiveHours, note }],
//     "installed": { "left": "<nozzle id>", "right": "<nozzle id>", "at": "<iso date of the last swap>" } }
// The X2D's sliced profiles here are 0.4 mm (lib/bambu/project_settings.config). Advice functions are pure and used by
// the printability report, the export check, the Inventory window and the chat agent.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const INV_FILE = join(ROOT, 'library', 'inventory.json');
export const ABRASIVE = /(-CF|-GF|CF\b|GF\b|carbon|glass|wood|glow|metal)/i;
export const SLOT = /^([A-D][1-4]|ext)?$/;

const DEFAULT = { filaments: {}, nozzles: [{ id: 'hs01-0.4', d: 0.4, material: 'hardened', type: 'standard', count: 2, hours: 0, abrasiveHours: 0, note: 'X2D stock HS01 (one per side)' }], installed: { left: 'hs01-0.4', right: 'hs01-0.4', at: null } };
export function loadInventory() {
  try { const d = JSON.parse(readFileSync(INV_FILE, 'utf8')); return { extrusion: Array.isArray(d.extrusion) ? d.extrusion : [], tslotParts: d.tslotParts && typeof d.tslotParts === 'object' ? d.tslotParts : {}, filaments: d.filaments || {}, nozzles: Array.isArray(d.nozzles) ? d.nozzles : DEFAULT.nozzles, installed: d.installed || DEFAULT.installed }; }
  catch { return JSON.parse(JSON.stringify(DEFAULT)); }
}
export function saveInventory(inv) {
  const out = { filaments: {}, nozzles: [], installed: {} };
  for (const [id, f] of Object.entries(inv.filaments || {})) {
    if (!/^[a-z0-9][a-z0-9-]{0,60}$/.test(id)) continue;
    const spools = Math.max(0, Math.min(99, Math.round(+f.spools || 0))), slot = SLOT.test(f.slot || '') ? f.slot || '' : '';
    if (spools || slot || f.note) out.filaments[id] = { spools, slot, note: String(f.note || '').slice(0, 300) };
  }
  for (const n of inv.nozzles || []) {
    const d = +n.d; if (![0.2, 0.4, 0.6, 0.8].includes(d)) continue;
    out.nozzles.push({ id: String(n.id || `${n.material === 'stainless' ? 'ss' : 'hs'}-${d}-${n.type || 'standard'}`).slice(0, 40), d, material: n.material === 'stainless' ? 'stainless' : 'hardened', type: n.type === 'highflow' ? 'highflow' : 'standard',
      count: Math.max(0, Math.round(+n.count || 0)), hours: Math.max(0, +n.hours || 0), abrasiveHours: Math.max(0, +n.abrasiveHours || 0), note: String(n.note || '').slice(0, 300) });
  }
  const ids = new Set(out.nozzles.map(n => n.id));
  for (const side of ['left', 'right']) if (ids.has(inv.installed?.[side])) out.installed[side] = inv.installed[side];
  out.installed.at = inv.installed?.at || null;
  // T-slot stock (Phase 1k): bars on hand { profile, length (mm), count } and connector / hardware counts by connector id
  out.extrusion = (inv.extrusion || []).filter(e => e && /^[0-9A-Za-z-]{3,12}$/.test(e.profile) && +e.length > 0).map(e => ({ profile: e.profile, length: Math.round(+e.length), count: Math.max(1, Math.round(+e.count || 1)), ...(e.note ? { note: String(e.note).slice(0, 200) } : {}) }));
  out.tslotParts = Object.fromEntries(Object.entries(inv.tslotParts || {}).filter(([k, v]) => /^[a-z0-9-]{2,40}$/.test(k) && +v > 0).map(([k, v]) => [k, Math.round(+v)]));
  mkdirSync(dirname(INV_FILE), { recursive: true }); writeFileSync(INV_FILE, JSON.stringify(out, null, 2) + '\n');
  return out;
}
// a nozzle swap: records when, so calibrations for the old nozzle size are flagged
export function swapNozzle(side, id) { const inv = loadInventory(); if (!inv.nozzles.some(n => n.id === id)) throw new Error('no such nozzle'); inv.installed[side] = id; inv.installed.at = new Date().toISOString(); return saveInventory(inv); }
export const installed = (inv = loadInventory()) => ({ left: inv.nozzles.find(n => n.id === inv.installed.left), right: inv.nozzles.find(n => n.id === inv.installed.right) });
// the nozzle key calibrations are stored under (lib/calibration-data.js NOZZLE is the default)
export const nozzleKey = (inv = loadInventory()) => `x2d-${installed(inv).left?.d ?? 0.4}`;

// Material advice for one part from its name, named pieces and job: flexible → TPU, takes load / outdoor → PETG, else PLA.
// Prefers filaments on hand and calibrated. lib = filamentLibrary(), calibrated(f) → bool.
export function materialFor(model, { features = [], lib = {}, inv = loadInventory(), calibrated = () => false } = {}) {
  const name = model.toLowerCase(), words = name + ' ' + features.map(f => f.name.toLowerCase()).join(' ');
  let want = 'PLA', why = 'a display or low-stress part: PLA prints easiest and sharpest';
  if (/gasket|seal|foot|feet|bumper|grip|tyre|tire|damper|tpu|flex|strap/.test(words)) { want = 'TPU'; why = 'it has to flex or grip: TPU'; }
  else if (features.some(f => f.load) || /mount|bracket|clip|hinge|arm|hook|outdoor|clamp|holder/.test(words)) { want = 'PETG'; why = features.some(f => f.load) ? 'it takes load: PETG is tougher and less brittle than PLA' : 'a mount or clip that takes load or sits outdoors: PETG'; }
  const score = f => (inv.filaments[f.id]?.spools > 0 ? 2 : 0) + (calibrated(f) ? 1 : 0) + (f.mine ? 0.5 : 0);
  const cands = Object.values(lib).filter(f => String(f.type || '').toUpperCase().startsWith(want) && !/support/i.test(f.name)).sort((a, b) => score(b) - score(a));
  const pick = cands[0];
  return { want, why, filament: pick?.id || null, onHand: !!(pick && inv.filaments[pick.id]?.spools > 0), calibrated: !!(pick && calibrated(pick)) };
}

// Problems with the nozzles for this export: abrasive filament on stainless, a fine preset without a 0.2 mm nozzle
// installed, the profiles are for 0.4 mm but another size is installed, worn nozzles.
export function nozzleCheck({ filaments = [], presets = [], inv = loadInventory() } = {}) {
  const out = [], ins = installed(inv), sides = [ins.left, ins.right].filter(Boolean);
  if (sides.some(n => n.d !== 0.4)) out.push({ kind: 'nozzle', text: `a ${sides.find(n => n.d !== 0.4).d} mm nozzle is installed, but Shapes slices for 0.4 mm: swap back, or set the nozzle in Bambu Studio before printing` });
  const abrasive = filaments.filter(f => ABRASIVE.test(`${f.type} ${f.name}`));
  if (abrasive.length && sides.some(n => n.material === 'stainless')) out.push({ kind: 'nozzle', text: `${abrasive.map(f => f.name).join(', ')} is abrasive: print it on the hardened steel nozzle, not stainless` });
  if (presets.includes('fine') && !inv.nozzles.some(n => n.d === 0.2 && n.count > 0)) out.push({ kind: 'nozzle-buy', text: 'fine detail (keycap legends, small text) prints much better with a 0.2 mm nozzle; none is owned yet' });
  for (const n of sides) { const lim = n.material === 'stainless' ? 400 : 1500; if (n.hours > lim || n.abrasiveHours > 300) out.push({ kind: 'wear', text: `the ${n.d} mm ${n.material} nozzle has ${Math.round(n.hours)} h (${Math.round(n.abrasiveHours)} h abrasive): check it for wear and replace if the prints get rough` }); }
  return out;
}

export function summary(lib = {}) {
  const inv = loadInventory(), ins = installed(inv);
  const fil = Object.entries(inv.filaments).filter(([, f]) => f.spools > 0).map(([id, f]) => `${lib[id]?.name || id} x${f.spools}${f.slot ? ' (' + f.slot + ')' : ''}`);
  return `Inventory (library/inventory.json, the Inventory window): nozzles installed left ${ins.left ? `${ins.left.d} mm ${ins.left.material}` : '?'}, right ${ins.right ? `${ins.right.d} mm ${ins.right.material}` : '?'}; owned ${inv.nozzles.map(n => `${n.count}x ${n.d} mm ${n.material} ${n.type}`).join(', ')}. Spools on hand: ${fil.join(', ') || 'none entered yet'}.`;
}
