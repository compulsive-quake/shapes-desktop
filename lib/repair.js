// Model repair (Bambu Studio parity): imported STLs are often not watertight. repairMesh() welds vertices that should be
// one, drops degenerate and doubled triangles, turns faces so neighbours agree and each closed part faces outwards, and
// closes holes (each open boundary loop is capped with a fan around its middle). Non-manifold edges (three or more faces
// on one edge) are counted, not fixed.
//   const { verts, report } = repairMesh(float32 xyz x 9 per triangle)
//   node lib/repair.js <slug> <model.stl> [--check]   (without --check the STL is rewritten when anything was fixed)
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export function readStlVerts(buf) {
  const n = buf.length >= 84 ? buf.readUInt32LE(80) : 0;
  if (buf.length === 84 + n * 50 && n > 0) {
    const v = new Float32Array(n * 9);
    for (let t = 0; t < n; t++) for (let i = 0; i < 9; i++) v[t * 9 + i] = buf.readFloatLE(84 + t * 50 + 12 + i * 4);
    return v;
  }
  const nums = [];
  for (const m of buf.toString('latin1').matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)) nums.push(+m[1], +m[2], +m[3]);
  if (!nums.length || nums.length % 9) throw new Error('not a binary or ASCII STL');
  return Float32Array.from(nums);
}
export function stlBuffer(verts) {
  const n = verts.length / 9, buf = Buffer.alloc(84 + n * 50);
  buf.write('repaired by Shapes', 0, 'latin1'); buf.writeUInt32LE(n, 80);
  for (let t = 0; t < n; t++) {
    const o = 84 + t * 50, p = i => verts[t * 9 + i];
    const ux = p(3) - p(0), uy = p(4) - p(1), uz = p(5) - p(2), vx = p(6) - p(0), vy = p(7) - p(1), vz = p(8) - p(2);
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz) || 1;
    buf.writeFloatLE(nx / l, o); buf.writeFloatLE(ny / l, o + 4); buf.writeFloatLE(nz / l, o + 8);
    for (let i = 0; i < 9; i++) buf.writeFloatLE(p(i), o + 12 + i * 4);
  }
  return buf;
}

export function repairMesh(src, { weld = 1e-4, maxHole = 2000 } = {}) {
  const nT0 = src.length / 9;
  // ---- weld: vertices closer than `weld` mm become one ----
  const key = new Map(), P = [], idx = new Uint32Array(nT0 * 3);
  const q = v => Math.round(v / weld);
  for (let i = 0; i < nT0 * 3; i++) {
    const x = src[i * 3], y = src[i * 3 + 1], z = src[i * 3 + 2], k = q(x) + ',' + q(y) + ',' + q(z);
    let id = key.get(k); if (id === undefined) { id = P.length / 3; key.set(k, id); P.push(x, y, z); }
    idx[i] = id;
  }
  const welded = nT0 * 3 - P.length / 3;
  // ---- drop degenerate (two corners the same, or no area) and doubled triangles ----
  let tris = [], degenerate = 0, duplicates = 0; const seen = new Set();
  const area2 = (a, b, c) => { const ux = P[b*3]-P[a*3], uy = P[b*3+1]-P[a*3+1], uz = P[b*3+2]-P[a*3+2], vx = P[c*3]-P[a*3], vy = P[c*3+1]-P[a*3+1], vz = P[c*3+2]-P[a*3+2]; return Math.hypot(uy*vz-uz*vy, uz*vx-ux*vz, ux*vy-uy*vx); };
  for (let t = 0; t < nT0; t++) {
    const a = idx[t*3], b = idx[t*3+1], c = idx[t*3+2];
    if (a === b || b === c || a === c || area2(a, b, c) < 1e-10) { degenerate++; continue; }
    const s = [a, b, c].sort((x, y) => x - y).join(',');
    if (seen.has(s)) { duplicates++; continue; }
    seen.add(s); tris.push([a, b, c]);
  }
  // ---- edges ----
  const ek = (a, b) => a < b ? a + ':' + b : b + ':' + a;
  const edges = () => { const m = new Map(); tris.forEach((t, i) => { for (let k = 0; k < 3; k++) { const e = ek(t[k], t[(k + 1) % 3]); (m.get(e) || m.set(e, []).get(e)).push(i); } }); return m; };
  let E = edges();
  let nonManifold = 0; for (const fs of E.values()) if (fs.length > 2) nonManifold++;
  // ---- orient: neighbours across an edge must run it the other way; one connected part at a time ----
  const dirOf = (t, a, b) => { for (let k = 0; k < 3; k++) if (t[k] === a && t[(k + 1) % 3] === b) return 1; return -1; };
  const done = new Uint8Array(tris.length), comp = new Int32Array(tris.length).fill(-1), fcomp = [], scomp = []; let nComp = 0;
  for (let s = 0; s < tris.length; s++) {
    if (done[s]) continue;
    const stack = [s]; done[s] = 1; comp[s] = nComp; fcomp[nComp] = 0; scomp[nComp] = 1;
    while (stack.length) {
      const i = stack.pop(), t = tris[i];
      for (let k = 0; k < 3; k++) {
        const a = t[k], b = t[(k + 1) % 3], fs = E.get(ek(a, b));
        if (fs.length !== 2) continue;
        const j = fs[0] === i ? fs[1] : fs[0];
        if (done[j]) continue;
        if (dirOf(tris[j], a, b) === 1) { tris[j] = [tris[j][0], tris[j][2], tris[j][1]]; fcomp[nComp]++; }   // runs a->b too: flip
        done[j] = 1; comp[j] = nComp; scomp[nComp]++; stack.push(j);
      }
    }
    nComp++;
  }
  // ---- holes: open edges form loops; cap each with a fan around its middle ----
  const next = new Map();   // directed boundary edge b->a for each open edge a->b of a face (the cap runs the other way)
  tris.forEach(t => { for (let k = 0; k < 3; k++) { const a = t[k], b = t[(k + 1) % 3]; if (E.get(ek(a, b)).length === 1) { (next.get(b) || next.set(b, []).get(b)).push(a); } } });
  const tcomp = Array.from(comp);   // the part each triangle belongs to (caps join the part around their hole)
  let holes = 0, holeEdges = 0, skipped = 0;
  const used = new Set();
  for (const [start] of next) {
    while ((next.get(start) || []).length) {
      const loop = [start]; let v = start, ok = false, guard = 0;
      while (guard++ < maxHole + 5) {
        const l = next.get(v); if (!l || !l.length) break;
        const w = l.shift(); used.add(v + '>' + w);
        if (w === start) { ok = true; break; }
        loop.push(w); v = w;
      }
      if (!ok || loop.length < 3) { skipped++; continue; }
      if (loop.length > maxHole) { skipped++; continue; }
      holes++; holeEdges += loop.length;
      const cc = comp[E.get(ek(loop[0], loop[1]))[0]];
      if (loop.length === 3) { tris.push([loop[0], loop[1], loop[2]]); tcomp.push(cc); continue; }
      const c = [0, 0, 0]; for (const id of loop) for (let k = 0; k < 3; k++) c[k] += P[id * 3 + k] / loop.length;
      const ci = P.length / 3; P.push(...c);
      for (let i = 0; i < loop.length; i++) { tris.push([loop[i], loop[(i + 1) % loop.length], ci]); tcomp.push(cc); }
    }
  }
  // ---- outwards: a closed part with negative volume is inside out ----
  E = edges();
  const vol = new Map();
  tris.forEach((t, i) => {
    const cc = tcomp[i], [a, b, c] = t;
    const v = (P[a*3] * (P[b*3+1] * P[c*3+2] - P[b*3+2] * P[c*3+1]) - P[a*3+1] * (P[b*3] * P[c*3+2] - P[b*3+2] * P[c*3]) + P[a*3+2] * (P[b*3] * P[c*3+1] - P[b*3+1] * P[c*3])) / 6;
    vol.set(cc, (vol.get(cc) || 0) + v);
  });
  let inverted = 0; const inv = new Set();
  for (const [cc, v] of vol) if (cc >= 0 && v < 0) { inv.add(cc); if (!fcomp[cc]) inverted++; tris.forEach((t, i) => { if (tcomp[i] === cc) tris[i] = [t[0], t[2], t[1]]; }); }
  // faces that really were turned: in a part turned outwards afterwards, the ones the walk did not flip
  let flipped = 0; for (let c = 0; c < nComp; c++) flipped += inv.has(c) ? (fcomp[c] ? scomp[c] - fcomp[c] : 0) : fcomp[c];
  let open = 0; for (const fs of E.values()) if (fs.length === 1) open++;
  const out = new Float32Array(tris.length * 9);
  tris.forEach((t, i) => { for (let k = 0; k < 3; k++) for (let j = 0; j < 3; j++) out[i * 9 + k * 3 + j] = P[t[k] * 3 + j]; });
  const report = { triangles: nT0, after: tris.length, welded, degenerate, duplicates, flipped, inverted, holes, holeEdges, openLeft: open, nonManifold, parts: nComp, skippedLoops: skipped };
  report.changed = !!(degenerate || duplicates || flipped || inverted || holes);
  report.watertight = open === 0 && nonManifold === 0;
  report.summary = summary(report);
  return { verts: out, report };
}

export function summary(r) {
  const bits = [];
  if (r.holes) bits.push(`closed ${r.holes} hole${r.holes === 1 ? '' : 's'}`);
  if (r.flipped) bits.push(`turned ${r.flipped} face${r.flipped === 1 ? '' : 's'} the right way`);
  if (r.inverted) bits.push(`turned ${r.inverted} inside-out part${r.inverted === 1 ? '' : 's'} outwards`);
  if (r.degenerate) bits.push(`dropped ${r.degenerate} flat triangle${r.degenerate === 1 ? '' : 's'}`);
  if (r.duplicates) bits.push(`dropped ${r.duplicates} doubled triangle${r.duplicates === 1 ? '' : 's'}`);
  const left = [];
  if (r.openLeft) left.push(`${r.openLeft} open edges left`);
  if (r.nonManifold) left.push(`${r.nonManifold} edges shared by 3+ faces`);
  return (bits.length ? bits.join(', ') : 'nothing to fix') + (left.length ? `; ${left.join(', ')} (Bambu Studio may still repair it)` : '');
}

// Repair an STL file in place (when anything changed); returns the report
export function repairFile(file, { check = false } = {}) {
  if (!existsSync(file)) throw new Error(`no file ${file}`);
  const { verts, report } = repairMesh(readStlVerts(readFileSync(file)));
  if (!check && report.changed) writeFileSync(file, stlBuffer(verts));
  return { ...report, written: !check && report.changed };
}

if (resolve(process.argv[1] || '') === fileURLToPath(import.meta.url)) {
  const a = process.argv.slice(2), check = a.includes('--check'), [slug, model] = a.filter(x => !x.startsWith('--'));
  if (!slug || !model) { console.log('node lib/repair.js <slug> <model.stl> [--check]'); process.exit(1); }
  const r = repairFile(join(dirname(fileURLToPath(import.meta.url)), '..', 'projects', slug, model), { check });
  console.log(`${model}: ${r.triangles} triangles, ${r.parts} part${r.parts === 1 ? '' : 's'}: ${r.summary}${r.written ? ' (written)' : check && r.changed ? ' (check only: not written)' : ''}`);
}
