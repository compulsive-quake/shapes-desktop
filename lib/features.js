// node lib/features.js file.stl [maxHoleD]
// Splits a binary STL into smooth patches (flood fill across edges under 35 deg, like the viewer's Pieces tool)
// and prints them: flat patches as planes (normal, centre, size), curved ones as cylinders (axis, centre, Ø, length).
import { readFileSync } from 'node:fs';

const file = process.argv[2], maxD = +(process.argv[3] || 30);
const buf = readFileSync(file), n = buf.readUInt32LE(80);
const V = [], T = [], N = [], key = new Map();
const vid = (x, y, z) => { const k = `${x.toFixed(3)},${y.toFixed(3)},${z.toFixed(3)}`; let i = key.get(k); if (i === undefined) { i = V.length; V.push([x, y, z]); key.set(k, i); } return i; };
for (let t = 0; t < n; t++) {
  const o = 84 + t * 50 + 12, p = [];
  for (let i = 0; i < 3; i++) p.push(vid(buf.readFloatLE(o + i * 12), buf.readFloatLE(o + i * 12 + 4), buf.readFloatLE(o + i * 12 + 8)));
  const a = V[p[0]], b = V[p[1]], c = V[p[2]];
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const nn = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const l = Math.hypot(...nn) || 1;
  T.push(p); N.push(nn.map(x => x / l));
}
const edges = new Map();                       // edge -> tris
T.forEach((p, t) => { for (let i = 0; i < 3; i++) { const a = p[i], b = p[(i + 1) % 3], k = a < b ? `${a}_${b}` : `${b}_${a}`; (edges.get(k) || edges.set(k, []).get(k)).push(t); } });
const adj = T.map(() => []);
for (const ts of edges.values()) for (const a of ts) for (const b of ts) if (a !== b) adj[a].push(b);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cos35 = Math.cos(35 * Math.PI / 180), patch = new Int32Array(n).fill(-1), patches = [];
for (let s = 0; s < n; s++) {
  if (patch[s] >= 0) continue;
  const id = patches.length, list = [s], stack = [s]; patch[s] = id;
  while (stack.length) { const t = stack.pop(); for (const u of adj[t]) if (patch[u] < 0 && dot(N[t], N[u]) > cos35) { patch[u] = id; list.push(u); stack.push(u); } }
  patches.push(list);
}
const area = t => { const [a, b, c] = T[t].map(i => V[i]); const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]; return Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2; };
const f = x => (Math.abs(x) < 5e-3 ? 0 : x).toFixed(2), vec = v => `(${v.map(f).join(', ')})`;
const out = [];
for (const list of patches) {
  const verts = [...new Set(list.flatMap(t => T[t]))].map(i => V[i]);
  const min = [0, 1, 2].map(k => Math.min(...verts.map(v => v[k]))), max = [0, 1, 2].map(k => Math.max(...verts.map(v => v[k])));
  const ctr = min.map((m, k) => (m + max[k]) / 2), size = max.map((m, k) => m - min[k]);
  const A = list.reduce((s, t) => s + area(t), 0);
  // average normal; if the normals spread, it is curved -> axis = principal direction of the normal spread's null space
  const avg = [0, 1, 2].map(k => list.reduce((s, t) => s + N[t][k] * area(t), 0) / A), spread = 1 - Math.hypot(...avg);
  if (spread < 0.02) { out.push({ A, txt: `plane  n=${vec(avg)} centre=${vec(ctr)} size=${vec(size)} area=${A.toFixed(0)} tris=${list.length}` }); continue; }
  // cylinder axis: the direction all normals are perpendicular to. Take cross products of normal pairs.
  let ax = [0, 0, 0];
  for (let i = 1; i < list.length; i++) { const a = N[list[0]], b = N[list[i]]; let c = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; if (dot(c, ax) < 0) c = c.map(x => -x); ax = ax.map((x, k) => x + c[k]); }
  const al = Math.hypot(...ax) || 1; ax = ax.map(x => x / al);
  const rad = verts.map(v => { const d = v.map((x, k) => x - ctr[k]); const along = dot(d, ax); return Math.hypot(...d.map((x, k) => x - along * ax[k])); });
  const D = 2 * rad.reduce((s, r) => s + r, 0) / rad.length, len = Math.max(...verts.map(v => dot(v, ax))) - Math.min(...verts.map(v => dot(v, ax)));
  const inward = dot(avg, ctr.map((c, k) => c - verts[0][k])) > 0;   // normals point toward the centre -> hole
  out.push({ A, txt: `${inward ? 'hole  ' : 'boss  '} Ø${D.toFixed(2)} len=${len.toFixed(1)} axis=${vec(ax)} centre=${vec(ctr)} tris=${list.length}` });
}
out.sort((a, b) => b.A - a.A);
for (const o of out) if (o.A > 1) console.log(o.txt);
