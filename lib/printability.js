// Printability report for a project (roadmap Phase 1b): per part how it prints as it lies (overhangs, support,
// bed contact, a better way down, overhangs worth splitting off), per plate the filament changes, and with --slice
// the real numbers from Bambu Studio's command-line slicer (time, grams per filament, filament changes, layers).
//
//   node lib/printability.js <slug> [model.stl ...] [--slice] [--json]
//
// Parts are analysed in their STL orientation (that is how the plates print them: plates only turn about z).
// The geometry is lib/printability-core.js (also loadable by the page). Slicing needs Bambu Studio installed (the PC,
// not the server): the plates are exported to a temporary .3mf and sliced with `bambu-studio --slice 0`.
import { planCost } from './cost.js';
import { readFileSync, existsSync, statSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { analyze, suggestions, finish, strength, tradeoffs, FINISH_NAMES } from './printability-core.js';
import { cut } from './cut.js';
import { readStl, projectModels, loadLayout, build3mf } from './plates.js';
import { resolveSettings, PLATES, plateOf } from './print-core.js';
import { calibrationFor } from './calibration-data.js';
import { loadInventory, materialFor, nozzleCheck } from './inventory.js';
import { filamentLibrary, defaultFilament } from './print-settings.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// Bambu Studio's command line: the PC's install, a Mac's, or a Linux build (/opt/bambu-studio,
// the extracted AppImage; it runs under xvfb-run so the plate thumbnails render without a screen)
export const BAMBU = [process.env.BAMBU_STUDIO, 'C:/Program Files/Bambu Studio/bambu-studio.exe', '/Applications/BambuStudio.app/Contents/MacOS/BambuStudio', '/opt/bambu-studio/bin/bambu-studio'].find(p => p && existsSync(p)) || null;
export function runBambu(args, opts, cb) {
  if (process.platform !== 'linux') return execFile(BAMBU, args, opts, cb);
  const env = { ...process.env, ...opts.env, LD_LIBRARY_PATH: [dirname(BAMBU), process.env.LD_LIBRARY_PATH].filter(Boolean).join(':') };
  return existsSync('/usr/bin/xvfb-run') ? execFile('/usr/bin/xvfb-run', ['-a', BAMBU, ...args], { ...opts, env }, cb) : execFile(BAMBU, args, { ...opts, env }, cb);
}

const cache = new Map();   // file -> { mtime, a }
// a manifold's triangles as a flat xyz array (9 numbers a triangle), what analyze() reads
function meshPos(m) { const g = m.getMesh(), out = new Float32Array(g.numTri * 9); for (let t = 0; t < g.numTri; t++) for (let k = 0; k < 3; k++) { const i = g.triVerts[3 * t + k] * g.numProp; out.set([g.vertProperties[i], g.vertProperties[i + 1], g.vertProperties[i + 2]], t * 9 + k * 3); } return out; }
// shows: the model's show faces (project.json features with show: true); plateFinish: 'textured' | 'smooth'
export function analyzeModel(file, { shows = [], plateFinish = 'textured', loads = [], angle = 45 } = {}) {
  const mtime = statSync(file).mtimeMs, key = JSON.stringify([shows, plateFinish, loads, angle]), hit = cache.get(file);
  if (hit && hit.mtime === mtime && hit.key === key) return hit.a;
  const pos = readStl(file), a = analyze(pos, { angle });
  a.suggestions = suggestions(a);
  a.finish = finish(pos, shows, { plateFinish, support: a.support.volume });
  // strength (Phase 1d): narrow layers and thin walls; pieces marked "takes load" make it stricter
  const st = strength(pos, loads); a.strength = { necks: st.necks, thinShare: +st.thinShare.toFixed(3), loads: loads.length };
  a.suggestions.push(...st.suggestions);
  // one piece against the split each overhang suggestion proposes: cut it there for real (nothing written) and analyse
  // both halves as the cut lays them; at most two per part, and not on huge meshes
  // a turn that still leaves support is compared with splitting at the biggest overhang as well
  const turn = a.suggestions.find(x => x.kind === 'orient');
  if (turn && a.better && a.better.support > 300 && a.regions[0]) turn.region = a.regions[0];
  if (pos.length / 9 < 300000) for (const sg of a.suggestions.filter(x => (x.kind === 'split' || x.kind === 'orient') && x.region).slice(0, 2)) {
    try {
      const r = cut(dirname(file), basename(file), { axis: 'z', at: sg.region.from, connector: 'pegs', dry: true });
      const halves = r.halves.map(h => analyze(meshPos(h), { angle, orient: false }));
      const split = halves.reduce((t, h) => t + h.support.volume, 0);
      // grams saved are counted against the turned part when a turn is offered
      sg.compare = { one: +(a.support.volume / 1000).toFixed(2), split: +(split / 1000).toFixed(2), saved: +((a.support.volume - split) / 1000).toFixed(2),
        grams: +((Math.min(a.support.volume, sg.kind === 'orient' ? a.better.support : Infinity) - split) * (a.support.volume ? a.support.grams / a.support.volume : 0)).toFixed(1), parts: halves.length, pegs: r.pegs,
        halves: halves.map((h, k) => ({ size: h.size.map(v => +v.toFixed(1)), support: +(h.support.volume / 1000).toFixed(2), contact: Math.round(h.contact) })),
        ...(sg.kind === 'orient' ? { turned: +(a.better.support / 1000).toFixed(2) } : {}),
        worth: split < Math.min(a.support.volume, sg.kind === 'orient' ? a.better.support : Infinity) * 0.5 && Math.min(a.support.volume, sg.kind === 'orient' ? a.better.support : Infinity) - split > 500 };
    } catch (e) { sg.compare = { error: e.message }; }
  }
  // what each suggested turn costs in strength, finish or support (worked out on the turned part)
  try {
    a.tradeoffs = tradeoffs(pos, a, { shows, loads, plateFinish });
    const t1 = a.tradeoffs.find(t => t.why === 'support'); if (t1 && turn) turn.tradeoff = t1.text;
    const t2 = a.tradeoffs.find(t => t.why === 'finish'), fs = a.finish?.suggestions?.find(x => x.kind === 'orient' && x.down); if (t2 && fs) fs.tradeoff = t2.text;
  } catch (e) { a.tradeoffs = []; }
  if (a.finish) a.suggestions.unshift(...a.finish.suggestions.map(s => ({ ...s, kind: s.kind === 'split' ? 'split' : s.kind === 'orient' ? 'finish' : s.kind })));
  cache.set(file, { mtime, key, a });
  return a;
}
const featuresOf = dir => { try { return JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8')).features || {}; } catch { return {}; } };
const showFacesOf = dir => Object.fromEntries(Object.entries(featuresOf(dir)).map(([m, l]) => [m, (l || []).filter(x => x.show && x.normal)]));
const loadsOf = dir => Object.fromEntries(Object.entries(featuresOf(dir)).map(([m, l]) => [m, (l || []).filter(x => x.load).map(x => ({ center: x.center, size: x.size }))]));

// Filament changes per plate: parts print in their own filament; every layer where several filaments are present
// switches between them (the X2D has two nozzles, so two filaments switch nozzles; more go through the AMS), and any
// change needs a prime tower.
function plateChanges(layout, lib, defId) {
  return layout.plates.map((p, i) => {
    const per = new Map();
    for (const it of p.items) {
      const s = resolveSettings(layout, i, it), f = s.filament || defId, lh = Number(s.process?.layer_height || 0.2);
      const h = it._height || 0, cur = per.get(f) || { h: 0, lh };
      per.set(f, { h: Math.max(cur.h, h), lh: Math.min(cur.lh, lh) });
    }
    const hs = [...per.values()].map(v => v.h).sort((a, b) => b - a), lh = Math.min(...[...per.values()].map(v => v.lh), 0.2);
    let changes = 0;   // a layer with k filaments has k-1 changes: the slicer starts each layer with the last one used
    for (let k = 2; k <= hs.length; k++) changes += Math.round((hs[k - 1] - (hs[k] || 0)) / lh) * (k - 1);
    return { plate: i + 1, name: p.name || `Plate ${i + 1}`, filaments: [...per.keys()].map(id => lib[id]?.name || id), multiLayers: hs.length > 1 ? Math.round(hs[1] / lh) : 0, changes, primeTower: hs.length > 1 };
  });
}

// Bambu's slicer on the plates: per plate time, grams per filament, filament changes, layers.
export function slice(dir, layout) {
  return new Promise(res => {
    if (!BAMBU) return res({ error: 'Bambu Studio is not installed here' });
    const tmp = mkdtempSync(join(tmpdir(), 'shapes-slice-')), file = join(tmp, basename(dir) + '.3mf');
    try { writeFileSync(file, build3mf(dir, layout, { title: basename(dir) }).zip); } catch (e) { return res({ error: e.message }); }
    runBambu(['--outputdir', tmp, '--slice', '0', file], { cwd: tmp, timeout: 600000, windowsHide: true }, err => {
      const plates = [];
      for (const f of readdirSync(tmp).filter(f => /^plate_\d+\.gcode$/.test(f)).sort((a, b) => parseInt(a.slice(6)) - parseInt(b.slice(6)))) {
        const g = readFileSync(join(tmp, f), 'utf8'), head = g.slice(0, 4000), num = re => (re.exec(head)?.[1] || '').split(',').map(Number).filter(n => !isNaN(n));
        const t = /total estimated time: ([^\n;]+)/.exec(head)?.[1]?.trim() || /model printing time: ([^\n;]+)/.exec(head)?.[1]?.trim() || '';
        const grams = num(/total filament weight \[g\] : ([^\n]+)/), types = (/^; filament_type = ([^\n]+)/m.exec(g)?.[1] || '').split(';'), secs = (/(\d+)d/.exec(t)?.[1] || 0) * 86400 + (/(\d+)h/.exec(t)?.[1] || 0) * 3600 + (/(\d+)m/.exec(t)?.[1] || 0) * 60 + (/(\d+)s/.exec(t)?.[1] || 0) * 1;
        plates.push({ plate: parseInt(f.slice(6)), time: t, seconds: secs, grams, layers: num(/total layer number: (\d+)/)[0] || 0, changes: (g.match(/^; CP TOOLCHANGE START/gm) || []).length, cost: planCost({ seconds: secs, filaments: grams.map((gr, i) => ({ type: types[i] || 'PLA', grams: gr })) }) });
      }
      let result = null; try { result = JSON.parse(readFileSync(join(tmp, 'result.json'), 'utf8')); } catch {}
      rmSync(tmp, { recursive: true, force: true });
      if (!plates.length) return res({ error: result?.error_string || (err ? err.message : 'the slicer wrote no G-code') });
      res({ plates, error: result && result.return_code !== 0 ? result.error_string : null });
    });
  });
}

export async function report(dir, { models, doSlice = false } = {}) {
  const lib = filamentLibrary(), layout = loadLayout(dir);
  const defId = layout?.settings?.filament || defaultFilament(lib);
  const names = models?.length ? models : layout ? [...new Set(layout.plates.flatMap(p => p.items.map(i => i.model)))] : projectModels(dir);
  const parts = [], shows = showFacesOf(dir), loads = loadsOf(dir), plate = plateOf(layout), plateFinish = PLATES[plate].finish;
  // the overhang angle this filament handles, from its calibration plate (Phase 1e), else 45°
  const angle = Math.min(70, Math.max(30, calibrationFor(lib[defId])?.values?.overhang || 45));
  for (const m of names) {
    const f = join(dir, m); if (!existsSync(f)) continue;
    try { const a = analyzeModel(f, { shows: shows[m] || [], plateFinish, loads: loads[m] || [], angle }); parts.push({ model: m, ...a }); } catch (e) { parts.push({ model: m, error: e.message }); }
  }
  // material per part (Phase 1f): flexible → TPU, load-bearing → PETG; only when the part's filament is a different kind
  const inv = loadInventory(), feats = featuresOf(dir);
  for (const p of parts) {
    const pi = layout ? layout.plates.findIndex(pl => pl.items.some(it => it.model === p.model)) : -1;
    const it = pi >= 0 ? layout.plates[pi].items.find(i => i.model === p.model) : null, r = layout ? resolveSettings(layout, Math.max(0, pi), it) : {};
    const cur = lib[r.filament || defId], adv = materialFor(p.model, { features: feats[p.model] || [], lib, inv, calibrated: f => !!calibrationFor(f) });
    p.material = { current: cur?.id, type: cur?.type, ...adv };
    if (adv.want !== 'PLA' && !String(cur?.type || '').toUpperCase().startsWith(adv.want)) p.suggestions.push({ kind: 'material', text: `print it in ${adv.want}: ${adv.why}${adv.filament ? ` (${lib[adv.filament]?.name}${adv.onHand ? ', on hand' : ''}${adv.calibrated ? ', calibrated' : ''})` : ''}; join it to parts in other materials with screws, slots or snap fits, not by bonding` });
  }
  const used = layout ? [...new Set(layout.plates.flatMap((pl, pi) => pl.items.map(it => resolveSettings(layout, pi, it))).flatMap(r => [r.filament || defId, r.supportInterface]).filter(Boolean))] : [defId];
  const presets = layout ? [...new Set(layout.plates.flatMap((pl, pi) => pl.items.map(it => resolveSettings(layout, pi, it).preset)))] : [];
  const out = { parts, plates: [], slice: null, plate: { id: plate, ...PLATES[plate] }, angle, nozzles: nozzleCheck({ filaments: used.map(id => lib[id]).filter(Boolean), presets, inv }) };
  if (layout) {
    const h = Object.fromEntries(parts.map(p => [p.model, p.height || 0]));
    const l = { ...layout, plates: layout.plates.map(p => ({ ...p, items: p.items.map(it => ({ ...it, _height: h[it.model] ?? 0 })) })) };
    out.plates = plateChanges(l, lib, defId);
    if (doSlice) out.slice = await slice(dir, layout);
  }
  return out;
}

export function describe(r) {
  const lines = [], cm = v => (v / 1000).toFixed(1) + ' cm³';
  for (const p of r.parts) {
    if (p.error) { lines.push(`${p.model}: could not read (${p.error})`); continue; }
    lines.push(`${p.model}: ${p.size.map(v => v.toFixed(0)).join(' × ')} mm, ${cm(p.volume)}, bed contact ${p.contact.toFixed(0)} mm², overhang ${p.overhang.toFixed(0)} mm², support ~${cm(p.support.volume)} (~${p.support.grams.toFixed(1)} g)` +
      (p.finish ? `, show faces ${Math.round(p.finish.score * 100)} % on the plate (${p.finish.faces.map(f => `"${f.name}": ${f.area ? FINISH_NAMES[f.main] : 'not found'}`).join(', ')})` : ''));
    for (const s of p.suggestions) { lines.push(`  ! ${p.model}: ${s.text}`); if (s.tradeoff) lines.push(`      ${s.tradeoff}`); const c = s.compare; if (c && !c.error) lines.push(`      one piece ${c.one} cm³ of support${c.turned != null ? ` (${c.turned} turned)` : ''}, split at z ${+s.region.from.toFixed(1)} with pegs ${c.split} cm³ in ${c.parts} parts: ${c.worth ? `worth it, ~${c.grams} g less support` : 'not worth a second part'} (node lib/cut.js ${'<slug>'} ${p.model} z ${+s.region.from.toFixed(2)} --connector pegs)`); }
  }
  for (const pl of r.plates) if (pl.primeTower) lines.push(`${pl.name}: ${pl.filaments.join(' + ')}: ~${pl.multiLayers} layers print more than one filament, ~${pl.changes} filament changes and a prime tower (put parts of one filament on their own plate to avoid it)`);
  for (const n of r.nozzles || []) lines.push(`  ! nozzle: ${n.text}`);
  if (r.slice?.error && !r.slice.plates) lines.push(`slicing: ${r.slice.error}`);
  for (const s of r.slice?.plates || []) lines.push(`sliced plate ${s.plate}: ${s.time}, ${s.grams.map(g => g.toFixed(1) + ' g').join(' + ')}, ${s.layers} layers, ${s.changes} filament changes`);
  if (r.slice?.error && r.slice.plates) lines.push(`slicer: ${r.slice.error}`);
  return lines.join('\n');
}

if (process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('lib/printability.js')) {
  const args = process.argv.slice(2), flags = new Set(args.filter(a => a.startsWith('--'))), rest = args.filter(a => !a.startsWith('--'));
  const slug = rest[0], dir = slug && join(root, 'projects', slug);
  if (!dir || !existsSync(dir)) { console.log('usage: node lib/printability.js <slug> [model.stl ...] [--slice] [--json]'); process.exit(1); }
  const r = await report(dir, { models: rest.slice(1), doSlice: flags.has('--slice') });
  console.log(flags.has('--json') ? JSON.stringify(r, null, 1) : describe(r) || 'no models');
}
