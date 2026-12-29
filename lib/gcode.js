// G-code layer preview (Bambu Studio parity): reads a plate's sliced G-code into layers of extrusion paths by feature
// (outer wall, inner wall, sparse infill, support...), with the nozzle (T0 / T1), pauses (M400 U1) and filament changes
// per layer. Coordinates are quantised to 0.01 mm ints so a plate travels as compact JSON.
//   parseGcode(text) → { features: [name], layers: [{ z, h, paths: [[feature, tool, x0, y0, x1, y1, ...]] }], pauses: [layer], changes: [layer], bounds }
//   node lib/gcode.js <slug> [plate]   (summary of the sliced plate)
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function parseGcode(text, { maxLayers = 2000 } = {}) {
  const features = [], fIdx = name => { let i = features.indexOf(name); if (i < 0) { i = features.length; features.push(name); } return i; };
  const layers = [], pauses = [], changes = [];
  let x = 0, y = 0, z = 0, absE = false, absXY = true, feat = fIdx('Other'), tool = 0, cur = null, path = null, layer = null, lastZ = 0;
  const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  const q = v => Math.round(v * 100);
  const newLayer = zz => { if (layers.length >= maxLayers) return; layer = { z: +zz.toFixed(3), h: +(zz - lastZ).toFixed(3), paths: [] }; lastZ = zz; layers.push(layer); path = null; };
  const addPoint = (nx, ny) => {
    if (!layer) newLayer(z || 0.2);
    if (!path || path[0] !== feat || path[1] !== tool) { path = [feat, tool, q(x), q(y)]; layer.paths.push(path); }
    path.push(q(nx), q(ny));
    if (nx < bounds.minX) bounds.minX = nx; if (nx > bounds.maxX) bounds.maxX = nx; if (ny < bounds.minY) bounds.minY = ny; if (ny > bounds.maxY) bounds.maxY = ny;
  };
  const lines = text.split('\n');
  for (let li = 0; li < lines.length; li++) {
    const raw = lines[li];
    if (raw.charCodeAt(0) === 59) {   // ';' comment: the slicer's markers
      if (raw.startsWith('; FEATURE: ')) { feat = fIdx(raw.slice(11).trim()); path = null; }
      else if (raw.startsWith('; Z_HEIGHT: ')) { const zz = parseFloat(raw.slice(12)); if (zz > 0) newLayer(zz); }
      else if (raw.startsWith('; CP TOOLCHANGE START')) { if (layer) changes.push(layers.length - 1); }
      continue;
    }
    const s = raw.indexOf(';') >= 0 ? raw.slice(0, raw.indexOf(';')) : raw;
    if (!s) continue;
    const c0 = s.charCodeAt(0);
    if (c0 === 84) { const t = /^T(\d+)/.exec(s); if (t && +t[1] < 16) { tool = +t[1]; path = null; } continue; }   // T0 / T1 (T1000+ are Bambu's own commands)
    if (c0 !== 71 && c0 !== 77) continue;
    const cmd = s.split(' ')[0];
    if (cmd === 'M400' && /\bU1\b/.test(s)) { pauses.push(Math.max(0, layers.length - 1)); continue; }
    if (cmd === 'M82') { absE = true; continue; } if (cmd === 'M83') { absE = false; continue; }
    if (cmd === 'G90') { absXY = true; continue; } if (cmd === 'G91') { absXY = false; continue; }
    if (cmd === 'G92') { continue; }
    if (cmd !== 'G0' && cmd !== 'G1' && cmd !== 'G2' && cmd !== 'G3') continue;
    let nx = x, ny = y, nz = z, e = 0, I = 0, J = 0, hasE = false;
    for (const w of s.split(' ')) {
      const k = w.charCodeAt(0), v = parseFloat(w.slice(1)); if (Number.isNaN(v)) continue;
      if (k === 88) nx = absXY ? v : x + v; else if (k === 89) ny = absXY ? v : y + v; else if (k === 90) nz = absXY ? v : z + v;
      else if (k === 69) { e = v; hasE = true; } else if (k === 73) I = v; else if (k === 74) J = v;
    }
    const extruding = hasE && (absE ? e > (cur ?? 0) : e > 0); if (absE && hasE) cur = e;
    z = nz;
    if (!extruding || (nx === x && ny === y)) { x = nx; y = ny; path = null; continue; }
    if (cmd === 'G2' || cmd === 'G3') {   // arc about (x + I, y + J): split into short chords
      const cx = x + I, cy = y + J, r = Math.hypot(I, J), a0 = Math.atan2(y - cy, x - cx); let a1 = Math.atan2(ny - cy, nx - cx);
      const cw = cmd === 'G2'; let da = a1 - a0; if (cw && da >= 0) da -= 2 * Math.PI; if (!cw && da <= 0) da += 2 * Math.PI;
      const n = Math.max(2, Math.min(64, Math.ceil(Math.abs(da) * r / 0.5)));
      for (let i = 1; i <= n; i++) { const a = a0 + da * i / n; addPoint(i === n ? nx : cx + r * Math.cos(a), i === n ? ny : cy + r * Math.sin(a)); }
    } else addPoint(nx, ny);
    x = nx; y = ny;
  }
  return { features, layers, pauses: [...new Set(pauses)], changes: [...new Set(changes)], bounds };
}

// the sliced G-code of one plate (lib/printsend.js prepare: cached while nothing changed)
export async function plateGcode(dir, plate = 1) {
  const { prepare, unzipEntries } = await import('./printsend.js');
  const r = await prepare(dir, plate); if (r.error) throw new Error(r.error);
  const e = unzipEntries(readFileSync(r.path), n => n === `Metadata/plate_${plate}.gcode`);
  const v = Object.values(e)[0]; if (!v) throw new Error('the sliced file has no G-code for that plate');
  return { text: (v.data || v).toString(), info: r.plates.find(p => p.plate === plate) || r.plates[0] };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [slug, plate] = process.argv.slice(2);
  const { join, dirname } = await import('node:path');
  const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'projects', slug || '');
  try {
    const { text } = await plateGcode(dir, +plate || 1), g = parseGcode(text);
    const segs = g.layers.reduce((n, l) => n + l.paths.reduce((m, p) => m + (p.length - 4) / 2, 0), 0);
    console.log(`${g.layers.length} layers, ${segs} moves, features: ${g.features.join(', ')}; pauses at layers ${g.pauses.join(', ') || 'none'}; filament changes at ${g.changes.length} layers; x ${g.bounds.minX.toFixed(1)}..${g.bounds.maxX.toFixed(1)}, y ${g.bounds.minY.toFixed(1)}..${g.bounds.maxY.toFixed(1)}`);
  } catch (e) { console.error('error: ' + e.message); process.exitCode = 1; }
}
