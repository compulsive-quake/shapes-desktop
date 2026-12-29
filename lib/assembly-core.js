// Assembly: how a project's parts fit together, without a merged STL. Shared by the viewer's Assembly view (loaded by
// the page from /lib/) and lib/assembly.js (node); imports only lib/hardware-core.js.
//
// projects/<slug>/assembly.json:
//   { "parts": [
//       { "id": "turret",                 unique, kebab-case; other parts refer to it as "parent"
//         "name": "Turret",               shown in the list and on labels (default: the id)
//         "model": "turret.stl",          a printed part: one of the project's STLs. The same STL may be used by several parts.
//         "pos": [0, 0, 59.1],            where the STL's own origin goes in the assembly (mm)
//         "rot": [0, 0, 0],               degrees about x, then y, then z, applied before pos: exactly manifold's
//                                         .rotate([x, y, z]).translate(pos), so a script can reuse its own numbers
//         "parent": "motor-mount",        the part this one is fastened to; it follows every joint of its ancestors
//         "joint": {                      only if this part moves relative to its parent
//           "name": "Pan", "type": "rotate" (degrees) | "slide" (mm),
//           "origin": [0, 0, 0],          a point on the axis (ignored for slide)
//           "axis": [0, 0, 1],            right-hand rule: positive values turn counter-clockwise seen from the axis tip
//           "min": -165, "max": 165,      the mechanical range the slider covers
//           "value": 0 },                 the pose shown when the view opens (default 0, clamped into min..max)
//         "color": "#6aa0e0" },           optional
//       { "id": "pan-motor", "name": "Pan motor (2204)", "component": true,     not printed: motor, PCB, screw, bearing...
//         "shape": { "cylinder": [28, 13.1] },     [diameter, height] along z  |  { "box": [x, y, z] }  |  { "sphere": d },
//                                                  all centred on their own origin; or "model": "components/motor.stl"
//         "pos": [0, 0, 52.5], "parent": "motor-mount", "note": "4 x M2 on a 12 mm circle",
//         "library": "esp32-c3-supermini" } ] }          optional: the component library entry it is (library/<id>/)
//
// "hardware": "m3x10-button" (components): a screw, nut, washer, insert, bearing or magnet from the hardware catalogue (ids and
// frame in lib/hardware-core.js: centred on its origin, axis z, a screw's head at +z, or at -z with "drive": "-z"). It is
// drawn and weighed from the catalogue; "shape" and "name" are not needed.
// "group": "Lid screws" (optional, components): the row this part is listed under in the Assembly box, with one tick for all
// of them. Screws, nuts, washers, inserts, bearings and magnets (fastenerKind) are always listed under a row of their kind,
// and inside it by "group"; without one, parts with the same name go together.
//
// Variants (one arm or two, with or without an option): each is a file of its own next to assembly.json, named
// assembly-<variant>.json, same format. An optional top-level "name" ("Two arms") is what the viewer's list shows.
// Never put two variants into one file side by side: the Assembly view swaps between the files.
//
// Every pos, rot, joint origin and axis is given in ONE frame: the assembly's own, with every joint at 0. The viewer
// works out the motion: a part's place = (motion of each ancestor joint, outermost first) x (its rest placement).

import { hardware, SCREW_KINDS } from './hardware-core.js';

const D = Math.PI / 180;
const ID = /^[a-z0-9][a-z0-9._-]*$/i;
const vec3 = (v, dflt) => Array.isArray(v) && v.length === 3 && v.every(n => typeof n === 'number' && Number.isFinite(n)) ? v.slice() : dflt;

// ---- 4 x 4 matrices, column-major arrays of 16 (what three.js Matrix4.fromArray and manifold's transform() take) ----
export const identity = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
export function mul(a, b) {
  const o = new Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return o;
}
export const translation = ([x, y, z]) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
export function rotationAbout([x, y, z], deg) {
  const l = Math.hypot(x, y, z) || 1; x /= l; y /= l; z /= l;
  const c = Math.cos(deg * D), s = Math.sin(deg * D), t = 1 - c;
  return [t * x * x + c, t * x * y + s * z, t * x * z - s * y, 0, t * x * y - s * z, t * y * y + c, t * y * z + s * x, 0, t * x * z + s * y, t * y * z - s * x, t * z * z + c, 0, 0, 0, 0, 1];
}
// manifold's .rotate([x, y, z]): about x first, then y, then z
export const rotationXYZ = ([x, y, z]) => mul(rotationAbout([0, 0, 1], z), mul(rotationAbout([0, 1, 0], y), rotationAbout([1, 0, 0], x)));
export const apply = (m, [x, y, z]) => [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];

// ---- reading assembly.json ----
// Returns { parts, errors }: every usable part with defaults filled in, and what is wrong with the rest in plain words.
// `models` (optional): the STL names that exist in the project, to catch a part pointing at a file that is not there.
export function normalize(raw, models) {
  const errors = [], parts = [], ids = new Set();
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.parts)) return { parts, errors: ['assembly.json must be { "parts": [ ... ] }'] };
  raw.parts.forEach((p, i) => {
    const at = `part ${i + 1}${p && p.id ? ` ("${p.id}")` : ''}`;
    if (!p || typeof p !== 'object') return errors.push(`${at}: not an object`);
    if (typeof p.id !== 'string' || !ID.test(p.id)) return errors.push(`${at}: needs an "id" (letters, digits, - . _)`);
    if (ids.has(p.id)) return errors.push(`${at}: the id is used twice`);
    const hw = p.hardware != null ? hardware(p.hardware) : null, component = !!p.component || !!hw;
    if (p.hardware != null && !hw) errors.push(`${at}: no hardware "${p.hardware}" in the catalogue (node lib/hardware.js find <words>)`);
    let shape = null, model = typeof p.model === 'string' && p.model ? p.model.replace(/\\/g, '/') : null;
    if (model && (!/\.stl$/i.test(model) || model.split('/').some(s => !s || s.startsWith('.')))) { errors.push(`${at}: "model" must be an STL path inside the project`); model = null; }
    if (model && !component && model.includes('/')) { errors.push(`${at}: a printed part's "model" must be one of the project's own STLs (no folder)`); model = null; }
    if (hw) { model = null; shape = { cylinder: [hw.d, hw.total] }; }
    if (!model && !hw && p.shape && typeof p.shape === 'object') {
      const s = p.shape, pos = a => Array.isArray(a) && a.every(n => typeof n === 'number' && n > 0);
      if (pos(s.box) && s.box.length === 3) shape = { box: s.box.slice() };
      else if (pos(s.cylinder) && s.cylinder.length === 2) shape = { cylinder: s.cylinder.slice() };
      else if (typeof s.sphere === 'number' && s.sphere > 0) shape = { sphere: s.sphere };
      else errors.push(`${at}: "shape" must be { "box": [x, y, z] }, { "cylinder": [diameter, height] } or { "sphere": diameter }`);
    }
    if (!model && !shape) return errors.push(`${at}: needs a "model" (STL)${component ? ' or a "shape"' : ''}`);
    if (!component && shape) { errors.push(`${at}: only components ("component": true) can use a "shape"; a printed part needs its STL`); return; }
    if (model && !model.includes('/') && models && !models.includes(model)) errors.push(`${at}: ${model} is not in the project`);
    let joint = null;
    if (p.joint != null) {
      const j = p.joint, type = j.type === 'slide' ? 'slide' : 'rotate', axis = vec3(j.axis, null);
      if (typeof j !== 'object' || !axis || !Math.hypot(...axis)) errors.push(`${at}: the joint needs an "axis" like [0, 0, 1]`);
      else if (!(Number.isFinite(j.min) && Number.isFinite(j.max) && j.min < j.max)) errors.push(`${at}: the joint needs "min" < "max"`);
      else {
        if (j.type && j.type !== 'rotate' && j.type !== 'slide') errors.push(`${at}: joint type "${j.type}" is not known (rotate or slide); shown as rotate`);
        const l = Math.hypot(...axis);
        joint = { name: typeof j.name === 'string' && j.name ? j.name : p.id, type, origin: vec3(j.origin, [0, 0, 0]), axis: axis.map(v => v / l), min: j.min, max: j.max,
          value: Math.min(j.max, Math.max(j.min, Number.isFinite(j.value) ? j.value : 0)) };
      }
    }
    if (p.pos != null && !vec3(p.pos)) errors.push(`${at}: "pos" must be [x, y, z]`);
    if (p.rot != null && !vec3(p.rot)) errors.push(`${at}: "rot" must be [x, y, z] in degrees`);
    ids.add(p.id);
    parts.push({ id: p.id, name: typeof p.name === 'string' && p.name ? p.name : hw ? hw.name : p.id, component, model, shape, pos: vec3(p.pos, [0, 0, 0]), rot: vec3(p.rot, [0, 0, 0]),
      parent: typeof p.parent === 'string' && p.parent ? p.parent : null, joint, color: typeof p.color === 'string' && /^#[0-9a-f]{6}$/i.test(p.color) ? p.color : null,
      note: typeof p.note === 'string' ? p.note : '', library: typeof p.library === 'string' ? p.library : '', group: typeof p.group === 'string' ? p.group.trim() : '',
      ...(hw ? { hardware: hw.id, mass: Number.isFinite(p.mass) ? p.mass : hw.grams, ...(SCREW_KINDS.includes(hw.kind) ? { drive: p.drive === '-z' ? '-z' : '+z' } : {}) } : {}) });
  });
  const byId = new Map(parts.map(p => [p.id, p]));
  for (const p of parts) {
    if (p.parent && !byId.has(p.parent)) { errors.push(`part "${p.id}": parent "${p.parent}" does not exist`); p.parent = null; }
    const seen = new Set([p.id]);
    for (let q = p; q.parent; q = byId.get(q.parent)) {
      if (seen.has(q.parent)) { errors.push(`part "${p.id}": its parents form a loop`); p.parent = null; break; }
      seen.add(q.parent);
    }
  }
  return { parts, errors };
}

// "Screws", "Nuts", ... for a small bought part drawn as a simple round shape and named like one, else ''
const FASTENERS = [['Nuts', /\b(nut|nyloc|nylock)s?\b/i], ['Washers', /\bwashers?\b/i], ['Inserts', /\binserts?\b/i], ['Screws', /\b(screw|bolt)s?\b/i], ['Bearings', /\bbearings?\b/i], ['Magnets', /\bmagnets?\b/i]];
export const fastenerKind = p => p.hardware ? hardware(p.hardware).group : p.component && !p.library && p.shape?.cylinder ? FASTENERS.find(([, re]) => re.test(p.name))?.[0] || '' : '';
// The components as the Assembly box lists them: parts and groups { key, name, items, parts (every part below) }, nested
export function componentTree(comps) {
  const out = [], at = new Map();
  const group = (list, key, name) => { let g = at.get(key); if (!g) { g = { key, name, items: [], parts: [] }; at.set(key, g); list.push(g); } return g; };
  const count = new Map(); for (const p of comps) count.set(p.name, (count.get(p.name) || 0) + 1);
  for (const p of comps) {
    const kind = fastenerKind(p), sub = p.group || (kind && count.get(p.name) > 1 ? p.name : '');
    let list = out, key = '';
    if (kind) { const g = group(list, key = kind, kind); g.parts.push(p); list = g.items; }
    if (sub) { const g = group(list, key + '/' + sub, sub); g.parts.push(p); list = g.items; }
    list.push(p);
  }
  return [...out.filter(x => !x.items || !FASTENERS.some(([k]) => k === x.key)), ...out.filter(x => x.items && FASTENERS.some(([k]) => k === x.key))];
}

// The joints of an assembly, in file order: [{ id (the moving part's id), part, ...joint }]
export const jointsOf = parts => parts.filter(p => p.joint).map(p => ({ id: p.id, part: p, ...p.joint }));
export const restMatrix = p => mul(translation(p.pos), rotationXYZ(p.rot));
export function motion(j, value) {
  if (j.type === 'slide') return translation(j.axis.map(a => a * value));
  return mul(translation(j.origin), mul(rotationAbout(j.axis, value), translation(j.origin.map(v => -v))));
}
// Where every part is for the given joint values ({ <part id>: value }, missing ones use the joint's own "value").
// Returns Map(id -> matrix) taking the part's own coordinates (the STL's, or the shape's centre) into the assembly.
export function placements(parts, values = {}) {
  const byId = new Map(parts.map(p => [p.id, p])), moved = new Map(), out = new Map();
  const chain = p => {   // motion of every joint from the root down to and including this part's own
    if (moved.has(p.id)) return moved.get(p.id);
    let m = p.parent ? chain(byId.get(p.parent)) : identity();
    if (p.joint) { const v = values[p.id]; m = mul(m, motion(p.joint, Number.isFinite(v) ? Math.min(p.joint.max, Math.max(p.joint.min, v)) : p.joint.value)); }
    moved.set(p.id, m); return m;
  };
  for (const p of parts) out.set(p.id, mul(chain(p), restMatrix(p)));
  return out;
}
// Half extents of a component shape (it is centred on its own origin)
export const shapeHalf = s => s.box ? s.box.map(v => v / 2) : s.cylinder ? [s.cylinder[0] / 2, s.cylinder[0] / 2, s.cylinder[1] / 2] : [s.sphere / 2, s.sphere / 2, s.sphere / 2];
