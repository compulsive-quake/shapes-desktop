// STEP import: a .step / .stp file (CAD from Fusion, Onshape, SolidWorks, a maker's download) becomes one STL model per
// part (the same part placed several times counts once, with `count`), through OpenCascade compiled to WebAssembly (occt-import-js, no install). Each part is repaired (lib/repair.js),
// centred on the bed at (128, 128) with its bottom at z = 0, and named after the STEP's part name.
//   const parts = await stepToStls(buffer)        -> [{ name, verts (Float32Array, 9 per triangle), size }]
//   node lib/step.js <slug> <file.step> [--into reference]   (writes the parts as models of the project)
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { repairMesh, stlBuffer } from './repair.js';

let occtP = null;
function occt() {
  if (!occtP) { const require = createRequire(import.meta.url); occtP = require('occt-import-js')(); }
  return occtP;
}

const safe = n => String(n || '').normalize('NFKD').replace(/[^\w .-]+/g, ' ').trim().replace(/\s+/g, '-').toLowerCase().slice(0, 60);

// linear deflection: finer for small parts; occt picks it relative to the part's size with 'bounding_box_ratio'
export async function stepToStls(buffer, { quality = 0.0005 } = {}) {
  const o = await occt();
  const r = o.ReadStepFile(new Uint8Array(buffer), { linearUnit: 'millimeter', linearDeflectionType: 'bounding_box_ratio', linearDeflection: quality, angularDeflection: 0.3 });
  if (!r?.success) throw new Error('OpenCascade could not read this STEP file');
  const out = [], used = new Map();
  for (const [i, m] of (r.meshes || []).entries()) {
    const pos = m.attributes?.position?.array, ind = m.index?.array;
    if (!pos?.length || !ind?.length) continue;
    const v = new Float32Array(ind.length * 3);
    for (let t = 0; t < ind.length; t++) for (let k = 0; k < 3; k++) v[t * 3 + k] = pos[ind[t] * 3 + k];
    const { verts, report } = repairMesh(v);
    // centre on the bed, bottom on it
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let j = 0; j < verts.length; j += 3) for (let k = 0; k < 3; k++) { if (verts[j + k] < min[k]) min[k] = verts[j + k]; if (verts[j + k] > max[k]) max[k] = verts[j + k]; }
    const d = [128 - (min[0] + max[0]) / 2, 128 - (min[1] + max[1]) / 2, -min[2]];
    for (let j = 0; j < verts.length; j += 3) for (let k = 0; k < 3; k++) verts[j + k] += d[k];
    const size = max.map((x, k) => +(x - min[k]).toFixed(1)), base = safe(m.name) || `part-${i + 1}`;
    // the same part placed several times in an assembly (8 nuts): one model, counted
    const same = out.find(p => p.base === base && p.triangles === verts.length / 9 && p.size.slice().sort((a, b) => a - b).every((x, k) => Math.abs(x - size.slice().sort((a, b) => a - b)[k]) < 0.05));
    if (same) { same.count++; continue; }
    let name = base;
    const n = (used.get(name) || 0) + 1; used.set(name, n); if (n > 1) name += `-${n}`;
    out.push({ name: name + '.stl', base, verts, size, triangles: verts.length / 9, repair: report, count: 1 });
  }
  if (!out.length) throw new Error('no solids with a surface in this STEP file');
  return out;
}

// Write the parts of a STEP file as models of a project; returns [{ name, size, triangles, repair }]
export async function importStep(dir, stepFile, { prefix } = {}) {
  if (!existsSync(stepFile)) throw new Error(`no file ${stepFile}`);
  const parts = await stepToStls(readFileSync(stepFile));
  const base = safe(basename(stepFile).replace(/\.(step|stp)$/i, '')) || 'step';
  const res = [];
  for (const p of parts) {
    let name = parts.length === 1 ? `${base}.stl` : `${prefix ? prefix + '-' : ''}${p.name}`;
    for (let k = 2; existsSync(join(dir, name)); k++) name = name.replace(/(-\d+)?\.stl$/, `-${k}.stl`);
    writeFileSync(join(dir, name), stlBuffer(p.verts));
    res.push({ name, size: p.size, triangles: p.triangles, count: p.count, repair: p.repair.summary });
  }
  return res;
}

if (resolve(process.argv[1] || '') === fileURLToPath(import.meta.url)) {
  const [slug, file] = process.argv.slice(2);
  if (!slug || !file) { console.log('node lib/step.js <slug> <file.step>   (a path, or a file in the project)'); process.exit(1); }
  const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'projects', slug);
  const path = existsSync(file) ? file : join(dir, file);
  importStep(dir, path).then(r => { for (const p of r) console.log(`${p.name}${p.count > 1 ? ` x${p.count}` : ''}  ${p.size.join(' x ')} mm  ${p.triangles} triangles  (${p.repair})`); }, e => { console.log('error: ' + e.message); process.exit(1); });
}
