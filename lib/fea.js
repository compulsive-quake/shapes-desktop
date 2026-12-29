// Stress simulation (roadmap Phase 1d): a part under a load, solved with the finite element method. Shapes turns the STL
// into bricks (voxels, C3D8I), picks the fixed faces and the loaded faces, CalculiX (ccx) solves the
// linear static problem and its .frd result is read back: von Mises stress, displacement, and a safety factor against the
// printed material's strength (weaker across layers: tension along z is checked against the layer bond).
//   simulate(dir, model, { fixed: 'bottom' | 'top' | 'x-' | 'x+' | 'y-' | 'y+' | piece name | [names], load: the same | [names] (default: the pieces
//     marked ⚡ Takes load, else 'top'), force: N (default 50), direction: [x, y, z] (default down), material, size })
//   -> { maxStress, p99Stress, maxDisp, safety, weakest: 'layers' | 'material', at, fixedArea, loadArea, nodes, bricks, file }
//   writes projects/<slug>/_fea/<model>.json (surface points with their stress, for the viewer's heat map)
//   node lib/fea.js <slug> <model.stl> [--fixed bottom|<piece>] [--load top|<piece>] [--force 50] [--dir 0,0,-1] [--material pla]
// ccx: CCX in the environment, else FreeCAD's bin folder on Windows, else ccx on the PATH (Debian: calculix-ccx).
// The stair-stepped surface of the bricks makes single corner peaks unreliable: the 99th percentile is the honest number.
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join, resolve, dirname, basename } from 'node:path';
import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

// printed material, MPa: E (stiffness), strength along the layers, across them (layer bond); approximate
export const MATERIALS = {
  pla: { name: 'PLA', E: 3300, nu: 0.35, xy: 50, z: 28 },
  petg: { name: 'PETG', E: 2000, nu: 0.38, xy: 45, z: 30 },
  abs: { name: 'ABS', E: 2000, nu: 0.35, xy: 38, z: 22 },
  asa: { name: 'ASA', E: 2000, nu: 0.35, xy: 40, z: 24 },
  pc: { name: 'PC', E: 2300, nu: 0.37, xy: 60, z: 35 },
  pa: { name: 'PA (nylon)', E: 1800, nu: 0.39, xy: 55, z: 35 },
  pacf: { name: 'PA-CF', E: 5500, nu: 0.35, xy: 80, z: 35 },
  tpu: { name: 'TPU 95A', E: 30, nu: 0.45, xy: 25, z: 15 },
};

function findTool(name, env) {
  if (process.env[env]) return process.env[env];
  if (process.platform === 'win32') {
    for (const pf of ['C:/Program Files', 'C:/Program Files (x86)']) {
      try { for (const d of readdirSync(pf).filter(d => /^FreeCAD/i.test(d)).sort().reverse()) { const f = join(pf, d, 'bin', name + '.exe'); if (existsSync(f)) return f; } } catch {}
    }
  }
  return name;
}
export const CCX = () => findTool('ccx', 'CCX');
const run = (exe, args, cwd, timeout = 600000) => new Promise((res, rej) => execFile(exe, args, { cwd, timeout, maxBuffer: 64 << 20, windowsHide: true }, (err, out, e) => err ? rej(new Error(`${basename(exe)}: ${(e || out || err.message).toString().trim().split('\n').slice(-4).join(' | ')}`)) : res(out)));

// ---- voxel mesh: the part as bricks of size h (C3D8I, incompatible modes, good in bending) ----
// a brick is solid when its centre is inside the STL (rays along z through each column of centres, crossing parity)
export function voxelize(verts, h) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < verts.length; i += 3) for (let k = 0; k < 3; k++) { if (verts[i + k] < min[k]) min[k] = verts[i + k]; if (verts[i + k] > max[k]) max[k] = verts[i + k]; }
  const n = [0, 1, 2].map(k => Math.max(1, Math.round((max[k] - min[k]) / h)));
  const step = [0, 1, 2].map(k => (max[k] - min[k]) / n[k]);
  const hits = new Map();   // column ix,iy -> z crossings
  for (let t = 0; t < verts.length; t += 9) {
    const ax = verts[t], ay = verts[t + 1], az = verts[t + 2], bx = verts[t + 3], by = verts[t + 4], bz = verts[t + 5], cx = verts[t + 6], cy = verts[t + 7], cz = verts[t + 8];
    const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy); if (Math.abs(d) < 1e-12) continue;
    const i0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - min[0]) / step[0] - 0.5)), i1 = Math.min(n[0] - 1, Math.floor((Math.max(ax, bx, cx) - min[0]) / step[0] - 0.5));
    const j0 = Math.max(0, Math.ceil((Math.min(ay, by, cy) - min[1]) / step[1] - 0.5)), j1 = Math.min(n[1] - 1, Math.floor((Math.max(ay, by, cy) - min[1]) / step[1] - 0.5));
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const px = min[0] + (i + 0.5) * step[0] + 1e-7, py = min[1] + (j + 0.5) * step[1] + 1.3e-7;
      const l1 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / d, l2 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / d, l3 = 1 - l1 - l2;
      if (l1 < 0 || l2 < 0 || l3 < 0) continue;
      const k = i * n[1] + j; (hits.get(k) || hits.set(k, []).get(k)).push(l1 * az + l2 * bz + l3 * cz);
    }
  }
  const solid = new Uint8Array(n[0] * n[1] * n[2]), vid = (i, j, k) => (i * n[1] + j) * n[2] + k;
  for (const [col, zs] of hits) {
    zs.sort((a, b) => a - b); const i = Math.floor(col / n[1]), j = col % n[1];
    for (let q = 0; q + 1 < zs.length; q += 2) {
      const k0 = Math.max(0, Math.ceil((zs[q] - min[2]) / step[2] - 0.5)), k1 = Math.min(n[2] - 1, Math.floor((zs[q + 1] - min[2]) / step[2] - 0.5));
      for (let k = k0; k <= k1; k++) solid[vid(i, j, k)] = 1;
    }
  }
  // nodes at brick corners, numbered as they are used
  const nodeId = new Map(), nodes = new Map(), bricks = [];
  const node = (i, j, k) => { const key = (i * (n[1] + 1) + j) * (n[2] + 1) + k; let id = nodeId.get(key); if (!id) { id = nodeId.size + 1; nodeId.set(key, id); nodes.set(id, [min[0] + i * step[0], min[1] + j * step[1], min[2] + k * step[2]]); } return id; };
  const faces = [], cells = [], A = [step[1] * step[2], step[0] * step[2], step[0] * step[1]];
  const on = (i, j, k) => i >= 0 && j >= 0 && k >= 0 && i < n[0] && j < n[1] && k < n[2] && solid[vid(i, j, k)];
  for (let i = 0; i < n[0]; i++) for (let j = 0; j < n[1]; j++) for (let k = 0; k < n[2]; k++) {
    if (!solid[vid(i, j, k)]) continue;
    const c = [[i, j, k], [i + 1, j, k], [i + 1, j + 1, k], [i, j + 1, k], [i, j, k + 1], [i + 1, j, k + 1], [i + 1, j + 1, k + 1], [i, j + 1, k + 1]].map(q => node(...q));
    bricks.push(c); cells.push([i, j, k]);
    const ctr = [min[0] + (i + 0.5) * step[0], min[1] + (j + 0.5) * step[1], min[2] + (k + 0.5) * step[2]];
    for (const [ax, sg, ids] of [[0, -1, [0, 3, 7, 4]], [0, 1, [1, 2, 6, 5]], [1, -1, [0, 1, 5, 4]], [1, 1, [3, 2, 6, 7]], [2, -1, [0, 1, 2, 3]], [2, 1, [4, 5, 6, 7]]]) {
      if (on(i + (ax === 0 ? sg : 0), j + (ax === 1 ? sg : 0), k + (ax === 2 ? sg : 0))) continue;
      const normal = [0, 0, 0]; normal[ax] = sg; const fc = ctr.slice(); fc[ax] += sg * step[ax] / 2;
      faces.push({ ids: ids.map(q => c[q]), area: A[ax], normal, c: fc });
    }
  }
  return { nodes, bricks, faces, cells, solid, min, max, step, n };
}

// ---- .frd -> per node displacement and stress ----
function readFrd(text) {
  const disp = new Map(), stress = new Map(); let block = null;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith(' -4')) { block = /DISP/.test(line) ? disp : /STRESS/.test(line) ? stress : null; continue; }
    if (line.startsWith(' -3')) { block = null; continue; }
    if (!block || !line.startsWith(' -1')) continue;
    const id = +line.slice(3, 13), vals = [];
    for (let p = 13; p + 12 <= line.length; p += 12) vals.push(+line.slice(p, p + 12));
    block.set(id, vals);
  }
  return { disp, stress };
}
// ---- printed, not solid: walls, top and bottom skins and sparse infill ----
// How a sparse infill's stiffness and strength fall with its density (fraction of solid): roughly density^m, m from
// how the pattern carries load (grid / triangles stretch their lines, gyroid / honeycomb bend them); approximate.
export const INFILL_EXP = { grid: 1.3, rectilinear: 1.4, line: 1.5, triangles: 1.2, cubic: 1.4, adaptivecubic: 1.4, gyroid: 1.6, honeycomb: 1.5, '3dhoneycomb': 1.6, lightning: 2.5, crosshatch: 1.5, zigzag: 1.4 };
export const LINE_W = 0.45;   // a wall line on a 0.4 mm nozzle
const pct = v => v == null ? null : Math.max(0, Math.min(100, parseFloat(String(v))));
// the part's print settings: what plates.json gives its first copy (project < plate < part, presets, Takes load =
// Strong), else Bambu's 0.20 mm Standard (2 walls, 5 top / 3 bottom layers, 15 % grid); o.* override
export async function printOf(dir, model, o = {}) {
  let proc = {}, from = 'Bambu Standard';
  try {
    const { loadLayout } = await import('./plates.js'), { resolveSettings } = await import('./print-core.js');
    const L = loadLayout(dir), pi = (L?.plates || []).findIndex(p => p.items.some(it => it.model === model));
    if (pi >= 0) {
      let pj = {}; try { pj = JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8')); } catch {}
      const loads = new Set(Object.entries(pj.features || {}).filter(([, l]) => (l || []).some(f => f.load)).map(([m]) => m));
      const r = resolveSettings(L, pi, L.plates[pi].items.find(it => it.model === model), { loads }); proc = r.process; from = `${r.preset} preset${Object.keys(r.process).length ? ' + plates.json' : ''}`;
    }
  } catch {}
  const p = {
    walls: +(o.walls ?? proc.wall_loops ?? 2), infill: pct(o.infill ?? proc.sparse_infill_density ?? '15%'), pattern: String(o.pattern ?? proc.sparse_infill_pattern ?? 'grid'),
    top: +(o.top ?? proc.top_shell_layers ?? 5), bottom: +(o.bottom ?? proc.bottom_shell_layers ?? 3), layer: +(proc.layer_height ?? 0.2),
    from: o.infill != null || o.walls != null ? 'given' : from,
  };
  p.exp = INFILL_EXP[p.pattern.toLowerCase()] ?? 1.5;
  return p;
}
// each brick's share of solid plastic: 1 inside a wall (walls x LINE_W from the side) or a top / bottom skin (layers x
// layer height from a face looking up / down), the infill density elsewhere, blended where a brick straddles the edge
export function solidShare(mesh, p) {
  const { solid, n, step, cells } = mesh, vid = (i, j, k) => (i * n[1] + j) * n[2] + k, BIG = 1e9;
  const on = (i, j, k) => i >= 0 && j >= 0 && k >= 0 && i < n[0] && j < n[1] && k < n[2] && solid[vid(i, j, k)];
  // distance (in bricks) to the outside across the layer (4-neighbour, per layer), and up / down to air
  const dxy = new Float64Array(solid.length).fill(BIG), q = [];
  for (let i = 0; i < n[0]; i++) for (let j = 0; j < n[1]; j++) for (let k = 0; k < n[2]; k++) {
    const v = vid(i, j, k); if (!solid[v]) continue;
    if (!on(i - 1, j, k) || !on(i + 1, j, k) || !on(i, j - 1, k) || !on(i, j + 1, k)) { dxy[v] = 0; q.push(v); }
  }
  for (let h = 0; h < q.length; h++) {
    const v = q[h], k = v % n[2], ij = (v - k) / n[2], j = ij % n[1], i = (ij - j) / n[1];
    for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const ii = i + a, jj = j + b; if (!on(ii, jj, k)) continue; const w = vid(ii, jj, k); if (dxy[w] > dxy[v] + 1) { dxy[w] = dxy[v] + 1; q.push(w); } }
  }
  const up = new Float64Array(solid.length), down = new Float64Array(solid.length);
  for (let i = 0; i < n[0]; i++) for (let j = 0; j < n[1]; j++) {
    let run = 0; for (let k = 0; k < n[2]; k++) { const v = vid(i, j, k); run = solid[v] ? run + 1 : 0; down[v] = run - 1; }
    run = 0; for (let k = n[2] - 1; k >= 0; k--) { const v = vid(i, j, k); run = solid[v] ? run + 1 : 0; up[v] = run - 1; }
  }
  const hxy = (step[0] + step[1]) / 2, hz = step[2], rho = (p.infill ?? 100) / 100;
  const W = p.walls * LINE_W, T = p.top * p.layer, B = p.bottom * p.layer;
  const frac = (d, h, t) => Math.max(0, Math.min(1, (t - d * h) / h));   // share of a brick d bricks in that lies within t of the face
  return cells.map(([i, j, k]) => { const v = vid(i, j, k), f = Math.max(frac(dxy[v], hxy, W), frac(up[v], hz, T), frac(down[v], hz, B)); return f + (1 - f) * rho; });
}
// stiffness / strength factor of a brick with solid share s: the solid part full, the infill part density^m
const LEVELS = 8;
const factorOf = (s, p) => { const rho = (p.infill ?? 100) / 100; if (rho >= 0.999) return 1; const f = rho >= 1 ? 1 : (s - rho) / Math.max(1e-9, 1 - rho); return Math.max(f, 0) + (1 - Math.max(f, 0)) * Math.pow(Math.max(rho, 0.01), p.exp); };

const vonMises = ([xx, yy, zz, xy, yz, zx]) => Math.sqrt(0.5 * ((xx - yy) ** 2 + (yy - zz) ** 2 + (zz - xx) ** 2) + 3 * (xy * xy + yz * yz + zx * zx));

function pieceBoxes(dir, model, names) {
  let pj = {}; try { pj = JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8')); } catch {}
  const feats = pj.features?.[model] || [];
  return names.map(n => { const f = feats.find(f => f.name === n); if (!f) throw new Error(`no piece named "${n}" on ${model} (name it in the Pieces box)`); return f; });
}
function loadPieces(dir, model) {
  let pj = {}; try { pj = JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8')); } catch {}
  return (pj.features?.[model] || []).filter(f => f.load).map(f => f.name);
}

export async function simulate(dir, model, o = {}) {
  const stl = join(dir, model);
  if (!existsSync(stl)) throw new Error(`no model ${model}`);
  const mat = MATERIALS[o.material || 'pla']; if (!mat) throw new Error(`material: ${Object.keys(MATERIALS).join(', ')}`);
  const force = +o.force || 50, d0 = o.direction || [0, 0, -1], dl = Math.hypot(...d0) || 1, dirv = d0.map(x => x / dl);
  const work = join(tmpdir(), `shapes-fea-${process.pid}-${Date.now()}`); mkdirSync(work, { recursive: true });
  try {
    // brick size: ~40 000 bricks for the part's volume, at least 3 across its thinnest box side
    const { readStlVerts } = await import('./repair.js'); const verts = readStlVerts(readFileSync(stl));
    let vol = 0; for (let t = 0; t < verts.length; t += 9) { const [ax, ay, az, bx, by, bz, cx, cy, cz] = verts.subarray(t, t + 9); vol += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6; }
    const mesh0 = voxelize(verts, 1e9), bsize = [0, 1, 2].map(k => mesh0.max[k] - mesh0.min[k]);
    const h = +o.size || Math.max(0.25, Math.min(Math.cbrt(Math.abs(vol) / (o.bricks || 40000)), Math.min(...bsize) / 3));
    const mesh = voxelize(verts, h), { nodes, bricks, faces } = mesh;
    const print = o.solid ? null : await printOf(dir, model, o);
    // a factor per brick (1 = solid), grouped into LEVELS sets so CalculiX has a few materials
    const fac = print ? solidShare(mesh, print).map(s => factorOf(s, print)) : bricks.map(() => 1);
    const lev = fac.map(f => Math.max(0, Math.min(LEVELS, Math.round(f * LEVELS))));
    const levF = l => Math.max(l, 0.25) / LEVELS;   // a level's factor (the lowest kept above zero)
    if (bricks.length < 8) throw new Error('the part came out as almost nothing: is the STL closed? (repair it first)');
    if (bricks.length > 400000) throw new Error(`too many bricks (${bricks.length}): give a bigger size`);
    const b = { min: mesh0.min, max: mesh0.max };
    // regions
    const tol = Math.max(0.4, h / 3);
    const inBox = (p, f) => [0, 1, 2].every(k => Math.abs(p[k] - f.center[k]) <= (f.size?.[k] || 0) / 2 + tol);
    // a side of the part's box (bottom / top / x- / x+ / y- / y+: faces on it that look out of it) or named pieces
    const SIDES = { bottom: [2, -1], top: [2, 1], 'z-': [2, -1], 'z+': [2, 1], 'x-': [0, -1], 'x+': [0, 1], 'y-': [1, -1], 'y+': [1, 1] };
    const pick = spec => {
      const names = [].concat(spec);
      if (names.length === 1 && SIDES[names[0]]) { const [k, sg] = SIDES[names[0]], edge = sg < 0 ? b.min[k] : b.max[k]; return faces.filter(f => f.normal[k] * sg > 0.7 && Math.abs(f.c[k] - edge) < tol); }
      const boxes = pieceBoxes(dir, model, names);
      return faces.filter(f => boxes.some(bx => inBox(f.c, bx) && (!bx.normal || f.normal[0] * bx.normal[0] + f.normal[1] * bx.normal[1] + f.normal[2] * bx.normal[2] > 0.5)));
    };
    const fixedSpec = o.fixed || 'bottom', lp = loadPieces(dir, model), loadSpec = o.load || (lp.length ? lp : 'top');
    const fixedF = pick(fixedSpec), loadF = pick(loadSpec);
    if (!fixedF.length) throw new Error(`no faces found to hold the part (${fixedSpec})`);
    if (!loadF.length) throw new Error(`no faces found to load (${[].concat(loadSpec).join(', ')})`);
    const fixedNodes = new Set(fixedF.flatMap(f => f.ids));
    const loadArea = loadF.reduce((s, f) => s + f.area, 0), fixedArea = fixedF.reduce((s, f) => s + f.area, 0);
    // a uniform pressure on a brick face: each corner a quarter
    const cl = new Map();
    for (const f of loadF) for (const i of f.ids) cl.set(i, (cl.get(i) || 0) + force * f.area / loadArea / 4);
    for (const id of fixedNodes) cl.delete(id);
    // ccx input
    const L = ['*NODE'];
    for (const [id, p] of nodes) L.push(`${id}, ${p[0]}, ${p[1]}, ${p[2]}`);
    L.push('*ELEMENT, TYPE=C3D8I, ELSET=EALL');
    bricks.forEach((t, i) => L.push(`${i + 1}, ${t.join(', ')}`));
    const used = [...new Set(lev)].sort((a, b) => a - b);
    for (const l of used) { L.push(`*ELSET, ELSET=E${l}`); const ids = []; lev.forEach((x, i) => { if (x === l) ids.push(i + 1); }); for (let i = 0; i < ids.length; i += 12) L.push(ids.slice(i, i + 12).join(', ')); }
    L.push('*NSET, NSET=FIX'); { const a = [...fixedNodes]; for (let i = 0; i < a.length; i += 12) L.push(a.slice(i, i + 12).join(', ')); }
    for (const l of used) L.push(`*MATERIAL, NAME=M${l}`, '*ELASTIC', `${(mat.E * levF(l)).toFixed(3)}, ${mat.nu}`, `*SOLID SECTION, ELSET=E${l}, MATERIAL=M${l}`);
    L.push('*STEP', '*STATIC', '*BOUNDARY', 'FIX, 1, 3', '*CLOAD');
    for (const [id, f] of cl) for (let k = 0; k < 3; k++) if (Math.abs(dirv[k]) > 1e-9) L.push(`${id}, ${k + 1}, ${(f * dirv[k]).toExponential(6)}`);
    L.push('*NODE FILE', 'U', '*EL FILE', 'S', '*END STEP');
    writeFileSync(join(work, 'job.inp'), L.join('\n') + '\n');
    await run(CCX(), ['-i', 'job'], work);
    const { disp, stress } = readFrd(readFileSync(join(work, 'job.frd'), 'utf8'));
    if (!stress.size) throw new Error('CalculiX gave no stresses');
    // results: von Mises against the strength along the layers, tension across the layers against the layer bond
    // utilisation per node = the larger of von Mises / strength along the layers and tension along z / layer bond; the
    // safety factor is taken at the 99.5th percentile, so one clamped corner or stair step does not decide it
    const nodeF = new Map(), nodeC = new Map();
    bricks.forEach((t, i) => { const f = levF(lev[i]); for (const id of t) { nodeF.set(id, (nodeF.get(id) || 0) + f); nodeC.set(id, (nodeC.get(id) || 0) + 1); } });
    const sf = id => (nodeF.get(id) || 1) / (nodeC.get(id) || 1);
    let maxVm = 0, at = null, maxD = 0; const vms = [], util = [];
    for (const [id, s] of stress) {
      const vm = vonMises(s); vms.push(vm);
      const um = vm / (mat.xy * sf(id)), ul = Math.max(0, s[2]) / (mat.z * sf(id));
      util.push({ u: Math.max(um, ul), layers: ul > um, id });
      if (vm > maxVm) { maxVm = vm; at = nodes.get(id); }
    }
    util.sort((a, b) => a.u - b.u);
    const w = util[Math.min(util.length - 1, Math.floor(util.length * 0.995))], worst = 1 / Math.max(w.u, 1e-9), weakest = w.layers ? 'layers' : 'material', worstAt = nodes.get(w.id);
    for (const u of disp.values()) maxD = Math.max(maxD, Math.hypot(u[0], u[1], u[2]));
    vms.sort((a, b) => a - b); const p99 = vms[Math.floor(vms.length * 0.99)] || maxVm;
    // surface points for the heat map (the corners of boundary faces)
    const surf = new Set(faces.flatMap(f => f.ids));
    const pts = []; for (const id of surf) { const p = nodes.get(id), s = stress.get(id); if (p && s) pts.push(+p[0].toFixed(2), +p[1].toFixed(2), +p[2].toFixed(2), +vonMises(s).toFixed(3)); }
    const r = {
      model, at: new Date().toISOString(), material: o.material || 'pla', materialName: mat.name, strength: { xy: mat.xy, z: mat.z }, force, direction: dirv,
      fixed: fixedSpec, load: loadSpec, fixedArea: +fixedArea.toFixed(1), loadArea: +loadArea.toFixed(1), meshSize: +h.toFixed(2), nodes: nodes.size, bricks: bricks.length,
      maxStress: +maxVm.toFixed(2), p99Stress: +p99.toFixed(2), maxAt: at?.map(v => +v.toFixed(1)), maxDisp: +maxD.toFixed(3),
      safety: +worst.toFixed(2), weakest, weakAt: worstAt?.map(v => +v.toFixed(1)),
      print: print ? { walls: print.walls, infill: print.infill, pattern: print.pattern, top: print.top, bottom: print.bottom, layer: print.layer, from: print.from, solidShare: +(fac.reduce((t, f) => t + f, 0) / fac.length).toFixed(3) } : null,
    };
    r.notes = notes(r);
    mkdirSync(join(dir, '_fea'), { recursive: true });
    writeFileSync(join(dir, '_fea', model.replace(/\.stl$/i, '.json')), JSON.stringify({ ...r, points: pts }));
    r.file = `_fea/${model.replace(/\.stl$/i, '.json')}`;
    return r;
  } finally { if (!o.keep) rmSync(work, { recursive: true, force: true }); }
}

function notes(r) {
  const n = [];
  if (!r.print) n.push(`as if printed solid: with infill the part is weaker and bends more (walls carry most of it), so treat a safety factor under 2 as too little`);
  else n.push(`as printed: ${r.print.walls} walls, ${r.print.top} top / ${r.print.bottom} bottom layers, ${r.print.infill} % ${r.print.pattern} (${r.print.from}); infill stiffness is approximate, so keep a safety factor of 1.5 or more`);
  if (r.print && r.safety < 2 && r.print.infill < 40) n.push(`more infill or walls help most where the part is thick: try the Strong preset (4 walls, 40 % gyroid)`);
  if (r.safety < 1) n.push(`it breaks: ${r.weakest === 'layers' ? 'the layers pull apart' : 'the material yields'} near (${r.weakAt.join(', ')})`);
  else if (r.safety < 2) n.push(`little margin (x${r.safety}): thicken it near (${r.weakAt.join(', ')})${r.weakest === 'layers' ? ', or lay it so the load runs along the layers' : ''}`);
  if (r.maxStress > r.p99Stress * 3) n.push(`the peak is a sharp corner or the edge of the held faces (99 % of the part stays under ${r.p99Stress} MPa): a fillet there helps`);
  if (r.maxDisp > 1) n.push(`it bends ${r.maxDisp} mm under the load`);
  return n;
}

if (resolve(process.argv[1] || '') === fileURLToPath(import.meta.url)) {
  const a = process.argv.slice(2), opt = k => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : undefined; };
  const [slug, model] = a.filter((x, i) => !x.startsWith('--') && !a[i - 1]?.startsWith('--'));
  if (!slug || !model) { console.log('node lib/fea.js <slug> <model.stl> [--fixed bottom|<piece>] [--load top|<piece>] [--force N] [--dir x,y,z] [--material ' + Object.keys(MATERIALS).join('|') + '] [--size mm brick] [--infill %] [--walls n] [--pattern grid|gyroid|...] [--solid]'); process.exit(1); }
  const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'projects', slug);
  simulate(dir, model, { fixed: opt('fixed'), load: opt('load'), force: opt('force'), direction: opt('dir')?.split(',').map(Number), material: opt('material'), size: opt('size'), infill: opt('infill'), walls: opt('walls'), pattern: opt('pattern'), solid: a.includes('--solid') }).then(r => {
    console.log(`${model} in ${r.materialName}: ${r.force} N on ${[].concat(r.load).join(', ')} (${r.loadArea} mm²), held at ${[].concat(r.fixed).join(', ')} (${r.fixedArea} mm²); ${r.bricks} bricks of ${r.meshSize} mm`);
    if (r.print) console.log(`  printed: ${r.print.walls} walls, ${r.print.top}/${r.print.bottom} skins, ${r.print.infill} % ${r.print.pattern} (${r.print.from}), ${Math.round(r.print.solidShare * 100)} % of the volume solid`);
    console.log(`  stress: peak ${r.maxStress} MPa at (${r.maxAt}), 99 % under ${r.p99Stress} MPa · bends ${r.maxDisp} mm · safety x${r.safety} (${r.weakest === 'layers' ? 'layer bond' : 'material'})`);
    for (const t of r.notes) console.log('  - ' + t);
  }, e => { console.log('error: ' + e.message); process.exit(1); });
}
