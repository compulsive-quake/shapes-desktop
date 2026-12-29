// Feature measurement (roadmap Phase 1h): find holes, bosses, slots and flat faces in a triangle soup and measure
// between them. No imports: the viewer loads it from /lib/ and lib/measure.js (node) uses it on STL files.
//
// A feature: { kind: 'hole' | 'boss' | 'slot' | 'face' | 'curved' | 'point', p: [x,y,z] (centre, or the point),
//   axis (hole / boss / slot), normal (face), r (hole / boss), len (along the axis), size [a, b] (face extents, slot
//   length x width), snap ('corner' | 'midpoint' | 'surface' for points), at (the clicked point on a face) }.
// Coordinates are those of the triangles given (the viewer shifts them back into the STL's frame).
//
// measure(a, b) -> { type, label, value, vec: [dx,dy,dz], ends: [p1, p2], extra: [{ label, value, unit }] }
// project.json "dims": { "<model>.stl": [{ id, name, a: feature, b: feature, type, value }] } holds pinned dimensions.

// smooth patches: flood fill across edges whose faces meet at under 35° (the viewer's Pieces mode uses the same split)
export function segment(P) {
  const nF = P.length / 9;
  const vid = new Map(), fv = new Int32Array(nF * 3); let nv = 0;
  for (let i = 0; i < nF * 3; i++) { const k = `${Math.round(P[i*3]*1e3)},${Math.round(P[i*3+1]*1e3)},${Math.round(P[i*3+2]*1e3)}`; let id = vid.get(k); if (id === undefined) { id = nv++; vid.set(k, id); } fv[i] = id; }
  const N = new Float32Array(nF * 3), A = new Float32Array(nF), C = new Float32Array(nF * 3);
  for (let f = 0; f < nF; f++) {
    const o = f * 9, ax = P[o], ay = P[o+1], az = P[o+2], bx = P[o+3]-ax, by = P[o+4]-ay, bz = P[o+5]-az, cx = P[o+6]-ax, cy = P[o+7]-ay, cz = P[o+8]-az;
    let nx = by*cz - bz*cy, ny = bz*cx - bx*cz, nz = bx*cy - by*cx; const l = Math.hypot(nx, ny, nz) || 1;
    N[f*3] = nx/l; N[f*3+1] = ny/l; N[f*3+2] = nz/l; A[f] = l / 2;
    C[f*3] = (P[o]+P[o+3]+P[o+6])/3; C[f*3+1] = (P[o+1]+P[o+4]+P[o+7])/3; C[f*3+2] = (P[o+2]+P[o+5]+P[o+8])/3;
  }
  const edges = new Map();
  for (let f = 0; f < nF; f++) for (let k = 0; k < 3; k++) { const a = fv[f*3+k], b = fv[f*3+(k+1)%3], key = a < b ? a * nv + b : b * nv + a; const e = edges.get(key); if (e) e.push(f); else edges.set(key, [f]); }
  const nbr = Array.from({ length: nF }, () => []);
  for (const fs of edges.values()) if (fs.length === 2) { nbr[fs[0]].push(fs[1]); nbr[fs[1]].push(fs[0]); }
  const patch = new Int32Array(nF).fill(-1), patches = [], COS = Math.cos(35 * Math.PI / 180);
  for (let f0 = 0; f0 < nF; f0++) {
    if (patch[f0] >= 0) continue;
    const id = patches.length, faces = [f0], q = [f0]; patch[f0] = id;
    while (q.length) { const f = q.pop(); for (const g of nbr[f]) { if (patch[g] >= 0) continue; if (N[f*3]*N[g*3] + N[f*3+1]*N[g*3+1] + N[f*3+2]*N[g*3+2] >= COS) { patch[g] = id; faces.push(g); q.push(g); } } }
    let area = 0, sx = 0, sy = 0, sz = 0, cx = 0, cy = 0, cz = 0, ax = 0, ay = 0, az = 0;
    for (const f of faces) { const a = A[f]; area += a; sx += N[f*3]*a; sy += N[f*3+1]*a; sz += N[f*3+2]*a; ax += Math.abs(N[f*3])*a; ay += Math.abs(N[f*3+1])*a; az += Math.abs(N[f*3+2])*a; cx += C[f*3]*a; cy += C[f*3+1]*a; cz += C[f*3+2]*a; }
    patches.push({ faces, area, flat: Math.hypot(sx, sy, sz) / (area || 1), nAbs: [ax/area, ay/area, az/area], centroid: [cx/area, cy/area, cz/area] });
  }
  // patch adjacency, with a concave/convex vote per shared edge (concave = the neighbour lies in front of this face's plane)
  const adj = patches.map(() => new Map());
  const vote = (f, g) => { const pf = patch[f], pg = patch[g]; if (pf === pg) return; const d = (C[g*3]-C[f*3])*N[f*3] + (C[g*3+1]-C[f*3+1])*N[f*3+1] + (C[g*3+2]-C[f*3+2])*N[f*3+2]; const e = adj[pf].get(pg) || { concave: 0, convex: 0 }; if (d > 1e-4) e.concave++; else e.convex++; adj[pf].set(pg, e); };
  for (const fs of edges.values()) if (fs.length === 2) { vote(fs[0], fs[1]); vote(fs[1], fs[0]); }
  let totalArea = 0; for (const p of patches) totalArea += p.area;
  return { patch, patches, adj, N, A, C, totalArea, fv, nv };
}

const dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2], sub = (a, b) => [a[0]-b[0], a[1]-b[1], a[2]-b[2]], add = (a, b) => [a[0]+b[0], a[1]+b[1], a[2]+b[2]];
const mul = (a, s) => [a[0]*s, a[1]*s, a[2]*s], len = a => Math.hypot(a[0], a[1], a[2]), unit = a => { const l = len(a) || 1; return [a[0]/l, a[1]/l, a[2]/l]; };
const cross = (a, b) => [a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0]];
const r2 = v => Math.round(v * 100) / 100, r3 = v => Math.round(v * 1000) / 1000;
export const vec = { dot, sub, add, mul, len, unit, cross };

// two directions across a plane with normal n, the first one as close to a world axis as possible
function basis(n) {
  const ax = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].sort((a, b) => Math.abs(dot(a, n)) - Math.abs(dot(b, n)))[0];
  const u = unit(sub(ax, mul(n, dot(ax, n)))); return [u, cross(n, u)];
}
// the eigenvector of a symmetric 3x3 matrix with the smallest eigenvalue (Jacobi rotations)
function smallestEig(M) {
  const a = M.map(r => r.slice()), V = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let it = 0; it < 30; it++) {
    let p = 0, q = 1; for (const [i, j] of [[0, 2], [1, 2]]) if (Math.abs(a[i][j]) > Math.abs(a[p][q])) { p = i; q = j; }
    if (Math.abs(a[p][q]) < 1e-12) break;
    const th = (a[q][q] - a[p][p]) / (2 * a[p][q]), t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
    for (let k = 0; k < 3; k++) { const akp = a[k][p], akq = a[k][q]; a[k][p] = c * akp - s * akq; a[k][q] = s * akp + c * akq; }
    for (let k = 0; k < 3; k++) { const apk = a[p][k], aqk = a[q][k]; a[p][k] = c * apk - s * aqk; a[q][k] = s * apk + c * aqk; }
    for (let k = 0; k < 3; k++) { const vkp = V[k][p], vkq = V[k][q]; V[k][p] = c * vkp - s * vkq; V[k][q] = s * vkp + c * vkq; }
  }
  const i = [0, 1, 2].sort((x, y) => a[x][x] - a[y][y])[0];
  return { v: unit([V[0][i], V[1][i], V[2][i]]), small: a[i][i], all: [a[0][0], a[1][1], a[2][2]] };
}
const tidy = f => { for (const k of ['p', 'axis', 'normal', 'at']) if (f[k]) f[k] = f[k].map(k === 'p' || k === 'at' ? r3 : v => r3(v)); for (const k of ['r', 'len']) if (f[k] != null) f[k] = r3(f[k]); if (f.size) f.size = f.size.map(r3); return f; };

// the feature a patch is: a flat face, a round hole or boss (circle fitted to the wall), a slot (straight walls round
// an axis that are not one circle), or just a curved surface
export function featureOf(seg, pid, P) {
  const pt = seg.patches[pid], faces = pt.faces, N = seg.N, A = seg.A, C = seg.C;
  const verts = []; for (const f of faces) for (let v = 0; v < 3; v++) verts.push([P[f*9+v*3], P[f*9+v*3+1], P[f*9+v*3+2]]);
  if (pt.flat > 0.98) {
    let n = [0, 0, 0]; for (const f of faces) n = add(n, mul([N[f*3], N[f*3+1], N[f*3+2]], A[f])); n = unit(n);
    const [u, v] = basis(n), pu = verts.map(x => dot(x, u)), pv = verts.map(x => dot(x, v));
    return tidy({ kind: 'face', p: pt.centroid.slice(), normal: n, size: [Math.max(...pu) - Math.min(...pu), Math.max(...pv) - Math.min(...pv)], area: r2(pt.area) });
  }
  const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]; let W = 0;
  for (const f of faces) { const n = [N[f*3], N[f*3+1], N[f*3+2]]; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) M[i][j] += A[f] * n[i] * n[j]; W += A[f]; }
  const e = smallestEig(M), axis = e.v;
  if (e.small / (W || 1) > 0.03) return tidy({ kind: 'curved', p: pt.centroid.slice(), area: r2(pt.area) });   // not a wall round one axis (a sphere, a fillet corner)
  // circle through the face centres in the plane across the axis (least squares, weighted by area)
  const [u, v] = basis(axis); let S = Array.from({ length: 3 }, () => [0, 0, 0, 0]);
  for (const f of faces) { const c = [C[f*3], C[f*3+1], C[f*3+2]], x = dot(c, u), y = dot(c, v), w = A[f], row = [x, y, 1], rhs = -(x*x + y*y); for (let i = 0; i < 3; i++) { for (let j = 0; j < 3; j++) S[i][j] += w * row[i] * row[j]; S[i][3] += w * row[i] * rhs; } }
  const sol = solve3(S); if (!sol) return tidy({ kind: 'curved', p: pt.centroid.slice() });
  const cx = -sol[0] / 2, cy = -sol[1] / 2, r = Math.sqrt(Math.max(0, cx*cx + cy*cy - sol[2]));
  const ax = verts.map(x => dot(x, axis)), lo = Math.min(...ax), hi = Math.max(...ax);
  let res = 0, inward = 0, cover = new Set();
  for (const f of faces) {
    const c = [C[f*3], C[f*3+1], C[f*3+2]], x = dot(c, u) - cx, y = dot(c, v) - cy, d = Math.hypot(x, y);
    res += A[f] * (d - r) ** 2; const n = [N[f*3], N[f*3+1], N[f*3+2]]; inward += A[f] * Math.sign(-(dot(n, u) * x + dot(n, v) * y));
    cover.add(Math.round(Math.atan2(y, x) / (Math.PI / 12)));
  }
  const rms = Math.sqrt(res / W), centre = add(add(mul(u, cx), mul(v, cy)), mul(axis, (lo + hi) / 2)), hole = inward > 0;
  if (r > 0.2 && rms < Math.max(0.03 * r, 0.05)) return tidy({ kind: hole ? 'hole' : 'boss', p: centre, axis, r, len: hi - lo, arc: Math.min(360, cover.size * 15) });
  // not one circle: a slot / rounded cutout; its size across the axis along the principal direction of the wall
  const q = verts.map(x => [dot(x, u), dot(x, v)]), mx = q.reduce((s, x) => [s[0] + x[0] / q.length, s[1] + x[1] / q.length], [0, 0]);
  let sxx = 0, sxy = 0, syy = 0; for (const [x, y] of q) { sxx += (x - mx[0]) ** 2; sxy += (x - mx[0]) * (y - mx[1]); syy += (y - mx[1]) ** 2; }
  const th = 0.5 * Math.atan2(2 * sxy, sxx - syy), d1 = [Math.cos(th), Math.sin(th)], d2 = [-d1[1], d1[0]];
  const span = d => { const s = q.map(x => x[0] * d[0] + x[1] * d[1]); return [Math.min(...s), Math.max(...s)]; };
  const s1 = span(d1), s2 = span(d2), mid = [(s1[0] + s1[1]) / 2, (s2[0] + s2[1]) / 2];
  const centre2 = add(add(mul(u, mid[0] * d1[0] + mid[1] * d2[0]), mul(v, mid[0] * d1[1] + mid[1] * d2[1])), mul(axis, (lo + hi) / 2));
  return tidy({ kind: 'slot', p: centre2, axis, size: [s1[1] - s1[0], s2[1] - s2[0]], len: hi - lo, dir: unit(add(mul(u, d1[0]), mul(v, d1[1]))), hole: hole });
}
function solve3(S) {
  const m = S.map(r => r.slice());
  for (let i = 0; i < 3; i++) {
    let p = i; for (let k = i + 1; k < 3; k++) if (Math.abs(m[k][i]) > Math.abs(m[p][i])) p = k;
    if (Math.abs(m[p][i]) < 1e-12) return null; [m[i], m[p]] = [m[p], m[i]];
    for (let k = 0; k < 3; k++) if (k !== i) { const f = m[k][i] / m[i][i]; for (let j = i; j < 4; j++) m[k][j] -= f * m[i][j]; }
  }
  return [m[0][3] / m[0][0], m[1][3] / m[1][1], m[2][3] / m[2][2]];
}
// every patch's feature, big enough to matter (for re-finding pinned features after a change)
export function allFeatures(seg, P) { const out = []; seg.patches.forEach((pt, i) => { if (pt.area > 0.05) out.push({ ...featureOf(seg, i, P), pid: i }); }); return out; }

export function shift(f, o) { const g = { ...f }; for (const k of ['p', 'at']) if (g[k]) g[k] = g[k].map((v, i) => r3(v + o[i])); return g; }

const AX = 'xyz', axName = a => { const i = a.map(Math.abs).indexOf(Math.max(...a.map(Math.abs))); return Math.abs(a[i]) > 0.99 ? AX[i] : `(${a.map(v => v.toFixed(2)).join(', ')})`; };
export function describe(f) {
  const at = f.p ? ` at (${f.p.map(v => v.toFixed(2)).join(', ')})` : '';
  if (f.kind === 'hole' || f.kind === 'boss') return `${f.kind === 'hole' ? 'round hole' : 'round boss'} Ø${(2 * f.r).toFixed(2)} mm, ${f.len.toFixed(2)} mm along ${axName(f.axis)}${f.arc < 300 ? ` (a ${f.arc}° arc)` : ''}${at}`;
  if (f.kind === 'slot') return `${f.hole === false ? 'rounded boss' : 'slot'} ${f.size[0].toFixed(2)} × ${f.size[1].toFixed(2)} mm (length × width), ${f.len.toFixed(2)} mm along ${axName(f.axis)}${at}`;
  if (f.kind === 'face') return `flat face ${f.size[0].toFixed(1)} × ${f.size[1].toFixed(1)} mm facing ${axName(f.normal).replace(/^([xyz])$/, (m, a) => (f.normal['xyz'.indexOf(a)] < 0 ? '-' : '+') + a)}${at}`;
  if (f.kind === 'point') return `${f.snap || 'point'}${at}`;
  return `curved surface${at}`;
}

// the measurement between two picked features
export function measure(a, b) {
  const extra = [], out = (type, label, value, ends) => ({ type, label, value: r3(value), vec: sub(ends[1], ends[0]).map(r3), ends: ends.map(e => e.map(r3)), extra });
  const round = f => f.kind === 'hole' || f.kind === 'boss', axial = f => round(f) || f.kind === 'slot';
  const pa = a.at || a.p, pb = b.at || b.p;
  if (axial(a) && axial(b)) {
    const par = Math.abs(dot(a.axis, b.axis)) > 0.98, d = sub(b.p, a.p);
    if (par) {
      const perp = sub(d, mul(a.axis, dot(d, a.axis))), cc = len(perp);
      if (round(a) && round(b)) {
        const gap = cc - a.r - b.r;
        extra.push({ label: a.kind === 'hole' && b.kind === 'hole' ? 'wall between the holes' : 'gap between the edges', value: r3(gap), unit: 'mm' });
        extra.push({ label: 'Ø', value: `${r2(2 * a.r)} / ${r2(2 * b.r)}`, unit: 'mm' });
      }
      const along = dot(d, a.axis); if (Math.abs(along) > 0.05) extra.push({ label: 'offset along the axis', value: r3(along), unit: 'mm' });
      return out('centres', 'centre to centre', cc, [a.p, add(a.p, perp)]);
    }
    const n = cross(a.axis, b.axis), dd = Math.abs(dot(d, unit(n)));
    extra.push({ label: 'angle between axes', value: r2(Math.acos(Math.min(1, Math.abs(dot(a.axis, b.axis)))) * 180 / Math.PI), unit: '°' });
    return out('axes', 'axis to axis (shortest)', dd, [a.p, b.p]);
  }
  if (a.kind === 'face' && b.kind === 'face') {
    const c = dot(a.normal, b.normal);
    if (Math.abs(c) > 0.995) { const s = dot(sub(pb, pa), a.normal); extra.push({ label: c > 0 ? 'faces point the same way (a step)' : s * 1 < 0 ? 'faces point away from each other (material between: a wall)' : 'faces look at each other (air between: a gap)', value: '', unit: '' }); return out('faces', 'between parallel faces', Math.abs(s), [pa, add(pa, mul(a.normal, s))]); }
    const ang = Math.acos(Math.min(1, Math.abs(c))) * 180 / Math.PI;
    extra.push({ label: 'between the normals', value: r2(Math.acos(Math.max(-1, Math.min(1, c))) * 180 / Math.PI), unit: '°' });
    return { ...out('angle', 'angle between the faces', ang, [pa, pb]), unitOf: '°' };
  }
  const face = a.kind === 'face' ? a : b.kind === 'face' ? b : null;
  if (face) {
    const o = face === a ? b : a, s = dot(sub(o.p, face.at || face.p), face.normal), foot = sub(o.p, mul(face.normal, s));
    if (round(o) && Math.abs(dot(o.axis, face.normal)) < 0.05) extra.push({ label: `${o.kind === 'hole' ? 'hole' : 'boss'} edge to the face`, value: r3(Math.abs(s) - o.r), unit: 'mm' });
    return out('toface', `${o.kind === 'point' ? 'point' : 'centre'} to the face`, Math.abs(s), [o.p, foot]);
  }
  if (round(a) && b.kind === 'point' || round(b) && a.kind === 'point') {
    const c = round(a) ? a : b, q = c === a ? b : a, d = sub(q.p, c.p), perp = sub(d, mul(c.axis, dot(d, c.axis)));
    extra.push({ label: `${c.kind} edge to the point`, value: r3(len(perp) - c.r), unit: 'mm' });
  }
  return out('points', 'point to point', len(sub(pb, pa)), [pa, pb]);
}

// re-find a pinned feature after the model changed: same kind, same size, same direction, nearest centre. far = how far
// it may have moved (the dimension's own size is a good guess: "make these holes 30 apart" moves one of them that much);
// exclude = the feature already taken by the other end.
export function rematch(f, feats, { far = 0, exclude = null } = {}) {
  const tol = Math.max(2, (f.r || Math.max(...(f.size || [2]))) * 0.6, far);
  const same = (x, y) => Math.abs(x - y) <= Math.max(0.05, 0.1 * Math.abs(y));
  let best = null, bd = Infinity;
  for (const g of feats) {
    if (g.kind !== f.kind || (exclude && g.p && exclude.p && len(sub(g.p, exclude.p)) < 1e-3 && g.kind === exclude.kind)) continue;
    if (f.kind === 'face' && dot(g.normal, f.normal) < 0.99) continue;
    if ((f.kind === 'hole' || f.kind === 'boss' || f.kind === 'slot') && Math.abs(dot(g.axis, f.axis)) < 0.98) continue;
    if ((f.kind === 'hole' || f.kind === 'boss') && !same(g.r, f.r)) continue;
    if (f.kind === 'slot' && !(same(g.size[0], f.size[0]) && same(g.size[1], f.size[1]))) continue;
    const d = f.kind === 'face' ? Math.abs(dot(sub(g.p, f.at || f.p), f.normal)) + 0.1 * len(sub(g.p, f.p)) : len(sub(g.p, f.p));
    if (d < bd) { bd = d; best = g; }
  }
  if (f.kind === 'point') return f;   // a snapped corner stays where it was
  if (!best || (f.kind !== 'face' && bd > tol)) return null;
  // a face keeps the clicked point, moved onto the face's new plane
  return f.kind === 'face' && f.at ? { ...best, at: add(f.at, mul(best.normal, dot(sub(best.p, f.at), best.normal))).map(r3) } : best;
}
// both ends of a pinned dimension: the end that stayed put first, so the other one may move further
export function rematchDim(d, feats) {
  const far = Math.max(2, Math.abs(d.value || 0) * 0.6);
  let a = rematch(d.a, feats), b = a ? rematch(d.b, feats, { far, exclude: a }) : null;
  if (!a || !b) { b = rematch(d.b, feats); a = b ? rematch(d.a, feats, { far, exclude: b }) : null; }
  return { a, b };
}

// library components whose mounting holes are this far apart (component.json body.holes)
export function holeMatches(d, comps, tol = 0.3) {
  const out = [];
  for (const c of comps) {
    const h = c.body?.holes || []; let hit = null;
    for (let i = 0; i < h.length && !hit; i++) for (let j = i + 1; j < h.length; j++) { const e = Math.hypot(h[i].x - h[j].x, h[i].y - h[j].y); if (Math.abs(e - d) <= tol) { hit = e; break; } }
    if (hit) out.push({ id: c.id, name: c.name, d: r2(hit), hole: h[0].d });
  }
  return out;
}

// a binary or ASCII STL as a flat triangle array
export function readStl(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf), dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const n = u8.length >= 84 ? dv.getUint32(80, true) : 0;
  if (n && 84 + n * 50 === u8.length) { const P = new Float32Array(n * 9); for (let i = 0; i < n; i++) for (let k = 0; k < 9; k++) P[i*9+k] = dv.getFloat32(84 + i * 50 + 12 + k * 4, true); return P; }
  const t = new TextDecoder().decode(u8), v = [...t.matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)].flatMap(m => [+m[1], +m[2], +m[3]]);
  return new Float32Array(v);
}
