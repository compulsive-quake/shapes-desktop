// T-slot extrusion frames (roadmap Phase 1k): profiles, connectors, the joints of a frame and what each needs, bill of
// materials, cut list, deflection, assembly-order check. No imports: the viewer's Frame view loads it from /lib/ and
// lib/tslot.js (node) uses it.
//
// projects/<slug>/frame.json:
//   { "units": "mm" | "in",                    how the builder snaps and shows lengths (numbers are always mm)
//     "members": [ { "id": "m1", "profile": "2020", "from": [x, y, z], "to": [x, y, z],   the profile's centre line
//                    "turn": 0,                 degrees about its own axis (a 2040 stands up or lies flat)
//                    "name": "front rail", "note": "" } ],
//     "connectors": { "<joint key>": "<connector id>" },   the connector chosen for a joint (else the first suggestion)
//     "extra": [ { "connector": "foot-m5", "count": 4 } ],   hardware not tied to a joint (feet, casters, end caps, handles)
//     "panels": [ { "id": "p1", "name": "back", "between": ["m1", "m2"],   two parallel members: the panel fills the
//                   opening between their centre lines, over the length both share
//                   "mount": "slot" | "surface",   slot = the sheet's edges sit in the slots (thin sheet, slid in before the
//                   frame closes); surface = screwed onto the members' faces with drop-in T-nuts ("side": 1 | -1 picks the face)
//                   "thickness": 3, "material": "acrylic" | "polycarbonate" | "plywood" | "mdf" | "aluminium" | "acm" | "printed" } ] }
// Joint keys are "<a>:<end>|<b>:<end or side>" (see joints()). Numbers in the tables are typical catalogue values: good
// for planning, check the maker's sheet before relying on them for a load.

// size [w, h] mm (h along the profile's local y; "turn" 90 swaps them), slot = slot opening, screw = the series' screw,
// kgm = weight per metre, I = second moment of area [about local x, about local y] in mm^4, stock = lengths sold (mm),
// vslot = V-slot (wheels run in it), series = which connectors fit
export const PROFILES = {
  '1515':  { name: '15 x 15 (metric 15 series)', size: [15, 15], slot: 3.3, screw: 'M3', kgm: 0.22, I: [2.0e3, 2.0e3], stock: [250, 300, 500, 1000], series: 'm15' },
  '2020':  { name: '20 x 20 (metric 20 series, 6 mm slot)', size: [20, 20], slot: 6.2, screw: 'M5', kgm: 0.50, I: [7.0e3, 7.0e3], stock: [200, 300, 400, 500, 600, 1000, 1500, 2000], series: 'm20' },
  '2040':  { name: '20 x 40', size: [20, 40], slot: 6.2, screw: 'M5', kgm: 0.90, I: [4.5e4, 1.4e4], stock: [300, 500, 1000, 1500, 2000], series: 'm20' },
  '2060':  { name: '20 x 60', size: [20, 60], slot: 6.2, screw: 'M5', kgm: 1.25, I: [1.35e5, 2.1e4], stock: [500, 1000, 1500], series: 'm20' },
  '2080':  { name: '20 x 80', size: [20, 80], slot: 6.2, screw: 'M5', kgm: 1.60, I: [2.9e5, 2.8e4], stock: [500, 1000, 1500], series: 'm20' },
  '4040-20': { name: '40 x 40 (20 series, 4 slots a side)', size: [40, 40], slot: 6.2, screw: 'M5', kgm: 1.6, I: [7.6e4, 7.6e4], stock: [500, 1000, 1500], series: 'm20' },
  '3030':  { name: '30 x 30 (metric 30 series, 8 mm slot)', size: [30, 30], slot: 8.2, screw: 'M6', kgm: 0.85, I: [2.9e4, 2.9e4], stock: [500, 1000, 1500, 2000], series: 'm30' },
  '3060':  { name: '30 x 60', size: [30, 60], slot: 8.2, screw: 'M6', kgm: 1.55, I: [1.8e5, 5.4e4], stock: [500, 1000, 1500, 2000], series: 'm30' },
  '4040':  { name: '40 x 40 (metric 40 series, 8 mm slot)', size: [40, 40], slot: 8.2, screw: 'M8', kgm: 1.45, I: [9.5e4, 9.5e4], stock: [500, 1000, 1500, 2000, 3000], series: 'm40' },
  '4080':  { name: '40 x 80', size: [40, 80], slot: 8.2, screw: 'M8', kgm: 2.6, I: [5.5e5, 1.75e5], stock: [1000, 1500, 2000, 3000], series: 'm40' },
  '2020V': { name: '20 x 20 V-slot (wheels run in it)', size: [20, 20], slot: 6.2, screw: 'M5', kgm: 0.55, I: [6.9e3, 6.9e3], stock: [250, 500, 1000, 1500], series: 'm20', vslot: true },
  '2040V': { name: '20 x 40 V-slot', size: [20, 40], slot: 6.2, screw: 'M5', kgm: 1.0, I: [4.6e4, 1.4e4], stock: [250, 500, 1000, 1500], series: 'm20', vslot: true },
  '1010':  { name: '80/20 1010 (1 in square, 10 series)', size: [25.4, 25.4], slot: 6.6, screw: '1/4-20', kgm: 0.74, I: [1.84e4, 1.84e4], stock: [305, 610, 914, 1219, 1829, 2438], series: 'i10' },
  '1020':  { name: '80/20 1020 (1 x 2 in)', size: [25.4, 50.8], slot: 6.6, screw: '1/4-20', kgm: 1.25, I: [1.12e5, 3.6e4], stock: [610, 1219, 1829, 2438], series: 'i10' },
  '1515i': { name: '80/20 1515 (1.5 in square, 15 series)', size: [38.1, 38.1], slot: 8.1, screw: '5/16-18', kgm: 1.62, I: [8.6e4, 8.6e4], stock: [610, 1219, 1829, 2438], series: 'i15' },
  '1530':  { name: '80/20 1530 (1.5 x 3 in)', size: [38.1, 76.2], slot: 8.1, screw: '5/16-18', kgm: 2.8, I: [5.6e5, 1.75e5], stock: [610, 1219, 1829, 2438], series: 'i15' },
};
const ALL = ['m15', 'm20', 'm30', 'm40', 'i10', 'i15'];
// connectors: fits = series; joint = the joint kinds it makes (corner, tee, cross, inline) or 'none' (feet, caps);
// per = how many one joint takes; screws / tnuts per piece; machining = what the profile needs; slideIn = needs
// slide-in T-nuts (must go in before the slot's ends are closed)
export const CONNECTORS = {
  'corner-bracket':  { name: 'Outside corner bracket (L, 2 holes)', fits: ALL, joint: ['corner', 'tee'], per: 2, screws: 2, tnuts: 2, note: 'the everyday joint: two per joint, on opposite faces' },
  'inside-bracket':  { name: 'Inside corner bracket (sits in the slot)', fits: ALL, joint: ['corner', 'tee'], per: 2, screws: 2, tnuts: 0, slideIn: true, note: 'hidden in the slot: clean outside faces; slides in from an open end' },
  'gusset':          { name: 'Gusset (triangle bracket, 4 holes)', fits: ALL, joint: ['corner', 'tee'], per: 2, screws: 4, tnuts: 4, note: 'much stiffer than an L bracket: for frames that carry load or must stay square' },
  'joining-plate-l': { name: 'L joining plate (5 holes)', fits: ALL, joint: ['corner'], per: 1, screws: 5, tnuts: 5, note: 'flat plate on the outside face of a corner: stiff and square' },
  'joining-plate-t': { name: 'T joining plate (5 holes)', fits: ALL, joint: ['tee'], per: 1, screws: 5, tnuts: 5, note: 'flat plate over a T joint' },
  'joining-plate-x': { name: 'Cross joining plate', fits: ALL, joint: ['cross'], per: 1, screws: 6, tnuts: 6, note: 'for two profiles crossing in one plane' },
  'splice-plate':    { name: 'Straight joining plate (4 holes)', fits: ALL, joint: ['inline'], per: 2, screws: 4, tnuts: 4, note: 'joins two pieces end to end in a line' },
  'hidden-anchor':   { name: 'Hidden end fastener / anchor', fits: ALL, joint: ['tee', 'corner'], per: 1, screws: 1, tnuts: 0, machining: 'counterbored access hole in the crossing piece, tapped end', note: 'invisible joint; needs an access hole drilled' },
  'end-tap':         { name: 'End tap + button head screw', fits: ALL, joint: ['tee', 'corner'], per: 1, screws: 1, tnuts: 0, machining: 'tap the end (centre bore) and drill an access hole', note: 'cheapest strong joint if you can tap' },
  'cross-stack':     { name: 'Stacked crossing: 2 T-nuts and screws', fits: ALL, joint: ['cross'], per: 1, screws: 2, tnuts: 2, note: 'two profiles crossing on top of each other, bolted through a joining plate or bracket' },
  'end-cap':         { name: 'End cap', fits: ALL, joint: ['none'], per: 1, screws: 0, tnuts: 0, closes: true, note: 'closes a slot end: slide-in T-nuts must be in first' },
  'foot-m5':         { name: 'Levelling foot (M5 / 1/4-20, in the end bore)', fits: ['m20', 'i10'], joint: ['none'], per: 1, screws: 0, tnuts: 0, machining: 'tap the end bore', closes: true },
  'foot-m8':         { name: 'Levelling foot (M8 / 5/16-18)', fits: ['m30', 'm40', 'i15'], joint: ['none'], per: 1, screws: 0, tnuts: 0, machining: 'tap the end bore', closes: true },
  'caster':          { name: 'Caster with mounting plate', fits: ALL, joint: ['none'], per: 1, screws: 4, tnuts: 0, machining: 'tap the end bore or use an anchor plate', closes: true },
  'hinge':           { name: 'Hinge (profile to profile)', fits: ALL, joint: ['none'], per: 1, screws: 4, tnuts: 4 },
  'handle':          { name: 'Handle', fits: ALL, joint: ['none'], per: 1, screws: 2, tnuts: 2 },
  'panel-holder':    { name: 'Panel holder / retaining clip', fits: ALL, joint: ['none'], per: 1, screws: 1, tnuts: 1 },
  'gantry-plate':    { name: 'V-slot gantry plate with 4 wheels', fits: ['m20'], joint: ['none'], per: 1, screws: 4, tnuts: 0, note: 'runs on V-slot only' },
  'tnut-drop':       { name: 'Drop-in T-nut (spring)', fits: ALL, joint: ['none'], per: 1, screws: 0, tnuts: 0, note: 'goes in from the face anywhere, even after assembly' },
  'tnut-slide':      { name: 'Slide-in T-nut', fits: ALL, joint: ['none'], per: 1, screws: 0, tnuts: 0, slideIn: true },
};

const sub = (a, b) => [a[0]-b[0], a[1]-b[1], a[2]-b[2]], add = (a, b) => [a[0]+b[0], a[1]+b[1], a[2]+b[2]];
const mul = (a, s) => [a[0]*s, a[1]*s, a[2]*s], dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
const len = a => Math.hypot(a[0], a[1], a[2]), unit = a => { const l = len(a) || 1; return [a[0]/l, a[1]/l, a[2]/l]; };
const cross = (a, b) => [a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0]];
const r1 = v => Math.round(v * 10) / 10;
const v3 = v => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
export const profileOf = id => PROFILES[id] || PROFILES['2020'];
export const lengthOf = m => r1(len(sub(m.to, m.from)));

export function normalizeFrame(raw) {
  const errors = [], members = [], ids = new Set();
  for (const [i, m] of (Array.isArray(raw?.members) ? raw.members : []).entries()) {
    const id = String(m?.id || `m${i + 1}`);
    if (ids.has(id)) { errors.push(`member "${id}" appears twice`); continue; }
    if (!v3(m?.from) || !v3(m?.to) || len(sub(m.to, m.from)) < 1) { errors.push(`member "${id}" needs "from" and "to" points at least 1 mm apart`); continue; }
    if (m.profile && !PROFILES[m.profile]) errors.push(`member "${id}": unknown profile "${m.profile}" (using 2020)`);
    ids.add(id); members.push({ id, profile: PROFILES[m.profile] ? m.profile : '2020', from: m.from.slice(), to: m.to.slice(), turn: +m.turn || 0, name: String(m.name || ''), note: String(m.note || '') });
  }
  return { units: raw?.units === 'in' ? 'in' : 'mm', members, connectors: raw?.connectors && typeof raw.connectors === 'object' ? { ...raw.connectors } : {}, extra: Array.isArray(raw?.extra) ? raw.extra.filter(e => CONNECTORS[e?.connector]).map(e => ({ connector: e.connector, count: Math.max(1, +e.count || 1) })) : [], panels: normalizePanels(raw?.panels, members, errors), errors };
}

// sheet materials for panels: density g/cm³, the thicknesses sold (mm)
export const SHEETS = {
  acrylic: { name: 'Acrylic (PMMA)', density: 1.19, thick: [2, 3, 4, 5, 6] },
  polycarbonate: { name: 'Polycarbonate', density: 1.2, thick: [2, 3, 4, 5, 6] },
  plywood: { name: 'Plywood', density: 0.6, thick: [3, 4, 6, 9, 12] },
  mdf: { name: 'MDF', density: 0.75, thick: [3, 6, 9, 12] },
  aluminium: { name: 'Aluminium sheet', density: 2.7, thick: [1, 1.5, 2, 3] },
  acm: { name: 'Aluminium composite (Dibond)', density: 1.4, thick: [3, 4] },
  printed: { name: 'Printed panel (PETG)', density: 1.27, thick: [2, 3, 4] },
};
// how far a sheet's edge goes into a slot, per series (mm); slot panels must be thinner than the slot opening
const SLOT_DEPTH = { m15: 4, m20: 5.5, m30: 7.5, m40: 9, i10: 6, i15: 9 };
function normalizePanels(raw, members, errors) {
  const out = [], ids = new Set(), byId = new Map(members.map(m => [m.id, m]));
  for (const [i, p] of (Array.isArray(raw) ? raw : []).entries()) {
    const id = String(p?.id || `p${i + 1}`);
    if (ids.has(id)) { errors.push(`panel "${id}" appears twice`); continue; }
    const bw = Array.isArray(p?.between) ? p.between.map(String) : [];
    if (bw.length !== 2 || !bw.every(x => byId.has(x))) { errors.push(`panel "${id}" needs "between": two member ids`); continue; }
    ids.add(id);
    out.push({ id, name: String(p.name || ''), between: bw, mount: p.mount === 'surface' ? 'surface' : 'slot', side: +p.side === -1 ? -1 : 1,
      thickness: Math.max(0.5, +p.thickness || 3), material: SHEETS[p.material] ? p.material : 'acrylic', note: String(p.note || '') });
  }
  return out;
}

// a panel's sheet: the rectangle between its two members (centre lines a and b, the part of them both share) ->
// { size: [along, across] mm to cut, corners (the sheet's middle plane, for drawing), normal, area (m²), grams, screws,
// mount note, problems }. Slot: across = gap between the members' near faces + 2 x slot depth, along = the shared
// length less the profiles at the ends that close it, + 2 x slot depth. Surface: out to the members' outer faces.
export function panelGeometry(frame, p) {
  const a = frame.members.find(m => m.id === p.between[0]), b = frame.members.find(m => m.id === p.between[1]);
  const out = { id: p.id, name: p.name, problems: [] };
  if (!a || !b) { out.problems.push('a member it sits between is gone'); return out; }
  const fa = memberFrame(a), fb = memberFrame(b);
  if (Math.abs(dot(fa.ax, fb.ax)) < 0.99) { out.problems.push(`${a.name || a.id} and ${b.name || b.id} are not parallel`); return out; }
  const ax = fa.ax, ta = [0, dot(sub(a.to, a.from), ax)].sort((x, y) => x - y), tb = [dot(sub(b.from, a.from), ax), dot(sub(b.to, a.from), ax)].sort((x, y) => x - y);
  const t0 = Math.max(ta[0], tb[0]), t1 = Math.min(ta[1], tb[1]);
  if (t1 - t0 < 5) { out.problems.push('the two members do not overlap along their length'); return out; }
  const pb = add(b.from, mul(ax, -dot(sub(b.from, a.from), ax))), gapV = sub(pb, a.from), dist = len(gapV);   // b's line, level with a.from
  if (dist < 5) { out.problems.push('the two members are on one line'); return out; }
  const acrossU = unit(gapV), normal = unit(cross(ax, acrossU)), pa = profileOf(a.profile), pbp = profileOf(b.profile);
  const halfA = halfAcross(a, acrossU), halfB = halfAcross(b, acrossU), series = pa.series, depth = SLOT_DEPTH[series] ?? 5;
  // members that close the opening at its two ends (across ax, near t0 / t1, between a and b): their near face (towards
  // the opening) and far face along ax; none = the opening runs to the end of the shared length
  const closer = (t, sgn) => { let best = null; for (const m of frame.members) { if (m === a || m === b) continue; const f = memberFrame(m); if (Math.abs(dot(f.ax, ax)) > 0.2) continue;
    const c = add(a.from, mul(ax, t)), mid = add(c, mul(acrossU, dist / 2)), cl = closestPt(m.from, m.to, mid); if (len(sub(cl, add(mid, mul(ax, dot(sub(cl, mid), ax))))) > dist / 2 + 5) continue;
    const tc = dot(sub(cl, a.from), ax), h = halfAcross(m, ax); if (Math.abs(tc - t) > h + 25) continue;
    const near = tc - sgn * h, far = tc + sgn * h; if (!best || sgn * (near - best.near) > 0) best = { near, far }; } return best; };
  const c0 = closer(t0, -1), c1 = closer(t1, 1), sh = SHEETS[p.material], T = p.thickness;
  let s0, s1, off0, off1;
  if (p.mount === 'slot') {
    s0 = c0 ? Math.max(t0, c0.near) - depth : t0; s1 = c1 ? Math.min(t1, c1.near) + depth : t1;
    off0 = halfA - depth; off1 = dist - halfB + depth;
    if (T > pa.slot - 0.3) out.problems.push(`${T} mm is too thick for the ${pa.slot} mm slot: ${Math.floor((pa.slot - 0.3) * 2) / 2} mm at most, or mount it on the surface`);
    out.mount = `edges ${depth} mm into the slots; slide it in before the frame is closed round it${T < pa.slot - 1.5 ? ` (a ${T} mm sheet rattles in a ${pa.slot} mm slot: add a seal strip)` : ''}`;
    out.slideIn = true;
  } else {
    s0 = c0 ? Math.min(t0, c0.far) : t0; s1 = c1 ? Math.max(t1, c1.far) : t1; off0 = -halfA; off1 = dist + halfB;
  }
  const along = s1 - s0, across = off1 - off0;
  if (p.mount === 'surface') {
    const per = 2 * (along + across), screws = Math.max(4, Math.ceil(per / 150 / 2) * 2);
    out.screws = { [pa.screw]: screws }; out.tnuts = { [pa.screw]: screws };
    out.mount = `screwed onto the members' faces: ${screws} x ${pa.screw} button-head screws with drop-in T-nuts, ~150 mm apart`;
  }
  // the sheet's middle plane: on the members' centre plane for slot panels, on a face (+ T / 2) for surface ones
  const lift = p.mount === 'slot' ? 0 : p.side * (Math.max(Math.abs(dot(normal, fa.x)) * pa.size[0], Math.abs(dot(normal, fa.y)) * pa.size[1]) / 2 + T / 2);
  const P = (t, o) => add(add(add(a.from, mul(ax, t)), mul(acrossU, o)), mul(normal, lift)).map(r1);
  out.corners = [P(s0, off0), P(s1, off0), P(s1, off1), P(s0, off1)];
  out.normal = normal.map(v => +v.toFixed(4)); out.thickness = T; out.material = p.material; out.mountKind = p.mount;
  out.size = [r1(along), r1(across)]; out.area = +(along * across / 1e6).toFixed(3); out.grams = Math.round(along * across * T / 1000 * sh.density);
  if (!sh.thick.includes(T)) out.problems.push(`${sh.name} usually comes ${sh.thick.join(' / ')} mm thick`);
  return out;
}
function closestPt(a0, a1, p) { const u = sub(a1, a0), L2 = dot(u, u); const t = L2 > 1e-9 ? Math.max(0, Math.min(1, dot(sub(p, a0), u) / L2)) : 0; return add(a0, mul(u, t)); }
// every panel's sheet and the sheets to buy by material and thickness: { panels, sheets: [{ material, thickness, pieces, area }] }
export function panelReport(frame) {
  const panels = frame.panels.map(p => panelGeometry(frame, p)), by = new Map();
  for (const g of panels) { if (!g.size) continue; const k = `${g.material}|${g.thickness}`; const e = by.get(k) || { material: g.material, name: SHEETS[g.material].name, thickness: g.thickness, pieces: [], area: 0, grams: 0 };
    e.pieces.push({ id: g.id, name: g.name, size: g.size }); e.area = +(e.area + g.area).toFixed(3); e.grams += g.grams; by.set(k, e); }
  return { panels, sheets: [...by.values()] };
}

// a member's frame: axis (from -> to), the profile's local x / y across it (turn rotates them)
export function memberFrame(m) {
  const ax = unit(sub(m.to, m.from)), ref = Math.abs(ax[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1];
  let x = unit(cross(ref, ax)), y = cross(ax, x);
  const t = (m.turn || 0) * Math.PI / 180, c = Math.cos(t), s = Math.sin(t);
  [x, y] = [add(mul(x, c), mul(y, s)), add(mul(x, -s), mul(y, c))];
  return { ax, x, y, L: len(sub(m.to, m.from)) };
}
// half the profile's size in a direction across the member
function halfAcross(m, dir) { const f = memberFrame(m), p = profileOf(m.profile); return Math.abs(dot(dir, f.x)) * p.size[0] / 2 + Math.abs(dot(dir, f.y)) * p.size[1] / 2; }
// closest points of two segments: { s, t (0..1 along each), d }
function closest(a0, a1, b0, b1) {
  const u = sub(a1, a0), v = sub(b1, b0), w = sub(a0, b0), A = dot(u, u), B = dot(u, v), C = dot(v, v), D = dot(u, w), E = dot(v, w), den = A * C - B * B;
  let s = den > 1e-9 ? (B * E - C * D) / den : 0, t; s = Math.max(0, Math.min(1, s));
  t = C > 1e-9 ? (B * s + E) / C : 0; t = Math.max(0, Math.min(1, t)); s = A > 1e-9 ? Math.max(0, Math.min(1, (B * t - D) / A)) : 0;
  return { s, t, d: len(sub(add(a0, mul(u, s)), add(b0, mul(v, t)))) };
}

// the Dimension tool on frames: two members' nearest points (centre lines), the distance between them with its x / y / z
// parts, the clear gap between their faces along that line (the opening between two uprights; 0 when they touch) and
// the angle between them
export function memberGap(a, b) {
  const c = closest(a.from, a.to, b.from, b.to), fa = memberFrame(a), fb = memberFrame(b);
  const pa = add(a.from, mul(sub(a.to, a.from), c.s)), pb = add(b.from, mul(sub(b.to, b.from), c.t)), dv = sub(pb, pa);
  const angle = Math.acos(Math.min(1, Math.abs(dot(fa.ax, fb.ax)))) * 180 / Math.PI;
  let gap = 0;
  if (c.d > 1e-6) { const dir = unit(dv), across = v => { const f = v === a ? fa : fb, ax = dot(dir, f.ax), r = sub(dir, mul(f.ax, ax)); return halfAcross(v, r); }; gap = Math.max(0, c.d - across(a) - across(b)); }
  const r = v => +v.toFixed(2);
  return { centre: r(c.d), gap: r(gap), vec: dv.map(r), angle: +angle.toFixed(1), parallel: angle < 0.5, a: pa.map(r), b: pb.map(r) };
}

// where members meet: corner (two ends meet at an angle), tee (an end butts against the other's side), cross (sides
// cross, stacked), inline (ends meet in a line). key = "<a>:<end>|<b>:<end|side>", ends 'from' / 'to'
export function joints(frame) {
  const M = frame.members, out = [];
  for (let i = 0; i < M.length; i++) for (let k = i + 1; k < M.length; k++) {
    const a = M[i], b = M[k], fa = memberFrame(a), fb = memberFrame(b), c = closest(a.from, a.to, b.from, b.to);
    const reach = Math.max(...profileOf(a.profile).size, ...profileOf(b.profile).size) * 0.75 + 1;
    if (c.d > reach) continue;
    const par = Math.abs(dot(fa.ax, fb.ax)) > 0.99, endA = c.s * fa.L < reach ? 'from' : (1 - c.s) * fa.L < reach ? 'to' : null, endB = c.t * fb.L < reach ? 'from' : (1 - c.t) * fb.L < reach ? 'to' : null;
    let kind, key, at = add(a.from, mul(sub(a.to, a.from), c.s));
    if (par) { if (endA && endB && c.d < 2) { kind = 'inline'; key = `${a.id}:${endA}|${b.id}:${endB}`; } else continue; }
    else if (endA && endB) { kind = 'corner'; key = `${a.id}:${endA}|${b.id}:${endB}`; }
    else if (endA) { kind = 'tee'; key = `${a.id}:${endA}|${b.id}:side`; }
    else if (endB) { kind = 'tee'; key = `${b.id}:${endB}|${a.id}:side`; }
    else { if (c.d < 1) continue; kind = 'cross'; key = `${a.id}:side|${b.id}:side`; }   // in one plane they run through each other: a clash, not a joint
    out.push({ key, kind, a: a.id, b: b.id, at: at.map(r1), angle: r1(Math.acos(Math.min(1, Math.abs(dot(fa.ax, fb.ax)))) * 180 / Math.PI), series: profileOf(a.profile).series });
  }
  return out;
}
// connectors that make a joint, the frame's choice first
export function connectorsFor(j, chosen) {
  const fit = Object.entries(CONNECTORS).filter(([, c]) => c.joint.includes(j.kind) && c.fits.includes(j.series)).map(([id]) => id);
  return chosen && fit.includes(chosen) ? [chosen, ...fit.filter(x => x !== chosen)] : fit;
}

// overlaps: two members running through each other (not just touching at a joint)
export function clashes(frame) {
  const M = frame.members, out = [];
  for (let i = 0; i < M.length; i++) for (let k = i + 1; k < M.length; k++) {
    const a = M[i], b = M[k], fa = memberFrame(a), fb = memberFrame(b), c = closest(a.from, a.to, b.from, b.to);
    if (Math.abs(dot(fa.ax, fb.ax)) > 0.99) continue;
    const pa = add(a.from, mul(sub(a.to, a.from), c.s)), dir = c.d > 1e-6 ? unit(sub(add(b.from, mul(sub(b.to, b.from), c.t)), pa)) : unit(cross(fa.ax, fb.ax));
    const need = halfAcross(a, dir) + halfAcross(b, dir), inA = c.s * fa.L > 2 && (1 - c.s) * fa.L > 2, inB = c.t * fb.L > 2 && (1 - c.t) * fb.L > 2;
    if (c.d < need - 0.5 && inA && inB) out.push({ a: a.id, b: b.id, at: pa.map(r1), depth: r1(need - c.d) });
  }
  return out;
}

// the bill of materials: profiles by type and cut lengths, connectors and hardware (screws, T-nuts) and machining
// (end taps, access holes); { cuts: [{ profile, length, member }], parts: Map(id -> count), screws, tnuts, machining, weight }
export function bom(frame) {
  const js = joints(frame), parts = new Map(), machining = [], add1 = (id, n) => parts.set(id, (parts.get(id) || 0) + n);
  let screws = {}, tnuts = {}, weight = 0;
  const cuts = frame.members.map(m => { weight += profileOf(m.profile).kgm * lengthOf(m) / 1000; return { profile: m.profile, length: Math.round(lengthOf(m) * 10) / 10, member: m.id, name: m.name }; });
  const series = m => profileOf(frame.members.find(x => x.id === m)?.profile).screw;
  for (const j of js) {
    const id = connectorsFor(j, frame.connectors[j.key])[0]; if (!id) continue;
    const c = CONNECTORS[id], n = c.per, sc = series(j.a); add1(id, n);
    if (c.screws) screws[sc] = (screws[sc] || 0) + c.screws * n; if (c.tnuts) tnuts[sc] = (tnuts[sc] || 0) + c.tnuts * n;
    if (c.machining) machining.push(`${j.key.split('|')[0].split(':')[0]} (${j.kind} with ${j.key.split('|')[1].split(':')[0]}): ${c.machining}`);
  }
  for (const e of frame.extra) { const c = CONNECTORS[e.connector]; add1(e.connector, e.count); const sc = profileOf(frame.members[0]?.profile).screw; if (c.screws) screws[sc] = (screws[sc] || 0) + c.screws * e.count; if (c.tnuts) tnuts[sc] = (tnuts[sc] || 0) + c.tnuts * e.count; if (c.machining) machining.push(`${e.count} x ${c.name}: ${c.machining}`); }
  for (const p of frame.panels || []) { const g = panelGeometry(frame, p); for (const [k, n] of Object.entries(g.screws || {})) screws[k] = (screws[k] || 0) + n; for (const [k, n] of Object.entries(g.tnuts || {})) tnuts[k] = (tnuts[k] || 0) + n; if (g.grams) weight += g.grams / 1000; }
  return { cuts, parts, screws, tnuts, machining, weight: r1(weight), joints: js };
}

// cut list: pieces from bars, first fit decreasing; owned bars (and offcuts) first, then the stock length that wastes
// least. kerf = saw blade width. Returns { bars: [{ profile, length, owned, pieces: [..], left }], buy: { profile: [lengths] } }
export function cutList(cuts, { kerf = 3, owned = [] } = {}) {
  const byProfile = new Map(); for (const c of cuts) byProfile.set(c.profile, [...(byProfile.get(c.profile) || []), c]);
  const bars = [], buy = {};
  for (const [profile, list] of byProfile) {
    const pieces = list.slice().sort((a, b) => b.length - a.length), stock = profileOf(profile).stock, mine = owned.filter(o => o.profile === profile).flatMap(o => Array(o.count || 1).fill(o.length)).sort((a, b) => a - b);
    const open = mine.map(l => ({ profile, length: l, owned: true, pieces: [], left: l }));
    const fits = (bar, p) => bar.left >= p.length && (bar.left >= p.length + kerf || bar.left === p.length);
    const put = (bar, p) => { bar.pieces.push(p); bar.left = r1(bar.left - Math.min(bar.left, p.length + kerf)); };
    let rest = [];
    for (const p of pieces) { const bar = open.filter(b => fits(b, p)).sort((a, b) => a.left - b.left)[0]; bar ? put(bar, p) : rest.push(p); }   // bars on hand first
    // then buy: each new bar is the stock length whose first-fit packing of what is left uses the most of it (ties: longer)
    while (rest.length) {
      let best = null;
      for (const L of stock.filter(L => L >= rest[0].length).concat(stock.some(L => L >= rest[0].length) ? [] : [Math.ceil(rest[0].length / 100) * 100])) {
        const bar = { profile, length: L, owned: false, pieces: [], left: L }, took = [];
        for (const p of rest) if (fits(bar, p)) { put(bar, p); took.push(p); }
        const score = (L - bar.left) / L; if (!best || score > best.score + 1e-9 || (Math.abs(score - best.score) < 1e-9 && L > best.bar.length)) best = { bar, took, score };
      }
      open.push(best.bar); (buy[profile] = buy[profile] || []).push(best.bar.length); rest = rest.filter(p => !best.took.includes(p));
    }
    bars.push(...open.filter(b => b.pieces.length));
  }
  return { bars, buy };
}

// deflection of a member as a beam supported at both ends: its own weight plus a load at the middle (N);
// E = 69 GPa (6063-T5 aluminium). The member bends about the axis across it that is horizontal.
export function deflection(m, loadN = 0) {
  const f = memberFrame(m), p = profileOf(m.profile), L = f.L;
  const g = [0, 0, -1], across = sub(g, mul(f.ax, dot(g, f.ax))); if (len(across) < 0.3) return null;   // upright: not a beam
  const dir = unit(across), I = Math.abs(dot(dir, f.y)) > Math.abs(dot(dir, f.x)) ? p.I[0] : p.I[1];   // bending in local y uses Ix
  const E = 69000, w = p.kgm * 9.81 / 1000, frac = len(across);   // N per mm
  const d = 5 * w * frac * L ** 4 / (384 * E * I) + loadN * frac * L ** 3 / (48 * E * I);
  return { mm: Math.round(d * 100) / 100, limit: r1(L / 500), ok: d <= L / 500 };
}

// assembly order: a member whose slot ends are both closed (by a joint at each end or an end cap / foot) cannot take
// slide-in T-nuts afterwards; list how many it needs
export function orderCheck(frame) {
  const js = joints(frame), out = [];
  for (const m of frame.members) {
    const ends = ['from', 'to'].filter(e => js.some(j => j.key.includes(`${m.id}:${e}`)));
    const slideIn = js.filter(j => j.key.includes(`${m.id}:side`) && CONNECTORS[connectorsFor(j, frame.connectors[j.key])[0]]?.slideIn).length;
    if (slideIn && ends.length === 2) out.push({ member: m.id, name: m.name || m.id, n: slideIn * 2, text: `${m.name || m.id}: put ${slideIn * 2} slide-in T-nuts in before both ends are closed, or use drop-in T-nuts` });
  }
  for (const p of frame.panels || []) if (p.mount === 'slot') { const nm = id => frame.members.find(m => m.id === id)?.name || id; out.push({ panel: p.id, name: p.name || p.id, text: `panel ${p.name || p.id}: slide it into ${nm(p.between[0])} and ${nm(p.between[1])} before the frame is closed round it` }); }
  return out;
}

// what is missing compared with the inventory: { bars: {profile: [lengths]}, parts: [{ id, need, have, buy }], screws, tnuts }
export function shortfall(b, cl, inv = {}) {
  const have = inv.tslotParts || {}, parts = [];
  for (const [id, n] of b.parts) { const h = +have[id] || 0; parts.push({ id, name: CONNECTORS[id]?.name || id, need: n, have: h, buy: Math.max(0, n - h) }); }
  return { bars: cl.buy, parts, screws: b.screws, tnuts: b.tnuts };
}
