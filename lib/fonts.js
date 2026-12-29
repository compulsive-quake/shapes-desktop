// TrueType fonts for Cricut labels: which ones this computer has, and their letters as outlines in mm.
// Sources: library/fonts/*.ttf (the user's own, added in the Cricut window; not in git), then the system's fonts
// (Windows\Fonts and the user's own, /usr/share/fonts). Only fonts with TrueType outlines ("glyf"): an .otf with CFF outlines is refused.
//   node lib/fonts.js [words to search for]
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, openSync, readSync, closeSync, statSync, unlinkSync } from 'node:fs';
import { join, dirname, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const FONT_DIR = join(ROOT, 'library', 'fonts');
const SYSTEM = process.platform === 'win32'
  ? [join(process.env.WINDIR || 'C:/Windows', 'Fonts'), join(process.env.LOCALAPPDATA || 'C:/none', 'Microsoft', 'Windows', 'Fonts')]
  : ['/usr/share/fonts', '/usr/local/share/fonts', '/Library/Fonts', '/System/Library/Fonts'];

const tag4 = (b, o) => b.toString('latin1', o, o + 4);
function tableDir(b, at = 0) {
  if (tag4(b, 0) === 'ttcf') at = b.readUInt32BE(12);   // a collection: its first font
  const t = {}, n = b.readUInt16BE(at + 4);
  for (let i = 0; i < n; i++) { const e = at + 12 + i * 16; t[tag4(b, e)] = { o: b.readUInt32BE(e + 8), l: b.readUInt32BE(e + 12) }; }
  return t;
}
function names(b) {   // a "name" table → { 1: family, 2: style, 16: typographic family, 17: its style }
  const out = {}, n = b.readUInt16BE(2), so = b.readUInt16BE(4);
  for (let i = 0; i < n; i++) {
    const e = 6 + i * 12, pf = b.readUInt16BE(e), lang = b.readUInt16BE(e + 4), id = b.readUInt16BE(e + 6), l = b.readUInt16BE(e + 8), o = so + b.readUInt16BE(e + 10);
    if (![1, 2, 16, 17].includes(id) || o + l > b.length || (pf === 3 && lang !== 0x409)) continue;
    const s = b.subarray(o, o + l), v = pf === 1 ? s.toString('latin1') : Buffer.from(s.subarray(0, l & ~1)).swap16().toString('utf16le');
    if (pf === 3 || !out[id]) out[id] = v;
  }
  return out;
}
// char code → glyph index, from format 4 and 12 subtables
function cmapOf(b, o) {
  const n = b.readUInt16BE(o + 2); let best = null, score = -1;
  for (let i = 0; i < n; i++) {
    const pf = b.readUInt16BE(o + 4 + i * 8), en = b.readUInt16BE(o + 6 + i * 8), so = o + b.readUInt32BE(o + 8 + i * 8), fm = b.readUInt16BE(so);
    const s = fm === 12 ? 3 : fm === 4 && (pf === 0 || (pf === 3 && en === 1)) ? 2 : -1;   // (3, 0) = a symbol font: no real letters
    if (s > score) { score = s; best = { so, fm }; }
  }
  if (!best) return () => 0;
  const { so, fm } = best;
  if (fm === 12) { const g = b.readUInt32BE(so + 12); return c => { for (let i = 0; i < g; i++) { const e = so + 16 + i * 12, a = b.readUInt32BE(e); if (c >= a && c <= b.readUInt32BE(e + 4)) return b.readUInt32BE(e + 8) + c - a; } return 0; }; }
  const sc = b.readUInt16BE(so + 6) / 2, E = so + 14, S = E + sc * 2 + 2, D = S + sc * 2, R = D + sc * 2;
  return c => {
    if (c > 0xffff) return 0;
    for (let i = 0; i < sc; i++) if (c <= b.readUInt16BE(E + i * 2)) {
      const s = b.readUInt16BE(S + i * 2); if (c < s) return 0;
      const d = b.readUInt16BE(D + i * 2), r = b.readUInt16BE(R + i * 2); if (!r) return (c + d) & 0xffff;
      const at = R + i * 2 + r + (c - s) * 2; if (at + 2 > b.length) return 0;
      const g = b.readUInt16BE(at); return g ? (g + d) & 0xffff : 0;
    }
    return 0;
  };
}

// name and whether it can be used, reading only the tables needed (font files can be tens of MB)
function peek(file) {
  const fd = openSync(file, 'r');
  try {
    const rd = (o, l) => { const b = Buffer.alloc(l); const n = readSync(fd, b, 0, l, o); return b.subarray(0, n); };
    let at = 0; const h = rd(0, 16); if (tag4(h, 0) === 'ttcf') at = h.readUInt32BE(12);
    const n = rd(at, 12).readUInt16BE(4), d = rd(at + 12, n * 16), t = {};
    for (let i = 0; i < n; i++) t[tag4(d, i * 16)] = { o: d.readUInt32BE(i * 16 + 8), l: d.readUInt32BE(i * 16 + 12) };
    if (!t.glyf || !t.loca || !t.cmap || !t.name || t.cmap.l > 8e6) return null;
    const cm = cmapOf(rd(t.cmap.o, t.cmap.l), 0); if (!cm(65) || !cm(110) || !cm(49)) return null;
    const nm = names(rd(t.name.o, t.name.l)), family = nm[16] || nm[1]; if (!family) return null;
    return { family, style: nm[17] || nm[2] || 'Regular' };
  } finally { closeSync(fd); }
}
const walk = (dir, deep = 0) => { try { return readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? (deep < 4 ? walk(join(dir, e.name), deep + 1) : []) : /\.(ttf|ttc|otf)$/i.test(e.name) ? [join(dir, e.name)] : []); } catch { return []; } };
const seen = new Map();   // file → { mtime, info }
// [{ id, name, family, style, own }] sorted, own fonts first. id = "own:<file>" or "sys:<file>"
export function listFonts() {
  const out = new Map();
  const add = (files, pre) => { for (const f of files) {
    const id = pre + basename(f); if (out.has(id)) continue;
    let mt; try { mt = statSync(f).mtimeMs; } catch { continue; }
    let hit = seen.get(f); if (!hit || hit.mtime !== mt) { let info = null; try { info = peek(f); } catch {} hit = { mtime: mt, info }; seen.set(f, hit); }
    if (hit.info) out.set(id, { id, name: hit.info.family + (/^regular$/i.test(hit.info.style) ? '' : ' ' + hit.info.style), ...hit.info, own: pre === 'own:', file: f });
  } };
  add(walk(FONT_DIR), 'own:'); for (const d of SYSTEM) add(walk(d), 'sys:');
  return [...out.values()].sort((a, b) => b.own - a.own || a.name.localeCompare(b.name));
}
const publicFont = ({ file, ...f }) => f;
export const fontList = () => listFonts().map(publicFont);
// by id, or by name ("Arial Bold", "impact")
export function findFont(q) {
  if (!q || q === 'shapes') return null;
  const all = listFonts(), s = String(q).toLowerCase();
  return all.find(f => f.id === q) || all.find(f => f.name.toLowerCase() === s) || all.find(f => f.family.toLowerCase() === s) || null;
}
export function addFont(name, buf) {
  const base = basename(String(name || '')).replace(/[^\w .()-]+/g, '_').slice(0, 80);
  if (!/^[\w(].*\.(ttf|ttc|otf)$/i.test(base)) throw new Error('a font file: .ttf');
  mkdirSync(FONT_DIR, { recursive: true });
  const f = join(FONT_DIR, base), had = existsSync(f) ? readFileSync(f) : null;
  writeFileSync(f, buf); let info = null; try { info = peek(f); } catch {}
  if (!info) { if (had) writeFileSync(f, had); else unlinkSync(f); throw new Error(`${base} has no TrueType outlines (an .otf with PostScript outlines or a symbol font): use the .ttf version`); }
  return publicFont(listFonts().find(x => x.id === 'own:' + base));
}

// ---- outlines ----
const open = new Map();
// { glyph(ch) → { adv, loops } in font units, cap (height of H), kern(a, b) }
export function loadFont(q) {
  const f = findFont(q); if (!f) throw new Error(`no font "${q}" here`);
  const key = f.file + statSync(f.file).mtimeMs; if (open.has(key)) return open.get(key);
  const b = readFileSync(f.file), t = tableDir(b), long = b.readInt16BE(t.head.o + 50), upm = b.readUInt16BE(t.head.o + 18), nG = b.readUInt16BE(t.maxp.o + 4), nH = b.readUInt16BE(t.hhea.o + 34);
  const gid = cmapOf(b, t.cmap.o), cache = new Map();
  const loc = g => long ? b.readUInt32BE(t.loca.o + g * 4) : b.readUInt16BE(t.loca.o + g * 2) * 2;
  const adv = g => b.readUInt16BE(t.hmtx.o + Math.min(g, nH - 1) * 4);
  function contours(g, depth = 0) {   // → [[{ x, y, on }]]
    if (g >= nG || depth > 6) return [];
    const a = loc(g), z = loc(g + 1); if (z <= a) return [];
    let p = t.glyf.o + a; const nc = b.readInt16BE(p); p += 10;
    if (nc < 0) {   // made of other glyphs (é, Ø, i …)
      const out = []; let fl;
      do {
        fl = b.readUInt16BE(p); const sub = b.readUInt16BE(p + 2); p += 4; let dx = 0, dy = 0, m = [1, 0, 0, 1];
        if (fl & 1) { if (fl & 2) { dx = b.readInt16BE(p); dy = b.readInt16BE(p + 2); } p += 4; } else { if (fl & 2) { dx = b.readInt8(p); dy = b.readInt8(p + 1); } p += 2; }
        const f2 = () => { const v = b.readInt16BE(p) / 16384; p += 2; return v; };
        if (fl & 8) { const s = f2(); m = [s, 0, 0, s]; } else if (fl & 0x40) { const x = f2(), y = f2(); m = [x, 0, 0, y]; } else if (fl & 0x80) m = [f2(), f2(), f2(), f2()];
        for (const c of contours(sub, depth + 1)) out.push(c.map(q => ({ x: q.x * m[0] + q.y * m[2] + dx, y: q.x * m[1] + q.y * m[3] + dy, on: q.on })));
      } while (fl & 0x20);
      return out;
    }
    const ends = []; for (let i = 0; i < nc; i++, p += 2) ends.push(b.readUInt16BE(p));
    p += 2 + b.readUInt16BE(p); const n = nc ? ends[nc - 1] + 1 : 0, fl = [];
    while (fl.length < n) { const v = b[p++]; fl.push(v); if (v & 8) for (let r = b[p++]; r > 0; r--) fl.push(v); }
    const axis = (sh, same) => { let v = 0; return fl.map(k => { if (k & sh) { const d = b[p++]; v += k & same ? d : -d; } else if (!(k & same)) { v += b.readInt16BE(p); p += 2; } return v; }); };
    const xs = axis(2, 16), ys = axis(4, 32), out = []; let s = 0;
    for (const e of ends) { const c = []; for (let i = s; i <= e; i++) c.push({ x: xs[i], y: ys[i], on: !!(fl[i] & 1) }); if (c.length > 1) out.push(c); s = e + 1; }
    return out;
  }
  const flatten = c => {   // quadratic curves (two off-curve points in a row have an on-curve one between them) → points
    const mid = (a, z) => ({ x: (a.x + z.x) / 2, y: (a.y + z.y) / 2, on: true }), q = [];
    c.forEach((pt, i) => { q.push(pt); const nx = c[(i + 1) % c.length]; if (!pt.on && !nx.on) q.push(mid(pt, nx)); });
    const s = q.findIndex(pt => pt.on), r = [...q.slice(s), ...q.slice(0, s)], out = [];
    for (let i = 0; i < r.length; i++) {
      if (r[i].on) { out.push([r[i].x, r[i].y]); continue; }
      const a = r[i - 1], z = r[(i + 1) % r.length], k = 8;
      for (let j = 1; j < k; j++) { const u = j / k, w = 1 - u; out.push([w * w * a.x + 2 * w * u * r[i].x + u * u * z.x, w * w * a.y + 2 * w * u * r[i].y + u * u * z.y]); }
    }
    return out;
  };
  const glyph = ch => { if (!cache.has(ch)) { const g = gid(ch.codePointAt(0)); cache.set(ch, g ? { g, adv: adv(g), loops: contours(g).map(flatten).filter(l => l.length > 2) } : null); } return cache.get(ch); };
  // pair kerning from the old "kern" table (newer fonts keep theirs in GPOS: those are set without)
  const pairs = new Map();
  if (t.kern && b.readUInt16BE(t.kern.o) === 0) { let p = t.kern.o + 4; for (let i = b.readUInt16BE(t.kern.o + 2); i > 0; i--) { const l = b.readUInt16BE(p + 2), cov = b.readUInt16BE(p + 4); if ((cov & 0xff07) === 1) { const n = b.readUInt16BE(p + 6); for (let k = 0; k < n; k++) { const e = p + 14 + k * 6; pairs.set(b.readUInt32BE(e), b.readInt16BE(e + 4)); } } p += l; } }
  const H = glyph('H')?.loops.flat().map(q => q[1]) || [], font = { id: f.id, name: f.name, upm, cap: H.length ? Math.max(...H) : upm * 0.7, glyph, kern: (a, c) => pairs.get(a.g * 65536 + c.g) || 0 };
  if (open.size > 12) open.clear(); open.set(key, font);
  return font;
}
// text in mm, `size` = height of a capital H; origin at the start of the baseline.
// → { width, below (how far the lowest letter hangs under the baseline), glyphs: [{ ch, loops }], unknown: [] }. Fill rule: NonZero.
export function fontText(font, text, size) {
  const k = size / font.cap, glyphs = [], unknown = []; let x = 0, prev = null, left = Infinity, right = -Infinity, low = 0;
  for (const ch of text) {
    const g = font.glyph(ch); if (!g) { if (ch === ' ') x += font.upm * 0.28; else unknown.push(ch); prev = null; continue; }
    if (prev) x += font.kern(prev, g);
    const loops = g.loops.map(l => l.map(([px, py]) => [(px + x) * k, py * k]));
    for (const l of loops) for (const [px, py] of l) { left = Math.min(left, px); right = Math.max(right, px); low = Math.min(low, py); }
    if (loops.length) glyphs.push({ ch, loops });
    x += g.adv; prev = g;
  }
  if (!glyphs.length) return { width: 0, below: 0, glyphs, unknown };
  for (const g of glyphs) for (const l of g.loops) for (const p of l) p[0] -= left;
  return { width: right - left, below: -low < size * 0.06 ? 0 : -low, glyphs, unknown };   // round letters dip a hair under the line: not a tail
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const q = process.argv.slice(2).join(' ').toLowerCase();
  for (const f of listFonts()) if (!q || f.name.toLowerCase().includes(q)) console.log(`${f.own ? '*' : ' '} ${f.name}`);
}
