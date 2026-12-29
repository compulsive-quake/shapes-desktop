// Cables through moving joints (roadmap Phase 1i): the "cables" of assembly.json checked over every joint's range.
//   node lib/cables.js <slug> [variant]    per cable: length needed at the worst pose and the stock length to buy,
//                                          stretched / bend / hole / twist problems, rubbing on or running through a
//                                          printed part, and tips (service loop, route near the axis, round the hole)
//   node lib/cables.js types               the cable types (Ø, minimum bend radius, connector, stock lengths)
// Format and maths: lib/cables-core.js. lib/assembly.js check runs this too.
import { hardware, hardwareTris } from './hardware-core.js';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { placements, apply, normalize } from './assembly-core.js';
import { CABLE_TYPES, normalizeCables, analyze, drawPoints, poses, voxelGrid, solidsAt } from './cables-core.js';
import { readStl } from './measure-core.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// is a point inside a closed mesh: count crossings of a ray along +x (a slightly tilted one, to dodge edges)
function inside(P, q) {
  let n = 0; const dx = 1, dy = 1e-4, dz = 2e-4;
  for (let i = 0; i < P.length; i += 9) {
    const ax = P[i], ay = P[i+1], az = P[i+2], e1 = [P[i+3]-ax, P[i+4]-ay, P[i+5]-az], e2 = [P[i+6]-ax, P[i+7]-ay, P[i+8]-az];
    const h = [dy*e2[2] - dz*e2[1], dz*e2[0] - dx*e2[2], dx*e2[1] - dy*e2[0]], a = e1[0]*h[0] + e1[1]*h[1] + e1[2]*h[2];
    if (Math.abs(a) < 1e-12) continue;
    const f = 1 / a, s = [q[0]-ax, q[1]-ay, q[2]-az], u = f * (s[0]*h[0] + s[1]*h[1] + s[2]*h[2]); if (u < 0 || u > 1) continue;
    const qq = [s[1]*e1[2] - s[2]*e1[1], s[2]*e1[0] - s[0]*e1[2], s[0]*e1[1] - s[1]*e1[0]], v = f * (dx*qq[0] + dy*qq[1] + dz*qq[2]); if (v < 0 || u + v > 1) continue;
    if (f * (e2[0]*qq[0] + e2[1]*qq[1] + e2[2]*qq[2]) > 0) n++;
  }
  return n % 2 === 1;
}
// inverse of a rigid 4x4 (rotation + translation), column-major
function invRigid(m) { const r = [m[0], m[4], m[8], m[1], m[5], m[9], m[2], m[6], m[10]], t = [m[12], m[13], m[14]]; return [r[0], r[1], r[2], 0, r[3], r[4], r[5], 0, r[6], r[7], r[8], 0, -(r[0]*t[0] + r[3]*t[1] + r[6]*t[2]), -(r[1]*t[0] + r[4]*t[1] + r[7]*t[2]), -(r[2]*t[0] + r[5]*t[1] + r[8]*t[2]), 1]; }

// triangles of a component's simple shape (box / cylinder along z, centred), like the viewer draws it
function shapeTris(s) {
  const out = [], q = (a, b, c, d) => out.push(...a, ...b, ...c, ...a, ...c, ...d);
  if (s?.box || s?.sphere) { const [x, y, z] = (s.box || [s.sphere, s.sphere, s.sphere]).map(v => v / 2), P = (i, j, k) => [i ? x : -x, j ? y : -y, k ? z : -z];
    q(P(0,0,0), P(0,1,0), P(1,1,0), P(1,0,0)); q(P(0,0,1), P(1,0,1), P(1,1,1), P(0,1,1)); q(P(0,0,0), P(1,0,0), P(1,0,1), P(0,0,1)); q(P(0,1,0), P(0,1,1), P(1,1,1), P(1,1,0)); q(P(0,0,0), P(0,0,1), P(0,1,1), P(0,1,0)); q(P(1,0,0), P(1,1,0), P(1,1,1), P(1,0,1)); }
  else if (s?.cylinder) { const r = s.cylinder[0] / 2, h = s.cylinder[1] / 2, n = 32, at = (i, z) => [r * Math.cos(i * 2 * Math.PI / n), r * Math.sin(i * 2 * Math.PI / n), z];
    for (let i = 0; i < n; i++) { q(at(i, -h), at(i + 1, -h), at(i + 1, h), at(i, h)); out.push(0, 0, -h, ...at(i + 1, -h), ...at(i, -h), 0, 0, h, ...at(i, h), ...at(i + 1, h)); } }
  return new Float32Array(out);
}
// voxel grids of every part a cable must keep out of (printed parts and components), in their own frames
const gridCache = new Map();
export function partGrids(dir, parts) {
  const grids = new Map();
  for (const p of parts) {
    let key, tris;
    if (p.model && existsSync(join(dir, p.model))) { const f = join(dir, p.model); key = f + ':' + statSync(f).mtimeMs; if (!gridCache.has(key)) tris = readStl(readFileSync(f)); }
    else if (p.hardware) { key = 'hw:' + p.hardware + (p.drive || ''); if (!gridCache.has(key)) tris = hardwareTris(hardware(p.hardware), p.drive === '-z'); }
    else if (p.shape) { key = JSON.stringify(p.shape); if (!gridCache.has(key)) tris = shapeTris(p.shape); }
    else continue;
    if (!gridCache.has(key)) gridCache.set(key, voxelGrid(tris, 2));
    grids.set(p.id, gridCache.get(key));
  }
  return grids;
}

// points of the drawn cable inside a printed part, at every pose tried, after it has been routed round the parts
// (what is left goes through where no way round was found): [{ part, pose, n }]
export function rubbing(dir, parts, c, length, grids = partGrids(dir, parts)) {
  const meshes = new Map(), hits = new Map();
  for (const p of parts) if (p.model && !p.component && existsSync(join(dir, p.model))) meshes.set(p.id, readStl(readFileSync(join(dir, p.model))));
  const ends = [c.from, c.to, ...c.via];
  for (const v of poses(c, parts)) {
    const place = placements(parts, v), { points } = drawPoints(c, place, length, solidsAt(grids, place));
    const keepOut = ends.map(e => ({ part: e.part, p: apply(place.get(e.part), e.at), r: Math.max(c.lead, (e.r || 0) + 3, (e.d || 0) + 2) }));
    for (const q of points) {
      const own = keepOut.filter(k => Math.hypot(q[0] - k.p[0], q[1] - k.p[1], q[2] - k.p[2]) < k.r).map(k => k.part);   // where it plugs in or passes through on purpose
      for (const [id, P] of meshes) { if (own.includes(id)) continue; const lq = apply(invRigid(place.get(id)), q); if (inside(P, lq)) { const h = hits.get(id) || { part: id, n: 0, pose: v }; h.n++; hits.set(id, h); } }
    }
  }
  return [...hits.values()];
}

// (its own reader: lib/assembly.js imports this file, so importing it back would deadlock its top-level await)
function loadAssembly(dir, file) { try { const raw = JSON.parse(readFileSync(join(dir, file), 'utf8')); return { raw, ...normalize(raw) }; } catch { return { raw: null, parts: [] }; } }
export function checkCables(dir, file = 'assembly.json') {
  const a = loadAssembly(dir, file); if (!a.raw) return { cables: [], errors: [] };
  const { cables, errors } = normalizeCables(a.raw, a.parts), grids = partGrids(dir, a.parts);
  return { errors, cables: cables.map(c => { const r = analyze(c, a.parts, place => solidsAt(grids, place)), rub = rubbing(dir, a.parts, c, r.length, grids); for (const h of rub) r.issues.push({ level: 'warn', text: `runs through or rubs on ${a.parts.find(p => p.id === h.part)?.name || h.part} (${h.n} points over the range): route it around, add a channel, or move the guide` }); return { ...r, typeName: c.typeName, d: c.d, wires: c.wires, wireD: c.wireD }; }) };
}

export function describeCables(res) {
  const out = [];
  for (const e of res.errors) out.push(`  ! ${e}`);
  for (const c of res.cables) {
    out.push(`  ${c.ok && !c.issues.length ? '✓' : c.ok ? '~' : '✗'} ${c.name} (${c.typeName}, Ø${c.d}${c.wires > 1 ? `, each Ø${c.wireD}` : ''}): needs ${c.need} mm at the worst pose${c.length ? `, ${c.given ? 'has' : 'buy'} ${c.length} mm` : ''}`);
    for (const i of c.issues) out.push(`      ${i.level === 'bad' ? '✗' : '!'} ${i.text}`);
    for (const t of c.tips) out.push(`      · ${t}`);
  }
  return out.join('\n');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [slug, variant] = process.argv.slice(2);
  if (slug === 'types') { for (const [id, t] of Object.entries(CABLE_TYPES)) console.log(`${id.padEnd(13)} ${t.name}: Ø${t.d}, bend ≥ ${t.minBend} mm, connector Ø${t.conn}${t.stock.length ? `, sold in ${t.stock.join(' / ')} mm` : ''}`); process.exit(0); }
  const dir = slug && join(process.env.SHAPES_PROJECTS || join(ROOT, 'projects'), slug);
  if (!dir || !existsSync(dir)) { console.log('usage: node lib/cables.js <slug> [variant] | types'); process.exit(1); }
  const file = variant ? (variant.endsWith('.json') ? variant : `assembly-${variant}.json`) : 'assembly.json';
  const r = checkCables(dir, file);
  console.log(`${slug} ${file}: ${r.cables.length} cable${r.cables.length === 1 ? '' : 's'}`);
  console.log(describeCables(r) || '  no "cables" in this assembly');
}
