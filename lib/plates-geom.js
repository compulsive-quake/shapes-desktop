// Plate layout geometry shared by the viewer (browser) and lib/plates.js (node): footprints, overlap checks, auto arrange,
// and where Bambu Studio puts plate N in its world. No imports, so the page can load it straight from /lib/.
//
// A layout (projects/<slug>/plates.json) is { spacing, plates: [{ name, items: [{ model, x, y, rot }] }] }:
// x, y = where the centre of the model's own x/y bounding box goes on that plate (mm, bed coordinates 0..256),
// rot = turn about z in degrees (counter-clockwise seen from above). The model otherwise keeps its STL orientation.
// An item with "with": "lid.stl" is an inlay (lettering in a second filament, lying in a pocket of that part): both STLs
// share one coordinate frame, so it stands wherever that part on the same plate stands, and the export makes the two one object.

export const BED = { w: 256, d: 256, h: 256 };   // Bambu Lab X2D: 256 x 256; 256 mm is the height both nozzles can reach
export const PLATE_GAP = 0.2;                     // Bambu Studio: plates sit bed-width * (1 + 1/5) apart
export const SPACING = 6;                         // default gap between parts when arranging (mm)
export const MARGIN = 3;                          // keep arranged parts this far from the bed edge

// Bambu Studio lays plates out in a grid of ceil-ish(sqrt(n)) columns, rows going towards -y (PartPlateList::compute_colum_count).
export function plateCols(n) { const v = Math.sqrt(Math.max(1, n)), r = Math.round(v); return v > r ? r + 1 : r; }
export function plateOrigin(i, n, bed = BED) {
  const cols = plateCols(n), sx = bed.w * (1 + PLATE_GAP), sy = bed.d * (1 + PLATE_GAP);
  return [(i % cols) * sx, -Math.floor(i / cols) * sy];
}

// Convex hull of 2D points (Andrew's monotone chain), counter-clockwise, no repeated first point.
export function hull2d(pts) {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], hi = [];
  for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 1e-9) lo.pop(); lo.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (hi.length >= 2 && cross(hi[hi.length - 2], hi[hi.length - 1], q) <= 1e-9) hi.pop(); hi.push(q); }
  return lo.slice(0, -1).concat(hi.slice(0, -1));
}

// Footprint of a mesh from its flat vertex array [x,y,z, x,y,z, ...]: the x/y hull relative to the centre of the x/y
// bounding box (the point a layout item's x, y refers to), plus the size.
export function footprint(pos) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i], y = pos[i + 1], z = pos[i + 2];
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
  }
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  // hull of a 0.05 mm grid of the points: same outline, far fewer points to sort on big meshes
  const seen = new Set(), pts = [];
  for (let i = 0; i < pos.length; i += 3) {
    const k = Math.round((pos[i] - cx) * 20) + ',' + Math.round((pos[i + 1] - cy) * 20);
    if (!seen.has(k)) { seen.add(k); pts.push([pos[i] - cx, pos[i + 1] - cy]); }
  }
  return { hull: hull2d(pts).map(([x, y]) => [+x.toFixed(3), +y.toFixed(3)]), size: [x1 - x0, y1 - y0, z1 - z0].map(v => +v.toFixed(3)), center: [cx, cy, (z0 + z1) / 2], zmin: z0 };
}

const rotPts = (pts, deg) => { const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); return pts.map(([x, y]) => [x * c - y * s, x * s + y * c]); };
// The footprint of an item where it stands on its plate (plate coordinates).
export function placed(hull, item) { return rotPts(hull, item.rot || 0).map(([x, y]) => [x + item.x, y + item.y]); }
export function bounds(pts) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return { x0, x1, y0, y1, w: x1 - x0, h: y1 - y0 };
}

// Separating axis test for two convex polygons: true when they overlap by more than eps (touching is fine).
export function convexOverlap(a, b, eps = 0.01) {
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i], q = poly[(i + 1) % poly.length], nx = q[1] - p[1], ny = p[0] - q[0], len = Math.hypot(nx, ny);
      if (len < 1e-12) continue;
      let amin = Infinity, amax = -Infinity, bmin = Infinity, bmax = -Infinity;
      for (const [x, y] of a) { const d = (x * nx + y * ny) / len; if (d < amin) amin = d; if (d > amax) amax = d; }
      for (const [x, y] of b) { const d = (x * nx + y * ny) / len; if (d < bmin) bmin = d; if (d > bmax) bmax = d; }
      if (amax <= bmin + eps || bmax <= amin + eps) return false;
    }
  }
  return true;
}

// Which part each inlay on a plate belongs to: Map inlay item -> host item. With copies, the first inlay goes to the first
// host, and so on; an inlay without a host is left out (checkLayout reports it).
export function inlayHosts(plate) {
  const out = new Map(), used = new Map();
  for (const it of plate.items) {
    if (!it.with) continue;
    const key = it.model + '|' + it.with, n = used.get(key) || 0; used.set(key, n + 1);
    const host = plate.items.filter(h => h.model === it.with && !h.with)[n];
    if (host) out.set(it, host);
  }
  return out;
}
export const inlaysOf = (plate, host) => [...inlayHosts(plate)].filter(([, h]) => h === host).map(([it]) => it);
// Puts every inlay where its host stands (their STLs share one frame). infos need center.
export function syncInlays(layout, infos) {
  for (const plate of layout.plates || []) for (const [it, h] of inlayHosts(plate)) {
    const a = infos[it.model]?.center, b = infos[h.model]?.center; if (!a || !b) continue;
    const r = (h.rot || 0) * Math.PI / 180, dx = a[0] - b[0], dy = a[1] - b[1];
    it.x = +(h.x + dx * Math.cos(r) - dy * Math.sin(r)).toFixed(2); it.y = +(h.y + dx * Math.sin(r) + dy * Math.cos(r)).toFixed(2); it.rot = h.rot || 0;
  }
  return layout;
}

// Problems in a layout: parts overlapping on a plate, sticking out over the bed edge, or too tall.
// infos: { "<model>.stl": { hull, size } }. Returns [{ plate, item, kind: 'overlap'|'outside'|'tall'|'missing', with?, text }].
export function checkLayout(layout, infos, bed = BED) {
  const issues = [];
  (layout.plates || []).forEach((plate, pi) => {
    const hosts = inlayHosts(plate), base = it => hosts.get(it) || it;   // an inlay and its part may overlap
    const polys = plate.items.map(it => infos[it.model] ? placed(infos[it.model].hull, it) : null);
    plate.items.forEach((it, ii) => {
      const info = infos[it.model];
      if (!info) { issues.push({ plate: pi, item: ii, kind: 'missing', text: `${it.model} is not in the project` }); return; }
      if (it.with && !hosts.has(it)) issues.push({ plate: pi, item: ii, kind: 'inlay', text: `${it.model} is an inlay of ${it.with}, which is not on plate ${pi + 1} for it` });
      const b = bounds(polys[ii]);
      if (b.x0 < -0.01 || b.y0 < -0.01 || b.x1 > bed.w + 0.01 || b.y1 > bed.d + 0.01) issues.push({ plate: pi, item: ii, kind: 'outside', text: `${it.model} sticks out over the edge of plate ${pi + 1}` });
      if (info.size[2] > bed.h + 0.01) issues.push({ plate: pi, item: ii, kind: 'tall', text: `${it.model} is ${info.size[2].toFixed(1)} mm tall (the printer does ${bed.h} mm)` });
      for (let jj = ii + 1; jj < plate.items.length; jj++) {
        if (polys[jj] && base(it) !== base(plate.items[jj]) && convexOverlap(polys[ii], polys[jj])) {
          issues.push({ plate: pi, item: ii, kind: 'overlap', with: jj, text: `${it.model} overlaps ${plate.items[jj].model} on plate ${pi + 1}` });
          issues.push({ plate: pi, item: jj, kind: 'overlap', with: ii, text: `${plate.items[jj].model} overlaps ${it.model} on plate ${pi + 1}` });
        }
      }
    });
  });
  return issues;
}

// The turn (degrees) that gives a footprint its smallest bounding rectangle: the best one always lines a hull edge up
// with the x axis. Stays at 0 unless another angle saves more than 3 %, so parts keep the orientation they were drawn in.
export function tightestTurn(hull) {
  const area = deg => { const b = bounds(rotPts(hull, deg)); return b.w * b.h; };
  let best = 0, bestA = area(0);
  for (let i = 0; i < hull.length; i++) {
    const p = hull[i], q = hull[(i + 1) % hull.length];
    let deg = -Math.atan2(q[1] - p[1], q[0] - p[0]) * 180 / Math.PI;
    deg = ((Math.round(deg * 10) / 10) % 90 + 90) % 90;
    const a = area(deg);
    if (a < bestA * 0.97 && a < bestA - 1e-6) { best = deg; bestA = a; }
  }
  return best;
}

// Auto arrange: every entry { model, hull } goes onto as few plates as possible. Each footprint is turned to its tightest
// bounding rectangle (optionally a further 90°), the rectangles are packed with MaxRects (best short side fit), and each
// plate's group is centred on the bed like Bambu Studio's Arrange does. A part too big for the bed gets a plate of its own.
export function arrange(entries, { spacing = SPACING, margin = MARGIN, bed = BED, names = [] } = {}) {
  const W = bed.w - 2 * margin + spacing, H = bed.d - 2 * margin + spacing;   // each rect carries half the spacing on every side
  const parts = entries.map((e, i) => {
    const rot = tightestTurn(e.hull), b = bounds(rotPts(e.hull, rot));
    return { i, e, rot, b, w: b.w + spacing, h: b.h + spacing };
  }).sort((p, q) => q.w * q.h - p.w * p.h || Math.max(q.w, q.h) - Math.max(p.w, p.h));
  const bins = [];
  const newBin = () => { const bin = { free: [{ x: 0, y: 0, w: W, h: H }], placed: [] }; bins.push(bin); return bin; };
  const fitIn = (bin, w, h) => {
    let best = null;
    for (const f of bin.free) for (const [pw, ph, turned] of [[w, h, false], [h, w, true]]) {
      if (pw > f.w + 1e-9 || ph > f.h + 1e-9) continue;
      const short = Math.min(f.w - pw, f.h - ph), long = Math.max(f.w - pw, f.h - ph);
      if (!best || short < best.short - 1e-9 || (Math.abs(short - best.short) < 1e-9 && long < best.long)) best = { x: f.x, y: f.y, w: pw, h: ph, turned, short, long };
    }
    return best;
  };
  const take = (bin, r) => {
    const out = [];
    for (const f of bin.free) {
      if (r.x >= f.x + f.w || r.x + r.w <= f.x || r.y >= f.y + f.h || r.y + r.h <= f.y) { out.push(f); continue; }
      if (r.x > f.x) out.push({ x: f.x, y: f.y, w: r.x - f.x, h: f.h });
      if (r.x + r.w < f.x + f.w) out.push({ x: r.x + r.w, y: f.y, w: f.x + f.w - r.x - r.w, h: f.h });
      if (r.y > f.y) out.push({ x: f.x, y: f.y, w: f.w, h: r.y - f.y });
      if (r.y + r.h < f.y + f.h) out.push({ x: f.x, y: r.y + r.h, w: f.w, h: f.y + f.h - r.y - r.h });
    }
    const inside = (a, b) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;
    bin.free = out.filter((a, i) => a.w > 1e-6 && a.h > 1e-6 && !out.some((b, j) => j !== i && inside(a, b) && (!inside(b, a) || j < i)));
    bin.placed.push(r);
  };
  for (const p of parts) {
    let spot = null, bin = null;
    for (const b of bins) { spot = fitIn(b, p.w, p.h); if (spot) { bin = b; break; } }
    if (!spot) { bin = newBin(); spot = fitIn(bin, p.w, p.h); }
    if (!spot) { bin.free = []; spot = { x: 0, y: 0, w: p.w, h: p.h, turned: false, big: true }; }   // bigger than the bed: alone, centred
    take(bin, { ...spot, p });
  }
  return bins.map((bin, bi) => {
    // centre the packed group on the bed
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const r of bin.placed) { x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y); x1 = Math.max(x1, r.x + r.w); y1 = Math.max(y1, r.y + r.h); }
    const dx = (bed.w - (x1 - x0)) / 2 - x0, dy = (bed.d - (y1 - y0)) / 2 - y0;
    const items = bin.placed.map(r => {
      const rot = ((r.p.rot + (r.turned ? 90 : 0)) % 360 + 360) % 360;
      const b = bounds(rotPts(r.p.e.hull, rot));
      // the rect's inner box (without the spacing) holds the turned footprint; x, y is where the footprint's reference point lands
      const x = r.x + dx + spacing / 2 - b.x0, y = r.y + dy + spacing / 2 - b.y0;
      return { i: r.p.i, item: { model: r.p.e.model, x: +x.toFixed(2), y: +y.toFixed(2), rot: +rot.toFixed(1), ...(r.p.e.settings ? { settings: r.p.e.settings } : {}) } };
    }).sort((a, b) => a.i - b.i).map(r => r.item);
    return { name: names[bi] || '', items };
  });
}

// Auto arrange one plate: the parts of this plate only, on this plate. Inlays go with their part (syncInlays afterwards).
// Tries tighter gaps when they do not fit at the layout's own. Changes the items in place and returns the gap used, or
// null (nothing changed) when they do not fit on one plate.
export function arrangePlate(plate, infos, { spacing = SPACING, margin = MARGIN, bed = BED } = {}) {
  const hosts = inlayHosts(plate), its = plate.items.filter(it => infos[it.model] && !hosts.has(it));
  if (!its.length) return null;
  for (const gap of [spacing, ...[4, 3, 2].filter(g => g < spacing)]) {
    const bins = arrange(its.map(it => ({ model: it.model, hull: infos[it.model].hull })), { spacing: gap, margin, bed });
    if (bins.length > 1) continue;
    its.forEach((it, i) => { const { x, y, rot } = bins[0].items[i]; Object.assign(it, { x, y, rot }); });
    return gap;
  }
  return null;
}

// ---- Align and distribute (Plates view) ----
// parts: [{ hull, item, plate }]. quarter: how many quarter turns (counter-clockwise) the view's "right" is from the bed's +x,
// so left / top mean what is seen on screen. Both return the new places [{ x, y }] in the order of parts, or null when they
// cannot be laid out on the bed without overlapping.
const boxes = (parts, quarter) => {   // each part's extent along the screen's right (u) and up (v)
  const c = [1, 0, -1, 0][((quarter % 4) + 4) % 4], s = [0, 1, 0, -1][((quarter % 4) + 4) % 4];
  return { to: (u, v) => [u * c - v * s, u * s + v * c], b: parts.map(p => { const b = bounds(placed(p.hull, p.item).map(([x, y]) => [x * c + y * s, y * c - x * s])); return { u: [b.x0, b.x1], v: [b.y0, b.y1] }; }) };
};
const mid = r => (r[0] + r[1]) / 2, len = r => r[1] - r[0];
// the bed's extent along an axis of the screen
const bedSpan = (to, axis, bed, m) => { const [dx, dy] = axis === 'u' ? to(1, 0) : to(0, 1), w = Math.abs(dx) > 0.5 ? bed.w : bed.d; return dx + dy > 0 ? [m, w - m] : [m - w, -m]; };
const moved = (parts, to, du, dv) => parts.map((p, i) => { const [x, y] = to(du[i], dv[i]); return { x: +(p.item.x + x).toFixed(2), y: +(p.item.y + y).toFixed(2) }; });
const byPlate = parts => { const m = new Map(); parts.forEach((p, i) => { const k = p.plate ?? 0; if (!m.has(k)) m.set(k, []); m.get(k).push(i); }); return [...m.values()]; };
const anyOverlap = (parts, at, idx) => idx.some((i, k) => idx.slice(k + 1).some(j => convexOverlap(placed(parts[i].hull, { ...parts[i].item, ...at[i] }), placed(parts[j].hull, { ...parts[j].item, ...at[j] }))));

// how: left | center | right (one vertical line) or top | middle | bottom (one horizontal line), to the outermost part or
// the middle of the selection. The other direction stays as it is, unless parts of one plate would then lie on each other
// (they stood side by side): those move apart along the line, as little as possible, in the order they had.
export function alignParts(parts, how, { quarter = 0, spacing = SPACING, margin = MARGIN, bed = BED } = {}) {
  const { b, to } = boxes(parts, quarter), a = ['left', 'center', 'right'].includes(how) ? 'u' : 'v', c = a === 'u' ? 'v' : 'u';
  const lo = Math.min(...b.map(q => q[a][0])), hi = Math.max(...b.map(q => q[a][1]));
  const d = { u: parts.map(() => 0), v: parts.map(() => 0) };
  b.forEach((q, i) => { d[a][i] = how === 'left' || how === 'bottom' ? lo - q[a][0] : how === 'right' || how === 'top' ? hi - q[a][1] : (lo + hi) / 2 - mid(q[a]); });
  for (const idx of byPlate(parts)) {
    if (!anyOverlap(parts, moved(parts, to, d.u, d.v), idx)) continue;
    // order along the line; level parts: left to right becomes top to bottom, top to bottom becomes left to right
    const ord = idx.slice().sort((i, j) => { const k = mid(b[i][c]) - mid(b[j][c]); return Math.abs(k) > 1 ? k : mid(b[j][a]) - mid(b[i][a]); });
    // the least movement that keeps the order and the gaps: pool neighbors that push each other (isotonic regression)
    const off = [0];
    for (let k = 1; k < ord.length; k++) {
      const p = b[ord[k - 1]][c], q = b[ord[k]][c], gap = q[0] - p[1];
      off.push(off[k - 1] + (len(p) + len(q)) / 2 + (gap >= 0 ? Math.min(gap, spacing) : spacing));
    }
    const pools = [];
    ord.forEach((i, k) => {
      pools.push({ s: mid(b[i][c]) - off[k], n: 1 });
      while (pools.length > 1 && pools.at(-2).s / pools.at(-2).n >= pools.at(-1).s / pools.at(-1).n) { const l = pools.pop(); pools.at(-1).s += l.s; pools.at(-1).n += l.n; }
    });
    const z = pools.flatMap(p => Array(p.n).fill(p.s / p.n));
    const lim = [margin, 0].map(m => { const [s0, s1] = bedSpan(to, c, bed, m); return [s0 + len(b[ord[0]][c]) / 2, s1 - len(b[ord.at(-1)][c]) / 2 - off.at(-1)]; }).find(([l, h]) => l <= h + 1e-6);
    if (!lim) return null;
    ord.forEach((i, k) => { d[c][i] = Math.min(lim[1], Math.max(lim[0], z[k])) + off[k] - mid(b[i][c]); });
  }
  return moved(parts, to, d.u, d.v);
}

// how: 'across' (left to right) or 'down' (top to bottom): the same gap between neighbors, per plate; the outermost two stay.
// With too little room between them for that, the parts spread to the normal gap round where they are. Two parts have
// nothing to even out: a plate with fewer than three of the parts is left alone.
export function distributeParts(parts, how, { quarter = 0, spacing = SPACING, margin = MARGIN, bed = BED } = {}) {
  const { b, to } = boxes(parts, quarter), a = how === 'across' ? 'u' : 'v', d = { u: parts.map(() => 0), v: parts.map(() => 0) };
  for (const idx of byPlate(parts)) {
    if (idx.length < 3) continue;
    const other = a === 'u' ? 'v' : 'u', ord = idx.slice().sort((i, j) => { const k = mid(b[i][a]) - mid(b[j][a]); return Math.abs(k) > 0.01 ? k : mid(b[j][other]) - mid(b[i][other]); });
    const sum = ord.reduce((s, i) => s + len(b[i][a]), 0), lay = (from, gap) => { let at = from; for (const i of ord) { d[a][i] = at - b[i][a][0]; at += len(b[i][a]) + gap; } };
    const s0 = b[ord[0]][a][0], s1 = b[ord.at(-1)][a][1], gap = (s1 - s0 - sum) / (ord.length - 1);
    lay(s0, gap);
    if (gap >= 0 || !anyOverlap(parts, moved(parts, to, d.u, d.v), idx)) continue;
    const need = sum + spacing * (ord.length - 1), room = [margin, 0].map(m => bedSpan(to, a, bed, m)).find(([l, h]) => h - l >= need - 1e-6);
    if (!room) return null;
    lay(Math.min(room[1] - need, Math.max(room[0], (s0 + s1 - need) / 2)), spacing);
  }
  return moved(parts, to, d.u, d.v);
}

// A free spot for one more part on existing plates (for "add to plate" in the viewer): scans each plate in 4 mm steps for
// a place where it overlaps nothing, trying the part's tightest turn and that plus 90°. Returns { plate, x, y, rot } or null.
export function findSpot(layout, infos, model, { spacing = SPACING, margin = MARGIN, bed = BED, from = 0 } = {}) {
  const info = infos[model]; if (!info) return null;
  const t = tightestTurn(info.hull), grow = pts => { const c = pts.reduce((s, p) => [s[0] + p[0] / pts.length, s[1] + p[1] / pts.length], [0, 0]); return pts.map(([x, y]) => { const d = Math.hypot(x - c[0], y - c[1]) || 1; return [x + (x - c[0]) / d * spacing / 2, y + (y - c[1]) / d * spacing / 2]; }); };
  const n = layout.plates.length;
  for (let k = 0; k < n; k++) {
    const pi = (from + k) % n, plate = layout.plates[pi];
    const others = plate.items.filter(it => infos[it.model]).map(it => grow(placed(infos[it.model].hull, it)));
    for (const rot of [t, (t + 90) % 360]) {
      const b = bounds(rotPts(info.hull, rot));
      for (let y = margin - b.y0; y + b.y1 <= bed.d - margin; y += 4) for (let x = margin - b.x0; x + b.x1 <= bed.w - margin; x += 4) {
        const poly = grow(placed(info.hull, { x, y, rot }));
        if (!others.some(o => convexOverlap(o, poly))) return { plate: pi, x: +x.toFixed(2), y: +y.toFixed(2), rot };
      }
    }
  }
  return null;
}
