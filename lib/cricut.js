// Cricut designs for a project (roadmap Phase 1l): label sheets and face cut-outs (decals, gaskets, paint masks,
// stencils) written as projects/<slug>/cricut/<name>.json (the design, lib/cricut-core.js format) + <name>.svg (what
// Design Space imports). Strokes are outlined with manifold's CrossSection for cutting.
//   node lib/cricut.js list <slug>
//   node lib/cricut.js labels <slug> "<label>" ["<label>" ...] [--size 6] [--material vinyl|sticker|cardstock|stencil|...] [--name labels] [--machine maker3] [--font "Arial Bold"] [--weed]
//   node lib/cricut.js face <slug> <model.stl> <piece name> [--material foam] [--inset 0.5] [--name ...]
//   node lib/cricut.js machines | materials
// Machine default: library/cricut.json { machine } (the user's machine), else maker3.
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CrossSection } from './shape.js';
import { loadFont, fontText } from './fonts.js';
import { MACHINES, MATERIALS, DEFAULT_MACHINE, COUNTERS, strokeText, layoutLabels, roundedRect, faceOutline, svgOf, howTo, unknownChars } from './cricut-core.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SETTINGS = join(ROOT, 'library', 'cricut.json');
export function cricutSettings() { try { return { machine: DEFAULT_MACHINE, ...JSON.parse(readFileSync(SETTINGS, 'utf8')) }; } catch { return { machine: DEFAULT_MACHINE }; } }
export function saveCricutSettings(s) {
  const out = { ...cricutSettings() };
  if (s.machine && MACHINES[s.machine]) out.machine = s.machine;
  if (s.defaultMaterial && MATERIALS[s.defaultMaterial]) out.defaultMaterial = s.defaultMaterial;
  mkdirSync(dirname(SETTINGS), { recursive: true }); writeFileSync(SETTINGS, JSON.stringify(out, null, 2) + '\n'); return out;
}
const slugName = s => String(s || 'design').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'design';

// strokes (mm polylines) → a filled CrossSection of width w (round ends and joins)
export function outlineStrokes(lines, w) {
  const r = w / 2, parts = [];
  for (const l of lines) {
    if (l.length === 1 || (l.length === 2 && Math.hypot(l[1][0] - l[0][0], l[1][1] - l[0][1]) < r)) { parts.push(CrossSection.circle(Math.max(r, w * 0.6), 16).translate(l[0])); continue; }
    for (let i = 1; i < l.length; i++) parts.push(CrossSection.hull([CrossSection.circle(r, 12).translate(l[i - 1]), CrossSection.circle(r, 12).translate(l[i])]));
  }
  return parts.length ? CrossSection.union(parts) : new CrossSection([]);
}
const loopsOf = cs => cs.toPolygons().map(p => p.map(q => Array.isArray(q) ? [q[0], q[1]] : [q.x, q.y])).filter(p => p.length >= 3);

// a sheet of labels: style from the material (vinyl: cut letters + weeding box, sticker: print + kiss-cut outline,
// pen: drawn text + cut outline, stencil: letters cut out of a card with bridges, cut: outlined letters only)
// font: a TrueType font (lib/fonts.js id or name), else the Shapes line font. weed: extra cuts through the waste of vinyl.
export function labelDesign(labels, { size = 6, material, machine, name = 'labels', weight, round = 2, font, weed } = {}) {
  const set = cricutSettings(); machine = MACHINES[machine] ? machine : set.machine; material = MATERIALS[material] ? material : (set.defaultMaterial || 'vinyl');
  const mat = MATERIALS[material], style = mat.style;
  const F = font && font !== 'shapes' ? loadFont(font) : null, all = labels.map(l => l.text.replace(/\s+/g, ' ')).join(' ');
  const bad = F ? [...new Set(fontText(F, all, 10).unknown)] : unknownChars(all);
  const lay = layoutLabels(labels, { size, machine, ptc: !!mat.ptc, pad: style === 'stencil' ? size * 0.8 : 2.5, measure: F && ((t, sz) => fontText(F, t, sz)) });
  const cut = [], print = [], draw = [], weeds = []; let thin = false;
  for (const it of lay.items) {
    const strokes = [], glyphs = [], letters = [];
    if (F) for (const ln of it.lines) for (const g of fontText(F, ln.text, ln.size).glyphs) letters.push(new CrossSection(g.loops.map(l => l.map(([x, y]) => [x + it.x + ln.dx, y + it.y + ln.dy])), 'NonZero'));
    else for (const ln of it.lines) { const s = strokeText(ln.text, ln.size, { x: it.x + ln.dx, y: it.y + ln.dy }); strokes.push(...s.lines); glyphs.push(...s.glyphs); }
    const w = weight || Math.max(0.5, it.lines[0]?.size * 0.14 || 0.8);
    const box = roundedRect(it.x, it.y, it.w, it.h, round);
    if (style === 'pen') { draw.push(...(F ? letters.flatMap(loopsOf).map(l => [...l, l[0]]) : strokes)); cut.push([box]); continue; }
    let cs = F ? (letters.length ? CrossSection.union(letters) : new CrossSection([])) : outlineStrokes(strokes, w);
    if (F && style !== 'sticker' && cs.area() > 0 && cs.offset(-0.3, 'Round', 2, 12).area() < cs.area() * 0.1) thin = true;
    if (style === 'stencil') {   // bridges: a vertical strip through each closed counter keeps the middles
      const bridges = F ? letters.flatMap(g => bridgesOf(g, Math.max(0.8, size * 0.1))) : glyphs.filter(g => COUNTERS.has(g.ch)).map(g => CrossSection.square([w * 0.7, g.size * 1.6]).translate([g.x - w * 0.35, g.y - g.size * 0.3]));
      if (bridges.length) cs = cs.subtract(CrossSection.union(bridges));
      cut.push(loopsOf(cs), [box]);
      continue;
    }
    if (style === 'sticker') { print.push(loopsOf(cs)); cut.push([box]); continue; }
    cut.push(loopsOf(cs));
    if (style === 'vinyl') { cut.push([box]); if (weed) weeds.push(...weedLines(cs, it)); }   // weeding box around each label
  }
  const layers = [];
  if (print.length) layers.push({ op: 'print', color: '#111111', groups: print });
  if (draw.length) layers.push({ op: 'draw', color: '#1f4fd6', paths: draw });
  layers.push({ op: 'cut', color: '#000000', groups: cut });
  if (weeds.length) layers.push({ op: 'cut', open: true, paths: weeds });
  const d = { name, kind: 'labels', machine, material, mirror: !!mat.mirror, w: lay.w, h: lay.h, layers, source: { labels, size, ...(F ? { font: F.id, fontName: F.name } : {}), ...(weed ? { weed: true } : {}) }, made: new Date().toISOString() };
  d.notes = [...(lay.overflow.length ? [`Did not fit on the ${mat.ptc ? 'Print Then Cut area' : 'mat'}: ${lay.overflow.join(', ')}`] : []), ...(bad.length ? [`${F ? F.name : 'The Shapes font'} has no ${bad.join(' ')}: left out`] : []), ...(thin ? [`${F.name} at ${size} mm has strokes thinner than about 0.6 mm: they lift and tear when weeding. Take a bolder font or bigger letters`] : [])];
  return d;
}

// stencils in a real font: a strip through the middle of every closed counter, top to bottom of the letter
function bridgesOf(cs, w) {
  const b = cs.bounds(), area = l => l.reduce((a, p, i) => { const q = l[(i + 1) % l.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0);
  return loopsOf(cs).filter(l => area(l) < 0).map(l => { const xs = l.map(p => p[0]), x = (Math.min(...xs) + Math.max(...xs)) / 2; return CrossSection.square([w, b.max[1] - b.min[1] + 1]).translate([x - w / 2, b.min[1] - 0.5]); });
}
// Weeding cuts inside a label's box: one line between rows of text and one down each wider gap between letters (word gaps
// always, else about every 12 mm), kept 0.5 mm clear of the letters, so the waste lifts off in strips.
export function weedLines(cs, box) {
  const keep = loopsOf(cs.offset(0.5, 'Round', 2, 12)), b = loopsOf(cs).map(l => [Math.min(...l.map(p => p[0])), Math.max(...l.map(p => p[0])), Math.min(...l.map(p => p[1])), Math.max(...l.map(p => p[1]))]);
  // the parts of a straight line outside the letters
  const clip = (a, z) => {
    const dx = z[0] - a[0], dy = z[1] - a[1], len = Math.hypot(dx, dy), ts = [0, 1];
    for (const l of keep) l.forEach((p, i) => { const q = l[(i + 1) % l.length], ex = q[0] - p[0], ey = q[1] - p[1], det = dx * ey - dy * ex; if (Math.abs(det) < 1e-9) return;
      const t = ((p[0] - a[0]) * ey - (p[1] - a[1]) * ex) / det, u = ((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / det; if (u >= 0 && u < 1 && t > 0 && t < 1) ts.push(t); });
    ts.sort((x, y) => x - y); const out = [], at = t => [a[0] + dx * t, a[1] + dy * t];
    const inside = ([x, y]) => { let odd = false; for (const l of keep) l.forEach((p, i) => { const q = l[(i + 1) % l.length]; if ((p[1] > y) !== (q[1] > y) && x < (q[0] - p[0]) * (y - p[1]) / (q[1] - p[1]) + p[0]) odd = !odd; }); return odd; };
    for (let i = 1; i < ts.length; i++) if ((ts[i] - ts[i - 1]) * len > 0.8 && !inside(at((ts[i] + ts[i - 1]) / 2))) out.push([at(ts[i - 1]), at(ts[i])]);
    return out;
  };
  const rows = [...box.lines].map(l => box.y + l.dy).sort((a, z) => z - a), cuts = [], sz = box.lines[0]?.size || 6;
  const edges = [box.y + box.h, ...rows.slice(0, -1).map((y, i) => { const low = Math.min(y, ...b.filter(g => g[3] <= y + sz * 1.2 && g[2] > rows[i + 1] + sz * 0.9 && g[2] < y).map(g => g[2])); return (low + rows[i + 1] + sz) / 2; }), box.y];
  for (const y of edges.slice(1, -1)) cuts.push(...clip([box.x, y], [box.x + box.w, y]));
  rows.forEach((y, i) => {
    const top = edges[i], bot = edges[i + 1], row = b.filter(g => (g[2] + g[3]) / 2 < top && (g[2] + g[3]) / 2 > bot).sort((p, q) => p[0] - q[0]); let end = -Infinity, last = box.x;
    for (const g of row) {
      if (end > -Infinity && g[0] - end > 0.05) { const gap = g[0] - end, x = (g[0] + end) / 2; if (gap > sz * 0.4 || x - last > 12) { cuts.push(...clip([x, bot], [x, top])); last = x; } }
      end = Math.max(end, g[1]);
    }
  });
  return cuts;
}

// the outline of a named piece (or triangle list) of a model, inset so the decal sits inside the edges
export function faceDesign(pos, tris, { material = 'vinyl', machine, name = 'face', inset = 0.5, model, piece } = {}) {
  return outlineDesign(faceOutline(pos, tris), { material, machine, name, inset, model, piece });
}
// the same from an outline kept in a saved design's source ({ loops, w, h, ... }): change its material or inset without the model
export function outlineDesign(fo, { material = 'vinyl', machine, name = 'face', inset = 0.5, model, piece } = {}) {
  const set = cricutSettings(); machine = MACHINES[machine] ? machine : set.machine; material = MATERIALS[material] ? material : 'vinyl';
  if (!fo.loops.length) throw new Error('that face has no outline (is it a closed surface?)');
  let cs = new CrossSection(fo.loops, 'EvenOdd');
  if (inset) cs = cs.offset(-Math.abs(inset), 'Round', 2, 24);
  const m = 3, loops = loopsOf(cs).map(l => l.map(([x, y]) => [x + m, y + m]));
  if (!loops.length) throw new Error(`the face is too small for a ${inset} mm inset`);
  const d = { name, kind: 'face', machine, material, mirror: !!MATERIALS[material].mirror, w: fo.w + 2 * m, h: fo.h + 2 * m, layers: [{ op: 'cut', color: '#000000', groups: [loops] }], source: { model, piece, inset, normal: fo.normal, uAxis: fo.uAxis, area: +fo.area.toFixed(1), w: fo.w, h: fo.h, loops: fo.loops.map(l => l.map(p => p.map(c => +c.toFixed(3)))) }, made: new Date().toISOString() };
  const mc = MACHINES[machine].cut; d.notes = d.w > mc[0] || d.h > mc[1] ? [`${d.w.toFixed(0)} x ${d.h.toFixed(0)} mm is bigger than the ${MACHINES[machine].name}'s mat`] : [];
  return d;
}

// Print Then Cut: a picture with a white border to cut along. mask = { w, h, bits: base64, one bit per pixel, rows from the
// top, set = picture } made by the page (viewer/cricut-ui.js), width = the mask's width in mm. The page then draws the PNG
// from `cut` and `picture` (where the mask lies in the design, mm, y up) and sends it to savePicture.
export function imageDesign(mask, { width = 50, border = 2, material = 'sticker', machine, name = 'sticker', mode = 'shape', tolerance = 30 } = {}) {
  const set = cricutSettings(); machine = MACHINES[machine] ? machine : set.machine; material = MATERIALS[material]?.ptc ? material : 'sticker';
  const { w, h } = mask, bits = Buffer.from(String(mask.bits || ''), 'base64');
  if (!(w > 0 && h > 0 && w <= 600 && h <= 600) || bits.length * 8 < w * h) throw new Error('bad picture mask');
  const k = width / w, on = i => bits[i >> 3] >> (i & 7) & 1, rects = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (on(y * w + x)) { const a = x; while (x < w && on(y * w + x)) x++; rects.push(CrossSection.square([(x - a) * k, k * 1.02]).translate([a * k, (h - 1 - y) * k])); }
  if (!rects.length) throw new Error('nothing is left of the picture: lower the background tolerance');
  // grown by the border; small notches and holes are closed, so the blade runs a smooth line and nothing inside is cut out
  const soft = 1.2, outer = loopsOf(CrossSection.union(rects).offset(border + soft, 'Round', 2, 32).offset(-soft, 'Round', 2, 32).simplify(Math.min(0.08, k / 2)))
    .filter(l => l.reduce((a, p, i) => { const q = l[(i + 1) % l.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0) > 8);   // outlines over 4 mm2: no specks
  if (!outer.length) throw new Error('the picture is too small to cut round');
  const xs = outer.flat().map(p => p[0]), ys = outer.flat().map(p => p[1]), x0 = Math.min(...xs), y0 = Math.min(...ys), W = Math.max(...xs) - x0, H = Math.max(...ys) - y0;
  const cut = outer.map(l => l.map(([x, y]) => [+(x - x0).toFixed(3), +(y - y0).toFixed(3)]));
  const area = MACHINES[machine].ptc, notes = [];
  if (!area) notes.push(`The ${MACHINES[machine].name} has no Print Then Cut`);
  else if (!(W <= area[0] && H <= area[1]) && !(H <= area[0] && W <= area[1])) notes.push(`${W.toFixed(0)} x ${H.toFixed(0)} mm is bigger than the Print Then Cut area (${area.join(' x ')} mm)`);
  if (outer.length > 1) notes.push(`It is cut as ${outer.length} separate stickers: a wider border joins them`);
  return { name, kind: 'image', machine, material, mirror: false, w: W, h: H, picture: { x: -x0, y: -y0, w: width, h: h * k }, layers: [{ op: 'cut', color: '#000000', groups: cut.map(l => [l]) }], source: { width, border, mode, tolerance }, notes, made: new Date().toISOString() };
}
// the finished PNG of an image design (with its size in mm written into it), or the picture it was made from
export function savePicture(dir, file, png, { original = false } = {}) {
  if (!FILE.test(file)) throw new Error('bad design name');
  const jf = join(dir, 'cricut', file + '.json'), d = JSON.parse(readFileSync(jf, 'utf8'));
  if (d.kind !== 'image' || png.length < 33 || png.readUInt32BE(0) !== 0x89504e47) throw new Error('expected the PNG of a picture design');
  if (original) { writeFileSync(join(dir, 'cricut', file + '-original.png'), png); return { ok: true }; }
  // pHYs (pixels per metre) right after IHDR: 8 + 25 bytes
  const ppm = Math.round(png.readUInt32BE(16) / (d.w / 1000)), c = Buffer.alloc(21); c.writeUInt32BE(9, 0); c.write('pHYs', 4, 'latin1'); c.writeUInt32BE(ppm, 8); c.writeUInt32BE(ppm, 12); c[16] = 1;
  let crc = ~0; for (const b of c.subarray(4, 17)) { crc ^= b; for (let i = 0; i < 8; i++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1; } c.writeUInt32BE(~crc >>> 0, 17);
  writeFileSync(join(dir, 'cricut', file + '.png'), Buffer.concat([png.subarray(0, 33), c, png.subarray(33)]));
  d.image = `cricut/${file}.png`; writeFileSync(jf, JSON.stringify(d, null, 1) + '\n');
  return { ok: true, image: d.image };
}

const FILE = /^[a-z0-9-]{1,64}$/;
export function saveDesign(dir, d) {
  const out = join(dir, 'cricut'); mkdirSync(out, { recursive: true });
  let base = d.replace && FILE.test(d.replace) ? d.replace : slugName(d.name), n = 2;   // replace: the file an edited design came from
  const taken = b => existsSync(join(out, b + '.json'));
  if (taken(base) && !d.replace) { while (taken(`${base}-${n}`)) n++; base = `${base}-${n}`; }
  delete d.replace; d.file = base;
  d.howTo = howTo(d);
  writeFileSync(join(out, base + '.json'), JSON.stringify(d, null, 1) + '\n');
  writeFileSync(join(out, base + '.svg'), svgOf(d));
  return { file: base, svg: `cricut/${base}.svg`, w: +d.w.toFixed(1), h: +d.h.toFixed(1), notes: d.notes || [], howTo: d.howTo };
}
export function listDesigns(dir) {
  const out = join(dir, 'cricut'); if (!existsSync(out)) return [];
  return readdirSync(out).filter(f => f.endsWith('.json') && !f.startsWith('_')).map(f => {
    try { const d = JSON.parse(readFileSync(join(out, f), 'utf8')); return { file: f.slice(0, -5), name: d.name, kind: d.kind, machine: d.machine, material: d.material, w: +(+d.w).toFixed(1), h: +(+d.h).toFixed(1), mirror: !!d.mirror, notes: d.notes || [], howTo: d.howTo || howTo(d), mtime: statSync(join(out, f)).mtimeMs, svg: existsSync(join(out, f.slice(0, -5) + '.svg')) ? `cricut/${f.slice(0, -5)}.svg` : null, image: d.image && existsSync(join(dir, d.image)) ? d.image : null, source: d.source?.loops ? { ...d.source, loops: undefined, outline: true } : d.source }; } catch { return null; }
  }).filter(Boolean).sort((a, b) => b.mtime - a.mtime);
}
export function deleteDesign(dir, file) {
  if (!/^[a-z0-9-]{1,64}$/.test(file)) throw new Error('bad design name');
  for (const ext of ['.json', '.svg', '.png', '-original.png']) { const p = join(dir, 'cricut', file + ext); if (existsSync(p)) unlinkSync(p); }
}
// any SVG Claude or the user wrote in cricut/ without a design file still shows in the list
export function looseSvgs(dir) {
  const out = join(dir, 'cricut'); if (!existsSync(out)) return [];
  const have = new Set(readdirSync(out).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)));
  return readdirSync(out).filter(f => f.endsWith('.svg') && !have.has(f.slice(0, -4)) && !f.startsWith('_')).map(f => ({ file: f.slice(0, -4), name: f.slice(0, -4), kind: 'svg', svg: `cricut/${f}`, mtime: statSync(join(out, f)).mtimeMs, notes: [], howTo: ['Upload the SVG in Design Space (Upload > Upload Image), then Add to Canvas.'] }));
}

// read a binary or ASCII STL's triangle corners
export function stlPositions(file) {
  const b = readFileSync(file);
  if (b.length >= 84 && 84 + b.readUInt32LE(80) * 50 === b.length) {
    const n = b.readUInt32LE(80), pos = new Float32Array(n * 9);
    for (let i = 0; i < n; i++) for (let k = 0; k < 9; k++) pos[i * 9 + k] = b.readFloatLE(84 + i * 50 + 12 + k * 4);
    return pos;
  }
  const v = [...b.toString('utf8').matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)].flatMap(m => [+m[1], +m[2], +m[3]]);
  return new Float32Array(v);
}
// triangles of a named piece: the Pieces patch whose centre / box match the saved feature
export async function pieceTriangles(dir, model, pieceName) {
  const pj = JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8'));
  const f = (pj.features?.[model] || []).find(x => x.name.toLowerCase() === pieceName.toLowerCase());
  if (!f) throw new Error(`no piece named "${pieceName}" on ${model} (name one in the Pieces tool first)`);
  const pos = stlPositions(join(dir, model));
  const { segment } = await import('./measure-core.js');
  const seg = segment(pos), c = f.center, half = (f.size || [1, 1, 1]).map(s => s / 2 + 0.6);
  const inBox = t => { for (let k = 0; k < 3; k++) for (let a = 0; a < 3; a++) if (Math.abs(pos[t * 9 + k * 3 + a] - c[a]) > half[a]) return false; return true; };
  const counts = new Map();
  const triSeg = seg.patch;
  for (let t = 0; t < pos.length / 9; t++) if (inBox(t)) counts.set(triSeg[t], (counts.get(triSeg[t]) || 0) + 1);
  // the patches wholly inside the piece's box
  const patches = [...counts.keys()];
  const tris = []; for (let t = 0; t < pos.length / 9; t++) if (patches.includes(triSeg[t]) && inBox(t)) tris.push(t);
  if (!tris.length) throw new Error('could not find that piece on the model any more');
  // keep the faces that point the piece's way (a flat show face) when it has a normal
  const n = f.normal; if (!n) return { pos, tris };
  const keep = tris.filter(t => { const p = i => [pos[t * 9 + i * 3], pos[t * 9 + i * 3 + 1], pos[t * 9 + i * 3 + 2]], a = p(0), b = p(1), cc = p(2); const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [cc[0] - a[0], cc[1] - a[1], cc[2] - a[2]]; const cr = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]], l = Math.hypot(...cr) || 1; return (cr[0] * n[0] + cr[1] * n[1] + cr[2] * n[2]) / l > 0.85; });
  return { pos, tris: keep.length ? keep : tris };
}

// ---- CLI ----
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, slug, ...rest] = process.argv.slice(2);
  const opt = k => { const i = rest.indexOf('--' + k); if (i < 0) return undefined; const v = rest[i + 1]; rest.splice(i, 2); return v; };
  const dir = slug ? join(ROOT, 'projects', slug) : null;
  try {
    if (cmd === 'machines') { const s = cricutSettings(); for (const [id, m] of Object.entries(MACHINES)) console.log(`${id === s.machine ? '*' : ' '} ${id.padEnd(9)} ${m.name}: mat ${m.mat.join(' x ')} mm, cut ${m.cut.join(' x ')}, Print Then Cut ${m.ptc ? m.ptc.join(' x ') : 'no'}`); }
    else if (cmd === 'materials') for (const [id, m] of Object.entries(MATERIALS)) console.log(`${id.padEnd(16)} ${m.name} (${m.style}${m.mirror ? ', mirrored' : ''}): ${m.note}`);
    else if (cmd === 'list') { for (const d of [...listDesigns(dir), ...looseSvgs(dir)]) console.log(`${d.file}: ${d.kind}${d.material ? ' on ' + d.material : ''}${d.w ? `, ${d.w} x ${d.h} mm` : ''} → projects/${slug}/${d.svg}${d.notes.length ? '\n   ' + d.notes.join('\n   ') : ''}`); }
    else if (cmd === 'labels') {
      const size = +(opt('size') || 6), material = opt('material'), name = opt('name') || 'labels', machine = opt('machine'), font = opt('font'), wi = rest.indexOf('--weed'), weed = wi >= 0; if (weed) rest.splice(wi, 1);
      const labels = rest.filter(Boolean).map(t => ({ text: t.replace(/\\n/g, '\n') }));
      if (!labels.length) throw new Error('give the labels: node lib/cricut.js labels <slug> "M3 SCREWS" "M4 NUTS"');
      const r = saveDesign(dir, labelDesign(labels, { size, material, name, machine, font, weed }));
      console.log(`wrote projects/${slug}/${r.svg} (${r.w} x ${r.h} mm)`); for (const n of r.notes) console.log('note: ' + n); r.howTo.forEach((h, i) => console.log(`${i + 1}. ${h}`));
    }
    else if (cmd === 'face') {
      const [model, ...pn] = rest; const material = opt('material'), inset = opt('inset'), name = opt('name');
      const piece = pn.filter(Boolean).join(' ');
      const { pos, tris } = await pieceTriangles(dir, model, piece);
      const r = saveDesign(dir, faceDesign(pos, tris, { material, inset: inset === undefined ? 0.5 : +inset, name: name || `${model.replace(/\.stl$/i, '')}-${piece}`, model, piece }));
      console.log(`wrote projects/${slug}/${r.svg} (${r.w} x ${r.h} mm)`); for (const n of r.notes) console.log('note: ' + n);
    }
    else console.log('node lib/cricut.js list <slug> | labels <slug> "<text>"... [--size 6] [--material vinyl] [--font "Arial Bold"] [--weed] [--name n] | face <slug> <model.stl> <piece> [--material foam] [--inset 0.5] | machines | materials');
  } catch (e) { console.error('error: ' + e.message); process.exitCode = 1; }
}
