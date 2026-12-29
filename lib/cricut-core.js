// Cricut cutting (roadmap Phase 1l). No imports: loaded by the page from /lib/ and by lib/cricut.js.
// A design (projects/<slug>/cricut/<name>.json) = { name, kind: labels | face | svg, machine, material, mirror,
//   w, h (mm), layers: [{ op: cut | draw | score | print, color, paths: [[[x, y], ...], ...], open }] , source }.
//   open: lines, not shapes (weeding cuts). kind image: `image` = the PNG to print and cut (lib/cricut.js imageDesign).
// svgOf(design) writes the SVG Cricut Design Space imports: mm units, one group per layer, cut / print as filled
// shapes (even-odd), draw / score as open strokes (Design Space cuts or draws along the path itself). Text uses the
// Shapes stroke font (FONT: capitals, digits and a little punctuation on a 4 x 6 grid): single strokes for pens,
// outlined by lib/cricut.js (manifold CrossSection) for cutting, stencils get bridges across closed counters.

// Machines: mat and cut area, Print Then Cut area (mm)
export const MACHINES = {
  maker3:    { name: 'Cricut Maker 3', mat: [305, 305], cut: [292, 292], ptc: [171, 235], matless: [330, 3650], tools: ['fine-point', 'deep-point', 'rotary', 'knife', 'scoring wheel', 'pen', 'debossing', 'perforation'] },
  maker:     { name: 'Cricut Maker', mat: [305, 305], cut: [292, 292], ptc: [171, 235], tools: ['fine-point', 'deep-point', 'rotary', 'knife', 'scoring wheel', 'pen'] },
  explore3:  { name: 'Cricut Explore 3', mat: [305, 305], cut: [292, 292], ptc: [171, 235], matless: [330, 3650], tools: ['fine-point', 'deep-point', 'scoring stylus', 'pen', 'foil'] },
  explore:   { name: 'Cricut Explore Air 2', mat: [305, 305], cut: [292, 292], ptc: [171, 235], tools: ['fine-point', 'deep-point', 'scoring stylus', 'pen'] },
  venture:   { name: 'Cricut Venture', mat: [610, 711], cut: [597, 700], ptc: [171, 235], tools: ['performance blade', 'pen', 'scoring stylus'] },
  joyxtra:   { name: 'Cricut Joy Xtra', mat: [216, 305], cut: [203, 292], ptc: [165, 229], tools: ['fine-point', 'pen'] },
  joy:       { name: 'Cricut Joy', mat: [114, 305], cut: [114, 292], ptc: null, tools: ['fine-point', 'pen'] },
};
export const DEFAULT_MACHINE = 'maker3';

// Materials: how a label is built on it, whether it is mirrored, and a short note for the user
export const MATERIALS = {
  'vinyl':          { name: 'Permanent vinyl (outdoor, on a print)', style: 'vinyl', note: 'Weed the letters out of the box, lift with transfer tape, press onto a clean, flat face; let it bond a day.' },
  'vinyl-removable':{ name: 'Removable vinyl', style: 'vinyl', note: 'Comes off clean: good for paint masks and temporary labels.' },
  'sticker':        { name: 'Printable sticker paper (Print Then Cut)', style: 'sticker', ptc: true, note: 'Print on your inkjet, then the Cricut reads the registration marks and kiss-cuts the outlines.' },
  'printable-vinyl':{ name: 'Printable vinyl (Print Then Cut)', style: 'sticker', ptc: true, note: 'Like sticker paper, waterproof-ish; laminate for outdoor parts.' },
  'iron-on':        { name: 'Iron-on (HTV)', style: 'vinyl', mirror: true, note: 'Mirrored: cut shiny side down. For fabric covers and straps, not for prints (the heat warps PLA).' },
  'cardstock':      { name: 'Cardstock', style: 'pen', note: 'Tags and templates: the text is drawn with a Cricut pen, the outline cut.' },
  'stencil':        { name: 'Stencil film / mylar', style: 'stencil', note: 'Letters are cut out with bridges so the middles stay; dab paint, do not brush.' },
  'foam':           { name: 'Craft foam / EVA (gasket, padding)', style: 'cut', note: 'Up to 2 mm with the fine-point blade, thicker with the knife blade (Maker). Good for gaskets and pads under parts.' },
  'cork':           { name: 'Cork sheet', style: 'cut', note: 'Feet and gaskets; knife blade for 2 mm and up.' },
  'felt':           { name: 'Felt', style: 'cut', note: 'Rotary blade (Maker): pads under parts that slide or sit on furniture.' },
};

// ---- the Shapes stroke font: x 0..4, y 0..6 (baseline 0, cap height 6); advance 5, space 3 ----
const O = [[1, 0], [0, 1], [0, 5], [1, 6], [3, 6], [4, 5], [4, 1], [3, 0], [1, 0]];
const P_ = [[0, 0], [0, 6], [3, 6], [4, 5], [4, 4], [3, 3], [0, 3]];
export const FONT = {
  A: [[[0, 0], [2, 6], [4, 0]], [[0.7, 2], [3.3, 2]]],
  B: [[[0, 0], [0, 6], [3, 6], [4, 5], [4, 4], [3, 3], [0, 3]], [[3, 3], [4, 2], [4, 1], [3, 0], [0, 0]]],
  C: [[[4, 5], [3, 6], [1, 6], [0, 5], [0, 1], [1, 0], [3, 0], [4, 1]]],
  D: [[[0, 0], [0, 6], [2.5, 6], [4, 4.5], [4, 1.5], [2.5, 0], [0, 0]]],
  E: [[[4, 6], [0, 6], [0, 0], [4, 0]], [[0, 3], [3, 3]]],
  F: [[[4, 6], [0, 6], [0, 0]], [[0, 3], [3, 3]]],
  G: [[[4, 5], [3, 6], [1, 6], [0, 5], [0, 1], [1, 0], [3, 0], [4, 1], [4, 3], [2, 3]]],
  H: [[[0, 0], [0, 6]], [[4, 0], [4, 6]], [[0, 3], [4, 3]]],
  I: [[[1, 6], [3, 6]], [[2, 6], [2, 0]], [[1, 0], [3, 0]]],
  J: [[[4, 6], [4, 1], [3, 0], [1, 0], [0, 1]]],
  K: [[[0, 0], [0, 6]], [[4, 6], [0, 2]], [[1.4, 3.4], [4, 0]]],
  L: [[[0, 6], [0, 0], [4, 0]]],
  M: [[[0, 0], [0, 6], [2, 3], [4, 6], [4, 0]]],
  N: [[[0, 0], [0, 6], [4, 0], [4, 6]]],
  O: [O],
  P: [P_],
  Q: [O, [[2.5, 1.5], [4, 0]]],
  R: [P_, [[2, 3], [4, 0]]],
  S: [[[4, 5], [3, 6], [1, 6], [0, 5], [0, 4], [1, 3], [3, 3], [4, 2], [4, 1], [3, 0], [1, 0], [0, 1]]],
  T: [[[0, 6], [4, 6]], [[2, 6], [2, 0]]],
  U: [[[0, 6], [0, 1], [1, 0], [3, 0], [4, 1], [4, 6]]],
  V: [[[0, 6], [2, 0], [4, 6]]],
  W: [[[0, 6], [1, 0], [2, 4], [3, 0], [4, 6]]],
  X: [[[0, 0], [4, 6]], [[0, 6], [4, 0]]],
  Y: [[[0, 6], [2, 3], [4, 6]], [[2, 3], [2, 0]]],
  Z: [[[0, 6], [4, 6], [0, 0], [4, 0]]],
  0: [O, [[0.6, 1.2], [3.4, 4.8]]],
  1: [[[1, 5], [2, 6], [2, 0]], [[1, 0], [3, 0]]],
  2: [[[0, 5], [1, 6], [3, 6], [4, 5], [4, 4], [0, 0], [4, 0]]],
  3: [[[0, 5], [1, 6], [3, 6], [4, 5], [4, 4], [3, 3], [4, 2], [4, 1], [3, 0], [1, 0], [0, 1]], [[1.5, 3], [3, 3]]],
  4: [[[3, 0], [3, 6], [0, 2], [4, 2]]],
  5: [[[4, 6], [0, 6], [0, 3], [3, 3], [4, 2], [4, 1], [3, 0], [0, 0]]],
  6: [[[4, 5], [3, 6], [1, 6], [0, 5], [0, 1], [1, 0], [3, 0], [4, 1], [4, 2], [3, 3], [0, 3]]],
  7: [[[0, 6], [4, 6], [1.5, 0]]],
  8: [[[1, 3], [0, 4], [0, 5], [1, 6], [3, 6], [4, 5], [4, 4], [3, 3], [1, 3], [0, 2], [0, 1], [1, 0], [3, 0], [4, 1], [4, 2], [3, 3]]],
  9: [[[0, 1], [1, 0], [3, 0], [4, 1], [4, 5], [3, 6], [1, 6], [0, 5], [0, 4], [1, 3], [4, 3]]],
  '-': [[[0.5, 3], [3.5, 3]]], '+': [[[0.5, 3], [3.5, 3]], [[2, 1.5], [2, 4.5]]], '=': [[[0.5, 2], [3.5, 2]], [[0.5, 4], [3.5, 4]]],
  '.': [[[2, 0], [2, 0.25]]], ',': [[[2, 0.6], [1.4, -1]]], ':': [[[2, 1.2], [2, 1.45]], [[2, 4.3], [2, 4.55]]],
  '/': [[[0, 0], [4, 6]]], '(': [[[3, 6], [2, 5], [1.5, 3], [2, 1], [3, 0]]], ')': [[[1, 6], [2, 5], [2.5, 3], [2, 1], [1, 0]]],
  '%': [[[0, 0], [4, 6]], [[0, 6], [1, 6], [1, 5], [0, 5], [0, 6]], [[3, 1], [4, 1], [4, 0], [3, 0], [3, 1]]],
  '#': [[[1, 0], [1.5, 6]], [[2.5, 0], [3, 6]], [[0, 2], [4, 2]], [[0, 4], [4, 4]]],
  '°': [[[1, 6], [2, 6], [2, 5], [1, 5], [1, 6]]], 'Ø': [O, [[0, 0], [4, 6]]],
  '?': [[[0, 5], [1, 6], [3, 6], [4, 5], [4, 4], [2, 3], [2, 1.5]], [[2, 0], [2, 0.25]]], '!': [[[2, 6], [2, 1.5]], [[2, 0], [2, 0.25]]],
  "'": [[[2, 6], [2, 4.8]]], '"': [[[1.3, 6], [1.3, 4.8]], [[2.7, 6], [2.7, 4.8]]], '_': [[[0, -0.5], [4, -0.5]]],
  '<': [[[4, 5], [0, 3], [4, 1]]], '>': [[[0, 5], [4, 3], [0, 1]]], '*': [[[2, 1.5], [2, 4.5]], [[0.7, 2.2], [3.3, 3.8]], [[0.7, 3.8], [3.3, 2.2]]],
  '&': [[[4, 0], [1, 4], [1, 5], [2, 6], [3, 5], [3, 4.5], [0, 2], [0, 1], [1, 0], [2.5, 0], [4, 2]]],
};
// glyphs whose strokes close round a counter: a stencil needs bridges there
export const COUNTERS = new Set(['A', 'B', 'D', 'O', 'P', 'Q', 'R', '0', '4', '6', '8', '9', '%', '°', 'Ø', '&', '#']);
const ADV = 5, SPACE = 3;
const glyph = ch => FONT[ch] || FONT[ch.toUpperCase()] || null;
export const textWidth = (text, size) => { const u = size / 6; let w = 0; for (const ch of text) w += ch === ' ' ? SPACE : glyph(ch) ? ADV : 0; return Math.max(0, w - 1) * u; };
// polylines in mm, origin at the left end of the baseline; glyphs: [{ ch, x, w }] for stencil bridges
export function strokeText(text, size, { x = 0, y = 0 } = {}) {
  const u = size / 6, lines = [], glyphs = [];
  let cx = 0;
  for (const ch of text) {
    if (ch === ' ') { cx += SPACE; continue; }
    const g = glyph(ch); if (!g) continue;
    for (const s of g) lines.push(s.map(([gx, gy]) => [x + (cx + gx) * u, y + gy * u]));
    glyphs.push({ ch: ch.toUpperCase(), x: x + (cx + 2) * u, y, size });
    cx += ADV;
  }
  return { lines, glyphs };
}
export const unknownChars = text => [...new Set([...text].filter(ch => !/\s/.test(ch) && !glyph(ch)))];

// ---- labels: a sheet of labels packed onto the machine's mat (or Print Then Cut area) ----
// labels: [{ text, size? }] (one line each; "\n" splits into lines). Returns { w, h, items: [{ text, x, y, w, h, lines: [{ text, x, y, size }] }] }
export function layoutLabels(labels, { size = 6, pad = 2.5, gap = 3, machine = DEFAULT_MACHINE, ptc = false, minW = 0, height = 0, measure = null } = {}) {
  const m = MACHINES[machine] || MACHINES[DEFAULT_MACHINE], area = (ptc && m.ptc) || m.cut;
  const size2 = measure || ((t, sz) => ({ width: textWidth(t, sz), below: 0 }));   // a real font measures itself
  const items = labels.map(l => {
    const sz = +l.size || size, rows = String(l.text).split('\n').map(t => t.trim()).filter(Boolean);
    const ms = rows.map(t => size2(t, sz)), below = ms.at(-1)?.below || 0, lh = sz * 1.5 + Math.max(0, ...ms.slice(0, -1).map(m => m.below)) * 0.7, tw = Math.max(...ms.map(m => m.width), 0), tall = rows.length * lh - (lh - sz) + below;
    const w = Math.max(minW, tw + 2 * pad), h = Math.max(height, tall + 2 * pad);
    return { text: l.text, w, h, lines: rows.map((t, i) => ({ text: t, size: sz, dx: (w - ms[i].width) / 2, dy: h - pad - sz - i * lh - (h - (tall + 2 * pad)) / 2 })) };
  });
  // shelf packing, tallest first, left to right, top to bottom
  const order = items.map((it, i) => i).sort((a, b) => items[b].h - items[a].h);
  let x = gap, y = gap, shelf = 0, maxX = 0;
  const overflow = [];
  for (const i of order) {
    const it = items[i];
    if (x + it.w + gap > area[0]) { x = gap; y += shelf + gap; shelf = 0; }
    if (it.w + 2 * gap > area[0] || y + it.h + gap > area[1]) { overflow.push(it.text); it.off = true; continue; }
    it.x = x; it.y = y; x += it.w + gap; shelf = Math.max(shelf, it.h); maxX = Math.max(maxX, x);
  }
  const placed = items.filter(it => !it.off);
  return { w: Math.max(maxX, 10), h: Math.max(y + shelf + gap, 10), items: placed, overflow, area };
}
// a rounded rectangle as a closed polyline (mm)
export function roundedRect(x, y, w, h, r = 2, seg = 6) {
  r = Math.min(r, w / 2, h / 2); const out = [];
  for (const [cx, cy, a0] of [[x + w - r, y + r, -90], [x + w - r, y + h - r, 0], [x + r, y + h - r, 90], [x + r, y + r, 180]])
    for (let i = 0; i <= seg; i++) { const a = (a0 + 90 * i / seg) * Math.PI / 180; out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
  out.push(out[0]); return out;
}

// ---- the outline of a face of a model (a Pieces patch): loops in the face's own plane, mm ----
// pos = Float32Array of triangle corners (9 per triangle, STL coordinates), tris = triangle indices of the face.
// Returns { loops: [[[u, v], ...]], normal, origin, uAxis, vAxis, w, h, area } with the outer loop first (largest).
export function faceOutline(pos, tris) {
  const n = [0, 0, 0]; let area = 0;
  const P = (t, k) => [pos[t * 9 + k * 3], pos[t * 9 + k * 3 + 1], pos[t * 9 + k * 3 + 2]];
  for (const t of tris) {
    const a = P(t, 0), b = P(t, 1), c = P(t, 2), e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const cr = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    n[0] += cr[0]; n[1] += cr[1]; n[2] += cr[2]; area += Math.hypot(...cr) / 2;
  }
  const nl = Math.hypot(...n) || 1; for (let i = 0; i < 3; i++) n[i] /= nl;
  // u axis: world z projected, or x when the face is level
  const ref = Math.abs(n[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1];
  const d = ref[0] * n[0] + ref[1] * n[1] + ref[2] * n[2];
  let v = [ref[0] - d * n[0], ref[1] - d * n[1], ref[2] - d * n[2]]; const vl = Math.hypot(...v); v = v.map(c => c / vl);
  let u = [v[1] * n[2] - v[2] * n[1], v[2] * n[0] - v[0] * n[2], v[0] * n[1] - v[1] * n[0]];   // u = v x n: right-handed seen from outside
  const key = p => p.map(c => Math.round(c * 1000)).join(',');
  const pts = new Map(), edges = new Map();
  for (const t of tris) for (let k = 0; k < 3; k++) {
    const a = P(t, k), b = P(t, (k + 1) % 3), ka = key(a), kb = key(b);
    pts.set(ka, a); pts.set(kb, b);
    const back = kb + '|' + ka;
    if (edges.has(back)) edges.delete(back); else edges.set(ka + '|' + kb, [ka, kb]);
  }
  const next = new Map(); for (const [a, b] of edges.values()) next.set(a, b);
  const loops3 = [], used = new Set();
  for (const start of next.keys()) {
    if (used.has(start)) continue;
    const loop = []; let k = start, guard = 0;
    while (!used.has(k) && next.has(k) && guard++ < 1e6) { used.add(k); loop.push(pts.get(k)); k = next.get(k); }
    if (loop.length >= 3) loops3.push(loop);
  }
  const o = loops3[0]?.[0] || [0, 0, 0];
  const to2 = p => { const q = [p[0] - o[0], p[1] - o[1], p[2] - o[2]]; return [q[0] * u[0] + q[1] * u[1] + q[2] * u[2], q[0] * v[0] + q[1] * v[1] + q[2] * v[2]]; };
  let loops = loops3.map(l => l.map(to2));
  const signed = l => { let s = 0; for (let i = 0; i < l.length; i++) { const a = l[i], b = l[(i + 1) % l.length]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; };
  loops.sort((a, b) => Math.abs(signed(b)) - Math.abs(signed(a)));
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const l of loops) for (const [x, y] of l) { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); }
  loops = loops.map(l => l.map(([x, y]) => [x - minX, y - minY]));
  return { loops, normal: n, uAxis: u, vAxis: v, w: maxX - minX, h: maxY - minY, area };
}

// ---- SVG for Design Space ----
const f = n => (Math.round(n * 1000) / 1000).toString();
export function svgOf(d) {
  const W = d.w, H = d.h, mir = !!d.mirror;
  const P = (pts, close) => 'M' + pts.map(([x, y]) => `${f(mir ? W - x : x)} ${f(H - y)}`).join(' L') + (close ? ' Z' : '');   // y up in designs, down in SVG
  const g = (d.layers || []).map(L => {
    const id = { cut: 'cut', draw: 'draw', score: 'score', print: 'print' }[L.op] || 'cut';
    if (L.op === 'draw' || L.op === 'score') return `<g id="${id}" fill="none" stroke="${L.color || (L.op === 'draw' ? '#1f4fd6' : '#888888')}" stroke-width="0.3" stroke-linecap="round" stroke-linejoin="round">${L.paths.map(p => `<path d="${P(p, false)}"/>`).join('')}</g>`;
    if (L.open) return `<g id="weed" fill="none" stroke="#d62828" stroke-width="0.25">${L.paths.map(p => `<path d="${P(p, false)}"/>`).join('')}</g>`;   // weeding cuts through the waste
    const body = L.groups ? L.groups.map(gr => `<path d="${gr.map(p => P(p, true)).join(' ')}"/>`).join('') : `<path d="${L.paths.map(p => P(p, true)).join(' ')}"/>`;
    if (L.op === 'print') return `<g id="print" fill="${L.color || '#111111'}" fill-rule="evenodd">${body}</g>`;
    return `<g id="cut" fill="none" stroke="${L.color && L.color !== '#000000' ? L.color : '#d62828'}" stroke-width="0.25" stroke-linejoin="round">${body}</g>`;   // a cut is its outline: hairlines, one path per shape
  }).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!-- Shapes: ${String(d.name || '').replace(/--/g, '-')} · ${(MACHINES[d.machine] || {}).name || ''} · ${(MATERIALS[d.material] || {}).name || ''}${mir ? ' · mirrored' : ''} -->\n<svg xmlns="http://www.w3.org/2000/svg" width="${f(W)}mm" height="${f(H)}mm" viewBox="0 0 ${f(W)} ${f(H)}">\n${g}\n</svg>\n`;
}
// what the user does in Design Space for a design
export function howTo(d) {
  if (d.kind === 'image') return [
    'Upload the PNG in Design Space (Upload > Upload Image), choose Complex, skip the background eraser (it is transparent already) and save it as a Print Then Cut image.',
    `Add it to the canvas and check its size: ${(+d.w).toFixed(1)} x ${(+d.h).toFixed(1)} mm (type the width in if it differs). The Cricut cuts along the picture's edge, the white border included.`,
    'Make It: set the number of copies, print the sheet on your printer with Add Bleed off (the border is there already), then load it: the Cricut reads the marks and cuts.',
    ...((MATERIALS[d.material] || {}).note ? [MATERIALS[d.material].note] : [])];
  const m = MATERIALS[d.material] || {}, ops = new Set((d.layers || []).map(l => l.op)), steps = ['Upload the SVG in Design Space (Upload > Upload Image), then Add to Canvas: it keeps its size in mm.'];
  if (ops.has('print')) steps.push('Select all, then Flatten, so it becomes Print Then Cut. Make It > print on your printer, then load the sheet: the Cricut reads the marks.');
  if (ops.has('draw')) steps.push('Set the blue layer\'s Operation to Pen (Draw), then select it with the cut outline and Attach, so the writing lands inside the label.');
  if (ops.has('score')) steps.push('Set the grey layer\'s Operation to Score and Attach it to the cut.');
  if (d.mirror) steps.push('Mirror is already applied: cut it shiny side down. Do not mirror again.');
  if ((d.layers || []).some(l => l.open)) steps.push('The lines between the letters only cut the waste into strips: Attach everything, and after cutting peel the waste off strip by strip.');
  if (ops.has('draw') && d.source?.font) steps.push('A real font is drawn as the outline of each letter; the Shapes line font writes single strokes.');
  if (m.note) steps.push(m.note);
  return steps;
}
