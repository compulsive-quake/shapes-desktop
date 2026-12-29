// Embossed and debossed text on a face (Bambu Studio parity): raised letters on a flat face, or letters sunk into it,
// in the Shapes stroke font (lib/cricut-core.js FONT: capitals, digits, some punctuation; round-ended strokes, so they
// print cleanly at small sizes). The text is centred on a point of the face and lies in the face's plane, read from
// outside the face with its up towards +z (or +y on a face that looks up or down), turned by `angle`.
//   emboss(dir, 'lid.stl', { text: 'V2', at: [x, y, z], normal: [0, 0, 1], size: 8, depth: 0.6, mode: 'emboss' | 'deboss' })
//   node lib/emboss.js <slug> <model.stl> "<text>" <x,y,z> <nx,ny,nz> [--size 8] [--depth 0.6] [--deboss] [--angle 0] [--weight mm] [--as new.stl]
// The STL is written in place (History keeps the version before) unless `as` names a new model. A script-made model
// gets the text back out on its next run: put it in the script then (emboss() works on any Manifold through textSolid()).
import { existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Manifold, CrossSection } from './shape.js';
import { fromSTL } from './importStl.js';
import { toSTL } from './export.js';
import { strokeText, textWidth, unknownChars } from './cricut-core.js';
import { outlineStrokes } from './cricut.js';

const sub = (a, b) => a.map((v, i) => v - b[i]), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = a => { const l = Math.hypot(...a) || 1; return a.map(v => v / l); };

// The text's outline as a CrossSection, centred on (0, 0): one line per "\n", line spacing 1.5 x size
export function textOutline(text, { size = 8, weight, angle = 0 } = {}) {
  const rows = String(text).split('\n').map(t => t.trim()).filter(Boolean);
  if (!rows.length) throw new Error('no text');
  const lh = size * 1.5, lines = [];
  rows.forEach((t, i) => { const w = textWidth(t, size); lines.push(...strokeText(t, size, { x: -w / 2, y: (rows.length - 1) * lh / 2 - i * lh - size / 2 }).lines); });
  const w = weight || Math.max(0.6, size * 0.16);
  let cs = outlineStrokes(lines, w);
  if (angle) cs = cs.rotate(angle);
  return cs;
}

// The frame of a face: x = reading direction, y = up on the face, z = the face's normal (outwards)
export function faceFrame(normal, up) {
  const n = unit(normal);
  let u = up ? unit(up) : Math.abs(n[2]) > 0.9 ? [0, 1, 0] : [0, 0, 1];
  if (Math.abs(dot(u, n)) > 0.99) u = Math.abs(n[2]) > 0.9 ? [0, 1, 0] : [0, 0, 1];
  const x = unit(cross(u, n)), y = cross(n, x);
  return { x, y, n };
}

// The letters as a solid placed on the face: emboss = from `sink` mm inside the face to `depth` above it; deboss = from
// `depth` deep to `sink` above it (so the cut opens cleanly)
export function textSolid(text, { at, normal, up, size = 8, depth = 0.6, mode = 'emboss', weight, angle = 0, sink = 0.4 } = {}) {
  const cs = textOutline(text, { size, weight, angle });
  const h = depth + sink, z0 = mode === 'deboss' ? -depth : -sink;
  const flat = Manifold.extrude(cs, h).translate([0, 0, z0]);
  const { x, y, n } = faceFrame(normal, up);
  // column-major 4 x 4: the columns are the face's x, y, n and the point
  return flat.transform([...x, 0, ...y, 0, ...n, 0, ...at, 1]);
}

export function emboss(dir, model, { text, at, normal, up, size = 8, depth = 0.6, mode = 'emboss', weight, angle = 0, as } = {}) {
  const file = join(dir, model);
  if (!/\.stl$/i.test(model) || !existsSync(file)) throw new Error(`no model ${model}`);
  if (!Array.isArray(at) || at.length !== 3 || !at.every(Number.isFinite)) throw new Error('at must be [x, y, z] on the face');
  if (!Array.isArray(normal) || normal.length !== 3 || !normal.every(Number.isFinite) || !Math.hypot(...normal)) throw new Error('normal must be the face direction [x, y, z]');
  mode = mode === 'deboss' ? 'deboss' : 'emboss';
  size = Math.max(2, Math.min(200, +size || 8)); depth = Math.max(0.2, Math.min(20, +depth || 0.6));
  const bad = unknownChars(String(text || ''));
  const m = fromSTL(file), solid = textSolid(text, { at, normal, up, size, depth, mode, weight, angle });
  const before = m.volume();
  const out = mode === 'deboss' ? m.subtract(solid) : m.add(solid);
  const changed = Math.abs(out.volume() - before);
  if (changed < 0.01) throw new Error('the text misses the model: pick a point on the face');
  // how much of the letters' footprint sits on the part (letters hanging off the face's edge or over a hole)
  const below = textSolid(text, { at, normal, up, size, depth: mode === 'deboss' ? depth : 0.4, mode: 'deboss', weight, angle, sink: 0 });
  const touch = m.intersect(below).volume() / Math.max(1e-6, below.volume());
  const target = as ? (/\.stl$/i.test(as) ? as : as + '.stl') : model;
  const log = console.log; console.log = () => {};
  try { toSTL(out, join(dir, target)); } finally { console.log = log; }
  const b = out.boundingBox(), size3 = [...b.max].map((v, i) => +(v - b.min[i]).toFixed(1));
  const notes = [];
  if (bad.length) notes.push(`The Shapes font has no ${bad.join(' ')}: left out`);
  if (touch < 0.9) notes.push(`Only ${Math.round(touch * 100)} % of the letters sit on the part: some run off the face or over a hole; move the text or make it smaller`);
  if (mode === 'emboss' && size < 5) notes.push('Letters under 5 mm print best with the Fine preset (0.12 mm layers) and the face up');
  if (mode === 'deboss' && depth > size * 0.5) notes.push('Deep, small letters are hard to clean out: about 0.6-1 mm deep is enough to read');
  return { model: target, from: model, text, mode, size, depth, touch: +touch.toFixed(2), volume: +(out.volume() / 1000).toFixed(2), size3, notes };
}

if (resolve(process.argv[1] || '') === fileURLToPath(import.meta.url)) {
  const a = process.argv.slice(2), flag = (n, d) => { const i = a.indexOf(n); return i >= 0 ? a.splice(i, 2)[1] : d; }, has = n => { const i = a.indexOf(n); if (i < 0) return false; a.splice(i, 1); return true; };
  const size = +flag('--size', 8), depth = +flag('--depth', 0.6), angle = +flag('--angle', 0), weight = +flag('--weight', 0) || undefined, as = flag('--as', ''), deboss = has('--deboss');
  const [slug, model, text, at, normal] = a;
  if (!slug || !model || !text || !at || !normal) { console.log('node lib/emboss.js <slug> <model.stl> "<text>" <x,y,z> <nx,ny,nz> [--size 8] [--depth 0.6] [--deboss] [--angle 0] [--weight mm] [--as new.stl]'); process.exit(1); }
  const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'projects', slug);
  try {
    const r = emboss(dir, model, { text: text.replace(/\\n/g, '\n'), at: at.split(',').map(Number), normal: normal.split(',').map(Number), size, depth, angle, weight, as: as || undefined, mode: deboss ? 'deboss' : 'emboss' });
    console.log(`${r.mode}ed "${r.text}" on ${r.from} -> ${r.model}  ${r.size3.join(' x ')} mm  ${r.volume} cm³`);
    for (const n of r.notes) console.log('  ' + n);
  } catch (e) { console.log('error: ' + e.message); process.exit(1); }
}
