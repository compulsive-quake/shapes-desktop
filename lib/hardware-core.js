// Hardware dimensions and fit clearances (roadmap Phase 1d). No imports: loaded by node and by the page.
//
// Every size here is the part's real (nominal) size. What gets cut into a print is that size plus a clearance from
// FIT, picked by how the two should go together:
//   press   — pushed in by hand or a vice and stays (magnets, bearings, pins)
//   snug    — goes in with a little force, no play (nut traps, servo bodies)
//   slide   — moves freely without rattling (shafts, lids, slots)
//   loose   — drops in (clearance holes for screws)
// The numbers are added to a diameter (holes, round pockets) or to a width (slots, rectangular pockets), in mm.
// Defaults are for a Bambu X2D with a 0.4 mm nozzle in PLA / PETG; Phase 1e's calibration plate measures them per
// printer, nozzle and filament and stores them in library/fit.json, which overrides these key by key.

export const DEFAULT_FIT = { press: 0.1, snug: 0.2, slide: 0.35, loose: 0.5 };

// Metric screws: thread d, clearance hole for the thread (before fit), tap = hole to cut threads into plastic with
// the screw itself, socket cap head d x h, countersunk head d (90°), button head d x h, hex key.
export const SCREWS = {
  M2: { d: 2, tap: 1.7, cap: [3.8, 2], csk: 4.4, button: [3.5, 1.1] },
  'M2.5': { d: 2.5, tap: 2.2, cap: [4.5, 2.5], csk: 5.5, button: [4.4, 1.4] },
  M3: { d: 3, tap: 2.6, cap: [5.5, 3], csk: 6.3, button: [5.7, 1.65] },
  M4: { d: 4, tap: 3.5, cap: [7, 4], csk: 8.4, button: [7.6, 2.2] },
  M5: { d: 5, tap: 4.4, cap: [8.5, 5], csk: 10.4, button: [9.5, 2.75] },
  M6: { d: 6, tap: 5.3, cap: [10, 6], csk: 12.6, button: [10.5, 3.3] },
  M8: { d: 8, tap: 7.1, cap: [13, 8], csk: 16.8, button: [14, 4.4] },
  // inch sizes (ASME B18.3), in mm; the flat heads are 82°
  '#2-56': { d: 2.18, tap: 1.9, cap: [3.56, 2.18], csk: 5, button: [4.17, 1.17] },
  '#4-40': { d: 2.84, tap: 2.5, cap: [4.65, 2.84], csk: 6.48, button: [5.41, 1.5] },
  '#6-32': { d: 3.51, tap: 3, cap: [5.74, 3.51], csk: 7.8, button: [6.65, 1.85] },
  '#8-32': { d: 4.17, tap: 3.6, cap: [6.86, 4.17], csk: 9.12, button: [7.92, 2.21] },
  '#10-24': { d: 4.83, tap: 4.2, cap: [7.92, 4.83], csk: 10.44, button: [9.17, 2.57] },
  '#10-32': { d: 4.83, tap: 4.2, cap: [7.92, 4.83], csk: 10.44, button: [9.17, 2.57] },
  '1/4-20': { d: 6.35, tap: 5.6, cap: [9.53, 6.35], csk: 13.49, button: [11.1, 3.35] },
  '5/16-18': { d: 7.94, tap: 7, cap: [11.91, 7.94], csk: 16.66, button: [13.89, 4.22] },
  '3/8-16': { d: 9.53, tap: 8.4, cap: [14.29, 9.53], csk: 19.84, button: [16.66, 5.05] },
};
// Hex nuts: across flats, thickness (regular and nylock).
export const NUTS = {
  M2: { af: 4, h: 1.6, nylock: 2.8 },
  'M2.5': { af: 5, h: 2, nylock: 3.5 },
  M3: { af: 5.5, h: 2.4, nylock: 4 },
  M4: { af: 7, h: 3.2, nylock: 5 },
  M5: { af: 8, h: 4, nylock: 5 },
  M6: { af: 10, h: 5, nylock: 6 },
  M8: { af: 13, h: 6.5, nylock: 8 },
  '#2-56': { af: 4.76, h: 1.6 },
  '#4-40': { af: 6.35, h: 2.4, nylock: 3.6 },
  '#6-32': { af: 7.94, h: 2.8, nylock: 4.4 },
  '#8-32': { af: 8.73, h: 3.2, nylock: 6 },
  '#10-24': { af: 9.53, h: 3.2, nylock: 6 },
  '#10-32': { af: 9.53, h: 3.2, nylock: 6 },
  '1/4-20': { af: 11.11, h: 5.6, nylock: 7.9 },
  '5/16-18': { af: 12.7, h: 6.7, nylock: 8.7 },
  '3/8-16': { af: 14.29, h: 8.3, nylock: 11.5 },
};
// Flat washers: inner d, outer d, thickness (ISO 7089; inch sizes SAE).
export const WASHERS = {
  M2: [2.2, 5, 0.3], 'M2.5': [2.7, 6, 0.5], M3: [3.2, 7, 0.5], M4: [4.3, 9, 0.8], M5: [5.3, 10, 1], M6: [6.4, 12, 1.6], M8: [8.4, 16, 1.6],
  '#4-40': [3.2, 7.9, 0.8], '#6-32': [4, 9.5, 1.2], '#8-32': [4.8, 11.1, 1.2], '#10-24': [5.6, 12.7, 1.2], '#10-32': [5.6, 12.7, 1.2],
  '1/4-20': [7.1, 15.9, 1.7], '5/16-18': [8.7, 17.5, 1.7], '3/8-16': [10.3, 20.6, 1.7],
};
// Hex bolt heads: across flats, height. Keys: hex key for cap, button, flat and set screws (inch keys as their name).
const HEX_HEADS = { M2: [4, 1.4], 'M2.5': [5, 1.7], M3: [5.5, 2], M4: [7, 2.8], M5: [8, 3.5], M6: [10, 4], M8: [13, 5.3],
  '#4-40': [4.76, 1.5], '#6-32': [6.35, 2.4], '#8-32': [6.35, 2.8], '#10-24': [7.94, 3], '#10-32': [7.94, 3], '1/4-20': [11.11, 4.1], '5/16-18': [12.7, 5.4], '3/8-16': [14.29, 6.2] };
const KEYS = { M2: [1.5, 1.3, 1.3, 0.9], 'M2.5': [2, 1.5, 1.5, 1.3], M3: [2.5, 2, 2, 1.5], M4: [3, 2.5, 2.5, 2], M5: [4, 3, 3, 2.5], M6: [5, 4, 4, 3], M8: [6, 5, 5, 4],
  '#2-56': ['5/64', '0.050', '0.050', '0.035'], '#4-40': ['3/32', '1/16', '1/16', '0.050'], '#6-32': ['7/64', '5/64', '5/64', '1/16'], '#8-32': ['9/64', '3/32', '3/32', '5/64'],
  '#10-24': ['5/32', '1/8', '1/8', '3/32'], '#10-32': ['5/32', '1/8', '1/8', '3/32'], '1/4-20': ['3/16', '5/32', '5/32', '1/8'], '5/16-18': ['1/4', '3/16', '3/16', '5/32'], '3/8-16': ['5/16', '7/32', '7/32', '3/16'] };
// Heat-set inserts (CNC Kitchen / Ruthex sizes): hole d x depth to print. The hole is the insert's own spec, not
// plus a fit clearance: it is meant to be smaller than the insert. Wall around it at least 1.6 mm.
export const INSERTS = {
  M2: { hole: 3.2, depth: 4, od: 3.6 },
  'M2.5': { hole: 3.6, depth: 4.5, od: 4.0 },
  M3: { hole: 4.0, depth: 5.7, od: 4.6, short: { hole: 4.0, depth: 3.0 } },
  M4: { hole: 5.6, depth: 8.1, od: 6.3 },
  M5: { hole: 6.4, depth: 9.5, od: 7.1 },
};
// Hobby servos: body w x d x h (h = bottom to the mounting tab's underside + tab thickness + top), tab length (tip to
// tip), tab thickness, tab underside height from the body bottom, mounting hole spacing (centre to centre along the
// length), hole d, output shaft offset from the body's near end (centre), shaft spline teeth / d.
export const SERVOS = {
  sg90: { name: 'SG90 / MG90S micro', body: [22.5, 12.2, 22.7], tab: { length: 32.2, t: 2.5, z: 15.9 }, holes: { spacing: 27.5, d: 2.0 }, shaft: { offset: 5.9, d: 4.8, teeth: 21, above: 4 } },
  mg996r: { name: 'MG996R / MG995 standard', body: [40.7, 19.7, 42.9], tab: { length: 54.5, t: 2.5, z: 26.8 }, holes: { spacing: 49.5, rows: 10, d: 4.5 }, shaft: { offset: 10, d: 5.9, teeth: 25, above: 5.6 } },
  ds3218: { name: 'DS3218 20 kg', body: [40, 20, 40.5], tab: { length: 54.5, t: 2.5, z: 27.5 }, holes: { spacing: 49.5, rows: 10, d: 4.5 }, shaft: { offset: 10, d: 5.9, teeth: 25, above: 5 } },
};
// Ball bearings: bore x outer x width.
export const BEARINGS = {
  '623': [3, 10, 4], '624': [4, 13, 5], '625': [5, 16, 5], '626': [6, 19, 6], '608': [8, 22, 7], '688': [8, 16, 5],
  MR52: [2, 5, 2.5], MR63: [3, 6, 2.5], MR85: [5, 8, 2.5], MR105: [5, 10, 4], MR115: [5, 11, 4], '6800': [10, 19, 5], '6001': [12, 28, 8],
};
// Round neodymium magnets: d x h (common sizes; any other size works through magnetPocket(d, h)).
export const MAGNETS = { '3x2': [3, 2], '5x2': [5, 2], '6x2': [6, 2], '6x3': [6, 3], '8x2': [8, 2], '8x3': [8, 3], '10x2': [10, 2], '10x3': [10, 3], '12x3': [12, 3] };

// fit(kind, table) → mm to add. table = DEFAULT_FIT merged with library/fit.json's profile.
export const fitOf = (kind, table = DEFAULT_FIT) => {
  if (typeof kind === 'number') return kind;
  const v = (table || DEFAULT_FIT)[kind] ?? DEFAULT_FIT[kind];
  if (v === undefined) throw new Error(`unknown fit "${kind}": press, snug, slide, loose or a number`);
  return v;
};

// One line per thing, for the chat agent's context and `node lib/hardware.js list`.
export function catalogue(table = DEFAULT_FIT) {
  const f = k => `+${fitOf(k, table)}`;
  return [
    `Fit (added to the real size): press ${f('press')}, snug ${f('snug')}, slide ${f('slide')}, loose ${f('loose')} mm`,
    `Inch screws and nuts (same calls, e.g. screwHole('1/4-20', 10)): ${Object.keys(SCREWS).filter(k => k[0] !== 'M').join(', ')}`,
    `Screws: ${Object.entries(SCREWS).filter(([k]) => k[0] === 'M').map(([k, s]) => `${k} (clearance Ø${(s.d + fitOf('loose', table)).toFixed(2)}, tap Ø${s.tap}, cap head Ø${s.cap[0]}×${s.cap[1]}, csk Ø${s.csk})`).join('; ')}`,
    `Nuts (across flats × h): ${Object.entries(NUTS).filter(([k]) => k[0] === 'M').map(([k, n]) => `${k} ${n.af}×${n.h}`).join(', ')}`,
    `Heat-set inserts (hole Ø × depth): ${Object.entries(INSERTS).map(([k, n]) => `${k} ${n.hole}×${n.depth}`).join(', ')}`,
    `Servos: ${Object.entries(SERVOS).map(([k, s]) => `${k} ${s.name} body ${s.body.join('×')}, holes ${s.holes.spacing} apart Ø${s.holes.d}`).join('; ')}`,
    `Bearings (bore×OD×w): ${Object.entries(BEARINGS).map(([k, b]) => `${k} ${b.join('×')}`).join(', ')}`,
    `Magnets (d×h): ${Object.keys(MAGNETS).join(', ')}`,
  ];
}

// ---- the hardware catalogue: one id per item, for assembly.json ("hardware": "m3x10-button") and the Hardware window ----
// Ids: <size>x<length>-cap | -button | -flat | -hex | -set, <size>-nut | -nylock | -washer | -insert | -insert-short,
// bearing-<name>, magnet-<d>x<h>. Sizes m2..m8, or inch as no4-40, 1-4-20, 5-16-18 (a "/" reads the same as "-", "#4-40"
// as no4-40) with lengths in inches: 1-4-20x1-2-cap is a 1/4"-20 x 1/2" cap screw, 1-1-4 is 1 1/4".
//
// Frame of an item in an assembly: centred on its own origin like a "shape", axis z. A screw's head is at +z ("drive":
// "-z" turns it round: head at -z). Its overall length is the nominal length plus the head (cap, button, hex), or just the
// nominal length (flat, set). `seat` = z of the face the head pulls against, so a screw with its head on a face at
// height s (head up) goes at z = s - seat. hardwarePart(id, { at, dir }) works that out.
export const HW_KINDS = { cap: 'Socket head cap screws', button: 'Button head screws', flat: 'Flat head screws', hex: 'Hex bolts', set: 'Set screws (grub)',
  nut: 'Hex nuts', nylock: 'Nylock nuts', washer: 'Washers', insert: 'Heat-set inserts', bearing: 'Ball bearings', magnet: 'Magnets' };
export const HW_GROUP = { nut: 'Nuts', nylock: 'Nuts', washer: 'Washers', insert: 'Inserts', bearing: 'Bearings', magnet: 'Magnets' };   // anything else is a screw
export const SCREW_KINDS = ['cap', 'button', 'flat', 'hex', 'set'];
const MM_LEN = [3, 4, 5, 6, 8, 10, 12, 14, 16, 18, 20, 25, 30, 35, 40, 45, 50, 60], IN_LEN = ['1/8', '3/16', '1/4', '5/16', '3/8', '1/2', '5/8', '3/4', '1', '1-1/4', '1-1/2', '2'];
const inches = s => { const p = String(s).split('-'); return p.reduce((t, q) => { const [a, b] = q.split('/'); return t + (b ? a / b : +a); }, 0); };
const isInch = size => size[0] !== 'M';
const slugSize = size => size.toLowerCase().replace('#', 'no').replace('/', '-');
const lenId = l => String(l).replace('/', '-');
const r2 = v => Math.round(v * 100) / 100;
const sizeLabel = size => size.includes('/') ? size.replace('-', '"-') : size, lenLabel = l => String(l).replace('-', ' ') + '"';
// lengths sold for a size: from about its diameter up to 10 x
export const lengthsFor = size => { const d = SCREWS[size].d; return isInch(size) ? IN_LEN.filter(l => inches(l) * 25.4 >= d && inches(l) * 25.4 <= d * 12) : MM_LEN.filter(l => l >= d && l <= d * 12); };
export const hasKind = (size, kind) => !!(kind === 'hex' ? HEX_HEADS : kind === 'washer' ? WASHERS : kind === 'insert' ? INSERTS : kind === 'nut' ? NUTS : kind === 'nylock' ? { [size]: NUTS[size]?.nylock } : SCREWS)[size];
export const hardwareId = (kind, size, length) => SCREW_KINDS.includes(kind) ? `${slugSize(size)}x${lenId(length)}-${kind}` : kind === 'bearing' ? 'bearing-' + size.toLowerCase() : kind === 'magnet' ? 'magnet-' + size : `${slugSize(size)}-${kind}`;

const SIZES = Object.fromEntries(Object.keys(SCREWS).map(s => [slugSize(s), s]));
const cache = new Map();
// Everything about one item, or null when the id is not known: { id, kind, group, name, size, system, length (mm), d, total
// (overall height), seat, head, headH, key, af, bore, od, grams }
export function hardware(id) {
  const k = String(id || '').trim().toLowerCase().replace(/^#/, 'no').replace(/[\s"]/g, '').replace(/\//g, '-').replace(/-csk$/, '-flat');
  if (!cache.has(k)) cache.set(k, read(k));
  return cache.get(k);
}
function read(k) {
  let m;
  const done = o => { const h = { id: k, group: HW_GROUP[o.kind] || 'Screws', ...o }; let V = 0; const P = hardwareTris(h); for (let i = 0; i < P.length; i += 9) V += (P[i] * (P[i + 4] * P[i + 8] - P[i + 5] * P[i + 7]) - P[i + 1] * (P[i + 3] * P[i + 8] - P[i + 5] * P[i + 6]) + P[i + 2] * (P[i + 3] * P[i + 7] - P[i + 4] * P[i + 6])) / 6; h.grams = r2(V * (o.kind === 'insert' ? 8.5 : o.kind === 'magnet' ? 7.5 : 7.85) / 1000); return h; };
  if ((m = /^bearing-(.+)$/.exec(k))) { const key = Object.keys(BEARINGS).find(b => b.toLowerCase() === m[1].replace(/zz$|-?2rs$/, '')); if (!key) return null; const [bore, od, w] = BEARINGS[key]; return done({ kind: 'bearing', size: key, system: 'metric', name: `${key} bearing (${bore} x ${od} x ${w} mm)`, bore, od, d: od, total: w }); }
  if ((m = /^magnet-([\d.]+)x([\d.]+)$/.exec(k))) { const d = +m[1], h = +m[2]; return d > 0 && h > 0 ? done({ kind: 'magnet', size: `${d}x${h}`, system: 'metric', name: `Magnet ${d} x ${h} mm`, od: d, d, total: h }) : null; }
  if ((m = /^(.+?)-(nut|nylock|washer|insert-short|insert)$/.exec(k))) {
    const size = SIZES[m[1]]; if (!size) return null;
    const base = { size, system: isInch(size) ? 'inch' : 'metric', bore: SCREWS[size].d }, kind = m[2].replace('-short', ''), L = sizeLabel(size);
    if (!hasKind(size, kind)) return null;
    if (kind === 'washer') { const [bore, od, t] = WASHERS[size]; return done({ ...base, kind, name: `${L} washer`, bore, od, d: od, total: t }); }
    if (kind === 'insert') { const i = INSERTS[size], s = m[2] === 'insert-short' ? i.short : i; return s ? done({ ...base, kind, name: `${L} heat-set insert${s === i ? '' : ', short'}`, od: i.od, d: i.od, total: s.depth, hole: s.hole }) : null; }
    const n = NUTS[size]; return done({ ...base, kind, name: `${L} ${kind === 'nut' ? 'hex nut' : 'nylock nut'}`, af: n.af, d: r2(n.af * 2 / Math.sqrt(3)), total: kind === 'nut' ? n.h : n.nylock });
  }
  if ((m = /^(.+?)x([\d.-]+)-(cap|button|flat|hex|set)$/.exec(k))) {
    const size = SIZES[m[1]], kind = m[3]; if (!size || !hasKind(size, kind)) return null;
    const inch = isInch(size), raw = inch ? IN_LEN.find(l => lenId(l) === m[2]) : m[2], length = inch ? (raw ? r2(inches(raw) * 25.4) : 0) : +raw;
    if (!(length >= 1 && length <= 300)) return null;
    const s = SCREWS[size], sc = { cap: s.cap, button: s.button, flat: [s.csk, (s.csk - s.d) / 2 / (inch ? Math.tan(41 * Math.PI / 180) : 1)], hex: HEX_HEADS[size], set: [s.d, 0] }[kind];
    if (kind === 'flat' && length <= sc[1]) return null;
    const outside = kind === 'flat' || kind === 'set' ? 0 : sc[1], total = r2(length + outside), key = KEYS[size][{ cap: 0, button: 1, flat: 2, set: 3 }[kind]];
    return done({ kind, size, system: inch ? 'inch' : 'metric', length, name: `${inch ? `${sizeLabel(size)} x ${lenLabel(raw)}` : size + ' x ' + length} ${{ cap: 'socket head cap screw', button: 'button head screw', flat: 'flat head screw', hex: 'hex bolt', set: 'set screw' }[kind]}`,
      d: s.d, total, seat: r2(total / 2 - outside), head: sc[0], headH: r2(sc[1]), ...(kind === 'hex' ? { af: sc[0] } : { key: inch ? key + '"' : key + ' mm', keyMm: inch ? r2(inches(key) * 25.4) : key }) });
  }
  return null;
}

// The item as triangles (flat xyz array, outward faces), in the frame above; flip = head at -z. No threads: the shank is
// the thread's outside. Rings of points from one end round to the other, each a circle or a hexagon.
export function hardwareTris(h, flip = false) {
  const N = 48, T = h.total / 2, hexR = (af, i) => af / 2 / Math.cos(((i * 360 / N + 30) % 60 - 30) * Math.PI / 180);
  const c = (z, d) => ({ z, r: () => d / 2 }), x = (z, af) => ({ z, r: i => hexR(af, i) });
  let rings, loop = false;
  if (h.kind === 'magnet') rings = [c(-T, h.od), c(T, h.od)];
  else if (h.kind === 'nut' || h.kind === 'nylock') { loop = true; const top = h.kind === 'nylock' ? T - h.total * 0.25 : T; rings = [c(-T, h.bore), x(-T, h.af), x(top, h.af), ...(top < T ? [c(top, h.af * 0.94), c(T, h.af * 0.86)] : []), c(T, h.bore)]; }
  else if (h.bore) { loop = true; rings = [c(-T, h.bore), c(-T, h.od), c(T, h.od), c(T, h.bore)]; }
  else {
    const tip = Math.min(h.d * 0.12, 0.6), s = h.kind === 'set' || h.kind === 'flat' ? T - h.headH : h.seat;
    rings = [c(-T, h.d - 2 * tip), c(-T + tip, h.d)];
    if (h.kind === 'set') rings.push(c(T, h.d));
    else if (h.kind === 'flat') rings.push(c(s, h.d), c(T, h.head));
    else if (h.kind === 'hex') rings.push(c(s, h.d), x(s, h.af), x(T, h.af));
    else if (h.kind === 'cap') rings.push(c(s, h.d), c(s, h.head), c(T, h.head));
    else { const R = (h.head * h.head / 4 + h.headH * h.headH) / (2 * h.headH); rings.push(c(s, h.d), c(s, h.head)); for (const f of [0.3, 0.55, 0.75, 0.9]) { const z = h.headH * f; rings.push(c(s + z, 2 * Math.sqrt(Math.max(0, R * R - (z + R - h.headH) ** 2)))); } rings.push(c(T, h.keyMm * 1.35)); }
    if (h.keyMm) rings.push(x(T, h.keyMm), x(T - Math.max(Math.min(h.headH, h.total) * 0.55, h.kind === 'set' ? Math.min(h.d * 0.6, h.total * 0.5) : 0), h.keyMm));
  }
  const out = [], sg = flip ? -1 : 1, pt = (g, i) => { const a = (i % N) * 2 * Math.PI / N, r = g.r(i % N); return [r * Math.cos(a), sg * r * Math.sin(a), sg * g.z]; };   // a half turn about x: no mirroring
  for (let k = 0; k < rings.length - (loop ? 0 : 1); k++) { const a = rings[k], b = rings[(k + 1) % rings.length]; for (let i = 0; i < N; i++) { const p = pt(a, i), q = pt(a, i + 1), r = pt(b, i + 1), t = pt(b, i); out.push(...p, ...q, ...r, ...p, ...r, ...t); } }
  if (!loop) { const a = rings[0], b = rings[rings.length - 1]; for (let i = 0; i < N; i++) { out.push(0, 0, sg * a.z, ...pt(a, i + 1), ...pt(a, i)); out.push(0, 0, sg * b.z, ...pt(b, i), ...pt(b, i + 1)); } }
  return new Float32Array(out);
}

// Fields for an assembly.json part: the item with its head seated at `at` (a nut, washer, bearing, magnet: its middle) and
// the head pointing along `dir` (assembly frame). { component, hardware, pos, rot }
export function hardwarePart(id, { at = [0, 0, 0], dir = [0, 0, 1] } = {}) {
  const h = hardware(id); if (!h) throw new Error(`no hardware "${id}": node lib/hardware.js find <words>`);
  const l = Math.hypot(...dir) || 1, u = dir.map(v => v / l), off = h.seat || 0, deg = 180 / Math.PI;
  return { component: true, hardware: h.id, pos: at.map((v, i) => +(v - u[i] * off).toFixed(3)), rot: [0, +(Math.acos(Math.max(-1, Math.min(1, u[2]))) * deg).toFixed(3), +(Math.atan2(u[1], u[0]) * deg).toFixed(3)] };
}

// every catalogue item (metric and inch), and a word search over ids and names
let all = null;
export function hardwareList() {
  if (all) return all;
  const ids = [];
  for (const size of Object.keys(SCREWS)) {
    for (const kind of SCREW_KINDS) if (hasKind(size, kind)) for (const l of lengthsFor(size)) ids.push(hardwareId(kind, size, l));
    for (const kind of ['nut', 'nylock', 'washer', 'insert']) if (hasKind(size, kind)) ids.push(hardwareId(kind, size));
    if (INSERTS[size]?.short) ids.push(slugSize(size) + '-insert-short');
  }
  for (const b of Object.keys(BEARINGS)) ids.push(hardwareId('bearing', b));
  for (const g of Object.keys(MAGNETS)) ids.push(hardwareId('magnet', g));
  return all = ids.map(hardware).filter(Boolean);
}
export function findHardware(words) {
  const w = String(words || '').toLowerCase().split(/[\s,]+/).filter(Boolean);
  return hardwareList().filter(h => { const t = `${h.id} ${h.name} ${h.group} ${HW_KINDS[h.kind]} ${h.system} ${h.system === 'inch' ? 'imperial' : ''}`.toLowerCase(); return w.every(x => t.includes(x)); });
}
