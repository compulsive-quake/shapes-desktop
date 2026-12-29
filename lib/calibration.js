// Calibration plate (roadmap Phase 1e): one labelled plate per filament with the tests the printer does not do by
// itself, and the read-back that writes the results where Shapes uses them.
//   node lib/calibration.js make <filament-id>          → projects/calibration-<id>/ (models, plates.json, calibration.json)
//   node lib/calibration.js save <filament-id> temp=225 flow=16 overhang=55 bridge=30 press=0.1 slide=0.25 loose=0.4 [roll="..."]
//   node lib/calibration.js show [<filament-id>]
// Tests (all values printed on the parts as 7-segment numbers):
//   temperature tower — bands 5 °C apart (custom G-code per layer: M104 at each band); pick the best-looking band
//   flow blocks       — hollow two-wall boxes printed at rising wall speed = rising mm³/s (the filament's flow cap is
//                       lifted for this export); the fastest clean one, less 10 %, is the max volumetric speed
//   overhang fan      — wedges 30..70° from vertical; the steepest clean one sets the support threshold
//   bridges           — 10..50 mm spans; the longest clean one
//   fit coupon        — a printed Ø6 pin into holes 6 + 0..0.5 mm, an M3 screw into holes 3 + 0.1..0.6 mm, M3 nuts into
//                       hex pockets 5.5 + 0..0.4 mm: press / snug / slide / loose clearances
// Results: library/calibration.json { "<key>": [{ date, filament, nozzle, roll, values }] } (newest first; key = the
// filament's brand/line for picked filaments, so other colors of the same line inherit it, or its id). The newest
// entry's temperature and flow go into the filament's settings (print-settings.js filamentLibrary), its fit values
// into library/fit.json's profile for the filament (and become the one in use), its overhang angle into the
// printability check.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, CAL_FILE, NOZZLE, calKey, loadCal, calibrationFor, overridesFromCal } from './calibration-data.js';
export { CAL_FILE, NOZZLE, calKey, loadCal, calibrationFor, overridesFromCal };
import { nozzleKey } from './inventory.js';

const FIT_FILE = join(ROOT, 'library', 'fit.json');

export const TESTS = {
  temp: { name: 'Temperature tower', unit: '°C', pick: 'the band with the cleanest surface, sharpest corners and least stringing' },
  flow: { name: 'Flow blocks', unit: 'mm³/s', pick: 'the fastest block whose walls are still smooth and complete (no gaps, no rough or matte bands)' },
  overhang: { name: 'Overhang fan', unit: '° from vertical', pick: 'the steepest wedge whose underside is still clean (no curling or droop)' },
  bridge: { name: 'Bridges', unit: 'mm', pick: 'the longest bridge that is flat with no sagging strands' },
  press: { name: 'Pin: press fit', unit: 'mm', pick: 'the tightest hole the printed pin goes into with firm pressure and stays' },
  slide: { name: 'Pin: slide fit', unit: 'mm', pick: 'the tightest hole the pin turns and slides in freely without rattling' },
  loose: { name: 'M3 screw: clearance', unit: 'mm', pick: 'the tightest hole an M3 screw drops through freely' },
  snug: { name: 'M3 nut: pocket', unit: 'mm', pick: 'the tightest hex pocket an M3 nut presses into without forcing' },
};
export const MOIST = /PETG|TPU|PA|PC|PVA|ASA|ABS/i;   // dry these before calibrating: wet filament looks like bad settings


// ---- 7-segment numbers for labels ----
const SEGS = { 0: 'abcdef', 1: 'bc', 2: 'abged', 3: 'abgcd', 4: 'fgbc', 5: 'afgcd', 6: 'afgedc', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg', '-': 'g' };
function label(S, text, h = 5, depth = 0.6) {
  const { cube, union } = S, w = h * 0.55, t = Math.max(0.7, h * 0.16), parts = []; let x = 0;
  for (const ch of String(text)) {
    if (ch === '.') { parts.push(cube([t, t, depth]).translate([x, 0, 0])); x += t * 2.2; continue; }
    const seg = SEGS[ch]; if (!seg) { x += w * 0.6; continue; }
    const H = { a: [0, h - t, w, t], g: [0, (h - t) / 2, w, t], d: [0, 0, w, t] }, V = { f: [0, h / 2, t, h / 2], b: [w - t, h / 2, t, h / 2], e: [0, 0, t, h / 2], c: [w - t, 0, t, h / 2] };
    for (const s of seg) { const r = H[s] || V[s]; parts.push(cube([r[2], r[3], depth]).translate([x + r[0], r[1], 0])); }
    x += w + h * 0.25;
  }
  return { m: union(parts), width: x };
}
const fmt = v => (v < 1 && v > 0 ? String(+v.toFixed(2)).replace(/^0/, '') : String(v));

// ---- the models ----
export async function makeModels(S, { temps, flows }) {
  const { cube, cylinder, union, difference, Manifold, CrossSection } = S, out = {};
  // temperature tower: 7 mm bands, a 1 mm groove between bands, the temperature embossed on the front (-y) face
  const BAND = 7, W = 30, D = 12;
  let tower = [cube([W + 6, D + 6, 1]).translate([-3, -3, 0])];
  temps.forEach((t, i) => {
    const z = 1 + i * BAND;
    tower.push(difference(cube([W, D, BAND]).translate([0, 0, z]), cube([W + 2, 1.2, 0.8]).translate([-1, -0.01, z + BAND - 0.8])));
    // a small 45° overhang and a pin pair for stringing on each band
    tower.push(Manifold.extrude(CrossSection.ofPolygons([[[0, 0], [5, 0], [0, 5]]]), D).rotate([90, 0, 0]).translate([W, D, z + 0.5]));
    const lb = label(S, t, 4.2, 0.6); tower.push(lb.m.rotate([90, 0, 0]).translate([(W - lb.width) / 2, 0.01, z + 1.5]));
  });
  tower.push(cylinder(4, 1.5, 1.5, 24).translate([5, D / 2, 1 + temps.length * BAND]), cylinder(4, 1.5, 1.5, 24).translate([W - 5, D / 2, 1 + temps.length * BAND]));
  out['temp-tower.stl'] = union(tower);
  // flow block: hollow, no top; the label is printed on its own base plate in front of it
  const B = 30, H = 20;
  for (const f of flows) {
    const lb = label(S, f, 6, 0.8);
    out[`flow-${String(f).padStart(2, '0')}.stl`] = union(difference(cube([B, B, H]), cube([B - 4, B - 4, H]).translate([2, 2, 1])), cube([B, 10, 1]).translate([0, -10, 0]), lb.m.translate([(B - lb.width) / 2, -8, 1]));
  }
  // overhang fan: wedges 8 mm wide (y), 12 mm tall, leaning out to +x at the angle from vertical
  const angles = [30, 40, 45, 50, 55, 60, 65, 70];
  let fan = [cube([40, angles.length * 11 + 2, 1.2])];
  angles.forEach((a, i) => {
    const y = 2 + i * 11, run = 12 * Math.tan(a * Math.PI / 180);
    fan.push(Manifold.extrude(CrossSection.ofPolygons([[[0, 0], [6, 0], [6 + run, 12], [0, 12]]]), 8).rotate([90, 0, 0]).translate([4, y + 8, 1.2]));
    const lb = label(S, a, 4, 0.6); fan.push(lb.m.translate([4 + 6 + Math.min(run, 20) + 2, y + 2, 1.2]));
  });
  out['overhang-fan.stl'] = union(fan);
  // bridges: two pillars, a 1 mm deck between them at 8 mm, span = label
  const spans = [10, 20, 30, 40, 50];
  let br = [cube([spans[spans.length - 1] + 22, spans.length * 12 + 2, 1.2])];
  spans.forEach((s, i) => {
    const y = 2 + i * 12;
    br.push(cube([4, 6, 9]).translate([2, y, 0]), cube([4, 6, 9]).translate([6 + s, y, 0]), cube([s + 8, 6, 1]).translate([2, y, 9]));
    const lb = label(S, s, 4, 0.6); br.push(lb.m.translate([s + 12, y + 1, 1.2]));
  });
  out['bridges.stl'] = union(br);
  // fit coupon: three rows of holes (pin / M3 screw / M3 nut pocket), the clearance under each
  const pinC = [0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5], screwC = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6], nutC = [0, 0.1, 0.2, 0.3, 0.4];
  const pitch = 11, cw = pinC.length * pitch + 4;
  let plate = cube([cw, 52, 6]); const cuts = [], marks = [];
  pinC.forEach((c, i) => { cuts.push(cylinder(8, (6 + c) / 2, (6 + c) / 2, 96).translate([4 + i * pitch + 4.5, 42, -1])); const lb = label(S, fmt(c), 3, 0.5); marks.push(lb.m.translate([4 + i * pitch + 4.5 - lb.width / 2, 34, 6])); });
  screwC.forEach((c, i) => { cuts.push(cylinder(8, (3 + c) / 2, (3 + c) / 2, 64).translate([6 + i * 16, 24, -1])); const lb = label(S, fmt(c), 3, 0.5); marks.push(lb.m.translate([9 + i * 16, 22.5, 6])); });
  nutC.forEach((c, i) => { const af = 5.5 + c, r = af / Math.sqrt(3); cuts.push(cylinder(3.2, r, r, 6).rotate([0, 0, 30]).translate([6 + i * 19, 8, 6 - 3.2 + 0.01])); cuts.push(cylinder(8, 1.75, 1.75, 32).translate([6 + i * 19, 8, -1])); const lb = label(S, fmt(c), 3, 0.5); marks.push(lb.m.translate([11 + i * 19, 6.5, 6])); });
  out['fit-coupon.stl'] = union([difference(plate, union(cuts)), ...marks]);
  out['fit-pin.stl'] = union(cylinder(14, 3, 3, 96), cylinder(1, 4.5, 4.5, 96));   // stands on a small flange; nominal Ø6
  return { models: out, tests: { temp: temps, flow: flows, overhang: angles, bridge: spans, press: pinC, slide: pinC, loose: screwC, snug: nutC }, band: BAND };
}

// ---- make the project ----
export async function make(filamentId, { projects = join(ROOT, 'projects') } = {}) {
  const S = await import('./shape.js'), { filamentLibrary, systemFilaments } = await import('./print-settings.js');
  const { arrangeProject, loadLayout, saveLayout } = await import('./plates.js');
  const lib = filamentLibrary(), f = lib[filamentId]; if (!f) throw new Error(`unknown filament "${filamentId}": node lib/print-settings.js filaments`);
  const sys = systemFilaments()[f.base] || {}, num = v => +(Array.isArray(v) ? v[0] : v);
  const lo = num(f.overrides?.nozzle_temperature_range_low ?? sys.nozzle_temperature_range_low ?? 190), hi = num(f.overrides?.nozzle_temperature_range_high ?? sys.nozzle_temperature_range_high ?? 230);
  const cur = num(f.overrides?.nozzle_temperature ?? sys.nozzle_temperature ?? (lo + hi) / 2);
  // up to 7 bands, 5 °C apart, covering the maker's range around the current temperature
  let top = Math.min(hi, Math.ceil((cur + 15) / 5) * 5); const temps = [];
  for (let t = top; t >= lo && temps.length < 7; t -= 5) temps.push(t);
  const maxNow = num(f.overrides?.filament_max_volumetric_speed ?? sys.filament_max_volumetric_speed ?? 12);
  const flows = [...new Set([0.5, 0.75, 1, 1.25, 1.5, 2].map(k => Math.round(maxNow * k)))].filter(v => v >= 4 && v <= 40);
  const slug = 'calibration-' + filamentId, dir = join(projects, slug); mkdirSync(dir, { recursive: true });
  const { models, tests, band } = await makeModels(S, { temps, flows });
  const { writeFileSync: w } = await import('node:fs');
  for (const [name, m] of Object.entries(models)) S.toSTL(m, join(dir, name));
  const moist = MOIST.test(f.type || '');
  w(join(dir, 'README.md'), `# Calibration: ${f.name}\n\nOne plate of tests for ${f.name} on the ${NOZZLE} nozzle (made by Shapes, lib/calibration.js). ${moist ? '**Dry the filament first** (it takes up water, and wet filament looks like bad settings). ' : ''}Print it with Print in Bambu, then open **Calibration** (left strip) and enter what you see: Shapes writes the results into the filament's settings and the fit clearances every design uses.\n\n` +
    Object.entries(TESTS).map(([k, t]) => `- **${t.name}** (${tests[k].join(', ')} ${t.unit}): pick ${t.pick}.`).join('\n') + '\n');
  w(join(dir, 'calibration.json'), JSON.stringify({ filament: filamentId, name: f.name, nozzle: NOZZLE, made: new Date().toISOString(), tests, current: { temp: cur, flow: maxNow } }, null, 2) + '\n');
  // lay it out, then the settings: flow blocks at their speeds (wall speed = flow / (line width 0.42 x layer 0.2)),
  // everything else slow enough for any flow, the flow cap lifted, and M104 at each band of the tower
  arrangeProject(dir, { all: true, spacing: 8 });
  const L = loadLayout(dir), slow = { outer_wall_speed: '60', inner_wall_speed: '80', sparse_infill_speed: '100', internal_solid_infill_speed: '100', top_surface_speed: '60', layer_height: '0.2', enable_support: '0' };
  L.settings = { filament: filamentId, filamentOverrides: { filament_max_volumetric_speed: '45', slow_down_layer_time: '2', nozzle_temperature: String(temps[0]) } };
  L.plates.forEach((p, pi) => p.items.forEach(it => {
    const m = /^flow-(\d+)\.stl$/.exec(it.model);
    it.settings = { process: m ? { outer_wall_speed: String(Math.round(+m[1] / (0.42 * 0.2))), inner_wall_speed: String(Math.round(+m[1] / (0.45 * 0.2))), wall_loops: '2', sparse_infill_density: '0%', top_shell_layers: '0', layer_height: '0.2', enable_support: '0' } : slow };
    if (it.model === 'temp-tower.stl') p.layerGcode = temps.slice(1).map((t, i) => ({ z: +(1 + (i + 1) * band).toFixed(2), gcode: `M104 S${t}` }));
  }));
  saveLayout(dir, L);
  return { slug, dir, tests, moist, plates: L.plates.length };
}

// ---- the read-back ----
export function save(filamentId, values, { roll = '', lib } = {}) {
  const f = lib?.[filamentId] || { id: filamentId };
  const clean = {}; for (const k of Object.keys(TESTS)) if (values[k] !== undefined && values[k] !== '' && Number.isFinite(+values[k])) clean[k] = +values[k];
  if (!Object.keys(clean).length) throw new Error('no results given');
  const c = loadCal(), key = calKey(f), entry = { date: new Date().toISOString(), filament: filamentId, nozzle: nozzleKey(), roll: String(roll || '').slice(0, 200), values: clean };
  c[key] = [entry, ...(c[key] || [])].slice(0, 30);
  mkdirSync(dirname(CAL_FILE), { recursive: true }); writeFileSync(CAL_FILE, JSON.stringify(c, null, 2) + '\n');
  // fit clearances: a profile for this filament, now the one in use
  const fitVals = Object.fromEntries(['press', 'snug', 'slide', 'loose'].filter(k => k in clean).map(k => [k, clean[k]]));
  if (Object.keys(fitVals).length) {
    let d = {}; try { d = JSON.parse(readFileSync(FIT_FILE, 'utf8')); } catch {}
    const prof = `${nozzleKey()}/${filamentId}`; d.profiles = { ...(d.profiles || {}), [prof]: { ...(d.profiles?.[prof] || {}), ...fitVals } }; d.use = prof;
    writeFileSync(FIT_FILE, JSON.stringify(d, null, 2) + '\n');
  }
  return entry;
}
// Should this filament be calibrated (again)? never / old / the print log keeps failing with it
export function calStatus(f, { failures = 0 } = {}) {
  const e = calibrationFor(f);
  if (!e) return { state: 'never', text: 'not calibrated yet' };
  const days = (Date.now() - Date.parse(e.date)) / 864e5;
  if (failures >= 2) return { state: 'redo', text: `calibrated ${Math.round(days)} days ago, but ${failures} recent prints with it had problems: calibrate again`, entry: e };
  if (e.nozzle !== nozzleKey()) return { state: 'redo', text: `calibrated for another nozzle (${e.nozzle}, now ${nozzleKey()}): calibrate again after the swap`, entry: e };
  return { state: 'ok', text: `calibrated ${new Date(e.date).toLocaleDateString()}`, entry: e };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [cmd, id, ...rest] = process.argv.slice(2);
  if (cmd === 'make' && id) { const r = await make(id); console.log(`made projects/${r.slug}: ${Object.keys(r.tests).length} tests on ${r.plates} plate(s)${r.moist ? ' (dry the filament first)' : ''}`); }
  else if (cmd === 'save' && id) {
    const kv = Object.fromEntries(rest.map(a => a.split('=')).filter(a => a.length === 2));
    const { filamentLibrary } = await import('./print-settings.js');
    console.log('saved', JSON.stringify(save(id, kv, { roll: kv.roll, lib: filamentLibrary() }).values));
  } else if (cmd === 'show') {
    const c = loadCal();
    for (const [k, list] of Object.entries(c)) if (!id || k === id || list.some(e => e.filament === id)) for (const e of list) console.log(`${k}  ${e.date.slice(0, 10)}  ${e.nozzle}  ${JSON.stringify(e.values)}${e.roll ? '  roll: ' + e.roll : ''}`);
    if (!Object.keys(c).length) console.log('no calibrations yet');
  } else console.log('node lib/calibration.js make <filament-id> | save <filament-id> temp=.. flow=.. overhang=.. bridge=.. press=.. snug=.. slide=.. loose=.. [roll=..] | show [id]');
}
