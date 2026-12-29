// What to change after a print that went wrong (roadmap Phase 4): from the reasons in its print-log entry, the parts they
// belong to and the settings those parts have now, a list of fixes (what was applied for that print stays in its `fixed`). One with `set` can be applied with a click: it writes
// the settings onto those parts (or the project) in plates.json; what is set that way already is not offered again.
//   node lib/fixes.js <slug> [print id]             the fixes for that print (default: the newest that went wrong)
//   node lib/fixes.js <slug> <print id> apply <fix id>
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadLog, updateEntry, REASONS } from './printlog.js';
import { loadLayout, saveLayout, readStl, projectsDir } from './plates.js';
import { resolveSettings, PRESETS, PROCESS_KEYS, plateOf } from './print-core.js';
import { filamentLibrary, defaultFilament } from './print-settings.js';
import { analyze } from './printability-core.js';

const short = m => m.replace(/\.stl$/i, '');
const names = l => l.length > 3 ? `${l.slice(0, 3).map(short).join(', ')} and ${l.length - 3} more` : l.map(short).join(', ');
const label = p => Object.entries(p).map(([k, v]) => `${(PROCESS_KEYS[k]?.label || k).toLowerCase()} ${PROCESS_KEYS[k]?.names?.[v] || v.replace(/_/g, ' ')}`).join(', ');
const next = (key, v, d) => { const o = PROCESS_KEYS[key].options, i = o.indexOf(String(v ?? d)); return o[Math.min(o.length - 1, (i < 0 ? o.indexOf(d) : i) + 1)]; };

// the models an entry blames for each reason: a part with its own reasons or result counts for itself, the plate's reasons
// for every part that was not marked fine
function blame(e) {
  const by = {}, add = (r, m) => { (by[r] ||= new Set()).add(m); };
  for (const m of e.models || []) { const it = e.items?.[m]; for (const r of it?.reasons || []) add(r, m); if (it?.result !== 'ok' && !it?.reasons?.length) for (const r of e.reasons || []) add(r, m); }
  for (const r of e.reasons || []) by[r] ||= new Set();
  return by;
}
// cm³ of support the part needs as it lies
function supportOf(dir, m) { try { return analyze(readStl(join(dir, m)), { orient: false }).support.volume / 1000; } catch { return 0; } }

export function fixesFor(dir, e) {
  if (!e || e.pending || (e.result === 'ok' && !(e.reasons || []).length && !Object.values(e.items || {}).some(i => i.reasons?.length))) return [];
  const L = loadLayout(dir), lib = filamentLibrary(), out = [], by = blame(e);
  // the copies of a model as they are set now: its plate's first, else any
  const items = m => (L?.plates || []).flatMap((p, pi) => p.items.map((it, k) => ({ it, pi, k }))).filter(x => x.it.model === m);
  const now = m => { const x = items(m)[0]; return x ? resolveSettings(L, x.pi, x.it) : null; };
  const filOf = m => lib[now(m)?.filament || L?.settings?.filament || defaultFilament(lib)];
  const say = (reason, id, text, extra = {}) => e.fixed?.[`${reason}:${id}`] || out.push({ id: `${reason}:${id}`, reason, text, ...extra });
  // a settings change for the parts that do not have it yet; want(current) -> { preset?, process? } or null
  const set = (reason, id, models, want, text) => {
    const change = {}; for (const m of models) { const r = now(m); if (!r) continue; const w = want(r, m); if (!w) continue; const p = Object.fromEntries(Object.entries(w.process || {}).filter(([k, v]) => String(r.process[k] ?? '') !== String(v))); if ((w.preset && w.preset !== r.preset) || Object.keys(p).length) change[m] = { ...(w.preset && w.preset !== r.preset ? { preset: w.preset } : {}), ...(Object.keys(p).length ? { process: p } : {}) }; }
    const l = Object.keys(change); if (l.length) { const c = change[l[0]]; say(reason, id, text.replace('%', names(l)), { models: l, set: change, does: [c.preset && `${PRESETS[c.preset].name} preset`, c.process && label(c.process)].filter(Boolean).join(', ') }); }
    return l.length;
  };
  const stronger = r => r.preset !== 'strong' ? { preset: 'strong' } : { process: { wall_loops: next('wall_loops', r.process.wall_loops, '4'), sparse_infill_density: next('sparse_infill_density', r.process.sparse_infill_density, '40%') } };
  for (const [reason, ms] of Object.entries(by)) {
    const models = [...ms].filter(m => existsSync(join(dir, m)));
    if (reason === 'warped' || reason === 'first-layer' || reason === 'spaghetti') {
      const wide = reason === 'warped' ? '8' : '5';
      set(reason, 'brim', models, r => r.process.brim_type === 'outer_only' && +(r.process.brim_width || 5) >= +wide ? null : { process: { brim_type: 'outer_only', brim_width: wide } }, `Print % with a ${wide} mm brim, so ${reason === 'warped' ? 'the corners hold' : 'it stays on the plate'}`);
      if (reason === 'spaghetti') set(reason, 'support', models, (r, m) => r.process.enable_support === '0' && supportOf(dir, m) > 0.3 ? { process: { enable_support: '1' } } : null, 'Turn supports on for %: it has overhangs over air and prints without them');
      const pla = models.some(m => /^PLA/i.test(filOf(m)?.type || ''));
      say(reason, 'clean', reason === 'warped' ? `Wash the plate (warm water, dish soap) and keep the door shut${pla && plateOf(L) !== 'supertack' ? '; PLA also holds better on a SuperTack plate' : ''}` : 'Wash the plate with dish soap and let the printer level the bed again before the next try');
    }
    if (reason === 'layer-split' || reason === 'snapped' || reason === 'weak') {
      set(reason, 'strong', models, stronger, reason === 'weak' ? 'Make % stiffer' : 'Make % stronger');
      if (reason !== 'weak') say(reason, 'turn', 'Lay the part so the force runs along the layers, not across them: mark the piece with ⚡ Takes load (Pieces) and look at the Strength view');
      const petg = models.filter(m => /^PLA/i.test(filOf(m)?.type || '')); if (reason === 'snapped' && petg.length) say(reason, 'petg', `${names(petg)} is PLA, which is brittle: PETG bends before it breaks`);
    }
    if (reason === 'support-scar') {
      const pe = models.filter(m => /^(PETG|ABS|ASA)/i.test(filOf(m)?.type || '')), pla = Object.values(lib).find(f => /^PLA/i.test(f.type) && (f.id === 'pla' || f.default)) || Object.values(lib).find(f => /^PLA/i.test(f.type));
      if (pe.length && pla && L && !L.settings?.supportInterface) say(reason, 'interface', `Print the support's touching layers in ${pla.name}: it peels off ${filOf(pe[0]).type} cleanly`, { project: { supportInterface: pla.id }, does: `support interface ${pla.name} for the whole project` });
      say(reason, 'show', 'Mark the faces that matter with ☆ Show face (Pieces): the printability report then finds a way to lay the part that keeps support off them');
    }
    if (reason === 'bad-surface') set(reason, 'fine', models, r => ({ preset: r.preset === 'standard' || r.preset === 'draft' ? 'fine' : undefined, process: { seam_position: 'back' } }), 'Print % finer, with the seam at the back');
    if (reason === 'stringing') say(reason, 'dry', `Dry the filament${[...new Set(models.map(m => filOf(m)?.type).filter(Boolean))].length ? ` (${[...new Set(models.map(m => filOf(m)?.type).filter(Boolean))].join(', ')})` : ''}: wet filament strings. The printer panel can dry it in the AMS. If it still strings, run the calibration plate for its temperature`);
    if (reason === 'clog') say(reason, 'flow', 'Dry the filament, then run the calibration plate: its flow blocks find the fastest speed that still prints solid');
    if (reason === 'fit-tight' || reason === 'fit-loose') say(reason, 'fit', `Print the fit coupon from the calibration plate, or ${reason === 'fit-tight' ? 'raise' : 'lower'} the fit clearance by 0.05 mm: parts made with lib/hardware.js follow it when their script runs again`);
  }
  return out;
}

// writes one fix into plates.json; returns what changed
export function applyFix(dir, e, id) {
  const f = fixesFor(dir, e).find(x => x.id === id); if (!f?.set && !f?.project) throw new Error('that fix is not open any more');
  const L = loadLayout(dir);
  if (f.project) L.settings = { ...(L.settings || {}), ...f.project };
  for (const [m, s] of Object.entries(f.set || {})) for (const p of L.plates) for (const it of p.items) if (it.model === m) it.settings = { ...(it.settings || {}), ...(s.preset ? { preset: s.preset } : {}), process: { ...(it.settings?.process || {}), ...(s.process || {}) } };
  saveLayout(dir, L); updateEntry(dir, e.id, { fixed: { ...(e.fixed || {}), [f.id]: `${f.does}${f.models ? ` on ${names(f.models)}` : ''}` } }); return f;
}

if (resolve(process.argv[1] || '') === fileURLToPath(import.meta.url)) {
  const [slug, id, cmd, fix] = process.argv.slice(2), dir = slug && join(projectsDir, slug);
  if (!dir || !existsSync(dir)) { console.log('node lib/fixes.js <slug> [print id] [apply <fix id>]'); process.exit(1); }
  const l = loadLog(dir).prints, e = id ? l.find(p => p.id === id) : l.find(p => !p.pending && (p.result !== 'ok' || p.reasons.length));
  if (!e) console.log('no print that went wrong');
  else if (cmd === 'apply') { try { const f = applyFix(dir, e, fix); console.log(`set: ${f.does}${f.models ? ` on ${f.models.join(', ')}` : ''}`); } catch (x) { console.log('error: ' + x.message); process.exit(1); } }
  else { console.log(`${e.at.slice(0, 16)} plate ${e.plate ?? '?'} (${e.id}): ${e.reasons.map(r => REASONS[r]).join(', ') || e.result}`); for (const f of fixesFor(dir, e)) console.log(`- ${f.text}${f.does ? `  [${f.does}; apply ${f.id}]` : ''}`); }
}
