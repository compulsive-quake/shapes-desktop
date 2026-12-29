// Cutters for bought hardware (roadmap Phase 1d), for shape scripts:
//   import { screwHole, nutTrap, insertHole, servoPocket, bearingSeat, magnetPocket, fit } from '../../lib/hardware.js';
//   part = difference(part, screwHole('M3', 12, { head: 'cap' }).translate([x, y, top]));
// Every cutter is a Manifold to subtract. Its axis is z and its entry is at z = 0: it goes down into the part (to
// -depth), and a head / counterbore sits just below z = 0 with an extra 0.01 mm above it so the cut breaks through
// cleanly. Translate it to the face it enters and rotate it for other directions.
// Sizes come from lib/hardware-core.js; clearances from the fit table (DEFAULT_FIT, overridden per printer / nozzle /
// filament by library/fit.json, written by Phase 1e's calibration plate). `node lib/hardware.js list` prints it all.
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Manifold, cube, cylinder, union } from './shape.js';
import { SCREWS, NUTS, INSERTS, SERVOS, BEARINGS, MAGNETS, DEFAULT_FIT, fitOf, catalogue, hardware, hardwarePart, findHardware } from './hardware-core.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIT_FILE = join(ROOT, 'library', 'fit.json');
const SEG = 48, EPS = 0.01;

// library/fit.json: { "profiles": { "default": { press, snug, slide, loose }, "x2d-0.4/petg": { ... } }, "use": "default" }
export function fitTable(profile) {
  let t = { ...DEFAULT_FIT };
  try {
    if (existsSync(FIT_FILE)) {
      const f = JSON.parse(readFileSync(FIT_FILE, 'utf8')), p = f.profiles || {};
      Object.assign(t, p.default || {}, p[profile || process.env.SHAPES_FIT || f.use] || {});
    }
  } catch {}
  return t;
}
let table = fitTable();
export const fit = kind => fitOf(kind, table);
export const useFit = profile => { table = fitTable(profile); return table; };

const rod = (d, h, segs = SEG) => cylinder(h, d / 2, d / 2, segs);
const down = (m, depth) => m.translate([0, 0, -depth]);
const pick = (tbl, key, what) => { const v = tbl[key] || tbl[String(key).toUpperCase()]; if (!v) throw new Error(`unknown ${what} "${key}": ${Object.keys(tbl).join(', ')}`); return v; };

// Screw hole: depth = how far the thread goes in. head: 'cap' (counterbore), 'csk' (90° countersink), 'button', null.
// thread: 'loose' (passes through), 'tap' (screw cuts its own thread in plastic), or a fit name / number.
// headDepth: counterbore depth (default the head's height + 0.3 so it sits below the surface).
export function screwHole(size, depth, { head = null, thread = 'loose', headDepth } = {}) {
  const s = pick(SCREWS, size, 'screw');
  const d = thread === 'tap' ? s.tap : s.d + fit(thread);
  let m = down(rod(d, depth + EPS), depth);
  if (head === 'cap' || head === 'button') {
    const [hd, hh] = head === 'cap' ? s.cap : s.button, h = headDepth ?? hh + 0.3, D = hd + fit('loose');
    m = union(m, down(rod(D, h + EPS), h));
  } else if (head === 'csk') {
    const D = s.csk + fit('snug'), h = (D - d) / 2;   // 90°: depth = radius difference
    m = union(m, cylinder(h + EPS, d / 2, D / 2 + EPS, SEG).translate([0, 0, -h]));
  }
  return m;
}

// Hex nut trap: depth below the entry face (default the nut's height + 0.2). side: true = the nut slides in from +x
// (a slot out to x = slot mm, default 20). nylock: use the nylock height.
export function nutTrap(size, { depth, nylock = false, side = false, slot = 20, fitKind = 'snug' } = {}) {
  const n = pick(NUTS, size, 'nut'), af = n.af + fit(fitKind), h = depth ?? (nylock ? n.nylock : n.h) + 0.2;
  const hex = cylinder(h + EPS, af / Math.sqrt(3), af / Math.sqrt(3), 6).rotate([0, 0, 30]);   // flats facing ±y
  let m = down(hex, h);
  if (side) m = union(m, cube([slot, af, h + EPS]).translate([0, -af / 2, -h]));
  return m;
}

// Heat-set insert hole (the insert's own hole size, no extra clearance) plus a 0.5 mm lead-in chamfer.
export function insertHole(size, { short = false, extra = 1 } = {}) {
  const ins = pick(INSERTS, size, 'insert'), s = short && ins.short ? ins.short : ins, depth = s.depth + extra;
  return union(down(rod(s.hole, depth + EPS), depth), cylinder(0.5 + EPS, s.hole / 2, s.hole / 2 + 0.5 + EPS, SEG).translate([0, 0, -0.5]));
}

// Servo pocket for a servo dropped in from above with its tabs resting on the part's top face (z = 0): the body goes
// down to -(tab.z) below, the tabs sit in a shallow recess of depth tabRecess (default 0 = tabs on the surface), and
// screw holes (tap size for M2 / M3 self-tapping) go down screwDepth. Body length along x, shaft end at +x.
export function servoPocket(model = 'sg90', { tabRecess = 0, screwDepth = 8, cable = true } = {}) {
  const s = pick(SERVOS, model, 'servo'), c = fit('snug');
  const [L, W] = s.body, bodyDepth = s.tab.z + tabRecess;
  let m = cube([L + c, W + c, bodyDepth + EPS]).translate([-(L + c) / 2, -(W + c) / 2, -bodyDepth]);
  if (tabRecess > 0) m = union(m, cube([s.tab.length + c, W + c, tabRecess + EPS]).translate([-(s.tab.length + c) / 2, -(W + c) / 2, -tabRecess]));
  const hd = s.holes.d <= 2.2 ? 1.7 : s.holes.d <= 3.5 ? 2.6 : 3.4;   // self-tapping pilot for the servo's own screws
  const xs = [-s.holes.spacing / 2, s.holes.spacing / 2], ys = s.holes.rows ? [-s.holes.rows / 2, s.holes.rows / 2] : [0];
  for (const x of xs) for (const y of ys) m = union(m, rod(hd, screwDepth + EPS).translate([x, y, -tabRecess - screwDepth]));
  if (cable) m = union(m, cube([6, 4, bodyDepth + EPS]).translate([-L / 2 - 3, -2, -bodyDepth]));   // lead exit at -x
  return m;
}

// Bearing seat: a press-fit pocket for the outer race (depth = bearing width unless given) with a smaller through
// hole (lip) so the bearing cannot fall through. lip: 0 = no lip, pocket only.
export function bearingSeat(name, { depth, lip = 1.5, fitKind = 'press', through = 10 } = {}) {
  const [, od, w] = pick(BEARINGS, name, 'bearing'), h = depth ?? w;
  let m = down(rod(od + fit(fitKind), h + EPS, 96), h);
  if (lip > 0) m = union(m, down(rod(od - 2 * lip, through + h + EPS, 96), h + through));
  return m;
}

// Magnet pocket: press fit by default. name '6x3' or (d, h).
export function magnetPocket(d, h, { fitKind = 'press', extraDepth = 0.1 } = {}) {
  if (typeof d === 'string') [d, h] = pick(MAGNETS, d, 'magnet');
  const depth = h + extraDepth; return down(rod(d + fit(fitKind), depth + EPS), depth);
}

// A shaft / peg hole: d is the shaft's real diameter.
export const shaftHole = (d, depth, fitKind = 'slide') => down(rod(d + fit(fitKind), depth + EPS), depth);

export { SCREWS, NUTS, INSERTS, SERVOS, BEARINGS, MAGNETS, DEFAULT_FIT, hardware, hardwarePart };

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [cmd = 'list'] = process.argv.slice(2);
  if (cmd === 'list') console.log(catalogue(table).join('\n'));
  else if (cmd === 'fit') console.log(JSON.stringify(table, null, 2), existsSync(FIT_FILE) ? `\n(from ${FIT_FILE})` : '\n(defaults: no library/fit.json yet)');
  else if (cmd === 'show') console.log(JSON.stringify(hardware(process.argv[3]), null, 2));
  else if (cmd === 'find') { const r = findHardware(process.argv.slice(3).join(' ')); for (const h of r.slice(0, 80)) console.log(`  ${h.id.padEnd(24)} ${h.name}`); console.log(r.length > 80 ? `  ... ${r.length} in all: add a word` : `  ${r.length} found`); }
  else console.log('node lib/hardware.js list | fit | find <words> ("m3 button 10", "1/4-20 nut") | show <id>');
}
