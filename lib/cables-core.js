// Cables through moving joints (roadmap Phase 1i). Shared by the viewer's Assembly view and lib/cables.js (node).
//
// assembly.json (and its variants) may have a top-level "cables" list next to "parts":
//   { "id": "vrx-sma", "name": "VRX antenna lead",
//     "type": "sma-rg178",                 one of CABLE_TYPES (diameter, minimum bend radius, connector, stock lengths)
//     "wires": 4,                          how many separate wires run together (with "type": "silicone-28" = 4 x 28 AWG);
//                                          the bundle's Ø follows from it and the view draws every wire
//     "length": 305,                       optional: the cable you have or plan to buy (mm); without it Shapes recommends one
//     "from": { "part": "vrx", "at": [x, y, z], "dir": [0, 0, 1] },   where it plugs in, in that part's own coordinates
//     "to":   { "part": "patch", "at": [x, y, z], "dir": [0, -1, 0] }, (the same frame as the part's STL / shape);
//                                          dir = the way the cable leaves the connector (optional, default: straight
//                                          towards the next point)
//     "via": [ { "part": "turret", "at": [0, 0, 20], "kind": "hole", "d": 9 },     a pass-through hole (Ø) it goes through
//              { "part": "base", "at": [0, 0, 8], "kind": "coil", "r": 12, "axis": [0, 0, 1], "turns": 2 },  a service coil
//              { "part": "arm", "at": [5, 0, 30], "kind": "clip" } ],          a clip / guide that holds it
//     "d": 2.0, "minBend": 12,             optional overrides of the type's numbers (d = the whole bundle)
//     "note": "..." }
// Points belong to parts, so they move with the joints. The cable is drawn through its points; its spare length sags
// (or winds into a coil). Checks at every pose of the joints it crosses: stretched, bent tighter than its minimum radius,
// connector too big for a hole, a lot of twist (slip ring), far from the axis, no room for the slack. lib/cables.js adds
// rubbing / pinching (cable inside a printed part).
import { placements, apply, jointsOf } from './assembly-core.js';

// d = cable Ø, minBend = minimum bend radius (dynamic: it moves), conn = largest connector Ø (what must fit through a hole),
// lead = straight length out of the connector before it may bend, stock = lengths sold (mm)
export const CABLE_TYPES = {
  'sma-rg178':   { name: 'SMA extension, RG178 (1.8 mm)', d: 1.8, minBend: 10, conn: 8, lead: 12, stock: [100, 150, 200, 254, 305, 500] },
  'sma-rg316':   { name: 'SMA extension, RG316 (2.5 mm)', d: 2.5, minBend: 15, conn: 8, lead: 12, stock: [100, 150, 200, 305, 500, 1000] },
  'sma-rg402':   { name: 'SMA semi-rigid RG402 (3.6 mm)', d: 3.6, minBend: 25, conn: 8, lead: 15, stock: [100, 150, 200, 305] },
  'ufl-113':     { name: 'U.FL / IPEX pigtail, 1.13 mm coax', d: 1.13, minBend: 6, conn: 6.5, lead: 5, stock: [50, 80, 100, 150, 200] },
  'servo-26awg': { name: 'Servo lead / extension, 3 x 26 AWG', d: 2.6, minBend: 6, conn: 8, lead: 8, wires: 3, stock: [100, 150, 200, 300, 500, 1000] },
  'servo-22awg': { name: 'Heavy servo lead, 3 x 22 AWG', d: 3.4, minBend: 8, conn: 9, lead: 10, wires: 3, stock: [150, 200, 300, 500] },
  'jst-sh-4':    { name: 'JST-SH 4-pin lead (28 AWG)', d: 2.4, minBend: 5, conn: 5, lead: 5, wires: 4, stock: [50, 100, 150, 200, 300] },
  'ribbon-10':   { name: 'Ribbon cable, 10 way', d: 1.2, minBend: 3, conn: 14, lead: 6, stock: [] },
  'usb-c':       { name: 'USB-C cable', d: 3.8, minBend: 20, conn: 8.5, lead: 18, stock: [150, 300, 500, 1000] },
};
// single hook-up wire by size: outside Ø with its insulation (mm, usual listings; makers differ by about 0.1-0.2) as
// silicone-<awg> (soft, thick insulation), pvc-<awg> (ordinary hook-up wire, UL1007) and thin-<awg> (thin-wall PVC / PTFE)
export const WIRE_OD = {
  silicone: { name: 'Silicone wire', bend: 2.5, od: { 30: 0.8, 28: 1.2, 26: 1.5, 24: 1.6, 22: 1.7, 20: 1.8, 18: 2.3, 16: 3, 14: 3.5, 12: 4.5, 10: 5.5 } },
  pvc: { name: 'PVC hook-up wire', bend: 4, od: { 30: 1.1, 28: 1.2, 26: 1.3, 24: 1.4, 22: 1.6, 20: 1.8, 18: 2.1, 16: 2.4 } },
  thin: { name: 'Thin-wall wire', bend: 4, od: { 32: 0.6, 30: 0.7, 28: 0.8, 26: 0.95, 24: 1.1, 22: 1.25, 20: 1.45, 18: 1.7 } },
};
for (const [k, w] of Object.entries(WIRE_OD)) for (const [awg, d] of Object.entries(w.od)) CABLE_TYPES[`${k}-${awg}`] = { name: `${w.name} ${awg} AWG`, d, minBend: Math.max(2, Math.round(d * w.bend * 2) / 2), conn: d, lead: 3, stock: [], awg: +awg };

// where n equal wires sit in a round bundle, in wire diameters from its middle: a ring up to 6, else rings round a middle one
export function bundle(n) {
  n = Math.max(1, Math.min(40, Math.round(n) || 1));
  const at = []; let ring = n < 7 ? 0 : 1;
  if (n === 1) at.push([0, 0]);
  else if (n < 7) { const r = 0.5 / Math.sin(Math.PI / n); for (let i = 0; i < n; i++) at.push([r * Math.cos(2 * Math.PI * i / n), r * Math.sin(2 * Math.PI * i / n)]); }
  else for (at.push([0, 0]); at.length < n; ring++) { const m = Math.min(6 * ring, n - at.length); for (let i = 0; i < m; i++) at.push([ring * Math.cos(2 * Math.PI * i / m), ring * Math.sin(2 * Math.PI * i / m)]); }
  return { at, d: 1 + 2 * Math.max(...at.map(p => Math.hypot(p[0], p[1]))) };
}

const sub = (a, b) => [a[0]-b[0], a[1]-b[1], a[2]-b[2]], add = (a, b) => [a[0]+b[0], a[1]+b[1], a[2]+b[2]];
const mul = (a, s) => [a[0]*s, a[1]*s, a[2]*s], dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
const len = a => Math.hypot(a[0], a[1], a[2]), unit = a => { const l = len(a) || 1; return [a[0]/l, a[1]/l, a[2]/l]; };
const cross = (a, b) => [a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0]];
const v3 = v => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
const r1 = v => Math.round(v * 10) / 10, r2 = v => Math.round(v * 100) / 100;

// { cables, errors }: usable cables with the type's numbers filled in
export function normalizeCables(raw, parts) {
  const cables = [], errors = [], ids = new Set(parts.map(p => p.id));
  const end = (e, what, id) => { if (!e || !ids.has(e.part)) { errors.push(`cable "${id}": ${what} part "${e?.part}" is not in the assembly`); return null; } if (!v3(e.at)) { errors.push(`cable "${id}": ${what} needs "at": [x, y, z]`); return null; } return { part: e.part, at: e.at.slice(), ...(v3(e.dir) && len(e.dir) > 0 ? { dir: unit(e.dir) } : {}) }; };
  (Array.isArray(raw?.cables) ? raw.cables : []).forEach((c, i) => {
    const id = String(c?.id || `cable-${i + 1}`), t = CABLE_TYPES[c?.type] || null;
    if (c?.type && !t) errors.push(`cable "${id}": unknown type "${c.type}" (known: ${Object.keys(CABLE_TYPES).join(', ')}); using d / minBend from the cable`);
    const from = end(c?.from, 'from', id), to = end(c?.to, 'to', id); if (!from || !to) return;
    const via = []; for (const v of Array.isArray(c.via) ? c.via : []) { const e = end(v, 'via', id); if (e) via.push({ ...e, kind: ['hole', 'coil', 'clip', 'guide'].includes(v.kind) ? v.kind : 'guide', ...(Number.isFinite(v.d) ? { d: v.d } : {}), ...(Number.isFinite(v.r) ? { r: v.r } : {}), ...(v3(v.axis) ? { axis: unit(v.axis) } : {}), turns: Number.isFinite(v.turns) ? v.turns : 2 }); }
    // a wire type gives the Ø of one wire, the other types that of the whole cable; "d" is always the whole cable
    const wires = Math.max(1, Math.min(40, Math.round(+c.wires) || t?.wires || 1)), b = bundle(wires), d = +c.d || (t ? r2(t.awg ? t.d * b.d : t.d) : 2), conn = t?.awg ? d : t?.conn;
    const typeName = t?.awg ? (wires > 1 ? `${wires} x ${t.name[0].toLowerCase()}${t.name.slice(1)}`.replace('pVC', 'PVC') : t.name) : t?.name || (wires > 1 ? `${wires} wires` : 'cable');
    cables.push({ id, name: String(c.name || typeName || id), type: c.type || '', typeName, d, wires, wireD: r2(d / b.d), minBend: +c.minBend || t?.minBend || 10, conn: +c.conn || conn || d, lead: +c.lead || t?.lead || 5, stock: t?.stock || [], length: Number.isFinite(c.length) && c.length > 0 ? c.length : null, from, to, via, note: String(c.note || '') });
  });
  return { cables, errors };
}

// the cable's route at one pose: anchors, the straight lead out of each connector, the via points, in the assembly frame
export function route(c, place) {
  const P = (e, k) => { const m = place.get(e.part); return { part: e.part, p: apply(m, e.at), dir: e.dir ? unit(sub(apply(m, add(e.at, e.dir)), apply(m, e.at))) : null, ...k }; };
  const a = P(c.from, { kind: 'end' }), b = P(c.to, { kind: 'end' }), mids = c.via.map(v => P(v, { kind: v.kind, via: v, axis: v.axis ? unit(sub(apply(place.get(v.part), add(v.at, v.axis)), apply(place.get(v.part), v.at))) : null }));
  const firstNext = (mids[0] || b).p, lastPrev = (mids[mids.length - 1] || a).p;
  const la = add(a.p, mul(a.dir || unit(sub(firstNext, a.p)), c.lead)), lb = add(b.p, mul(b.dir || unit(sub(lastPrev, b.p)), c.lead));
  return [a, { p: la, kind: 'lead', part: a.part }, ...mids, { p: lb, kind: 'lead', part: b.part }, b];
}
const pathLen = pts => { let s = 0; for (let i = 1; i < pts.length; i++) s += len(sub(pts[i].p, pts[i - 1].p)); return s; };

// bends at the route's corners: the tightest radius that fits there (a corner of angle t needs R x tan(t/2) of straight
// cable on each side; half of each neighbouring stretch is available)
export function bends(c, pts) {
  const out = [];
  for (let i = 1; i < pts.length - 1; i++) {
    const u = sub(pts[i].p, pts[i - 1].p), w = sub(pts[i + 1].p, pts[i].p), lu = len(u), lw = len(w); if (lu < 1e-6 || lw < 1e-6) continue;
    const th = Math.acos(Math.max(-1, Math.min(1, dot(u, w) / lu / lw))); if (th < 0.05) continue;
    const avail = Math.min(pts[i - 1].kind === 'end' ? lu : lu / 2, pts[i + 1].kind === 'end' ? lw : lw / 2), rmax = avail / Math.tan(th / 2);
    out.push({ i, kind: pts[i].kind, angle: r1(th * 180 / Math.PI), rmax: r1(rmax), tight: rmax < c.minBend });
  }
  return out;
}

// the joints a cable crosses: those that move one of its points against the others
export function crossedJoints(c, parts) {
  const byId = new Map(parts.map(p => [p.id, p])), chain = id => { const s = []; for (let p = byId.get(id); p; p = byId.get(p.parent)) if (p.joint) s.push(p.id); return s; };
  const sets = [c.from, ...c.via, c.to].map(e => new Set(chain(e.part))), all = new Set(sets.flatMap(s => [...s]));
  return jointsOf(parts).filter(j => all.has(j.id) && !sets.every(s => s.has(j.id)));
}
// poses to try: each crossed joint through its range (13 steps) with the others at their opening value, plus every
// combination of the ends of up to three crossed joints
export function poses(c, parts) {
  const js = crossedJoints(c, parts), out = [{}];
  for (const j of js) for (let k = 0; k <= 12; k++) out.push({ [j.id]: j.min + (j.max - j.min) * k / 12 });
  const few = js.slice(0, 3);
  for (let m = 0; m < 1 << few.length; m++) { const v = {}; few.forEach((j, i) => { v[j.id] = m & (1 << i) ? j.max : j.min; }); out.push(v); }
  return out;
}
export const stockFor = (c, need) => c.stock.find(s => s >= need * 1.1 + 10) || null;

// A connector whose cable leaves it at a sharp angle: the way to point it instead. The bend right after the connector's
// straight lead is taken at every pose for directions up to 75° from how it sits now (15° steps, in the part's own frame);
// the best counts when the worst bend gets at least 20° gentler. Small tilts win over large ones that gain little.
export function mountAngle(c, which, parts, ps = poses(c, parts)) {
  const e = c[which]; if (!e.dir) return null;
  const d0 = unit(e.dir), far = [];   // where the cable goes next, seen from the connector's part, at every pose
  for (const v of ps) { const place = placements(parts, v), pts = route(c, place), q = which === 'from' ? pts[2] : pts[pts.length - 3], other = c.via.length ? q : which === 'from' ? pts[pts.length - 2] : pts[1]; far.push(apply(invRigid(place.get(e.part)), other.p)); }
  const worst = d => { const tip = add(e.at, mul(d, c.lead)); return Math.max(...far.map(q => { const w = sub(q, tip), l = len(w); return l < 1e-6 ? 0 : Math.acos(Math.max(-1, Math.min(1, dot(d, w) / l))) * 180 / Math.PI; })); };
  const was = worst(d0); if (was < 60) return null;
  const u = unit(cross(d0, Math.abs(d0[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0])), w = cross(d0, u); let best = null;
  for (let t = 15; t <= 75; t += 15) for (let a = 0; a < 360; a += 15) {
    const s = Math.sin(t * Math.PI / 180), k = Math.cos(t * Math.PI / 180), ca = Math.cos(a * Math.PI / 180), sa = Math.sin(a * Math.PI / 180);
    const d = [0, 1, 2].map(i => d0[i] * k + (u[i] * ca + w[i] * sa) * s), b = worst(d), cost = b + t * 0.3;
    if (!best || cost < best.cost - 1e-6) best = { d, t, b, cost, side: [0, 1, 2].map(i => u[i] * ca + w[i] * sa) };
  }
  if (!best || was - best.b < 20) return null;
  const ax = best.side.map(Math.abs), i = ax.indexOf(Math.max(...ax)), dir = best.d.map(x => Math.round(x * 100) / 100 + 0);
  return { end: which, part: e.part, tilt: best.t, was: r1(was), now: r1(best.b), dir, text: `the cable leaves the connector on ${e.part} in a ${Math.round(was)}° bend at the worst pose: tilt the connector ${best.t}° towards ${best.side[i] < 0 ? '-' : '+'}${'xyz'[i]} (a ${best.t}° wedge under its mount, dir [${dir.join(', ')}] in the part's own frame) and it is ${Math.round(best.b)}°` };
}

// everything about one cable over the whole range of its joints
export function analyze(c, parts, blockedAt = null) {
  const js = crossedJoints(c, parts), ps = poses(c, parts), issues = [], tips = [];
  let need = 0, worst = {}, least = Infinity, tightBend = null, bendPose = null;
  for (const v of ps) {
    const place = placements(parts, v), pts = route(c, place), L = pathLen(blockedAt ? detour(c, pts, blockedAt(place)) : pts);
    if (L > need) { need = L; worst = v; } least = Math.min(least, L);
    for (const b of bends(c, pts)) if (b.tight && (!tightBend || b.rmax < tightBend.rmax)) { tightBend = b; bendPose = v; }
  }
  const length = c.length || stockFor(c, need), coilCap = c.via.filter(v => v.kind === 'coil').reduce((s, v) => s + 2 * Math.PI * (v.r || 10) * (v.turns || 2), 0);
  const poseText = v => Object.entries(v).map(([id, x]) => `${js.find(j => j.id === id)?.name || id} ${r1(x)}${js.find(j => j.id === id)?.type === 'slide' ? ' mm' : '°'}`).join(', ') || 'the opening pose';
  if (c.length && c.length < need) issues.push({ level: 'bad', text: `${c.length} mm is too short: it is stretched tight at ${poseText(worst)}, where it needs ${r1(need)} mm` });
  else if (c.length && c.length < need * 1.05) issues.push({ level: 'warn', text: `${c.length} mm leaves only ${r1(c.length - need)} mm spare at ${poseText(worst)}` });
  if (!c.length) tips.push(length ? `needs ${r1(need)} mm at the worst point (${poseText(worst)}): buy ${length} mm${length === 305 ? ' (12 in)' : length === 254 ? ' (10 in)' : ''}` : `needs ${r1(need)} mm at the worst point (${poseText(worst)}): cut ${Math.ceil(need * 1.1 / 10) * 10} mm or more`);
  if (tightBend) issues.push({ level: 'warn', text: `bends tighter than its ${c.minBend} mm minimum radius (about ${tightBend.rmax} mm, ${tightBend.angle}°) at the ${tightBend.kind === 'lead' ? 'connector' : tightBend.kind} near point ${tightBend.i}, at ${poseText(bendPose)}: move the point or angle the connector towards the next one` });
  for (const v of c.via) if (v.kind === 'hole' && v.d && v.d < c.conn + 0.5) issues.push({ level: 'bad', text: `the ${c.conn} mm connector will not pass through the Ø${v.d} hole in ${v.part}: make it Ø${r1(c.conn + 1)} or a slot, or route before fitting the connector` });
  for (const v of c.via) if (v.kind === 'hole' && v.d && v.d < c.d + 0.6) issues.push({ level: 'bad', text: `the Ø${v.d} hole in ${v.part} is too tight for a Ø${c.d} cable` });
  // slack that comes and goes as the joint moves: room for it (a coil / service loop) and where it goes
  const swing = need - least;
  if (swing > 15 && coilCap < swing) tips.push(`the length it needs changes by ${r1(swing)} mm over the range: leave a service loop${coilCap ? ' (the coil holds about ' + r1(coilCap) + ' mm)' : ''} with room to move, or route nearer the axis`);
  for (const j of js) {
    if (j.type !== 'rotate') continue;
    const span = j.max - j.min;
    if (span >= 360) issues.push({ level: 'warn', text: `${j.name} turns ${span}°: a cable across it winds up; use a slip ring (or a rotary joint for RF) instead` });
    // distance of the route from the joint's axis at the opening pose
    // where the route crosses the joint: the two points either side of it (one on a part the joint moves, one not)
    const byId = new Map(parts.map(p => [p.id, p])), moves = id => { for (let p = byId.get(id); p; p = byId.get(p.parent)) if (p.id === j.id) return true; return false; };
    const pts = route(c, placements(parts, {})), off = p => { const d = sub(p.p, j.origin); return len(sub(d, mul(unit(j.axis), dot(d, unit(j.axis))))); };
    let far = 0; for (let i = 1; i < pts.length; i++) if (moves(pts[i].part) !== moves(pts[i - 1].part)) far = Math.max(far, off(pts[i]), off(pts[i - 1]));
    if (span > 90 && far > 25) tips.push(`it crosses ${j.name} ${r1(far)} mm from the axis: through a hole on the axis it would need less length and twist instead of wrapping`);
    else if (span > 90) tips.push(`crosses ${j.name} near the axis (${r1(far)} mm): it twists by up to ${span}° there, fine for ${c.typeName.toLowerCase().includes('sma') || c.typeName.toLowerCase().includes('coax') ? 'coax with this much free length' : 'flexible leads'}${span > 270 ? ', but keep the free length long' : ''}`);
  }
  for (const e of ['from', 'to']) { const m = mountAngle(c, e, parts, ps); if (m) tips.push(m.text); }
  for (const v of c.via) if (v.kind === 'hole') tips.push(`round the edges of the hole in ${v.part} (≥ 1 mm) so the cable does not chafe`);
  return { id: c.id, name: c.name, need: r1(need), least: r1(least), worst, length, given: !!c.length, joints: js.map(j => j.id), issues, tips, ok: !issues.some(i => i.level === 'bad') };
}

// ---- keeping the cable out of solid parts ----
// A part's solid as a voxel grid in its own frame (cell mm): columns sampled twice per cell along x and y, each column's
// crossings with the triangles paired up into solid spans; a cell is solid when any span touches it (so thin walls count).
export function voxelGrid(pos, cell = 2) {
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], pos[i + k]); mx[k] = Math.max(mx[k], pos[i + k]); }
  if (!(mn[0] < Infinity)) return null;
  const o = mn.map(v => v - cell), n = [0, 1, 2].map(k => Math.ceil((mx[k] - mn[k]) / cell) + 3);
  const sub = cell / 2, sx = n[0] * 2, sy = n[1] * 2, cols = new Array(sx * sy);
  for (let i = 0; i < pos.length; i += 9) {
    const ax = pos[i], ay = pos[i+1], az = pos[i+2], bx = pos[i+3], by = pos[i+4], bz = pos[i+5], cx = pos[i+6], cy = pos[i+7], cz = pos[i+8];
    const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy); if (Math.abs(det) < 1e-12) continue;
    const i0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - o[0]) / sub - 0.5)), i1 = Math.min(sx - 1, Math.floor((Math.max(ax, bx, cx) - o[0]) / sub - 0.5));
    const j0 = Math.max(0, Math.ceil((Math.min(ay, by, cy) - o[1]) / sub - 0.5)), j1 = Math.min(sy - 1, Math.floor((Math.max(ay, by, cy) - o[1]) / sub - 0.5));
    for (let ii = i0; ii <= i1; ii++) for (let jj = j0; jj <= j1; jj++) {
      const x = o[0] + (ii + 0.5) * sub, y = o[1] + (jj + 0.5) * sub;
      const l1 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / det, l2 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / det, l3 = 1 - l1 - l2;
      if (l1 < 0 || l2 < 0 || l3 < 0) continue;
      (cols[ii * sy + jj] ||= []).push(l1 * az + l2 * bz + l3 * cz);
    }
  }
  const solid = new Uint8Array(n[0] * n[1] * n[2]);
  for (let ii = 0; ii < sx; ii++) for (let jj = 0; jj < sy; jj++) {
    const zs = cols[ii * sy + jj]; if (!zs || zs.length < 2) continue;
    zs.sort((a, b) => a - b);
    const ci = ii >> 1, cj = jj >> 1;
    for (let k = 0; k + 1 < zs.length; k += 2) {
      const k0 = Math.max(0, Math.floor((zs[k] - o[2]) / cell)), k1 = Math.min(n[2] - 1, Math.floor((zs[k + 1] - o[2]) / cell));
      for (let kk = k0; kk <= k1; kk++) solid[(ci * n[1] + cj) * n[2] + kk] = 1;
    }
  }
  // grown by one cell (face neighbours), so the cable's centre keeps about a cell off every surface and its tube clears it
  const grown = solid.slice(), nz = n[2], ny = n[1];
  for (let i = 0; i < n[0]; i++) for (let j = 0; j < ny; j++) for (let k = 0; k < nz; k++) { const c = (i * ny + j) * nz + k; if (!solid[c]) continue;
    if (i > 0) grown[c - ny * nz] = 1; if (i < n[0] - 1) grown[c + ny * nz] = 1; if (j > 0) grown[c - nz] = 1; if (j < ny - 1) grown[c + nz] = 1; if (k > 0) grown[c - 1] = 1; if (k < nz - 1) grown[c + 1] = 1; }
  return { o, n, cell, solid: grown, min: mn.map(v => v - cell), max: mx.map(v => v + cell) };
}
const gridHas = (g, x, y, z) => { const i = Math.floor((x - g.o[0]) / g.cell), j = Math.floor((y - g.o[1]) / g.cell), k = Math.floor((z - g.o[2]) / g.cell);
  return i >= 0 && j >= 0 && k >= 0 && i < g.n[0] && j < g.n[1] && k < g.n[2] && g.solid[(i * g.n[1] + j) * g.n[2] + k] === 1; };
// inverse of a rigid 4x4 (column-major)
export function invRigid(m) { const t = [m[12], m[13], m[14]]; return [m[0], m[4], m[8], 0, m[1], m[5], m[9], 0, m[2], m[6], m[10], 0, -(m[0]*t[0] + m[1]*t[1] + m[2]*t[2]), -(m[4]*t[0] + m[5]*t[1] + m[6]*t[2]), -(m[8]*t[0] + m[9]*t[1] + m[10]*t[2]), 1]; }
// blocked(q) for one pose: grids = Map(part id -> voxelGrid), place = placements(); a world point inside any part
export function solidsAt(grids, place) {
  const list = [];
  for (const [id, g] of grids) { const m = place.get(id); if (!g || !m) continue;
    const inv = invRigid(m), lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let c = 0; c < 8; c++) { const w = apply(m, [c & 1 ? g.max[0] : g.min[0], c & 2 ? g.max[1] : g.min[1], c & 4 ? g.max[2] : g.min[2]]); for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], w[k]); hi[k] = Math.max(hi[k], w[k]); } }
    list.push({ id, g, inv, lo, hi }); }
  const f = (q, skip) => { for (const s of list) { if (skip && skip.includes(s.id)) continue; if (q[0] < s.lo[0] || q[1] < s.lo[1] || q[2] < s.lo[2] || q[0] > s.hi[0] || q[1] > s.hi[1] || q[2] > s.hi[2]) continue;
    const l = apply(s.inv, q); if (gridHas(s.g, l[0], l[1], l[2])) return s.id; } return null; };
  f.parts = list.map(s => s.id);
  return f;
}
// the separate wires of a bundle along its drawn middle line (points as [x, y, z]): each keeps its place in the bundle,
// carried along without twisting; one wire = the line itself
export function wireLines(points, c) {
  if (!(c.wires > 1)) return [points];
  const P = points.filter((p, i) => !i || len(sub(p, points[i - 1])) > 1e-4); if (P.length < 2) return [points];
  const at = bundle(c.wires).at, out = at.map(() => []); let u = null;
  P.forEach((p, i) => {
    const t = unit(sub(P[Math.min(P.length - 1, i + 1)], P[Math.max(0, i - 1)]));
    let w = u || cross(t, Math.abs(t[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]); w = sub(w, mul(t, dot(w, t)));
    if (len(w) < 1e-3) w = cross(t, Math.abs(t[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]);
    u = unit(w); const v = cross(t, u);
    at.forEach(([a, b], k) => out[k].push(add(add(p, mul(u, a * c.wireD)), mul(v, b * c.wireD))));
  });
  return out;
}

// where the cable may touch parts on purpose: its connectors and what it passes through
const freeZones = (c, pts) => pts.filter(p => p.kind !== 'lead').map(p => ({ p: p.p, part: p.part, r: p.kind === 'end' ? c.lead + 2 : p.kind === 'hole' ? Math.max(c.d, p.via.d || 0) / 2 + 4 : p.kind === 'coil' ? (p.via.r || 10) + 4 : c.d + 4 }));
// a path from a to b that keeps out of solids: straight when it can, else A* on a 3 mm lattice (26 neighbours) round
// the solids, pulled tight (each point to the farthest one it sees). [] = keep the straight line (no way found).
function clearPath(a, b, hit, step = 3, limit = 25000) {
  const clear = (p, q) => { const d = sub(q, p), n = Math.max(1, Math.ceil(len(d) / 0.75)); for (let k = 1; k < n; k++) if (hit(add(p, mul(d, k / n)))) return false; return true; };
  if (clear(a, b)) return [b];
  const D = len(sub(b, a)), pad = Math.max(40, D * 0.6), lo = [0, 1, 2].map(k => Math.min(a[k], b[k]) - pad), hi = [0, 1, 2].map(k => Math.max(a[k], b[k]) + pad);
  const N = [0, 1, 2].map(k => Math.ceil((hi[k] - lo[k]) / step) + 1), key = (i, j, k) => (i * N[1] + j) * N[2] + k;
  const at = (i, j, k) => [lo[0] + i * step, lo[1] + j * step, lo[2] + k * step];
  const cellOf = p => p.map((v, k) => Math.max(0, Math.min(N[k] - 1, Math.round((v - lo[k]) / step))));
  const s = cellOf(a), t = cellOf(b), tk = key(...t), blockedC = new Map(), midC = new Map();
  const isBlocked = (i, j, k) => { const kk = key(i, j, k); let v = blockedC.get(kk); if (v === undefined) { v = !!hit(at(i, j, k)); blockedC.set(kk, v); } return v; };
  const h = (i, j, k) => Math.hypot(i - t[0], j - t[1], k - t[2]);
  const g = new Map([[key(...s), 0]]), from = new Map(), heap = [[h(...s), key(...s), ...s]];
  const push = e => { heap.push(e); let i = heap.length - 1; while (i) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
  let found = false, n = 0;
  while (heap.length && n++ < limit) {
    const [, k0, i, j, k] = pop(); if (k0 === tk) { found = true; break; }
    const g0 = g.get(k0);
    for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) for (let dk = -1; dk <= 1; dk++) {
      if (!di && !dj && !dk) continue; const a2 = i + di, b2 = j + dj, c2 = k + dk;
      if (a2 < 0 || b2 < 0 || c2 < 0 || a2 >= N[0] || b2 >= N[1] || c2 >= N[2]) continue;
      const kk = key(a2, b2, c2), inSolid = kk !== tk && isBlocked(a2, b2, c2);
      // the step itself must stay clear too (a diagonal step can cut a solid corner between two clear points)
      const mk = ((2 * i + di) * 2 * N[1] + (2 * j + dj)) * 2 * N[2] + (2 * k + dk); let mv = midC.get(mk);
      if (mv === undefined) { mv = !clear(at(i, j, k), at(a2, b2, c2)); midC.set(mk, mv); }
      // through solid only when there is no other way (a lead-out boxed in by a part): it costs 30 times as much
      const ng = g0 + Math.hypot(di, dj, dk) * (inSolid || (mv && kk !== tk) ? 30 : 1); if (ng >= (g.get(kk) ?? Infinity)) continue;
      g.set(kk, ng); from.set(kk, k0); push([ng + h(a2, b2, c2), kk, a2, b2, c2]);
    }
  }
  if (!found) return [];
  const cells = []; for (let k = tk; k !== undefined; k = from.get(k)) cells.push(k);
  cells.reverse();
  const pts = [a, ...cells.slice(1, -1).map(kk => { const k = kk % N[2], j = ((kk - k) / N[2]) % N[1], i = Math.floor(kk / N[2] / N[1]); return at(i, j, k); }), b];
  const out = []; let i = 0;
  while (i < pts.length - 1) { let j = pts.length - 1; while (j > i + 1 && !clear(pts[i], pts[j])) j--; out.push(pts[j]); i = j; }
  return out;
}
// the route with every stretch between its lead-outs, holes, clips and coils taken round the solids on its way
// (blocked = solidsAt(...) or null): [{ p, kind, part }]; detours have kind 'round'
export function detour(c, pts, blocked) {
  if (!blocked) return pts;
  // near a connector or a hole only the part it belongs to is let through
  const zones = freeZones(c, pts), hit = q => blocked(q, zones.filter(z => Math.hypot(q[0] - z.p[0], q[1] - z.p[1], q[2] - z.p[2]) < z.r).map(z => z.part));
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    if (a.kind !== 'end' && b.kind !== 'end') for (const q of clearPath(a.p, b.p, hit).slice(0, -1)) out.push({ p: q, kind: 'round', part: b.part });
    out.push(b);
  }
  out.hit = hit;
  return out;
}

// points to draw the cable through at one pose: the route with the spare length as sag (a parabola hanging from each
// stretch) or wound into a coil; status = 'tight' (stretched), 'bend' (too tight a bend) or 'ok'
export function drawPoints(c, place, length, blocked = null) {
  const base = route(c, place), pts = detour(c, base, blocked), hit = pts.hit, L = pathLen(pts), spare = Math.max(0, (length || 0) - L);
  const coils = pts.filter(p => p.kind === 'coil'), coilCap = coils.reduce((s, p) => s + 2 * Math.PI * (p.via.r || 10) * (p.via.turns || 2), 0);
  let inCoil = Math.min(spare * 0.7, coilCap); const sagShare = spare - inCoil;
  const out = [pts[0].p];
  let free = 0; for (let i = 1; i < pts.length; i++) if (pts[i - 1].kind !== 'end' && pts[i].kind !== 'end') free += len(sub(pts[i].p, pts[i - 1].p));
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1].p, b = pts[i].p, d = sub(b, a), dl = len(d);
    const slackHere = pts[i - 1].kind === 'end' || pts[i].kind === 'end' || !free ? 0 : sagShare * dl / free;
    let s = slackHere > 0 ? Math.min(dl * 0.6, Math.sqrt(3 * dl * slackHere / 8)) : 0;
    // through a hole (or between a hole and a clip) it cannot hang out sideways: no more sag than the hole leaves room for
    const hole = [pts[i - 1], pts[i]].filter(p => p.kind === 'hole');
    if (hole.length) s = Math.min(s, Math.max(0, Math.min(...hole.map(p => (p.via.d || c.d) - c.d)) / 2) * (hole.length === 2 ? 1 : 3));
    let g = [0, 0, -1]; g = sub(g, mul(unit(d), dot(g, unit(d)))); if (len(g) < 0.2) g = unit(cross(unit(d), [1, 0, 0])); g = unit(g);
    const n = Math.max(2, Math.min(16, Math.ceil(dl / 6)));
    // the sag may not hang into a part either: less of it until it stays clear
    if (hit) for (let tries = 0; s > 0.3 && tries < 4; tries++) { let bad = false; for (let k = 1; k < n && !bad; k++) { const t = k / n; bad = !!hit(add(add(a, mul(d, t)), mul(g, 4 * s * t * (1 - t)))); } if (!bad) break; s = tries === 3 ? 0 : s / 2; }
    for (let k = 1; k <= n; k++) { const t = k / n; out.push(add(add(a, mul(d, t)), mul(g, 4 * s * t * (1 - t)))); }
    if (pts[i].kind === 'coil' && inCoil > 0) {
      const v = pts[i], r = v.via.r || 10, ax = v.axis || [0, 0, 1], e1 = unit(Math.abs(ax[2]) < 0.9 ? cross(ax, [0, 0, 1]) : cross(ax, [1, 0, 0])), e2 = cross(ax, e1);
      const share = inCoil * 2 * Math.PI * r * (v.via.turns || 2) / coilCap, turns = share / (2 * Math.PI * r), pitch = Math.max(c.d * 1.2, 1);
      const centre = sub(v.p, mul(e1, r));
      for (let k = 0; k <= Math.ceil(turns * 24); k++) { const t = k / 24 * 2 * Math.PI; out.push(add(add(add(centre, mul(e1, r * Math.cos(t))), mul(e2, r * Math.sin(t))), mul(ax, pitch * t / (2 * Math.PI)))); }
    }
  }
  const b = bends(c, base), status = length && length < L - 0.5 ? 'tight' : b.some(x => x.tight) ? 'bend' : 'ok';
  return { points: out, status, path: L, spare: length ? length - L : null };
}
