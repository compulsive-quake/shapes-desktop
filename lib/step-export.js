// STEP export: an STL as an AP214 B-rep solid that CAD programs (Fusion, FreeCAD, Onshape, SolidWorks) open as a body.
// Coplanar neighbouring triangles are merged into one planar face (a box comes out as 6 faces, a flat plate with
// holes as one face with inner bounds), every face is a PLANE with straight EDGE_CURVEs shared with its neighbours,
// one CLOSED_SHELL per connected part. Curved surfaces stay as their many flat facets (a mesh has no true cylinders).
//
//   node lib/step-export.js <slug> <model.stl> [out.step]
import { readFileSync, writeFileSync } from 'node:fs';
import { join, basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readStlVerts } from './repair.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// weld the triangle soup into indexed vertices (1e-4 mm), dropping collapsed triangles
function weld(verts, tol = 1e-4) {
  const map = new Map(), P = [], T = [];
  const id = (x, y, z) => { const k = Math.round(x / tol) + ',' + Math.round(y / tol) + ',' + Math.round(z / tol); let i = map.get(k); if (i === undefined) { i = P.length; P.push([x, y, z]); map.set(k, i); } return i; };
  for (let i = 0; i < verts.length; i += 9) {
    const a = id(verts[i], verts[i + 1], verts[i + 2]), b = id(verts[i + 3], verts[i + 4], verts[i + 5]), c = id(verts[i + 6], verts[i + 7], verts[i + 8]);
    if (a !== b && b !== c && a !== c) T.push([a, b, c]);
  }
  return { P, T };
}
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = a => { const l = Math.hypot(...a) || 1; return a.map(v => v / l); };

// faces: groups of edge-connected coplanar triangles, each with its boundary loops (outer first), or the triangles
// one by one where a group's boundary is not a set of simple loops
export function planarFaces(P, T, { angle = 1e-6, dist = 1e-4 } = {}) {
  const N = T.map(([a, b, c]) => norm(cross(sub(P[b], P[a]), sub(P[c], P[a]))));
  const D = T.map((t, i) => dot(N[i], P[t[0]]));
  const edges = new Map();   // "a,b" directed -> triangle
  T.forEach((t, i) => { for (let k = 0; k < 3; k++) edges.set(t[k] + ',' + t[(k + 1) % 3], i); });
  const group = new Int32Array(T.length).fill(-1), groups = [];
  for (let s = 0; s < T.length; s++) {
    if (group[s] >= 0) continue;
    const g = groups.length, list = [s]; group[s] = g;
    for (let q = 0; q < list.length; q++) {
      const t = T[list[q]];
      for (let k = 0; k < 3; k++) {
        const o = edges.get(t[(k + 1) % 3] + ',' + t[k]);
        if (o === undefined || group[o] >= 0) continue;
        if (dot(N[o], N[s]) > 1 - angle && Math.abs(D[o] - D[s]) < dist) { group[o] = g; list.push(o); }
      }
    }
    groups.push(list);
  }
  const faces = [];
  for (const list of groups) {
    const n = N[list[0]], inG = new Set(list), out = new Map(); let ok = true;
    for (const i of list) {
      const t = T[i];
      for (let k = 0; k < 3; k++) {
        const a = t[k], b = t[(k + 1) % 3], o = edges.get(b + ',' + a);
        if (o !== undefined && inG.has(o)) continue;   // inside the face
        if (out.has(a)) { ok = false; break; }         // two boundary edges leave one vertex: a pinch
        out.set(a, b);
      }
      if (!ok) break;
    }
    const loops = [];
    if (ok) {
      const seen = new Set();
      for (const s of out.keys()) {
        if (seen.has(s)) continue;
        const loop = []; let v = s;
        while (!seen.has(v)) { seen.add(v); loop.push(v); v = out.get(v); if (v === undefined) { ok = false; break; } }
        if (!ok || v !== s || loop.length < 3) { ok = false; break; }
        loops.push(loop);
      }
    }
    if (ok && loops.length) {
      // outer loop = the one with the largest area (projected on the face's normal); the others are holes
      const area = loop => { let s = [0, 0, 0]; for (let i = 0; i < loop.length; i++) s = s.map((x, k) => x + cross(P[loop[i]], P[loop[(i + 1) % loop.length]])[k]); return Math.abs(dot(s, n)) / 2; };
      loops.sort((a, b) => area(b) - area(a));
      faces.push({ normal: n, loops });
    } else for (const i of list) faces.push({ normal: N[i], loops: [T[i]] });
  }
  return faces;
}

// connected parts by shared vertices of their faces (one CLOSED_SHELL each)
function shells(faces) {
  const parent = new Map(), find = x => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
  for (const f of faces) for (const l of f.loops) for (const v of l) if (!parent.has(v)) parent.set(v, v);
  for (const f of faces) { const r = find(f.loops[0][0]); for (const l of f.loops) for (const v of l) parent.set(find(v), r); }
  const by = new Map(); for (const f of faces) { const r = find(f.loops[0][0]); (by.get(r) || by.set(r, []).get(r)).push(f); }
  return [...by.values()];
}

const num = v => { const s = (Math.abs(v) < 1e-12 ? 0 : v).toPrecision(12); return /[.eE]/.test(s) ? s.replace(/(\.\d*?)0+(e|$)/, '$1$2').replace(/\.(e|$)/, '.$1') : s + '.'; };
const str = s => "'" + String(s).replace(/'/g, "''").replace(/[^\x20-\x7e]/g, '_') + "'";

export function meshToStep(verts, { name = 'part', author = 'Shapes' } = {}) {
  const { P, T } = weld(verts);
  if (!T.length) throw new Error('the model has no triangles');
  const faces = planarFaces(P, T);
  const lines = []; let n = 0;
  const e = s => { lines.push(`#${++n}=${s};`); return '#' + n; };
  // product structure, units and context (AP214 automotive_design)
  const appCtx = e(`APPLICATION_CONTEXT('automotive design')`);
  e(`APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,${appCtx})`);
  const prodCtx = e(`PRODUCT_CONTEXT('',${appCtx},'mechanical')`);
  const prod = e(`PRODUCT(${str(name)},${str(name)},'',(${prodCtx}))`);
  e(`PRODUCT_RELATED_PRODUCT_CATEGORY('part',$,(${prod}))`);
  const form = e(`PRODUCT_DEFINITION_FORMATION('','',${prod})`);
  const defCtx = e(`PRODUCT_DEFINITION_CONTEXT('part definition',${appCtx},'design')`);
  const def = e(`PRODUCT_DEFINITION('design','',${form},${defCtx})`);
  const shapeDef = e(`PRODUCT_DEFINITION_SHAPE('','',${def})`);
  const lenU = e(`(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.))`);
  const angU = e(`(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.))`);
  const solU = e(`(NAMED_UNIT(*)SI_UNIT($,.STERADIAN.)SOLID_ANGLE_UNIT())`);
  const unc = e(`UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-04),${lenU},'distance_accuracy_value','confusion accuracy')`);
  const geoCtx = e(`(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((${unc}))GLOBAL_UNIT_ASSIGNED_CONTEXT((${lenU},${angU},${solU}))REPRESENTATION_CONTEXT('',''))`);
  const origin = e(`CARTESIAN_POINT('',(0.,0.,0.))`), zDir = e(`DIRECTION('',(0.,0.,1.))`), xDir = e(`DIRECTION('',(1.,0.,0.))`);
  const axis0 = e(`AXIS2_PLACEMENT_3D('',${origin},${zDir},${xDir})`);
  // geometry: points and vertices once, an edge curve per undirected edge
  const pt = new Map(), vx = new Map(), edgeOf = new Map();
  const vertex = i => { if (!vx.has(i)) { const p = e(`CARTESIAN_POINT('',(${P[i].map(num).join(',')}))`); pt.set(i, p); vx.set(i, e(`VERTEX_POINT('',${p})`)); } return vx.get(i); };
  const edge = (a, b) => {
    const k = a < b ? a + ',' + b : b + ',' + a;
    let ed = edgeOf.get(k);
    if (!ed) {
      const [s, t] = a < b ? [a, b] : [b, a], va = vertex(s), vb = vertex(t), d = sub(P[t], P[s]), len = Math.hypot(...d);
      const dir = e(`DIRECTION('',(${norm(d).map(num).join(',')}))`), vec = e(`VECTOR('',${dir},${num(len)})`);
      const line = e(`LINE('',${pt.get(s)},${vec})`);
      ed = { from: s, id: e(`EDGE_CURVE('',${va},${vb},${line},.T.)`) }; edgeOf.set(k, ed);
    }
    return e(`ORIENTED_EDGE('',*,*,${ed.id},${ed.from === a ? '.T.' : '.F.'})`);
  };
  const solids = [];
  for (const sh of shells(faces)) {
    const fids = [];
    for (const f of sh) {
      const bounds = f.loops.map((loop, li) => {
        const oes = loop.map((a, i) => edge(a, loop[(i + 1) % loop.length]));
        const el = e(`EDGE_LOOP('',(${oes.join(',')}))`);
        return e(`${li ? 'FACE_BOUND' : 'FACE_OUTER_BOUND'}('',${el},.T.)`);
      });
      // plane through the first point, normal outwards, reference direction along the first edge
      const l0 = f.loops[0], p0 = P[l0[0]], nrm = f.normal;
      let ref = sub(P[l0[1]], p0); ref = norm(sub(ref, nrm.map(v => v * dot(ref, nrm))));
      const loc = e(`CARTESIAN_POINT('',(${p0.map(num).join(',')}))`);
      const ax = e(`AXIS2_PLACEMENT_3D('',${loc},${e(`DIRECTION('',(${nrm.map(num).join(',')}))`)},${e(`DIRECTION('',(${ref.map(num).join(',')}))`)})`);
      fids.push(e(`ADVANCED_FACE('',(${bounds.join(',')}),${e(`PLANE('',${ax})`)},.T.)`));
    }
    solids.push(e(`MANIFOLD_SOLID_BREP(${str(name + (solids.length ? '-' + (solids.length + 1) : ''))},${e(`CLOSED_SHELL('',(${fids.join(',')}))`)})`));
  }
  const rep = e(`ADVANCED_BREP_SHAPE_REPRESENTATION(${str(name)},(${[axis0, ...solids].join(',')}),${geoCtx})`);
  e(`SHAPE_DEFINITION_REPRESENTATION(${shapeDef},${rep})`);
  const now = new Date().toISOString().slice(0, 19);
  const text = `ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('${'Shapes STEP export'}'),'2;1');\nFILE_NAME(${str(name + '.step')},'${now}',(${str(author)}),(''),'Shapes','Shapes','');\nFILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));\nENDSEC;\nDATA;\n${lines.join('\n')}\nENDSEC;\nEND-ISO-10303-21;\n`;
  return { text, faces: faces.length, triangles: T.length, solids: solids.length };
}

// the project's model as <name>.step next to it (or at out)
export function exportStep(dir, model, out) {
  const verts = readStlVerts(readFileSync(join(dir, basename(model))));
  const name = basename(model).replace(/\.stl$/i, '');
  const r = meshToStep(verts, { name });
  const file = out || join(dir, name + '.step');
  writeFileSync(file, r.text);
  return { file, bytes: Buffer.byteLength(r.text), faces: r.faces, triangles: r.triangles, solids: r.solids };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [slug, model, out] = process.argv.slice(2);
  if (!slug || !model) { console.error('usage: node lib/step-export.js <slug> <model.stl> [out.step]'); process.exit(1); }
  try {
    const r = exportStep(join(ROOT, 'projects', slug), model, out && resolve(out));
    console.log(`wrote ${r.file}: ${r.solids} solid(s), ${r.faces} faces from ${r.triangles} triangles, ${(r.bytes / 1024).toFixed(0)} kB`);
  } catch (e) { console.error(e.message); process.exit(1); }
}
