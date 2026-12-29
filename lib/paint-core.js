// Painted faces (Bambu Studio's support, seam and color painting), kept in plates.json per model:
//   "paint": { "model.stl": [{ kind, filament?, faces: [[x, y, z, area], ...] }] }
// kind: support-on / support-off (supports here / never here), seam-on / seam-off, colour (with a filament id).
// A face is one smooth patch of the model (segment() in measure-core.js), remembered by its middle and area in the STL's
// own frame, so the paint stays on when the script runs again and that face did not change. No imports: the page loads it too.
export const PAINT = {
  'support-on': { label: 'Supports here', attr: 'paint_supports', code: '4', colour: '#4c8dff' },
  'support-off': { label: 'No supports here', attr: 'paint_supports', code: '8', colour: '#e0524d' },
  'seam-on': { label: 'Seam here', attr: 'paint_seam', code: '4', colour: '#3fbf7f' },
  'seam-off': { label: 'No seam here', attr: 'paint_seam', code: '8', colour: '#e08a3c' },
  colour: { label: 'Filament', attr: 'paint_color', colour: '#c9a0ff' },
};
const family = k => PAINT[k].attr;
const num = v => +(+v).toFixed(3);
export function normalisePaint(p) {
  const out = {};
  for (const [model, list] of Object.entries(p || {})) {
    if (!/^[^/\\]+\.stl$/i.test(model) || !Array.isArray(list)) continue;
    const ok = list.filter(x => PAINT[x?.kind] && Array.isArray(x.faces) && (x.kind !== 'colour' || /^[\w.-]{1,80}$/.test(x.filament || ''))).slice(0, 60).map(x => ({
      kind: x.kind, ...(x.kind === 'colour' ? { filament: x.filament } : {}), faces: x.faces.filter(f => Array.isArray(f) && f.length === 4 && f.every(v => Number.isFinite(+v))).slice(0, 2000).map(f => f.map(num)) })).filter(x => x.faces.length);
    if (ok.length) out[model] = ok;
  }
  return out;
}
export const faceOf = (patch, off = [0, 0, 0]) => [...patch.centroid.map((c, i) => num(c + off[i])), num(patch.area)];
const same = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 0.3 && Math.abs(a[3] - b[3]) < Math.max(0.05, 0.03 * a[3]);
// paint (or with kind 'none' clear) faces; a face carries one of each family. Kind 'colour' without a filament takes only the color off
export function paintFaces(list, faces, kind, filament) {
  const out = (list || []).map(x => ({ ...x, faces: x.faces.filter(f => !(kind === 'none' || family(x.kind) === family(kind)) || !faces.some(g => same(f, g))) })).filter(x => x.faces.length);
  if (kind === 'none' || (kind === 'colour' && !filament)) return out;
  const into = out.find(x => x.kind === kind && x.filament === filament);
  if (into) into.faces.push(...faces); else out.push({ kind, ...(filament ? { filament } : {}), faces: [...faces] });
  return out;
}
// which patch each painted face is now: { byPatch: Map(patch id -> [entries]), lost: faces no longer on the model }
export function matchPaint(seg, list, off) {
  const now = seg.patches.map(p => faceOf(p, off)), byPatch = new Map(); let lost = 0;
  for (const x of list || []) for (const f of x.faces) {
    let best = -1, bd = 1; now.forEach((g, i) => { if (same(f, g)) { const d = Math.hypot(f[0] - g[0], f[1] - g[1], f[2] - g[2]); if (d < bd) { bd = d; best = i; } } });
    if (best < 0) { lost++; continue; }
    byPatch.has(best) ? byPatch.get(best).push(x) : byPatch.set(best, [x]);
  }
  return { byPatch, lost };
}
// Bambu's code for filament slot n (1-based) on a whole triangle: 1 "4", 2 "8", 3 "0C", 4 "1C", ...
export const colourCode = n => n < 3 ? (n * 4).toString(16) : (n - 3).toString(16).toUpperCase() + 'C';
// triangle index -> XML attributes
export function paintAttrs(seg, list, slotOf) {
  const { byPatch, lost } = matchPaint(seg, list), attrs = new Map();
  for (const [pid, xs] of byPatch) {
    const a = xs.map(x => { const slot = x.kind === 'colour' ? slotOf(x.filament) : 0; return x.kind === 'colour' ? (slot > 0 ? ` paint_color="${colourCode(slot)}"` : '') : ` ${PAINT[x.kind].attr}="${PAINT[x.kind].code}"`; }).join('');
    if (a) for (const f of seg.patches[pid].faces) attrs.set(f, a);
  }
  return { attrs, lost };
}
