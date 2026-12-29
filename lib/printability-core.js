// Printability of one part as it sits on the bed (roadmap Phase 1b). No imports: also loadable by the page.
//
// analyze(pos, opts) takes a flat triangle array (x,y,z per vertex, 9 numbers per triangle, the STL as printed:
// bottom at z=0) and returns:
//   { size, volume, height, contact, overhang, support: { volume, grams }, regions: [...], better: {...} | null }
//   overhang       projected area (mm²) of downward faces steeper than `angle` from vertical (default 45°) that do
//                  not sit on the bed and have more than 1 mm of air under them (smaller gaps bridge or sag)
//   support        a rough volume (mm³): every such face's projected area times the air under it, down to the next
//                  surface of the part or the bed (a ray down from its centre); grams at ~25 % fill. Tree supports
//                  use less. Good for comparing orientations and parts, not a slicer number.
//   regions        the overhangs grouped into connected patches, biggest support first, with their box and lowest z:
//                  each is a place where a split, a 45° chamfer or a turn would save support
//   better         another orientation (largest flat faces and the six axes) that needs clearly less support:
//                  { down: [x,y,z] = the direction in the part's own frame that should face the bed, support, saved }
// Rules of thumb used by suggestions(): a part needs a look when support > 15 % of its own volume or > 1.5 cm³.

const ANGLE = 45, MIN_AIR = 1.0, FILL = 0.25;

function bounds(pos) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) for (let k = 0; k < 3; k++) { const v = pos[i + k]; if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v; }
  return { lo, hi };
}

// Signed volume of a closed mesh (mm³).
function meshVolume(pos) {
  let v = 0;
  for (let i = 0; i < pos.length; i += 9) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = pos.subarray ? pos.subarray(i, i + 9) : pos.slice(i, i + 9);
    v += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
  }
  return Math.abs(v / 6);
}

// xy grid of triangles for "what is below this point" rays
function grid(pos, lo, hi) {
  const n = pos.length / 9, span = Math.max(hi[0] - lo[0], hi[1] - lo[1], 1), cell = Math.max(span / 96, 0.5);
  const nx = Math.ceil((hi[0] - lo[0]) / cell) + 1, ny = Math.ceil((hi[1] - lo[1]) / cell) + 1, cells = new Map();
  for (let t = 0; t < n; t++) {
    const o = t * 9, xs = [pos[o], pos[o + 3], pos[o + 6]], ys = [pos[o + 1], pos[o + 4], pos[o + 7]];
    const x0 = Math.floor((Math.min(...xs) - lo[0]) / cell), x1 = Math.floor((Math.max(...xs) - lo[0]) / cell);
    const y0 = Math.floor((Math.min(...ys) - lo[1]) / cell), y1 = Math.floor((Math.max(...ys) - lo[1]) / cell);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) { const k = x * ny + y; let a = cells.get(k); if (!a) cells.set(k, a = []); a.push(t); }
  }
  return { cell, ny, cells, lo };
}
// highest surface below (x, y, z) other than triangle `skip`; -Infinity when nothing is below
function below(pos, g, x, y, z, skip) {
  const list = g.cells.get(Math.floor((x - g.lo[0]) / g.cell) * g.ny + Math.floor((y - g.lo[1]) / g.cell)); if (!list) return -Infinity;
  let best = -Infinity;
  for (const t of list) {
    if (t === skip) continue;
    const o = t * 9, ax = pos[o], ay = pos[o + 1], bx = pos[o + 3], by = pos[o + 4], cx = pos[o + 6], cy = pos[o + 7];
    const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy); if (Math.abs(d) < 1e-12) continue;
    const l1 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / d, l2 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / d, l3 = 1 - l1 - l2;
    if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) continue;
    const hz = l1 * pos[o + 2] + l2 * pos[o + 5] + l3 * pos[o + 8];
    if (hz < z - 0.05 && hz > best) best = hz;
  }
  return best;
}

// Support needed by the mesh as it lies (z up, bed at its lowest point).
function supportOf(pos, { angle = ANGLE, regions = false } = {}) {
  const { lo, hi } = bounds(pos), g = grid(pos, lo, hi), lim = -Math.cos(angle * Math.PI / 180), n = pos.length / 9;
  let area = 0, vol = 0, contact = 0;
  const over = [];   // [tri, projected area, air]
  for (let t = 0; t < n; t++) {
    const o = t * 9;
    const ux = pos[o + 3] - pos[o], uy = pos[o + 4] - pos[o + 1], uz = pos[o + 5] - pos[o + 2];
    const vx = pos[o + 6] - pos[o], vy = pos[o + 7] - pos[o + 1], vz = pos[o + 8] - pos[o + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, len = Math.hypot(nx, ny, nz); if (len < 1e-12) continue;
    const cz = nz / len, proj = Math.abs(nz) / 2;   // area projected on the bed
    const zmax = Math.max(pos[o + 2], pos[o + 5], pos[o + 8]);
    if (cz < -0.98 && zmax < lo[2] + 0.3) { contact += proj; continue; }   // on the bed
    if (cz >= lim) continue;
    const x = (pos[o] + pos[o + 3] + pos[o + 6]) / 3, y = (pos[o + 1] + pos[o + 4] + pos[o + 7]) / 3, z = (pos[o + 2] + pos[o + 5] + pos[o + 8]) / 3;
    const under = Math.max(below(pos, g, x, y, z, t), lo[2]), air = z - under;
    if (air < MIN_AIR) continue;
    area += proj; vol += proj * air;
    if (regions) over.push([t, proj, air]);
  }
  const out = { overhang: area, support: vol, contact, lo, hi };
  if (regions) out.regions = groupRegions(pos, over);
  return out;
}

// connected patches of overhang triangles (sharing a vertex), biggest support first
function groupRegions(pos, over) {
  const key = (o, k) => `${Math.round(pos[o + k * 3] * 100)},${Math.round(pos[o + k * 3 + 1] * 100)},${Math.round(pos[o + k * 3 + 2] * 100)}`;
  const parent = over.map((_, i) => i), find = i => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  const byVert = new Map();
  over.forEach(([t], i) => { for (let k = 0; k < 3; k++) { const kk = key(t * 9, k), j = byVert.get(kk); if (j === undefined) byVert.set(kk, i); else parent[find(i)] = find(j); } });
  const groups = new Map();
  over.forEach(([t, proj, air], i) => {
    const r = find(i); let g = groups.get(r);
    if (!g) groups.set(r, g = { area: 0, support: 0, lo: [Infinity, Infinity, Infinity], hi: [-Infinity, -Infinity, -Infinity] });
    g.area += proj; g.support += proj * air;
    for (let k = 0; k < 9; k++) { const v = pos[t * 9 + k], a = k % 3; if (v < g.lo[a]) g.lo[a] = v; if (v > g.hi[a]) g.hi[a] = v; }
  });
  return [...groups.values()].sort((a, b) => b.support - a.support);
}

// rotate the mesh so direction d (unit, part frame) points down (-z), then drop it on the bed
function turnDown(pos, d) { return turnWith(pos, d).pos; }
// the same turn with its matrix (row-major 3x3) and the z shift that puts the part back on the bed, so boxes and
// normals given in the STL's frame (show faces, load pieces) can follow it
export function turnWith(pos, d) {
  const [dx, dy, dz] = d, tx = 0, ty = 0, tz = -1;   // Rodrigues: rotate d onto (0,0,-1)
  const cx = dy * tz - dz * ty, cy = dz * tx - dx * tz, cz = dx * ty - dy * tx, s = Math.hypot(cx, cy, cz), c = dx * tx + dy * ty + dz * tz;
  let m;
  if (s < 1e-9) m = c > 0 ? [1, 0, 0, 0, 1, 0, 0, 0, 1] : [1, 0, 0, 0, -1, 0, 0, 0, -1];
  else {
    const kx = cx / s, ky = cy / s, kz = cz / s, v = 1 - c;
    m = [c + kx * kx * v, kx * ky * v - kz * s, kx * kz * v + ky * s, ky * kx * v + kz * s, c + ky * ky * v, ky * kz * v - kx * s, kz * kx * v - ky * s, kz * ky * v + kx * s, c + kz * kz * v];
  }
  const out = new Float32Array(pos.length); let zmin = Infinity;
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i], y = pos[i + 1], z = pos[i + 2];
    out[i] = m[0] * x + m[1] * y + m[2] * z; out[i + 1] = m[3] * x + m[4] * y + m[5] * z; out[i + 2] = m[6] * x + m[7] * y + m[8] * z;
    if (out[i + 2] < zmin) zmin = out[i + 2];
  }
  for (let i = 2; i < out.length; i += 3) out[i] -= zmin;
  return { pos: out, m, shift: -zmin };
}
const rotV = (m, v) => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];

// candidate "down" directions: the largest flat faces and the six axes
function candidates(pos) {
  const bins = new Map();
  for (let o = 0; o < pos.length; o += 9) {
    const ux = pos[o + 3] - pos[o], uy = pos[o + 4] - pos[o + 1], uz = pos[o + 5] - pos[o + 2], vx = pos[o + 6] - pos[o], vy = pos[o + 7] - pos[o + 1], vz = pos[o + 8] - pos[o + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, len = Math.hypot(nx, ny, nz); if (len < 1e-9) continue;
    const k = [nx, ny, nz].map(v => Math.round(v / len * 20)).join(','); const b = bins.get(k) || { n: [0, 0, 0], a: 0 };
    b.n[0] += nx / 2; b.n[1] += ny / 2; b.n[2] += nz / 2; b.a += len / 2; bins.set(k, b);
  }
  const list = [...bins.values()].sort((a, b) => b.a - a.a).slice(0, 12).map(b => { const l = Math.hypot(...b.n) || 1; return b.n.map(v => v / l); });
  for (const d of [[0, 0, -1], [0, 0, 1], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]]) if (!list.some(e => e[0] * d[0] + e[1] * d[1] + e[2] * d[2] > 0.999)) list.push(d);
  return list;
}

export function analyze(pos, { angle = ANGLE, density = 1.24, orient = true } = {}) {
  const here = supportOf(pos, { angle, regions: true }), volume = meshVolume(pos);
  const size = here.hi.map((v, k) => v - here.lo[k]);
  const res = {
    size, height: size[2], volume, contact: here.contact, overhang: here.overhang,
    support: { volume: here.support, grams: here.support * FILL * density / 1000 },
    regions: here.regions.filter(r => r.support > 20).slice(0, 6).map(r => ({ area: r.area, support: r.support, lo: r.lo, hi: r.hi, from: r.lo[2] - here.lo[2] })),
    better: null,
  };
  // only look for a better way down when this one needs real support (and the mesh is not huge)
  if (orient && here.support > 150 && pos.length / 9 < 400000) {
    let best = null;
    for (const d of candidates(pos)) {
      if (d[2] < -0.999) continue;   // that is the current orientation
      const turned = turnDown(pos, d), s = supportOf(turned, { angle });
      // a candidate must also stand: some bed contact, and not far taller than it is wide
      const sz = s.hi.map((v, k) => v - s.lo[k]);
      if (s.contact < 20 || sz[2] > 2.5 * Math.max(sz[0], sz[1]) + 10) continue;
      if (!best || s.support < best.support) best = { down: d.map(v => +v.toFixed(3)), support: s.support, contact: s.contact, height: sz[2] };
    }
    if (best && best.support < here.support * 0.6 && here.support - best.support > 200) res.better = { ...best, saved: here.support - best.support };
  }
  return res;
}

// in words: which side of the part (its own frame) a direction is
export function sideName(d) {
  const [x, y, z] = d, a = [Math.abs(x), Math.abs(y), Math.abs(z)], k = a.indexOf(Math.max(...a));
  const axis = ['X', 'Y', 'Z'][k], sign = d[k] > 0 ? '+' : '−', pure = a[k] > 0.97;
  return `${pure ? '' : 'roughly '}the ${sign}${axis} side${axis === 'Z' ? (sign === '+' ? ' (its current top)' : ' (its current bottom)') : ''}`;
}

// Plain-language findings for one analysed part. thresholds can be tuned later from print results (Phase 4).
export function suggestions(a, { maxShare = 0.15, maxSupport = 1500 } = {}) {
  const out = [], cm = v => (v / 1000).toFixed(v < 10000 ? 1 : 0) + ' cm³';
  const needs = a.support.volume > maxSupport || (a.support.volume > 300 && a.volume > 0 && a.support.volume / a.volume > maxShare);
  if (a.contact < 30 && a.height > 15) out.push({ kind: 'contact', text: `only ${a.contact.toFixed(0)} mm² touches the bed for a ${a.height.toFixed(0)} mm tall part: add a brim, or lay it on a bigger flat face` });
  if (!needs) return out;
  if (a.better) out.push({ kind: 'orient', text: `turn it so ${sideName(a.better.down)} faces the bed: support drops from ~${cm(a.support.volume)} to ~${cm(a.better.support)} (Auto orient in the Model view, or a .rotate() in the script)` });
  if (a.better && a.better.support < a.support.volume * 0.25) return out;   // turning it solves it: no splits needed
  for (const r of a.regions.slice(0, 3)) {
    if (r.support < Math.max(300, a.support.volume * 0.2)) continue;
    const w = (r.hi[0] - r.lo[0]).toFixed(0), d = (r.hi[1] - r.lo[1]).toFixed(0);
    out.push({ kind: 'split', text: `overhang ${w} × ${d} mm from z ${r.from.toFixed(0)} mm (x ${r.lo[0].toFixed(0)}–${r.hi[0].toFixed(0)}, y ${r.lo[1].toFixed(0)}–${r.hi[1].toFixed(0)}) needs ~${cm(r.support)} of support: print that piece separately (slot and groove, dovetail, pins or screws) or give it a 45° chamfer`, region: r });
  }
  if (!out.some(o => o.kind !== 'contact')) out.push({ kind: 'support', text: `needs ~${cm(a.support.volume)} of support (${Math.round(a.support.volume / Math.max(a.volume, 1) * 100)} % of the part): look for overhangs to chamfer or split off` });
  return out;
}

// ---- Surface finish (Phase 1c): what each face looks like after printing, and the "show faces" people will see ----
// Classes per triangle: plate (prints on the build plate: textured on Textured PEI, glossy on smooth plates),
// top (upward face: smooth, can be ironed), walls (layer lines), underside (steep overhang or bridge: droops a little),
// supported (rests on support: rough). shows = [{ name, center, size, normal }] in the STL's frame (project.json
// features with show: true).
export const FINISH = { plate: 0, top: 1, walls: 2, underside: 3, supported: 4 };
export const FINISH_NAMES = ['on the plate', 'top (smooth)', 'walls (layer lines)', 'underside (droopy)', 'on support (rough)'];

export function classify(pos, shows = [], { angle = ANGLE } = {}) {
  const { lo, hi } = bounds(pos), g = grid(pos, lo, hi), lim = -Math.cos(angle * Math.PI / 180), n = pos.length / 9;
  const cls = new Uint8Array(n), show = new Int16Array(n).fill(-1), area = new Float32Array(n);
  const boxes = shows.map(s => ({ n: s.normal, lo: s.center.map((c, k) => c - (s.size?.[k] || 0) / 2 - 0.6), hi: s.center.map((c, k) => c + (s.size?.[k] || 0) / 2 + 0.6) }));
  for (let t = 0; t < n; t++) {
    const o = t * 9;
    const ux = pos[o + 3] - pos[o], uy = pos[o + 4] - pos[o + 1], uz = pos[o + 5] - pos[o + 2], vx = pos[o + 6] - pos[o], vy = pos[o + 7] - pos[o + 1], vz = pos[o + 8] - pos[o + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, len = Math.hypot(nx, ny, nz);
    if (len < 1e-12) { cls[t] = FINISH.walls; continue; }
    area[t] = len / 2;
    const cz = nz / len, x = (pos[o] + pos[o + 3] + pos[o + 6]) / 3, y = (pos[o + 1] + pos[o + 4] + pos[o + 7]) / 3, z = (pos[o + 2] + pos[o + 5] + pos[o + 8]) / 3;
    const zmax = Math.max(pos[o + 2], pos[o + 5], pos[o + 8]);
    if (cz < -0.98 && zmax < lo[2] + 0.3) cls[t] = FINISH.plate;
    else if (cz > 0.95) cls[t] = FINISH.top;
    else if (cz < lim) cls[t] = z - Math.max(below(pos, g, x, y, z, t), lo[2]) >= MIN_AIR ? FINISH.supported : FINISH.underside;
    else if (cz < -0.3) cls[t] = FINISH.underside;
    else cls[t] = FINISH.walls;
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i]; if (!b.n || (nx * b.n[0] + ny * b.n[1] + nz * b.n[2]) / len < 0.85) continue;
      if (x < b.lo[0] || x > b.hi[0] || y < b.lo[1] || y > b.hi[1] || z < b.lo[2] || z > b.hi[2]) continue;
      show[t] = i; break;
    }
  }
  return { cls, show, area };
}

// Per show face: area by finish class; score = share of all show-face area that prints on the plate (textured on
// Textured PEI). Suggestions: turn the part so its show face is on the plate, or split it when show faces point
// different ways. plateFinish: 'textured' | 'smooth'.
export function finish(pos, shows, { plateFinish = 'textured', support = null } = {}) {
  if (!shows?.length) return null;
  const { cls, show, area } = classify(pos, shows), per = shows.map(s => ({ name: s.name, normal: s.normal, area: 0, by: [0, 0, 0, 0, 0] }));
  for (let t = 0; t < cls.length; t++) if (show[t] >= 0) { const p = per[show[t]]; p.area += area[t]; p.by[cls[t]] += area[t]; }
  const total = per.reduce((a, p) => a + p.area, 0), onPlate = per.reduce((a, p) => a + p.by[FINISH.plate], 0);
  for (const p of per) p.main = p.area ? p.by.indexOf(Math.max(...p.by)) : -1;
  const res = { plateFinish, score: total ? onPlate / total : 0, faces: per, suggestions: [] };
  const plateWord = plateFinish === 'textured' ? 'textured' : 'smooth and glossy';
  const off = per.filter(p => p.area > 0 && p.main !== FINISH.plate);
  const missing = per.filter(p => !p.area);
  for (const p of missing) res.suggestions.push({ kind: 'show', text: `show face "${p.name}" is not on the model any more (it moved or changed): mark it again in Pieces` });
  if (!off.length) return res;
  // do the show faces that miss the plate all face one way? then one turn puts them on the plate
  const dirs = [];
  for (const p of per.filter(q => q.area && q.normal)) if (!dirs.some(d => d[0] * p.normal[0] + d[1] * p.normal[1] + d[2] * p.normal[2] > 0.9)) dirs.push(p.normal);
  if (dirs.length === 1) {
    const d = dirs[0], turned = turnDown(pos, d), s = supportOf(turned);
    const extra = support != null ? s.support - support : null;
    res.suggestions.push({ kind: 'orient', down: d, text: `show face${off.length > 1 ? 's' : ''} ${off.map(p => `"${p.name}"`).join(', ')} print${off.length > 1 ? '' : 's'} as ${FINISH_NAMES[off[0].main]}: turn the part so ${sideName(d)} faces the plate for a ${plateWord} finish` + (extra != null && extra > 200 ? ` (support then rises by ~${(extra / 1000).toFixed(1)} cm³)` : '') + (extra != null && extra > 1500 ? `; that much support is worth avoiding: print the show face as a separate panel face-down and join it to the body (slot and groove, or screws)` : '') });
  } else {
    res.suggestions.push({ kind: 'split', text: `show faces ${per.filter(p => p.area).map(p => `"${p.name}"`).join(', ')} point ${dirs.length} different ways, so only one can print on the plate: split the part so each prints face-down (for example a ${plateWord} front panel plus the body, joined by slot and groove or screws), or print the most visible one face-down` });
  }
  return res;
}

// ---- Strength (Phase 1d): where a print is likely to snap. Fast rules, no simulation:
//   necks  — a layer whose cross-section is much smaller than the part above and below it (layers are weakest across
//            the layer line, so a thin section in z with a lever above it splits there)
//   thin   — walls thinner than 1.2 mm (three 0.4 mm lines), measured by a ray from each face inwards
// loads = pieces marked "takes load" ({ center, size }): necks and thin walls near them count double, and the advice
// names them. Returns per-triangle weakness 0..1 (for the viewer's heat map) and suggestions.
function layerAreas(pos, lo, hi, step) {
  const n = Math.max(1, Math.ceil((hi[2] - lo[2]) / step)), area = new Float64Array(n), zs = new Float64Array(n);
  for (let i = 0; i < n; i++) zs[i] = lo[2] + (i + 0.5) * step;
  for (let o = 0; o < pos.length; o += 9) {
    const z0 = Math.min(pos[o + 2], pos[o + 5], pos[o + 8]), z1 = Math.max(pos[o + 2], pos[o + 5], pos[o + 8]);
    const ux = pos[o + 3] - pos[o], uy = pos[o + 4] - pos[o + 1], uz = pos[o + 5] - pos[o + 2], vx = pos[o + 6] - pos[o], vy = pos[o + 7] - pos[o + 1], vz = pos[o + 8] - pos[o + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz;
    for (let i = Math.max(0, Math.ceil((z0 - lo[2]) / step - 0.5)); i < n && zs[i] <= z1; i++) {
      const z = zs[i], pts = [];
      for (let e = 0; e < 3; e++) {
        const a = o + e * 3, b = o + ((e + 1) % 3) * 3, za = pos[a + 2], zb = pos[b + 2];
        if ((za - z) * (zb - z) < 0) { const t = (z - za) / (zb - za); pts.push(pos[a] + t * (pos[b] - pos[a]), pos[a + 1] + t * (pos[b + 1] - pos[a + 1])); }
      }
      if (pts.length < 4) continue;
      let [x1, y1, x2, y2] = pts;
      if ((x2 - x1) * -ny + (y2 - y1) * nx < 0) [x1, y1, x2, y2] = [x2, y2, x1, y1];   // walk with the inside on the left
      area[i] += (x1 * y2 - x2 * y1) / 2;
    }
  }
  return { area, zs, step };
}
// 3D grid of triangles for short rays (wall thickness)
function grid3(pos, lo, hi, cell) {
  const dim = [0, 1, 2].map(k => Math.max(1, Math.ceil((hi[k] - lo[k]) / cell) + 1)), cells = new Map();
  for (let o = 0, t = 0; o < pos.length; o += 9, t++) {
    const a = [0, 1, 2].map(k => Math.floor((Math.min(pos[o + k], pos[o + 3 + k], pos[o + 6 + k]) - lo[k]) / cell));
    const b = [0, 1, 2].map(k => Math.floor((Math.max(pos[o + k], pos[o + 3 + k], pos[o + 6 + k]) - lo[k]) / cell));
    for (let x = a[0]; x <= b[0]; x++) for (let y = a[1]; y <= b[1]; y++) for (let z = a[2]; z <= b[2]; z++) { const k = (x * dim[1] + y) * dim[2] + z; let l = cells.get(k); if (!l) cells.set(k, l = []); l.push(t); }
  }
  return { cell, dim, cells, lo };
}
function rayHit(pos, g, p, d, maxT, skip) {
  let best = maxT; const seen = new Set();
  for (let s = 0; s <= maxT + g.cell; s += g.cell / 2) {
    const q = [0, 1, 2].map(k => Math.floor((p[k] + d[k] * Math.min(s, maxT) - g.lo[k]) / g.cell));
    if (q.some((v, k) => v < 0 || v >= g.dim[k])) continue;
    const list = g.cells.get((q[0] * g.dim[1] + q[1]) * g.dim[2] + q[2]); if (!list) continue;
    for (const t of list) {
      if (t === skip || seen.has(t)) continue; seen.add(t);
      const o = t * 9, e1 = [pos[o + 3] - pos[o], pos[o + 4] - pos[o + 1], pos[o + 5] - pos[o + 2]], e2 = [pos[o + 6] - pos[o], pos[o + 7] - pos[o + 1], pos[o + 8] - pos[o + 2]];
      const h = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]], a = e1[0] * h[0] + e1[1] * h[1] + e1[2] * h[2];
      if (Math.abs(a) < 1e-12) continue;
      const f = 1 / a, sv = [p[0] - pos[o], p[1] - pos[o + 1], p[2] - pos[o + 2]], u = f * (sv[0] * h[0] + sv[1] * h[1] + sv[2] * h[2]); if (u < 0 || u > 1) continue;
      const qv = [sv[1] * e1[2] - sv[2] * e1[1], sv[2] * e1[0] - sv[0] * e1[2], sv[0] * e1[1] - sv[1] * e1[0]], v = f * (d[0] * qv[0] + d[1] * qv[1] + d[2] * qv[2]); if (v < 0 || u + v > 1) continue;
      const tt = f * (e2[0] * qv[0] + e2[1] * qv[1] + e2[2] * qv[2]); if (tt > 1e-4 && tt < best) best = tt;
    }
    if (best < s) break;
  }
  return best;
}
export function strength(pos, loads = [], { thinWall = 1.2, step = 0.4 } = {}) {
  const { lo, hi } = bounds(pos), n = pos.length / 9, weak = new Float32Array(n), thick = new Float32Array(n).fill(Infinity);
  const near = (x, y, z, pad = 3) => loads.some(l => [x, y, z].every((v, k) => Math.abs(v - l.center[k]) <= (l.size?.[k] || 0) / 2 + pad));
  // necks: compare each layer with the largest cross-section within reach below and above it
  const L = layerAreas(pos, lo, hi, step), A = L.area, m = A.length, necks = [];
  const reach = Math.max(3, Math.round(15 / step)), maxIn = (i0, i1) => { let v = 0; for (let i = Math.max(0, i0); i <= Math.min(m - 1, i1); i++) v = Math.max(v, A[i]); return v; };
  for (let i = 2; i < m - 2; i++) {
    const below = maxIn(i - reach, i - 1), above = maxIn(i + 1, i + reach), ref = Math.min(below, above), lever = hi[2] - L.zs[i];
    if (ref <= 0 || lever < 3 || A[i] <= 0) continue;
    const ratio = A[i] / ref;
    if (ratio < 0.5 || (A[i] < 25 && lever > 10)) necks.push({ i, z: +L.zs[i].toFixed(2), area: +A[i].toFixed(1), ratio: +ratio.toFixed(2), lever: +lever.toFixed(1), w: Math.min(1, Math.max(1 - ratio, A[i] < 25 ? 0.8 : 0)) });
  }
  // keep the worst layer of each run of neck layers
  const runs = []; for (const k of necks) { const r = runs[runs.length - 1]; if (r && k.i - r[r.length - 1].i <= 1) r.push(k); else runs.push([k]); }
  const worst = runs.map(r => r.reduce((a, b) => (b.area < a.area ? b : a)));
  // thin walls: a ray from each face's centre straight inwards
  const g = grid3(pos, lo, hi, Math.max(1, Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 80));
  let thinArea = 0, total = 0;
  for (let t = 0; t < n; t++) {
    const o = t * 9, ux = pos[o + 3] - pos[o], uy = pos[o + 4] - pos[o + 1], uz = pos[o + 5] - pos[o + 2], vx = pos[o + 6] - pos[o], vy = pos[o + 7] - pos[o + 1], vz = pos[o + 8] - pos[o + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, len = Math.hypot(nx, ny, nz); if (len < 1e-12) continue;
    const c = [(pos[o] + pos[o + 3] + pos[o + 6]) / 3, (pos[o + 1] + pos[o + 4] + pos[o + 7]) / 3, (pos[o + 2] + pos[o + 5] + pos[o + 8]) / 3], ar = len / 2;
    total += ar;
    const d = [-nx / len, -ny / len, -nz / len], th = rayHit(pos, g, c, d, 3, t); thick[t] = th;
    let w = th < thinWall ? 1 : th < 2 ? 0.55 : th < 3 ? 0.2 : 0;
    if (th < thinWall) thinArea += ar;
    // a neck colors the faces that cross its layer (the narrow wall itself), not flat faces just below or above it
    const z0 = Math.min(pos[o + 2], pos[o + 5], pos[o + 8]), z1 = Math.max(pos[o + 2], pos[o + 5], pos[o + 8]);
    for (const k of worst) if (z0 < k.z + 1.2 && z1 > k.z - 0.2 && Math.abs(nz / len) < 0.9) w = Math.max(w, k.w);
    if (w && near(c[0], c[1], c[2])) w = Math.min(1, w * 1.6 + 0.2);
    weak[t] = w;
  }
  const out = { necks: worst.map(({ i, w, ...k }) => ({ ...k, load: near((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, k.z, Infinity) && loads.some(l => Math.abs(k.z - l.center[2]) <= (l.size?.[2] || 0) / 2 + 3) })), thinShare: total ? thinArea / total : 0, thinArea, weak, suggestions: [] };
  const height = hi[2] - lo[2], long = Math.max(hi[0] - lo[0], hi[1] - lo[1]);
  for (const k of out.necks.sort((a, b) => a.area - b.area).slice(0, 2)) {
    if (!k.load && !(k.ratio < 0.35 || k.area < 25)) continue;
    out.suggestions.push({ kind: 'strength', z: k.z, text: `layers can split at z ${k.z} mm: the part narrows to ${k.area.toFixed(0)} mm² there (${Math.round(k.ratio * 100)} % of the section around it) with ${k.lever.toFixed(0)} mm of part above${k.load ? ', right where it takes load' : ''}: lay the part so that section prints along the layers, or thicken it / add a fillet` });
  }
  if (out.thinShare > 0.05 && out.thinArea > 50) out.suggestions.push({ kind: 'strength', text: `${Math.round(out.thinShare * 100)} % of the surface is on walls thinner than ${thinWall} mm (fewer than three lines): thicken them to 1.2 mm or more` });
  if (loads.length && height > long * 1.2) out.suggestions.push({ kind: 'strength', text: `it takes load and stands tall (${height.toFixed(0)} mm high, ${long.toFixed(0)} mm across): loads that bend it pull the layers apart; lay it down if the load runs along its length` });
  return out;
}

// ---- Trade-offs (Phase 1d): a turn that saves support or puts a show face on the plate may cost strength (layers now
// run across a narrow section or a loaded piece) or finish. For each turn the report suggests, turn the part for real and
// measure support, the show faces' share on the plate and the weakest layer section before and after.
//   tradeoffs(pos, a, { shows, loads, plateFinish }) -> [{ why: 'support' | 'finish', down, before, after, worse: [...], text }]
export function tradeoffs(pos, a, { shows = [], loads = [], plateFinish = 'textured' } = {}) {
  const weakest = st => { const ks = st.necks.filter(k => k.load || k.ratio < 0.35 || k.area < 25); return ks.length ? Math.min(...ks.map(k => k.area)) : null; };
  const score = (P, S) => S.length ? finish(P, S, { plateFinish }).score : null;
  const tall = (P, L) => { if (!L.length) return false; const { lo, hi } = bounds(P); return hi[2] - lo[2] > Math.max(hi[0] - lo[0], hi[1] - lo[1]) * 1.2; };
  const before = { support: a.support.volume, finish: score(pos, shows), weak: weakest(strength(pos, loads)), tall: tall(pos, loads) };
  const cands = [];
  if (a.better) cands.push({ why: 'support', down: a.better.down });
  const fo = a.finish?.suggestions?.find(x => x.kind === 'orient' && x.down);
  if (fo && !(a.better && a.better.down.every((v, k) => Math.abs(v - fo.down[k]) < 0.05))) cands.push({ why: 'finish', down: fo.down });
  const cm = v => (v / 1000).toFixed(1) + ' cm³', pc = v => Math.round(v * 100) + ' %';
  return cands.map(c => {
    const T = turnWith(pos, c.down), mv = p => { const r = rotV(T.m, p); r[2] += T.shift; return r; };
    const box = s => ({ ...s, center: mv(s.center), size: s.size ? rotV(T.m.map(Math.abs), s.size) : s.size });
    const S2 = shows.map(x => ({ ...box(x), normal: rotV(T.m, x.normal) })), L2 = loads.map(box);
    const after = { support: supportOf(T.pos).support, finish: score(T.pos, S2), weak: weakest(strength(T.pos, L2)), tall: tall(T.pos, L2) };
    const worse = [], better = [];
    if (after.support > before.support + 300) worse.push(`support grows from ${cm(before.support)} to ${cm(after.support)}`);
    else if (after.support < before.support - 300) better.push(`support ${cm(before.support)} → ${cm(after.support)}`);
    if (before.finish != null) {
      if (after.finish < before.finish - 0.1) worse.push(`show faces on the plate drop from ${pc(before.finish)} to ${pc(after.finish)}`);
      else if (after.finish > before.finish + 0.1) better.push(`show faces on the plate ${pc(before.finish)} → ${pc(after.finish)}`);
    }
    if (after.weak != null && (before.weak == null || after.weak < before.weak * 0.8)) worse.push(before.weak == null ? `layers would run across a ${after.weak.toFixed(0)} mm² section, which can split there` : `its weakest layer section shrinks from ${before.weak.toFixed(0)} to ${after.weak.toFixed(0)} mm²`);
    else if (before.weak != null && (after.weak == null || after.weak > before.weak * 1.25)) better.push(after.weak == null ? 'no weak layer any more' : `weakest layer ${before.weak.toFixed(0)} → ${after.weak.toFixed(0)} mm²`);
    if (after.tall && !before.tall) worse.push('a loaded part would stand tall, so bending pulls its layers apart');
    const text = worse.length ? `trade-off: ${worse.join('; ')}${better.length ? ` (gains: ${better.join(', ')})` : ''}` : `no trade-off found${better.length ? `: ${better.join(', ')}` : ''}`;
    return { why: c.why, down: c.down, before, after, worse, better, text };
  });
}
