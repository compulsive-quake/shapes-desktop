// Print plates: lay a project's models out on Bambu plates (projects/<slug>/plates.json) and write a Bambu Studio
// project file (.3mf) with every plate in it, ready to open in Bambu Studio.
//
//   node lib/plates.js show    <slug>                     plates, parts and problems (overlaps, over the edge, too tall)
//   node lib/plates.js arrange <slug> [model.stl[*n] ...] [--spacing 6] [--all]
//                                                         auto arrange onto as few plates as needed and save plates.json;
//                                                         with no models it re-packs what the layout already holds
//                                                         (or every model of the project if there is no layout yet),
//                                                         --all takes every model; "name.stl*3" means three copies
//   node lib/plates.js export  <slug> [out.3mf]           write projects/<slug>/<slug>.3mf from plates.json
//   node lib/plates.js settings <slug>                    print settings per plate and part (presets, filaments) and problems
//   node lib/plates.js set <slug> project|<plate n>|<plate n>/<model.stl> [preset=strong] [filament=petg-slow] [key=value ...] [--clear]
//                                                         change the settings at one level (see lib/print-core.js)
//
// The layout format and the geometry live in plates-geom.js (shared with the viewer's Plates mode).
import { readFileSync, writeFileSync, existsSync, statSync, readdirSync } from 'node:fs';
import { join, basename, dirname, resolve } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { BED, SPACING, footprint, arrange, checkLayout, plateOrigin, inlayHosts, syncInlays } from './plates-geom.js';
import { normalizeSettings, resolveSettings, filamentsUsed, checkSettings, PRESETS, PROCESS_KEYS, RANGE_KEYS, PLATES, plateOf } from './print-core.js';
import { normalisePaint, paintAttrs, paintFaces, matchPaint, faceOf, PAINT } from './paint-core.js';
import { segment } from './measure-core.js';
import { filamentLibrary, defaultFilament, projectSettings } from './print-settings.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const projectsDir = join(root, 'projects');

// ---- STL (binary or ASCII) -> flat triangle vertex array ----
export function readStl(file) {
  const buf = readFileSync(file);
  const n = buf.length >= 84 ? buf.readUInt32LE(80) : 0;
  if (buf.length >= 84 && 84 + n * 50 === buf.length) {
    const pos = new Float32Array(n * 9);
    for (let t = 0; t < n; t++) { const o = 84 + t * 50 + 12; for (let i = 0; i < 9; i++) pos[t * 9 + i] = buf.readFloatLE(o + i * 4); }
    return pos;
  }
  const nums = [...buf.toString('latin1').matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)].flatMap(m => [+m[1], +m[2], +m[3]]);
  if (!nums.length) throw new Error(`${basename(file)} is not an STL`);
  return Float32Array.from(nums);
}

// Footprint (+ size) of every model in the project, cached by mtime. { "<model>.stl": { hull, size, center, zmin, mtime } }
const infoCache = new Map();
export function modelInfo(file) {
  const mtime = statSync(file).mtimeMs, hit = infoCache.get(file);
  if (hit && hit.mtime === mtime) return hit;
  const info = { ...footprint(readStl(file)), mtime };
  infoCache.set(file, info);
  return info;
}
export const projectModels = dir => readdirSync(dir).filter(f => f.toLowerCase().endsWith('.stl') && !f.startsWith('_'));
export function modelInfos(dir, names = projectModels(dir)) {
  const out = {};
  for (const n of names) { const f = join(dir, n); if (existsSync(f)) try { out[n] = modelInfo(f); } catch (e) { console.error(`plates: ${n}: ${e.message}`); } }
  return out;
}

// ---- plates.json ----
export function loadLayout(dir) {
  try { return normalise(JSON.parse(readFileSync(join(dir, 'plates.json'), 'utf8'))); } catch { return null; }
}
export function normalise(l) {
  if (!l || !Array.isArray(l.plates)) throw new Error('layout must be { plates: [{ name, items: [{ model, x, y, rot }] }] }');
  const withS = (o, s) => { const n = normalizeSettings(s); if (n) o.settings = n; return o; };
  return withS({
    spacing: Number.isFinite(+l.spacing) && +l.spacing >= 0 ? +l.spacing : SPACING,
    plates: l.plates.map(p => withS({
      name: String(p?.name || '').slice(0, 80),
      // commands at heights (the calibration plate's temperature tower): Bambu's custom G-code per layer
      ...(Array.isArray(p?.layerGcode) && p.layerGcode.length ? { layerGcode: p.layerGcode.filter(g => Number.isFinite(+g?.z) && /^([MG]\d+( [A-Z]-?[\d.]+)*)(\n[MG]\d+( [A-Z]-?[\d.]+)*)*$/.test(String(g.gcode || ''))).slice(0, 40).map(g => ({ z: +(+g.z).toFixed(2), gcode: String(g.gcode) })) } : {}),
      // pauses at a height (drop in a magnet, nut or insert, then resume): Bambu's "Pause" custom G-code, M400 U1
      ...(Array.isArray(p?.pauses) && p.pauses.length ? { pauses: p.pauses.filter(q => +q?.z > 0).slice(0, 20).map(q => ({ z: +(+q.z).toFixed(2), ...(q.note ? { note: String(q.note).slice(0, 120) } : {}) })).sort((a, b) => a.z - b.z) } : {}),
      items: (Array.isArray(p?.items) ? p.items : []).filter(it => it && typeof it.model === 'string' && Number.isFinite(+it.x) && Number.isFinite(+it.y))
        .map(it => withS({ model: basename(it.model), x: +(+it.x).toFixed(2), y: +(+it.y).toFixed(2), rot: +((((+it.rot || 0) % 360) + 360) % 360).toFixed(1),
          ...(typeof it.with === 'string' && /\.stl$/i.test(it.with) && basename(it.with) !== basename(it.model) ? { with: basename(it.with) } : {}) }, it.settings)),
    }, p?.settings)),
    // modifier volumes (Bambu Studio's modifiers): per model, boxes in the STL's own frame with their own settings
    // height ranges (Bambu Studio's height range modifier): per model, from / to above the bed with other settings there
    ...(l.ranges && typeof l.ranges === 'object' ? (() => { const r = normaliseRanges(l.ranges); return Object.keys(r).length ? { ranges: r } : {}; })() : {}),
    // painted faces (lib/paint-core.js): supports, seam and color on single faces of a model
    ...(l.paint && typeof l.paint === 'object' ? (() => { const q = normalisePaint(l.paint); return Object.keys(q).length ? { paint: q } : {}; })() : {}),
    // parts on no plate that already have a color, settings or a part they are an inlay of
    ...(l.unplaced && typeof l.unplaced === 'object' ? (() => { const u = normaliseUnplaced(l.unplaced, l.plates); return Object.keys(u).length ? { unplaced: u } : {}; })() : {}),
    ...(l.modifiers && typeof l.modifiers === 'object' ? (() => { const m = normaliseModifiers(l.modifiers); return Object.keys(m).length ? { modifiers: m } : {}; })() : {}),
  }, l.settings);
}
// { "model.stl": { settings?, with? } }: what an unplaced part takes along when it goes onto a plate; a placed one is dropped here
export function normaliseUnplaced(u, plates = []) {
  const out = {}, on = new Set(plates.flatMap(p => (p?.items || []).map(it => it?.model)));
  for (const [m, x] of Object.entries(u || {})) {
    const model = basename(m); if (!/\.stl$/i.test(model) || on.has(model) || !x || typeof x !== 'object') continue;
    const settings = normalizeSettings(x.settings), host = typeof x.with === 'string' && /\.stl$/i.test(x.with) && basename(x.with) !== model ? basename(x.with) : null;
    if (settings || host) out[model] = { ...(settings ? { settings } : {}), ...(host ? { with: host } : {}) };
  }
  return out;
}
// { "model.stl": [{ from, to, process: { key: value } }] }: mm above the bed, bottom first. Layer height may differ here
// (unlike in a modifier). Ranges may not overlap: one that starts inside another starts where that ends.
export function normaliseRanges(r) {
  const out = {};
  for (const [model, list] of Object.entries(r || {})) {
    if (!/\.stl$/i.test(model) || !Array.isArray(list)) continue;
    const ok = []; let top = 0;
    for (const x of list.filter(x => Number.isFinite(+x?.from) && Number.isFinite(+x?.to)).map(x => ({ ...x, from: Math.max(0, +x.from), to: +x.to })).sort((a, b) => a.from - b.from).slice(0, 20)) {
      const process = {}; for (const [k, v] of Object.entries(x.process || {})) if (RANGE_KEYS.includes(k) && v != null && v !== '') process[k] = String(v);
      const from = +Math.max(x.from, top).toFixed(2), to = +x.to.toFixed(2); if (to - from < 0.2 || !Object.keys(process).length) continue;
      ok.push({ from, to, process }); top = to;
    }
    if (ok.length) out[basename(model)] = ok;
  }
  return out;
}
// { "model.stl": [{ name, center: [x, y, z], size: [x, y, z], preset?, process?: { key: value } }] }; no layer height
export function normaliseModifiers(m) {
  const out = {};
  for (const [model, list] of Object.entries(m || {})) {
    if (!/\.stl$/i.test(model) || !Array.isArray(list)) continue;
    const ok = list.filter(x => Array.isArray(x?.center) && Array.isArray(x?.size) && x.center.length === 3 && x.size.length === 3 && x.size.every(v => +v > 0) && x.center.every(v => Number.isFinite(+v))).slice(0, 20).map((x, i) => {
      const proc = {}; for (const [k, v] of Object.entries(x.process || {})) if (PROCESS_KEYS[k] && k !== 'layer_height' && v != null && v !== '') proc[k] = String(v);
      return { name: String(x.name || `Modifier ${i + 1}`).slice(0, 60), center: x.center.map(v => +(+v).toFixed(2)), size: x.size.map(v => +(+v).toFixed(2)), ...(x.shape === 'cylinder' ? { shape: 'cylinder' } : {}), ...(PRESETS[x.preset] ? { preset: x.preset } : {}), ...(Object.keys(proc).length ? { process: proc } : {}) };
    });
    if (ok.length) out[basename(model)] = ok;
  }
  return out;
}
// what a modifier sets: its preset's values (without layer height) under its own keys
export function modifierProcess(x) {
  const p = { ...(PRESETS[x.preset]?.process || {}), ...(x.process || {}) }; delete p.layer_height; return p;
}
// a box mesh (12 triangles, outward) centred on c with size s, as a 3MF <object> (it goes into its model's mesh file:
// Bambu Studio only keeps the volumes of an object that sit in the same file)
// a modifier's mesh: a box, or a cylinder standing along z (size x / y = its diameters, 32 sides), centred on c
function boxObject(c, s, id, shape = 'box') {
  const [hx, hy, hz] = s.map(v => v / 2), V = [];
  let T;
  if (shape === 'cylinder') {
    const n = 32;
    for (const z of [-hz, hz]) for (let i = 0; i < n; i++) { const a = 2 * Math.PI * i / n; V.push([c[0] + hx * Math.cos(a), c[1] + hy * Math.sin(a), c[2] + z]); }
    V.push([c[0], c[1], c[2] - hz], [c[0], c[1], c[2] + hz]);
    T = [];
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; T.push([i, j, n + j], [i, n + j, n + i], [2 * n, j, i], [2 * n + 1, n + i, n + j]); }
  } else {
    for (const z of [-hz, hz]) for (const [x, y] of [[-hx, -hy], [hx, -hy], [hx, hy], [-hx, hy]]) V.push([c[0] + x, c[1] + y, c[2] + z]);
    T = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  }
  return `  <object id="${id}" p:UUID="${hex8(id)}-81cb-4c03-9d28-80fed5dfa1dc" type="model">\n   <mesh>\n    <vertices>\n` +
    V.map(v => `     <vertex x="${f6(v[0])}" y="${f6(v[1])}" z="${f6(v[2])}"/>\n`).join('') + '    </vertices>\n    <triangles>\n' + T.map(t => `     <triangle v1="${t[0]}" v2="${t[1]}" v3="${t[2]}"/>\n`).join('') + '    </triangles>\n   </mesh>\n  </object>\n';
}
export function saveLayout(dir, layout) {
  const l = normalise(layout);
  if (l.plates.some(p => p.items.some(it => it.with))) syncInlays(l, modelInfos(dir, [...new Set(l.plates.flatMap(p => p.items.flatMap(it => it.with ? [it.model, it.with] : [])))]));
  // one plate per line pair keeps the file readable and small in a diff
  const txt = '{\n  "spacing": ' + l.spacing + ',\n' + (l.settings ? '  "settings": ' + JSON.stringify(l.settings) + ',\n' : '') + '  "plates": [\n' + l.plates.map(p => '    { "name": ' + JSON.stringify(p.name) + (p.settings ? ', "settings": ' + JSON.stringify(p.settings) : '') + (p.layerGcode ? ', "layerGcode": ' + JSON.stringify(p.layerGcode) : '') + (p.pauses ? ', "pauses": ' + JSON.stringify(p.pauses) : '') + ', "items": [\n' +
    p.items.map(it => '      ' + JSON.stringify(it)).join(',\n') + (p.items.length ? '\n' : '') + '    ] }').join(',\n') + '\n  ]' +
    (l.modifiers ? ',\n  "modifiers": {\n' + Object.entries(l.modifiers).map(([m, list]) => '    ' + JSON.stringify(m) + ': [\n' + list.map(x => '      ' + JSON.stringify(x)).join(',\n') + '\n    ]').join(',\n') + '\n  }' : '') +
    (l.ranges ? ',\n  "ranges": {\n' + Object.entries(l.ranges).map(([m, list]) => '    ' + JSON.stringify(m) + ': ' + JSON.stringify(list)).join(',\n') + '\n  }' : '') +
    (l.paint ? ',\n  "paint": {\n' + Object.entries(l.paint).map(([m, list]) => '    ' + JSON.stringify(m) + ': [\n' + list.map(x => '      ' + JSON.stringify(x)).join(',\n') + '\n    ]').join(',\n') + '\n  }' : '') +
    (l.unplaced ? ',\n  "unplaced": {\n' + Object.entries(l.unplaced).map(([m, x]) => '    ' + JSON.stringify(m) + ': ' + JSON.stringify(x)).join(',\n') + '\n  }' : '') + '\n}\n';
  writeFileSync(join(dir, 'plates.json'), txt);
  return l;
}

// Arrange the given models ("name.stl" or "name.stl*3" for copies; default: what the layout holds, else every model) and save.
export function arrangeProject(dir, { models, spacing, all } = {}) {
  const old = loadLayout(dir);
  let list;
  if (all || (!models?.length && !old?.plates.some(p => p.items.length))) list = projectModels(dir);
  else if (models?.length) list = models.flatMap(m => { const [, name, n] = /^(.*?)(?:\*(\d+))?$/.exec(m); return Array(Math.max(1, Math.min(50, +n || 1))).fill(name.toLowerCase().endsWith('.stl') ? name : name + '.stl'); });
  else list = old.plates.flatMap(p => p.items.map(it => it.model));
  // inlays are not packed: each goes back into its part afterwards
  const inlays = new Map(); old?.plates.forEach(p => p.items.forEach(it => { if (it.with && list.includes(it.with)) inlays.set(it.model, it); }));
  for (const [model, x] of Object.entries(old?.unplaced || {})) if (x.with && list.includes(model) && list.includes(x.with)) inlays.set(model, x);
  list = list.filter(m => !inlays.has(m));
  const infos = modelInfos(dir, [...new Set(list)]);
  const missing = list.filter(m => !infos[m]);
  if (missing.length) throw new Error(`not in the project: ${[...new Set(missing)].join(', ')}`);
  spacing = Number.isFinite(+spacing) ? +spacing : old?.spacing ?? SPACING;
  // print settings survive a re-arrange: a part keeps its own and those of the plate it was on
  const partS = new Map(); old?.plates.forEach(p => p.items.forEach(it => { if (it.settings && !partS.has(it.model)) partS.set(it.model, it.settings); }));
  for (const [m, x] of Object.entries(old?.unplaced || {})) if (x.settings && !partS.has(m)) partS.set(m, x.settings);   // the color it was given while on no plate
  const were = new Map(); old?.plates.forEach((p, src) => p.items.forEach(it => { if (!it.with) were.set(it.model, [...(were.get(it.model) || []), { src, settings: it.settings }]); }));
  const lib = filamentLibrary(), family = f => /^[A-Z]+/i.exec(lib[f || defaultFilament(lib)]?.type || '')?.[0].toUpperCase() || '';
  // Only parts of one material (PLA, PETG, TPU...) from plates with the same plate settings share a plate: a part must not
  // end up printing in another filament, or next to a material it cannot be printed with, because it was moved.
  const groups = new Map(), fresh = [];
  const join1 = (key, mat, e) => { if (!groups.has(key)) groups.set(key, { mat, settings: old?.plates[e.src]?.settings, srcs: [], entries: [] }); const g = groups.get(key); g.entries.push(e); if (e.src >= 0 && !g.srcs.includes(e.src)) g.srcs.push(e.src); };
  for (const model of list) {
    const was = were.get(model)?.shift(), e = { model, hull: infos[model].hull, src: was ? was.src : -1, settings: was ? was.settings : partS.get(model) };
    const mat = family(resolveSettings(old, e.src, e).filament);
    if (was) join1(JSON.stringify([old.plates[e.src].settings || null, mat]), mat, e); else fresh.push([mat, e]);
  }
  for (const [mat, e] of fresh) join1([...groups].find(([, g]) => g.mat === mat)?.[0] ?? JSON.stringify([null, mat]), mat, e);   // was on no plate: with its material
  const named = new Set();
  const plates = [...groups.values()].sort((a, b) => (a.srcs.length ? Math.min(...a.srcs) : Infinity) - (b.srcs.length ? Math.min(...b.srcs) : Infinity)).flatMap(g => {
    const names = g.srcs.sort((a, b) => a - b).filter(s => !named.has(s)); names.forEach(s => named.add(s));
    return arrange(g.entries, { spacing, names: names.map(s => old.plates[s].name) }).map(p => g.settings ? { ...p, settings: structuredClone(g.settings) } : p);
  });
  for (const p of plates) for (const [model, it] of inlays) for (const h of p.items.filter(h => h.model === it.with)) p.items.push({ model, x: h.x, y: h.y, rot: h.rot, with: it.with, ...(it.settings ? { settings: it.settings } : {}) });
  return saveLayout(dir, { spacing, settings: old?.settings, modifiers: old?.modifiers, ranges: old?.ranges, paint: old?.paint, unplaced: old?.unplaced, plates });
}

// ---- Bambu Studio 3MF ----
// Same structure Bambu Studio itself writes (checked against its own X2D multi-plate projects): each distinct model is
// a mesh in 3D/Objects/object_<n>.model, every placed part is a build object referencing it, Metadata/model_settings.config
// says which plate each part is on, and parts on plate N sit at plate N's place in Bambu's plate grid (plateOrigin).
// Metadata/project_settings.config (printer, filament, process) is copied from lib/bambu/project_settings.config if
// that file exists; without it Bambu Studio keeps the printer and filament presets currently selected.
const f6 = v => { const s = (+v).toFixed(6); return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s; };
const xmlEsc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const hex8 = n => n.toString(16).padStart(8, '0');
const hex4 = n => n.toString(16).padStart(4, '0');

// Welds the STL's triangle soup into an indexed mesh centred on its bounding box centre (Bambu stores meshes that way).
function meshXml(pos, center, id, attrs) {
  const index = new Map(), verts = [], tris = [];
  const u = new Uint32Array(pos.buffer, pos.byteOffset, pos.length);
  for (let i = 0; i < pos.length; i += 3) {
    const k = u[i] + ',' + u[i + 1] + ',' + u[i + 2];
    let v = index.get(k);
    if (v === undefined) { v = verts.length / 3; index.set(k, v); verts.push(pos[i] - center[0], pos[i + 1] - center[1], pos[i + 2] - center[2]); }
    tris.push(v);
  }
  const out = [`<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:BambuStudio="http://schemas.bambulab.com/package/2021" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06" requiredextensions="p">\n <metadata name="BambuStudio:3mfVersion">1</metadata>\n <resources>\n  <object id="${id}" p:UUID="${hex4(id)}0000-81cb-4c03-9d28-80fed5dfa1dc" type="model">\n   <mesh>\n    <vertices>\n`];
  for (let i = 0; i < verts.length; i += 3) out.push(`     <vertex x="${f6(verts[i])}" y="${f6(verts[i + 1])}" z="${f6(verts[i + 2])}"/>\n`);
  out.push('    </vertices>\n    <triangles>\n');
  let faces = 0;
  for (let i = 0; i < tris.length; i += 3) {
    const [a, b, c] = [tris[i], tris[i + 1], tris[i + 2]];
    if (a === b || b === c || a === c) continue;   // collapsed triangle
    out.push(`     <triangle v1="${a}" v2="${b}" v3="${c}"${attrs?.get(i / 3) || ''}/>\n`); faces++;
  }
  out.push('    </triangles>\n   </mesh>\n  </object>\n </resources>\n <build/>\n</model>\n');
  return { xml: out.join(''), faces };
}

export function build3mf(dir, layout, { title, meta = {} } = {}) {
  // parts whose STL has since been deleted are left out (checkLayout reports them as 'missing'); empty plates are dropped
  const infos = modelInfos(dir, [...new Set(layout.plates.flatMap(p => p.items.map(it => it.model)))]);
  const plates = layout.plates.map(p => ({ ...p, items: p.items.filter(it => infos[it.model]) })).filter(p => p.items.length);
  if (!plates.length) throw new Error('the layout has no parts on any plate');
  // inlays (item "with") become a second volume of their part's object, so Bambu Studio slices the two as one; two separate
  // objects inside each other stop it with "G-code conflicts". Their meshes go into the part's file, like modifiers.
  const hosts = new Map(plates.flatMap(p => [...inlayHosts(p)])), inlaid = new Map();
  for (const [it, h] of hosts) (inlaid.get(h.model) || inlaid.set(h.model, new Map()).get(h.model)).set(it.model, null);
  const names = [...new Set(plates.flatMap(p => p.items.filter(it => !hosts.has(it)).map(it => it.model)))];
  const files = [];
  // one mesh file per distinct model: object ids 1..M
  const meshes = new Map();
  // modifier boxes: mesh objects in their model's file, ids after the models', centred like their model's mesh
  let next = names.length + 1;
  const mods = new Map();
  // the project's filaments (slot 1 = the project's own), written with their tuned settings into project_settings.config
  let lib = filamentLibrary(); const fils = filamentsUsed(layout, defaultFilament(lib)).filter(f => lib[f]);
  names.forEach((n, k) => {
    const id = k + 1, path = `/3D/Objects/object_${id}.model`;
    const pos = readStl(join(dir, n)), paint = layout.paint?.[n]?.length ? paintAttrs(segment(pos), layout.paint[n], f => fils.indexOf(f) + 1) : null;
    let { xml, faces } = meshXml(pos, infos[n].center, id, paint?.attrs);
    const extra = [];
    for (const x of layout.modifiers?.[n] || []) {
      const mid = next++; extra.push(boxObject(x.center.map((v, q) => v - infos[n].center[q]), x.size, mid, x.shape));
      (mods.get(n) || mods.set(n, []).get(n)).push({ id: mid, path, name: x.name, process: modifierProcess(x) });
    }
    for (const m of inlaid.get(n)?.keys() || []) {
      const mid = next++, p2 = readStl(join(dir, m)), pa = layout.paint?.[m]?.length ? paintAttrs(segment(p2), layout.paint[m], f => fils.indexOf(f) + 1) : null;
      const r = meshXml(p2, infos[n].center, mid, pa?.attrs);
      extra.push(r.xml.slice(r.xml.indexOf('  <object '), r.xml.indexOf(' </resources>')));
      inlaid.get(n).set(m, { id: mid, path, faces: r.faces });
    }
    if (extra.length) xml = xml.replace(' </resources>', extra.join('') + ' </resources>');
    files.push({ name: `3D/Objects/object_${id}.model`, data: xml });
    meshes.set(n, { id, faces, path });
  });
  // models with "takes load" pieces print Strong unless a preset is chosen (project.json features, load: true)
  let loads = new Set(); try { const f = JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8')).features || {}; loads = new Set(Object.keys(f).filter(m => (f[m] || []).some(x => x.load))); } catch {}
  // one build object per placed part: ids after the meshes
  const objs = [];
  plates.forEach((p, pi) => {
    const [ox, oy] = plateOrigin(pi, plates.length);
    for (const it of p.items) {
      if (hosts.has(it)) continue;
      const a = (it.rot || 0) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), h = infos[it.model].size[2];
      // 3MF transforms are row-vector matrices: "m00 m01 m02 m10 m11 m12 m20 m21 m22 tx ty tz"
      const transform = [c, s, 0, -s, c, 0, 0, 0, 1, ox + it.x, oy + it.y, h / 2].map(f6).join(' ');
      const rs = resolveSettings(layout, pi, it, { loads });
      const process = { ...rs.process };
      // "supports here" on a part whose supports are off: only the painted faces get them
      if (process.enable_support === '0' && (layout.paint?.[it.model] || []).some(x => x.kind === 'support-on')) { process.enable_support = '1'; process.support_type = /^normal/.test(process.support_type || '') ? 'normal(manual)' : 'tree(manual)'; }
      if (rs.supportInterface && process.enable_support !== '0' && fils.includes(rs.supportInterface)) process.support_interface_filament = String(fils.indexOf(rs.supportInterface) + 1);
      objs.push({ id: next++, plate: pi, model: it.model, mesh: meshes.get(it.model), transform, slot: fils.indexOf(rs.filament || fils[0]) + 1, process,
        inlays: p.items.filter(x => hosts.get(x) === it).map(x => { const q = resolveSettings(layout, pi, x, { loads }), proc = { ...q.process }; delete proc.layer_height; return { ...inlaid.get(it.model).get(x.model), model: x.model, slot: fils.indexOf(q.filament || fils[0]) + 1, process: proc }; }) });
    }
  });
  const date = new Date().toISOString().slice(0, 10);
  const model = [`<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:BambuStudio="http://schemas.bambulab.com/package/2021" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06" requiredextensions="p">
 <metadata name="Application">BambuStudio-02.08.02.61</metadata>
 <metadata name="BambuStudio:3mfVersion">1</metadata>
 <metadata name="CreationDate">${date}</metadata>
 <metadata name="ModificationDate">${date}</metadata>
 <metadata name="Title">${xmlEsc(title || basename(dir))}</metadata>
${Object.entries(meta).filter(([, v]) => v != null && v !== '').map(([k, v]) => ` <metadata name="${xmlEsc(k)}">${xmlEsc(String(v))}</metadata>\n`).join('')} <resources>
`];
  for (const o of objs) model.push(`  <object id="${o.id}" p:UUID="${hex8(o.id)}-61cb-4c03-9d28-80fed5dfa1dc" type="model">\n   <components>\n    <component p:path="${o.mesh.path}" objectid="${o.mesh.id}" p:UUID="${hex4(o.id)}0000-b206-40ff-9872-83e8017abed1" transform="1 0 0 0 1 0 0 0 1 0 0 0"/>\n` +
    [...(mods.get(o.model) || []), ...o.inlays].map((x, k) => `    <component p:path="${x.path}" objectid="${x.id}" p:UUID="${hex4(o.id)}${hex4(k + 1)}-b206-40ff-9872-83e8017abed1" transform="1 0 0 0 1 0 0 0 1 0 0 0"/>\n`).join('') + `   </components>\n  </object>\n`);
  model.push(' </resources>\n <build p:UUID="2c7c17d8-22b5-4d84-8835-1976022ea369">\n');
  for (const o of objs) model.push(`  <item objectid="${o.id}" p:UUID="${hex8(o.id)}-b1ec-4553-aec9-835e5b724bb4" transform="${o.transform}" printable="1"/>\n`);
  model.push(' </build>\n</model>\n');
  files.push({ name: '3D/3dmodel.model', data: model.join('') });
  files.push({ name: '3D/_rels/3dmodel.model.rels', data: `<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n` +
    [...meshes.values()].map((m, i) => ` <Relationship Target="${m.path}" Id="rel-${i + 1}" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>\n`).join('') + '</Relationships>\n' });
  const cfg = ['<?xml version="1.0" encoding="UTF-8"?>\n<config>\n'];
  for (const o of objs) {
    const n = xmlEsc(o.model);
    // per-object process settings: Bambu Studio's "object settings" (its own per-plate settings are only bed type and sequence)
    const proc = Object.entries(o.process).map(([k, v]) => `    <metadata key="${k}" value="${xmlEsc(k === 'layer_height' ? f6(v) : v)}"/>\n`).join('');
    const inl = o.inlays.map(x => `    <part id="${x.id}" subtype="normal_part">\n      <metadata key="name" value="${xmlEsc(x.model)}"/>\n      <metadata key="matrix" value="1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1"/>\n      <metadata key="extruder" value="${x.slot}"/>\n` +
      Object.entries(x.process).map(([k, v]) => `      <metadata key="${k}" value="${xmlEsc(v)}"/>\n`).join('') + `      <mesh_stat face_count="${x.faces}" edges_fixed="0" degenerate_facets="0" facets_removed="0" facets_reversed="0" backwards_edges="0"/>\n    </part>\n`).join('');
    cfg.push(`  <object id="${o.id}">\n    <metadata key="name" value="${n}"/>\n    <metadata key="extruder" value="${o.slot}"/>\n${proc}    <metadata face_count="${o.mesh.faces}"/>\n` +
      `    <part id="${o.mesh.id}" subtype="normal_part">\n      <metadata key="name" value="${n}"/>\n      <metadata key="matrix" value="1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1"/>\n` +
      `      <metadata key="source_file" value="${n}"/>\n      <metadata key="source_object_id" value="0"/>\n      <metadata key="source_volume_id" value="0"/>\n` +
      `      <mesh_stat face_count="${o.mesh.faces}" edges_fixed="0" degenerate_facets="0" facets_removed="0" facets_reversed="0" backwards_edges="0"/>\n    </part>\n` +
      (mods.get(o.model) || []).map(x => `    <part id="${x.id}" subtype="modifier_part">\n      <metadata key="name" value="${xmlEsc(x.name)}"/>\n      <metadata key="matrix" value="1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1"/>\n` +
        Object.entries(x.process).map(([k, v]) => `      <metadata key="${k}" value="${xmlEsc(v)}"/>\n`).join('') + `      <mesh_stat face_count="12" edges_fixed="0" degenerate_facets="0" facets_removed="0" facets_reversed="0" backwards_edges="0"/>\n    </part>\n`).join('') + inl + '  </object>\n');
  }
  plates.forEach((p, pi) => {
    cfg.push(`  <plate>\n    <metadata key="plater_id" value="${pi + 1}"/>\n    <metadata key="plater_name" value="${xmlEsc(p.name)}"/>\n    <metadata key="locked" value="false"/>\n` +
      `    <metadata key="filament_map_mode" value="Auto For Flush"/>\n    <metadata key="filament_maps" value="${fils.map(() => 1).join(' ')}"/>\n    <metadata key="filament_volume_maps" value="${fils.map(() => 0).join(' ')}"/>\n`);
    for (const o of objs.filter(o => o.plate === pi)) cfg.push(`    <model_instance>\n      <metadata key="object_id" value="${o.id}"/>\n      <metadata key="instance_id" value="0"/>\n      <metadata key="identify_id" value="${o.id}"/>\n    </model_instance>\n`);
    cfg.push('  </plate>\n');
  });
  cfg.push('  <assemble>\n' + objs.map(o => `   <assemble_item object_id="${o.id}" instance_id="0" transform="${o.transform}" offset="0 0 0" />\n`).join('') + '  </assemble>\n</config>\n');
  files.push({ name: 'Metadata/model_settings.config', data: cfg.join('') });
  // height ranges: Bambu's layer_config_ranges.xml, objects by their place in the model (1 = the first); a range always
  // carries a layer height and an extruder (0 = the part's own)
  const ranged = objs.map((o, i) => ({ o, i, l: layout.ranges?.[o.model] })).filter(x => x.l?.length);
  if (ranged.length) files.push({ name: 'Metadata/layer_config_ranges.xml', data: '<?xml version="1.0" encoding="utf-8"?>\n<objects>\n' + ranged.map(({ o, i, l }) => ` <object id="${i + 1}">\n` + l.map(r => `  <range min_z="${r.from}" max_z="${r.to}">\n` +
    Object.entries({ extruder: '0', layer_height: o.process.layer_height || '0.2', ...r.process }).map(([k, v]) => `   <option opt_key="${k}">${xmlEsc(v)}</option>\n`).join('') + '  </range>\n').join('') + ' </object>\n').join('') + '</objects>\n' });
  // a calibration project lifts or sets filament values for its own export (settings.filamentOverrides)
  const fo = layout.settings?.filamentOverrides;
  if (fo) lib = Object.fromEntries(Object.entries(lib).map(([id, f]) => [id, fils.includes(id) ? { ...f, overrides: { ...(f.overrides || {}), ...fo } } : f]));
  // layer commands (type 4 = custom G-code) and pauses (type 1 = Bambu's Pause, M400 U1), merged per plate by height
  const layerOps = p => [...(p.layerGcode || []).map(g => ({ z: g.z, type: 4, gcode: g.gcode, extra: g.gcode })), ...(p.pauses || []).map(q => ({ z: q.z, type: 1, gcode: 'M400 U1', extra: q.note || '' }))].sort((a, b) => a.z - b.z);
  if (plates.some(p => layerOps(p).length)) files.push({ name: 'Metadata/custom_gcode_per_layer.xml', data: '<?xml version="1.0" encoding="utf-8"?>\n<custom_gcodes_per_layer>\n' +
    plates.map((p, pi) => layerOps(p).length ? `<plate>\n<plate_info id="${pi + 1}"/>\n${layerOps(p).map(g => `<layer top_z="${g.z}" type="${g.type}" extruder="1" color="" extra="${xmlEsc(g.extra).replace(/\n/g, '&#10;')}" gcode="${xmlEsc(g.gcode).replace(/\n/g, '&#10;')}"/>\n`).join('')}<mode value="SingleExtruder"/>\n</plate>\n` : '').join('') + '</custom_gcodes_per_layer>\n' });
  const ps = projectSettings(fils, lib); ps.curr_bed_type = PLATES[plateOf(layout)].bambu;   // the project's build plate (Phase 1c)
  files.push({ name: 'Metadata/project_settings.config', data: JSON.stringify(ps, null, 4) + '\n' });
  files.push({ name: 'Metadata/slice_info.config', data: '<?xml version="1.0" encoding="UTF-8"?>\n<config>\n  <header>\n    <header_item key="X-BBL-Client-Type" value="slicer"/>\n    <header_item key="X-BBL-Client-Version" value="02.08.02.61"/>\n  </header>\n</config>\n' });
  files.push({ name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">\n <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>\n <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>\n <Default Extension="png" ContentType="image/png"/>\n <Default Extension="gcode" ContentType="text/x.gcode"/>\n</Types>\n' });
  files.push({ name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n <Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>\n</Relationships>\n' });
  return { zip: zip(files.reverse()), plates: plates.length, parts: objs.length, filaments: fils.map(f => lib[f].name) };
}

export function exportProject(dir, out, { title: forceTitle, meta } = {}) {
  const layout = loadLayout(dir);
  if (!layout) throw new Error('no plates.json yet: arrange the plates first');
  const readme = existsSync(join(dir, 'README.md')) ? readFileSync(join(dir, 'README.md'), 'utf8') : '';
  const title = /^#\s+(.+)$/m.exec(readme)?.[1].trim() || basename(dir);
  const r = build3mf(dir, layout, { title: forceTitle || title, meta });
  out = out || join(dir, basename(dir) + '.3mf');
  writeFileSync(out, r.zip);
  const issues = [...checkLayout(layout, modelInfos(dir, [...new Set(layout.plates.flatMap(p => p.items.map(i => i.model)))])), ...checkSettings(layout, filamentLibrary()).filter(x => x.kind !== 'untuned')];
  return { file: out, bytes: r.zip.length, plates: r.plates, parts: r.parts, filaments: r.filaments, issues };
}

// ---- minimal ZIP writer (deflate, no zip64) ----
const CRC = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc32 = b => { let c = -1; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
export function zip(files) {
  const locals = [], central = []; let offset = 0;
  const d = new Date(), dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  for (const f of files) {
    const name = Buffer.from(f.name), raw = Buffer.isBuffer(f.data) ? f.data : Buffer.from(f.data), comp = deflateRawSync(raw, { level: 6 }), crc = crc32(raw);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(8, 8);
    lh.writeUInt16LE(dosTime, 10); lh.writeUInt16LE(dosDate, 12); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(name.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(8, 10);
    ch.writeUInt16LE(dosTime, 12); ch.writeUInt16LE(dosDate, 14); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(offset, 42);
    locals.push(lh, name, comp); central.push(ch, name);
    offset += 30 + name.length + comp.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

// ---- CLI ----
function describe(dir, layout) {
  const infos = modelInfos(dir, [...new Set(layout.plates.flatMap(p => p.items.map(i => i.model)))]), issues = checkLayout(layout, infos);
  const lines = layout.plates.map((p, pi) => `plate ${pi + 1}${p.name ? ` "${p.name}"` : ''}: ` + (p.items.length ? p.items.map((it, ii) => {
    const s = infos[it.model]?.size, bad = issues.filter(x => x.plate === pi && x.item === ii).map(x => x.kind);
    return `\n  ${ii}: ${it.model} at (${it.x}, ${it.y})${it.rot ? ` turned ${it.rot}°` : ''}${it.with ? `, inlay of ${it.with}` : ''}${s ? `, ${s.map(v => v.toFixed(1)).join(' x ')} mm` : ''}${bad.length ? '  <-- ' + [...new Set(bad)].join(', ') : ''}`;
  }).join('') : 'empty'));
  const worst = [...new Set(issues.map(i => i.text))];
  return lines.join('\n') + '\n' + (worst.length ? 'problems:\n' + worst.map(t => '  - ' + t).join('\n') : 'no overlaps, everything on the bed');
}
function describeSettings(l) {
  const lib = filamentLibrary(), def = defaultFilament(lib), fils = filamentsUsed(l, def), fname = id => lib[id]?.name || id + ' (unknown)';
  const sTxt = s => !s ? '' : [s.preset && 'preset ' + s.preset, s.filament && 'filament ' + s.filament, ...Object.entries(s.process || {}).map(([k, v]) => `${k}=${v}`)].filter(Boolean).join(', ');
  const out = [`filaments: ${fils.map((f, i) => `${i + 1} ${fname(f)}`).join(' · ')}`, `project: ${sTxt(l.settings) || '(nothing chosen: preset standard, filament ' + def + ')'}`];
  l.plates.forEach((p, pi) => {
    out.push(`plate ${pi + 1}${p.name ? ` "${p.name}"` : ''}${p.settings ? ': ' + sTxt(p.settings) : ''}`);
    for (const it of p.items) {
      const r = resolveSettings(l, pi, it), proc = Object.entries(r.process).map(([k, v]) => `${k}=${v}`).join(' ');
      out.push(`  ${it.model}: ${PRESETS[r.preset].name}, ${fname(r.filament || fils[0])}${proc ? ' · ' + proc : ''}${it.settings ? '  (own: ' + sTxt(it.settings) + ')' : ''}`);
    }
  });
  const issues = checkSettings(l, lib);
  return out.join('\n') + '\n' + (issues.length ? 'problems:\n' + issues.map(i => '  - ' + i.text).join('\n') : 'settings fine');
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, slug, ...rest] = process.argv.slice(2);
  const dir = slug && join(projectsDir, slug);
  const flag = (name, def) => { const i = rest.indexOf('--' + name); if (i < 0) return def; const v = rest[i + 1]; rest.splice(i, 2); return v; };
  try {
    if (!cmd || !dir || !existsSync(dir)) throw new Error('usage: node lib/plates.js show|arrange|export|settings|set|colors|modifier|range|paint <project-slug> ...');
    if (cmd === 'show') { const l = loadLayout(dir); console.log(l ? describe(dir, l) : 'no plates.json yet'); }
    else if (cmd === 'arrange') {
      const spacing = flag('spacing'), all = rest.includes('--all');
      const l = arrangeProject(dir, { models: rest.filter(a => !a.startsWith('--')), spacing, all });
      console.log(`arranged ${l.plates.reduce((n, p) => n + p.items.length, 0)} parts on ${l.plates.length} plate(s), wrote ${join(dir, 'plates.json')}\n` + describe(dir, l));
    } else if (cmd === 'export') {
      const r = exportProject(dir, rest[0] && resolve(rest[0]));
      console.log(`wrote ${r.file}: ${r.parts} parts on ${r.plates} plate(s), filaments ${r.filaments.join(', ')}, ${(r.bytes / 1024).toFixed(0)} kB` + (r.issues.length ? '\nwarning:\n' + [...new Set(r.issues.map(i => '  - ' + i.text))].join('\n') : ''));
    } else if (cmd === 'colors') {   // what color every object prints in, per plate (lib/plate-colors.js)
      const l = loadLayout(dir); if (!l) throw new Error('no plates.json yet: arrange the plates first');
      const { plateColors, colorSwaps } = await import('./plate-colors.js'), { loadInventory } = await import('./inventory.js');
      const lib = filamentLibrary(), infos = modelInfos(dir, [...new Set(l.plates.flatMap(p => p.items.map(i => i.model)))]);
      l.plates.forEach((p, i) => {
        const o = { filaments: lib, defaultId: defaultFilament(lib), stock: loadInventory().filaments, sizes: Object.fromEntries(Object.entries(infos).map(([k, v]) => [k, v.size])) }, r = plateColors(l, i, o);
        console.log(`plate ${i + 1}${p.name ? ' ' + p.name : ''}: ${r.colors.length} color(s), about ${r.changes} filament change(s)`);
        for (const o of r.objects) console.log(`  ${o.item.model}: ${o.filament?.name || o.id} ${o.filament?.colour || ''}${o.from ? ` (set on the ${o.from})` : ' (default)'}`);
        for (const s of colorSwaps(l, i, o)) console.log(`  swap: ${[...new Set(s.items.map(it => it.model))].join(', ')} from ${lib[s.from].name} to ${lib[s.to].name} (${s.slot}): ${[s.load && 'no spool to load', s.saved && `about ${s.saved} fewer filament change(s)`].filter(Boolean).join(', ')}`);
        for (const w of r.warnings) console.log('  warning: ' + w.text);
      });
    } else if (cmd === 'modifier') {
      // node lib/plates.js modifier <slug> <model.stl> list | add <name> <cx,cy,cz> <sx,sy,sz> [preset=strong] [shape=cylinder] [key=value ...] | remove <name>
      const l = loadLayout(dir); if (!l) throw new Error('no plates.json yet: arrange the plates first');
      const [model, op, name, c, sz, ...kv] = rest; if (!model || !/\.stl$/i.test(model)) throw new Error('say the model: modifier <slug> <model.stl> list|add|remove');
      const mods = { ...(l.modifiers || {}) }, list = [...(mods[model] || [])];
      if (op === 'add') {
        const x = { name, center: String(c || '').split(',').map(Number), size: String(sz || '').split(',').map(Number), process: {} };
        for (const a of kv) { const [k, ...v] = a.split('='); if (k === 'preset') x.preset = v.join('='); else if (k === 'shape') x.shape = v.join('='); else if (PROCESS_KEYS[k] && k !== 'layer_height') x.process[k] = v.join('='); else throw new Error(`unknown setting ${k}`); }
        if (!name || x.center.length !== 3 || x.size.length !== 3 || [...x.center, ...x.size].some(v => !Number.isFinite(v))) throw new Error('add <name> <cx,cy,cz> <sx,sy,sz> (mm, the STL\'s own frame)');
        mods[model] = [...list.filter(q => q.name !== name), x];
      } else if (op === 'remove') mods[model] = list.filter(q => q.name !== name);
      else if (op && op !== 'list') throw new Error('list, add or remove');
      if (op === 'add' || op === 'remove') { const saved = saveLayout(dir, { ...l, modifiers: mods }); console.log(`${model}: ${(saved.modifiers?.[model] || []).length} modifier(s)`); }
      for (const x of (loadLayout(dir).modifiers?.[model] || [])) console.log(`  ${x.name}: ${x.shape === 'cylinder' ? 'cylinder' : 'box'}, centre ${x.center.join(', ')}, size ${x.size.join(' x ')} mm · ${JSON.stringify(modifierProcess(x))}`);
    } else if (cmd === 'paint') {   // paint <slug> <model.stl> list | <kind> <piece name> [filament] | none <piece name>
      const [model, word, piece, filament] = rest, kind = word === 'color' ? 'colour' : word, l = loadLayout(dir) || arrangeProject(dir, { all: true });
      if (!/\.stl$/i.test(model || '') || !existsSync(join(dir, model))) throw new Error('paint <slug> <model.stl> list | <kind> <piece name> [filament] | none <piece name>');
      const seg = segment(readStl(join(dir, model))); let saved = l;
      if (kind && kind !== 'list') {
        if (kind !== 'none' && !PAINT[kind]) throw new Error(`kind: ${Object.keys(PAINT).join(', ')} or none`);
        if (kind === 'colour' && !filamentLibrary()[filament]) throw new Error(`no filament ${filament || '(give its id)'} (node lib/print-settings.js filaments)`);
        const { pieceTriangles } = await import('./cricut.js'), { tris } = await pieceTriangles(dir, model, piece || '');
        const faces = [...new Set(tris.map(t => seg.patch[t]))].map(i => faceOf(seg.patches[i]));
        saved = saveLayout(dir, { ...l, paint: { ...(l.paint || {}), [model]: paintFaces(l.paint?.[model], faces, kind, kind === 'colour' ? filament : undefined) } });
      }
      for (const x of saved.paint?.[model] || []) console.log(`  ${PAINT[x.kind].label}${x.filament ? ' ' + x.filament : ''}: ${x.faces.length} face(s), ${x.faces.reduce((s, f) => s + f[3], 0).toFixed(0)} mm2`);
      if (!saved.paint?.[model]?.length) console.log('  nothing painted');
      const { lost } = matchPaint(seg, saved.paint?.[model]); if (lost) console.log(`  ${lost} painted face(s) are no longer on the model (it changed there): paint them again`);
    } else if (cmd === 'range') {   // range <slug> <model.stl> list | add <from> <to> key=value ... | remove <from>
      const [model, op, a, b, ...kv] = rest, l = loadLayout(dir); if (!l) throw new Error('no plates.json yet: arrange the plates first');
      if (!/\.stl$/i.test(model || '') || !existsSync(join(dir, model))) throw new Error('range <slug> <model.stl> list | add <from> <to> key=value ... | remove <from>');
      let list = l.ranges?.[model] || [];
      if (op === 'add') {
        const process = Object.fromEntries(kv.map(x => { const [k, ...v] = x.split('='); if (!RANGE_KEYS.includes(k)) throw new Error(`unknown setting ${k} (${RANGE_KEYS.join(', ')})`); return [k, v.join('=')]; }));
        const over = list.find(r => r.from !== +a && r.from < +b && r.to > +a); if (over) throw new Error(`overlaps ${over.from}-${over.to} mm`);
        if (!(+b - +a >= 0.2) || !kv.length) throw new Error('add <from> <to> key=value ... (mm above the bed)');
        list = [...list.filter(r => r.from !== +a), { from: +a, to: +b, process }];
      } else if (op === 'remove') list = list.filter(r => r.from !== +a); else if (op && op !== 'list') throw new Error('list, add or remove');
      const saved = op === 'add' || op === 'remove' ? saveLayout(dir, { ...l, ranges: { ...(l.ranges || {}), [model]: list } }) : l;
      for (const r of saved.ranges?.[model] || []) console.log(`  ${r.from}-${r.to} mm: ${Object.entries(r.process).map(([k, v]) => `${k}=${v}`).join(' ')}`);
      if (!(saved.ranges?.[model] || []).length) console.log('  no height ranges');
    } else if (cmd === 'settings') {
      const l = loadLayout(dir); if (!l) { console.log('no plates.json yet'); process.exit(0); }
      console.log(describeSettings(l));
    } else if (cmd === 'set') {
      const l = loadLayout(dir); if (!l) throw new Error('no plates.json yet: arrange the plates first');
      const [where, ...kv] = rest, m = /^(?:project|(\d+)(?:\/(.+))?)$/.exec(where || '');
      if (!m) throw new Error('say where: project, a plate number, or plate/model.stl');
      let target = l;
      if (m[1]) { target = l.plates[+m[1] - 1]; if (!target) throw new Error('no plate ' + m[1]); if (m[2]) { target = target.items.find(it => it.model === m[2]); if (!target) throw new Error(`${m[2]} is not on plate ${m[1]}`); } }
      const s = kv.includes('--clear') ? {} : { ...(target.settings || {}), process: { ...(target.settings?.process || {}) } };
      for (const a of kv.filter(x => x !== '--clear')) {
        const [k, ...v] = a.split('='), val = v.join('=');
        if (k === 'preset') { if (val && !PRESETS[val]) throw new Error(`no preset ${val} (${Object.keys(PRESETS).join(', ')})`); s.preset = val || undefined; }
        else if (k === 'filament') { if (val && !filamentLibrary()[val]) throw new Error(`no filament ${val} (node lib/print-settings.js filaments)`); s.filament = val || undefined; }
        else if (PROCESS_KEYS[k]) { if (val) s.process[k] = val; else delete s.process[k]; }
        else throw new Error(`unknown setting ${k} (preset, filament, or ${Object.keys(PROCESS_KEYS).join(', ')})`);
      }
      target.settings = s;
      console.log(describeSettings(saveLayout(dir, l)));
    } else throw new Error('unknown command ' + cmd);
  } catch (e) { console.error(e.message); process.exit(1); }
}
