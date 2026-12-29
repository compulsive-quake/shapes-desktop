// Loads on joints (roadmap Phase 1j): part weights, the centre of gravity of what each joint carries, the torque (or
// force) it needs over its range against its actuator, build order and tolerance stack-up. Shared by the viewer's
// Assembly view and lib/loads.js (node).
//
// assembly.json additions (all optional):
//   part  "mass": 42                    grams; printed parts are weighed from the STL (shell + infill) when it is missing,
//                                       components from their library entry ("actuator.weight" or a "Weight" spec)
//   joint "actuator": "miuzei-ms24-servo"   the library component that drives it (component.json "actuator", below)
//   joint "gear": 2                     reduction between actuator and joint (joint torque = actuator torque x gear)
//   joint "drag": 0.5                   extra friction / cable drag in kg.cm (default: 0.3 per cable crossing the joint)
//   part  "fit": "snug"                 how it locates on its parent (press / snug / slide / loose, library/fit.json clearances;
//                                       default snug for a fixed join, slide for a joint, "bearing" for a ball bearing)
//   part  "engage": 10                  length of that locating fit in mm (a spigot's depth, a shaft's bearing length;
//                                       default 8): the clearance over it is the angle the part can rock
//   part  "tol": 0.5                    how far (mm) this part may end up from where it is drawn; checked by tolerance()
// component.json "actuator": { "kind": "servo" | "bldc" | "stepper" | "dc" | "linear",
//   "torque": 18 (rated, kg.cm), "stall": 20 (kg.cm), "at": 5 (V), "speed": 0.16 (s per 60°) | "rpm": 120,
//   "force": 50 (N, linear), "range": 270 (degrees, or "continuous"), "weight": 60 (g), "current": 2.5 (A stall) }
import { placements, apply, jointsOf, shapeHalf } from './assembly-core.js';

const sub = (a, b) => [a[0]-b[0], a[1]-b[1], a[2]-b[2]], add = (a, b) => [a[0]+b[0], a[1]+b[1], a[2]+b[2]];
const mul = (a, s) => [a[0]*s, a[1]*s, a[2]*s], dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
const cross = (a, b) => [a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0]];
const unit = a => { const l = Math.hypot(...a) || 1; return a.map(v => v / l); };
const r1 = v => Math.round(v * 10) / 10, r2 = v => Math.round(v * 100) / 100;

// volume (mm³), surface area (mm²) and centroid of a closed triangle mesh (flat xyz array, 9 numbers a triangle)
export function massProps(P) {
  let V = 0, A = 0; const c = [0, 0, 0];
  for (let i = 0; i < P.length; i += 9) {
    const a = [P[i], P[i+1], P[i+2]], b = [P[i+3], P[i+4], P[i+5]], d = [P[i+6], P[i+7], P[i+8]];
    const v = dot(a, cross(b, d)) / 6; V += v; for (let k = 0; k < 3; k++) c[k] += v * (a[k] + b[k] + d[k]) / 4;
    A += Math.hypot(...cross(sub(b, a), sub(d, a))) / 2;
  }
  return { volume: Math.abs(V), area: A, centroid: V ? c.map(x => x / V) : [0, 0, 0] };
}
// grams of a printed part: the walls (area x walls x line width, roughly the shell incl. top and bottom) solid, the
// rest at the infill; density in g/cm³
export function printedGrams(props, { density = 1.24, infill = 0.15, walls = 2, line = 0.42 } = {}) {
  const shell = Math.min(props.volume, props.area * walls * line);
  return density * (shell + infill * (props.volume - shell)) / 1000;
}
const specGrams = c => { const w = c?.actuator?.weight ?? c?.weight; if (Number.isFinite(w)) return w; for (const [k, v] of Object.entries(c?.specs || {})) if (/weight|mass/i.test(k)) { const m = /([\d.]+)\s*g\b/.exec(v); if (m) return +m[1]; } return null; };

// masses: Map(id -> { g, c: centroid in the part's own frame, how }) from { props: Map(id -> massProps), library: Map(libId -> component) }
export function masses(parts, { props = new Map(), library = new Map(), print = {} } = {}) {
  const out = new Map();
  for (const p of parts) {
    const pr = props.get(p.id), lib = p.library ? library.get(p.library) : null;
    const c = pr?.centroid || [0, 0, 0];
    if (Number.isFinite(p.mass)) out.set(p.id, { g: p.mass, c, how: 'given' });
    else if (!p.component && pr) out.set(p.id, { g: printedGrams(pr, print), c, how: `${Math.round((print.infill ?? 0.15) * 100)} % infill` });
    else if (specGrams(lib) != null) out.set(p.id, { g: specGrams(lib), c, how: 'library' });
    else out.set(p.id, { g: 0, c, how: 'unknown' });
  }
  return out;
}

// the parts a joint moves: its own part and everything fastened below it
export function carried(parts, jid) {
  const byId = new Map(parts.map(p => [p.id, p]));
  return parts.filter(p => { for (let q = p; q; q = byId.get(q.parent)) if (q.id === jid) return true; return false; });
}
// centre of gravity (assembly frame) and grams of a set of parts at one pose
export function cog(list, M, place) {
  let g = 0; const c = [0, 0, 0];
  for (const p of list) { const m = M.get(p.id); if (!m?.g) continue; const w = apply(place.get(p.id), m.c); g += m.g; for (let k = 0; k < 3; k++) c[k] += w[k] * m.g; }
  return { g, c: g ? c.map(v => v / g) : null };
}
// gravity's torque about a rotate joint (kg.cm, sign by the right-hand rule), or the force along a slide joint (N)
export function gravityLoad(j, cg, place, parts) {
  if (!cg.c || !cg.g) return 0;
  const byId = new Map(parts.map(p => [p.id, p])), parent = byId.get(j.part.parent);
  // the joint's axis and origin move with its parent's joints
  const inv = parent ? parentFrame(parts, parent, place) : null;
  const axis = inv ? unit(sub(apply(inv, j.axis), apply(inv, [0, 0, 0]))) : unit(j.axis), origin = inv ? apply(inv, j.origin) : j.origin;
  const kg = cg.g / 1000;
  if (j.type === 'slide') return kg * 9.81 * dot(axis, [0, 0, -1]);   // N along the axis
  const r = sub(cg.c, origin);   // mm
  return dot(cross(r, [0, 0, -kg]), axis) / 10;   // kg.cm
}
// the motion of a part's joints (without its rest placement): what carries points given in the assembly frame
function parentFrame(parts, parent, place) {
  const rest = placements(parts.map(p => ({ ...p, joint: null })), {}).get(parent.id);
  return mulM(place.get(parent.id), invRigid(rest));
}
function mulM(a, b) { const o = new Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c*4+r] = a[r]*b[c*4] + a[4+r]*b[c*4+1] + a[8+r]*b[c*4+2] + a[12+r]*b[c*4+3]; return o; }
function invRigid(m) { const r = [m[0], m[4], m[8], m[1], m[5], m[9], m[2], m[6], m[10]], t = [m[12], m[13], m[14]]; return [r[0], r[1], r[2], 0, r[3], r[4], r[5], 0, r[6], r[7], r[8], 0, -(r[0]*t[0] + r[3]*t[1] + r[6]*t[2]), -(r[1]*t[0] + r[4]*t[1] + r[7]*t[2]), -(r[2]*t[0] + r[5]*t[1] + r[8]*t[2]), 1]; }

// every joint: carried mass, the worst gravity load over its range (and the other joints' ends), the actuator's
// rating and the margin, with suggestions
export function jointLoads(parts, M, { library = new Map(), cables = [] } = {}) {
  const js = jointsOf(parts), out = [];
  for (const j of js) {
    const list = carried(parts, j.id), others = js.filter(o => o.id !== j.id).slice(0, 4);
    let worst = 0, at = {}, cgAt = null;
    for (let k = 0; k <= 16; k++) for (let m = 0; m < 1 << others.length; m++) {
      const v = { [j.id]: j.min + (j.max - j.min) * k / 16 }; others.forEach((o, i) => { v[o.id] = m & (1 << i) ? o.max : o.min; });
      const place = placements(parts, v), cg = cog(list, M, place), load = Math.abs(gravityLoad(j, cg, place, parts));
      if (load > worst) { worst = load; at = v; cgAt = cg; }
    }
    // starting and stopping the load: inertia about the axis (point masses at the parts' centres) x the acceleration of a
    // move at the actuator's speed (60° in t s, accelerating half the way): matters most for a vertical axis
    let inertia = 0;
    const act0 = j.part.joint.actuator ? library.get(j.part.joint.actuator)?.actuator : null;
    if (j.type === 'rotate') {
      const place = placements(parts, {}), ax = unit(j.axis); let I = 0;   // kg.m²
      for (const p of list) { const m = M.get(p.id); if (!m?.g) continue; const d = sub(apply(place.get(p.id), m.c), j.origin), perp = sub(d, mul(ax, dot(d, ax))); I += m.g / 1000 * (dot(perp, perp) / 1e6); }
      // s per 60° at the joint: the actuator's speed (or rpm: 10 / rpm, but no faster than 0.1 s: motors given in rpm run
      // with acceleration ramps), slowed by the gearing
      const t = (act0?.speed || (act0?.rpm ? Math.max(10 / act0.rpm, 0.1) : 0.2)) * (j.part.joint.gear || 1), alpha = 4 * (Math.PI / 3) / (t * t);   // rad/s²
      inertia = I * alpha / 0.0981;   // N.m -> kg.cm
    }
    const crossing = cables.filter(c => c.joints?.includes(j.id)).length, drag = Number.isFinite(j.part.joint.drag) ? j.part.joint.drag : 0.3 * crossing;
    const need = j.type === 'rotate' ? worst + drag + inertia : worst, act = act0, gear = j.part.joint.gear || 1;
    const rated = act ? (j.type === 'rotate' ? (act.torque ?? (act.stall ? act.stall * 0.6 : null)) : act.force) : null, have = rated != null ? rated * gear : null;
    const unitOf = j.type === 'rotate' ? 'kg.cm' : 'N', margin = have != null && need > 0 ? have / need : null;
    const grams = cog(list, M, placements(parts, {})).g, unknown = list.filter(p => !M.get(p.id)?.g).map(p => p.name);
    const tips = [], issues = [];
    if (j.part.joint.actuator && !act) issues.push({ level: 'warn', text: `"${j.part.joint.actuator}" has no "actuator" numbers in the library (torque, speed, range)` });
    if (!j.part.joint.actuator && grams >= 5) tips.push(`no actuator on this joint: add "actuator": "<library id>" to check it can move the ${r1(grams)} g it carries`);
    if (margin != null && margin < 1) issues.push({ level: 'bad', text: `needs ${r1(need)} ${unitOf} but ${j.part.joint.actuator} gives ${r1(have)}: it will stall` });
    else if (margin != null && margin < 1.5) issues.push({ level: 'warn', text: `only ${r1(margin)}x margin (${r1(have)} / ${r1(need)} ${unitOf}): aim for 1.5-2x` });
    if (act?.range && act.range !== 'continuous' && j.type === 'rotate' && (j.max - j.min) / gear > act.range + 0.5) issues.push({ level: 'bad', text: `the joint turns ${j.max - j.min}° but the actuator only ${act.range}°${gear !== 1 ? ` (x${gear} gearing)` : ''}` });
    if (j.type === 'rotate' && cgAt?.c && need > 0.5 && (margin == null || margin < 2)) {
      const off = Math.hypot(...sub(cgAt.c, j.origin).map((v, k) => v - unit(j.axis)[k] * dot(sub(cgAt.c, j.origin), unit(j.axis)))) / 10;
      tips.push(`the load sits ${r1(off)} cm from the axis: a counterweight of about ${Math.round(cgAt.g * off / Math.max(off, 3))} g ${r1(Math.max(off, 3))} cm on the other side, or moving weight nearer the axis, takes most of it off`);
      if (margin != null && margin < 1.5) tips.push(`or gear it ${r1(Math.ceil(need * 1.5 / (rated || 1) * 2) / 2)}:1, or use a stronger actuator (≥ ${r1(need * 1.5)} ${unitOf})`);
    }
    if (unknown.length) tips.push(`no weight for ${unknown.join(', ')}: give them "mass" (g) or a weight in the library`);
    out.push({ id: j.id, name: j.name, type: j.type, grams: r1(grams), need: r2(need), gravity: r2(worst), drag: r2(drag), inertia: r2(inertia), at, cog: cgAt?.c?.map(r1) || null, actuator: j.part.joint.actuator || null, rated: have != null ? r2(have) : null, margin: margin != null ? r2(margin) : null, unit: unitOf, issues, tips });
  }
  return out;
}

// build order: a part before what is fastened to it, its fasteners (screws, nuts, inserts) right after it, children
// that move last within their parent; [{ step, id, name, on, note }]
export function buildOrder(parts) {
  const kids = new Map(); for (const p of parts) { const k = p.parent || ''; kids.set(k, [...(kids.get(k) || []), p]); }
  const fast = p => p.hardware || /screw|bolt|nut|insert|washer|pin\b|standoff/i.test(`${p.id} ${p.name}`) && p.component;
  const out = [], walk = (p, depth) => {
    out.push({ id: p.id, name: p.name, on: p.parent || null, depth, note: p.joint ? `${p.joint.name || 'joint'}: fit it at ${p.joint.value || 0}${p.joint.type === 'slide' ? ' mm' : '°'}` : '' });
    const ch = kids.get(p.id) || [];
    for (const c of ch.filter(fast)) walk(c, depth + 1);
    for (const c of ch.filter(c => !fast(c) && !c.joint)) walk(c, depth + 1);
    for (const c of ch.filter(c => !fast(c) && c.joint)) walk(c, depth + 1);
  };
  for (const r of kids.get('') || []) walk(r, 0);
  return out.map((s, i) => ({ step: i + 1, ...s }));
}

// Screw access (build steps aware of where the tool goes): a fastener (a component named screw / bolt, or with "drive")
// is driven along its own z axis from one end: "drive": "+z" | "-z" says which, else both ends are tried. A tool path
// (rays round a cylinder of radius max(1.5, screw d) mm, 60 mm long, from 0.3 mm past that end) that hits a printed part
// means that part must go on after the screw; when the part is the screw's own parent or above it in the chain, the
// screw cannot be reached at all. meshes: Map id -> flat xyz array in the part's own frame (printed parts).
// Returns { [screw id]: { side, blockers: [ids to fit after], stuck: [ids in the way that are already there] } }.
const MIN_CLEAR = 12;   // mm of room the shortest tool (an L hex key's short leg) needs
export function screwAccess(parts, meshes, { length = 60 } = {}) {
  const byId = new Map(parts.map(p => [p.id, p])), place = placements(parts, {}), out = {};
  const screws = parts.filter(p => p.component && (p.drive || /screw|bolt/i.test(`${p.id} ${p.name}`)));
  if (!screws.length) return out;
  // printed parts in the assembly frame, with their boxes
  const world = [];
  for (const p of parts) {
    const P = meshes.get(p.id); if (!P || p.component) continue;
    const m = place.get(p.id), W = new Float64Array(P.length), lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < P.length; i += 3) { const v = apply(m, [P[i], P[i + 1], P[i + 2]]); for (let k = 0; k < 3; k++) { W[i + k] = v[k]; if (v[k] < lo[k]) lo[k] = v[k]; if (v[k] > hi[k]) hi[k] = v[k]; } }
    world.push({ id: p.id, W, lo, hi });
  }
  const ancestors = p => { const s = new Set(); for (let q = byId.get(p.parent); q; q = byId.get(q.parent)) s.add(q.id); return s; };
  const hit = (o, d, W) => {   // nearest hit distance along d (unit) within length, Möller–Trumbore
    let best = Infinity;
    for (let t = 0; t < W.length; t += 9) {
      const e1 = [W[t + 3] - W[t], W[t + 4] - W[t + 1], W[t + 5] - W[t + 2]], e2 = [W[t + 6] - W[t], W[t + 7] - W[t + 1], W[t + 8] - W[t + 2]];
      const pv = cross(d, e2), det = dot(e1, pv); if (Math.abs(det) < 1e-12) continue;
      const tv = [o[0] - W[t], o[1] - W[t + 1], o[2] - W[t + 2]], u = dot(tv, pv) / det; if (u < 0 || u > 1) continue;
      const qv = cross(tv, e1), v = dot(d, qv) / det; if (v < 0 || u + v > 1) continue;
      const dist = dot(e2, qv) / det; if (dist > 1e-6 && dist < best) best = dist;
    }
    return best;
  };
  for (const s of screws) {
    const m = place.get(s.id), half = s.shape ? shapeHalf(s.shape) : [1.5, 1.5, 5];
    const d0 = s.shape?.cylinder ? s.shape.cylinder[0] : Math.min(half[0], half[1]) * 2, r = Math.max(1.5, d0);
    const ctr = apply(m, [0, 0, 0]), ax = unit(sub(apply(m, [0, 0, 1]), ctr)), ex = unit(sub(apply(m, [1, 0, 0]), ctr)), ey = cross(ax, ex);
    const anc = ancestors(s), sides = s.drive === '+z' ? [1] : s.drive === '-z' ? [-1] : [1, -1], tried = [];
    for (const sg of sides) {
      const dir = mul(ax, sg), end = add(ctr, mul(ax, sg * (half[2] + 0.3)));
      const rays = [end, ...[0, 1, 2, 3, 4, 5].map(i => add(end, add(mul(ex, r * Math.cos(i * Math.PI / 3)), mul(ey, r * Math.sin(i * Math.PI / 3)))))];
      const far = add(end, mul(dir, length)), blo = [0, 1, 2].map(k => Math.min(end[k], far[k]) - r), bhi = [0, 1, 2].map(k => Math.max(end[k], far[k]) + r);
      const blockers = [], stuck = []; let clear = length;
      for (const w of world) {
        if (w.id === s.id || [0, 1, 2].some(k => w.hi[k] < blo[k] || w.lo[k] > bhi[k])) continue;
        const dist = Math.min(...rays.map(o => hit(o, dir, w.W)));
        if (dist >= length) continue;
        if (anc.has(w.id)) { stuck.push(w.id); clear = Math.min(clear, dist); } else blockers.push(w.id);
      }
      tried.push({ side: sg > 0 ? '+z' : '-z', blockers, stuck, clear: Math.round(clear) });
    }
    // the end with the most room for the tool (parts already there), then the fewest parts to hold back
    const best = tried.sort((a, b) => (b.clear - a.clear) || (a.blockers.length - b.blockers.length))[0];
    out[s.id] = { ...best, tool: best.clear >= length ? 'any' : best.clear >= 25 ? 'short' : best.clear >= MIN_CLEAR ? 'key' : 'none', ...(best.clear < MIN_CLEAR ? { unreachable: true } : {}) };
  }
  return out;
}
// the build order with screw access: a screw goes in before every part that would be in its tool's way
export function buildOrderAccess(parts, access) {
  const order = buildOrder(parts), byId = new Map(parts.map(p => [p.id, p]));
  const subtree = id => { const ids = new Set([id]); let grew = true; while (grew) { grew = false; for (const p of parts) if (p.parent && ids.has(p.parent) && !ids.has(p.id)) { ids.add(p.id); grew = true; } } return ids; };
  for (let pass = 0; pass < 50; pass++) {
    let moved = false;
    for (const [sid, a] of Object.entries(access)) {
      for (const b of a.blockers || []) {
        const si = order.findIndex(x => x.id === sid), bi = order.findIndex(x => x.id === b);
        if (si < 0 || bi < 0 || bi > si) continue;
        const sub = subtree(b); if (sub.has(sid)) continue;
        const block = order.filter(x => sub.has(x.id)), rest = order.filter(x => !sub.has(x.id)), at = rest.findIndex(x => x.id === sid);
        order.splice(0, order.length, ...rest.slice(0, at + 1), ...block.map(x => ({ ...x, note: [x.note, `after ${byId.get(sid)?.name || sid}: it covers that screw`].filter(Boolean).join(' · ') })), ...rest.slice(at + 1));
        moved = true;
      }
    }
    if (!moved) break;
  }
  return order.map((s, i) => {
    const a = access[s.id], names = ids => ids.map(id => byId.get(id)?.name || id).join(', ');
    const room = a && a.tool !== 'any' ? ` (${a.clear} mm of room: ${a.tool === 'short' ? 'a stubby driver or hex key' : a.tool === 'key' ? 'only an L hex key' : 'no tool fits'})` : '';
    const why = a ? (a.unreachable ? `can't be reached: ${names(a.stuck)} ${a.clear} mm from its ends` : `drive it from its ${a.side} end${room}${a.blockers.length ? ` before ${names(a.blockers)}` : ''}`) : '';
    return { ...s, step: i + 1, ...(why ? { note: [s.note, why].filter(Boolean).join(' · ') } : {}), ...(a?.unreachable ? { stuck: true } : {}) };
  });
}

// tolerance stack-up: printed-to-printed joins along each chain from a root; each adds up to the fit clearance of play
// tolerance stack-up: for every leaf part, the chain of joins down from the root. Each join adds linear play (half its fit
// clearance, + 0.1 mm print tolerance per printed part) and an angle (clearance / engagement, or an actuator's gear
// backlash) that swings everything below it by its lever: the distance from the join (a joint's origin, else the child's
// centre) to the leaf's centre. Worst case = sum, likely = root of the sum of squares. fits = { press, snug, slide, loose }
// clearances (mm, on a diameter). Returns [{ id, name, worst, rss, chain, top: [{ at, kind, mm, why }], over, tip }].
const BACKLASH = { servo: 0.5, stepper: 0.1, bldc: 0.05, dc: 1, linear: 0 };   // degrees of play at the output, typical
export function tolerance(parts, M = new Map(), { fits = { press: 0.1, snug: 0.2, slide: 0.35, loose: 0.5 }, library = new Map(), print = 0.1, engage = 8 } = {}) {
  const byId = new Map(parts.map(p => [p.id, p])), place = placements(parts, {}), out = [];
  const centre = q => apply(place.get(q.id), M.get(q.id)?.c || [0, 0, 0]);
  for (const leaf of parts) {
    if (parts.some(q => q.parent === leaf.id) || !leaf.parent) continue;
    const tip = centre(leaf), items = [], chain = [];
    for (let q = leaf; q && q.parent; q = byId.get(q.parent)) {
      const par = byId.get(q.parent); if (!par) break;
      chain.unshift(q.name || q.id);
      const J = q.joint, kind = q.fit || (J && !J.actuator ? 'slide' : 'snug'), clr = kind === 'bearing' ? 0.02 : (fits[kind] ?? 0.2);
      const at = J?.type === 'rotate' ? J.origin : centre(q), lever = Math.hypot(...sub(tip, at));   // a slide's guide is round the part itself
      // distance of the tip from the joint's axis line (what a turn about the axis swings)
      const axisLever = J ? Math.hypot(...cross(sub(tip, J.origin), unit(J.axis))) : 0;
      let ang = 0, alev = 0, why;
      const lib = J?.actuator && library.get(J.actuator), act = lib?.actuator;
      if (J?.type === 'rotate' && act) { ang = (act.backlash ?? BACKLASH[act.kind] ?? 0.5) * Math.PI / 180 / (J.gear || 1); alev = axisLever; why = `${lib.name || J.actuator} backlash (~${(ang * 180 / Math.PI).toFixed(2)}°)`; }
      if (q.engage || (J && !act && kind !== 'bearing')) { const e = q.engage || engage, rock = clr / e; if (rock * lever > ang * alev) { ang = rock; alev = lever; why = `${kind} fit rocks (${clr} mm over ${e} mm${q.engage ? '' : ', a guess: give the part "engage" = its real bearing length'})`; } }
      if (!why) why = `${kind} fit (${clr} mm)`;
      const lin = clr / 2 + (!q.component ? print : 0) + (!par.component && !par.parent ? print : 0);
      items.push({ at: `${q.name || q.id} on ${par.name || par.id}`, kind: J ? `${J.type} joint` : 'fixed', mm: lin + ang * alev, lin, lever: Math.round(alev), why });
    }
    if (!items.length) continue;
    const worst = items.reduce((t, x) => t + x.mm, 0), rss = Math.sqrt(items.reduce((t, x) => t + x.mm * x.mm, 0));
    const top = items.slice().sort((a, b) => b.mm - a.mm).slice(0, 3).map(x => ({ ...x, mm: r2(x.mm) }));
    const limit = Number.isFinite(leaf.tol) ? leaf.tol : null;
    out.push({ id: leaf.id, name: leaf.name || leaf.id, worst: r2(worst), rss: r2(rss), joins: items.length, chain, top, limit, over: limit != null ? worst > limit : rss > 2,
      tip: top[0] ? (top[0].lever > 30 && top[0].mm > 0.5 ? `${top[0].at}: ${top[0].why} swings it ${top[0].mm} mm at ${top[0].lever} mm out; ${/backlash/.test(top[0].why) ? 'an anti-backlash spring, a servo with metal gears and a ball bearing, or a gear reduction there helps most' : `a longer engagement, a tighter fit${top[0].kind.includes('rotate') ? ', a bearing pair spaced apart' : ''} or a locating pin there helps most`}` : `${top[0].at} adds the most (${top[0].why})`) : '' });
  }
  return out.sort((a, b) => b.worst - a.worst);
}

export function stackUp(parts, fit = 0.2) {
  const byId = new Map(parts.map(p => [p.id, p])), out = [];
  for (const p of parts) {
    if (parts.some(q => q.parent === p.id)) continue;   // leaves only
    let n = 0, moving = 0, chain = [];
    for (let q = p; q; q = byId.get(q.parent)) { chain.unshift(q.name); const par = byId.get(q.parent); if (par && !par.component && !q.component) n++; if (q.joint) moving++; }
    if (n >= 3) out.push({ id: p.id, name: p.name, joins: n, moving, play: r2(n * fit), chain });
  }
  return out.sort((a, b) => b.play - a.play);
}
