// Send a plate straight to the printer (roadmap Phase 3): export the project's plates (lib/plates.js build3mf, with the
// tuned settings), slice one plate with Bambu Studio's command line into a print-ready .gcode.3mf, read its estimates
// (time, grams and color per filament, filament changes), map the filaments to AMS trays, upload it to the printer over
// FTPS and start it over MQTT (viewer/printer.js). Slicing needs Bambu Studio, so it runs where it is installed (the PC),
// not on a server; "Print in Bambu" stays the way for everything else.
//   node lib/printsend.js prepare <slug> [plate]          slice and print the estimates (nothing sent)
//   node lib/printsend.js send <slug> <plate> [--no-ams] [--no-timelapse] [--map 0,1]   (sends: only when asked to)
//   node lib/printsend.js control pause|resume|stop|speed <1-4>|light on|off|nozzle <°C>|bed <°C>
//   node lib/printsend.js discover
import { execFile } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { join, basename, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { inflateRawSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { build3mf, loadLayout } from './plates.js';
import { BAMBU, runBambu } from './printability.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const canSlice = () => !!BAMBU;

// the few files we need out of a zip (stored or deflated entries)
export function unzipEntries(buf, want) {
  const out = {}; let e = buf.length - 22; while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('not a zip file');
  let p = buf.readUInt32LE(e + 16); const n = buf.readUInt16LE(e + 10);
  for (let i = 0; i < n; i++) {
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), nl = buf.readUInt16LE(p + 28), xl = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nl); p += 46 + nl + xl + cl;
    if (!want(name)) continue;
    const start = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28), data = buf.subarray(start, start + csize);
    out[name] = method === 8 ? inflateRawSync(data) : Buffer.from(data);
  }
  return out;
}

// group_id = the slicer's extruder: 0 = left, 1 = right on the X2D (physical_extruder_map 1,0; group 0's G-code heats T1, the left nozzle)
// estimates from a sliced .gcode.3mf: per plate time (s), grams, filaments [{ id, type, color, grams }], changes
export function readSliced(buf) {
  const files = unzipEntries(buf, n => n === 'Metadata/slice_info.config' || /^Metadata\/plate_\d+\.gcode$/.test(n)), xml = files['Metadata/slice_info.config']?.toString() || '';
  const plates = [];
  for (const m of xml.matchAll(/<plate>([\s\S]*?)<\/plate>/g)) {
    const body = m[1], meta = k => new RegExp(`key="${k}" value="([^"]*)"`).exec(body)?.[1], at = (s, k) => new RegExp(`${k}="([^"]*)"`).exec(s)?.[1];
    const index = +meta('index'), g = files[`Metadata/plate_${index}.gcode`]?.toString() || '';
    plates.push({
      plate: index, seconds: +meta('prediction') || 0, grams: +meta('weight') || 0, supports: meta('support_used') === 'true',
      filaments: [...body.matchAll(/<filament ([^>]*)\/>/g)].map(f => ({ id: +at(f[1], 'id'), type: at(f[1], 'type'), color: at(f[1], 'color'), grams: +at(f[1], 'used_g') || 0, nozzle: at(f[1], 'group_id') === '1' ? 'right' : 'left' })),
      objects: [...body.matchAll(/<object [^>]*name="([^"]*)"/g)].map(o => o[1]),
      changes: (g.match(/^; CP TOOLCHANGE START/gm) || []).length, layers: +(/total layer number: (\d+)/.exec(g.slice(0, 5000))?.[1] || 0),
    });
  }
  return plates;
}

// slice one plate (or all with plate 0) into projects/<slug>/_print/<slug>-plate<n>.gcode.3mf; reuses it while nothing changed
export function prepare(dir, plate = 1) {
  return new Promise(res => {
    if (!BAMBU) return res({ error: 'Bambu Studio is not installed here' });
    const layout = loadLayout(dir); if (!layout?.plates?.length) return res({ error: 'no plates yet: open the Plates view first' });
    if (plate < 1 || plate > layout.plates.length) return res({ error: `plate ${plate} does not exist (1-${layout.plates.length})` });
    const slug = basename(dir), outDir = join(dir, '_print'), name = `${slug}-plate${plate}.gcode.3mf`, out = join(outDir, name);
    let zip; try { zip = build3mf(dir, layout, { title: slug }).zip; } catch (e) { return res({ error: e.message }); }
    // same layout, same model files, same settings files -> same print file (the 3MF itself carries a timestamp)
    const inputs = [...new Set(layout.plates.flatMap(p => p.items.map(i => i.model)))].sort().map(m => { try { const st = statSync(join(dir, m)); return `${m}:${st.size}:${st.mtimeMs}`; } catch { return m; } });
    const libs = ['lib/bambu/project_settings.config', 'library/filaments.json', 'library/calibration.json', 'library/fit.json'].map(f => { try { return statSync(join(ROOT, f)).mtimeMs; } catch { return 0; } });
    const key = createHash('md5').update(JSON.stringify([layout, inputs, libs, plate, readFileSync(join(ROOT, 'package.json'), 'utf8')])).digest('hex'), keyFile = out + '.key';
    if (existsSync(out) && existsSync(keyFile) && readFileSync(keyFile, 'utf8') === key) { const buf = readFileSync(out); return res({ name, path: out, size: buf.length, md5: createHash('md5').update(buf).digest('hex'), plates: readSliced(buf), count: layout.plates.length, cached: true }); }
    const tmp = mkdtempSync(join(tmpdir(), 'shapes-send-')), src = join(tmp, slug + '.3mf'); writeFileSync(src, zip);
    runBambu(['--outputdir', tmp, '--slice', String(plate), '--export-3mf', 'out.gcode.3mf', src], { cwd: tmp, timeout: 600000, windowsHide: true }, err => {
      let result = null; try { result = JSON.parse(readFileSync(join(tmp, 'result.json'), 'utf8')); } catch {}
      const made = join(tmp, 'out.gcode.3mf');
      if (!existsSync(made) || (result && result.return_code !== 0)) { rmSync(tmp, { recursive: true, force: true }); return res({ error: result?.error_string || err?.message || 'the slicer wrote nothing' }); }
      mkdirSync(outDir, { recursive: true }); const buf = readFileSync(made); writeFileSync(out, buf); writeFileSync(keyFile, key);
      rmSync(tmp, { recursive: true, force: true });
      res({ name, path: out, size: buf.length, md5: createHash('md5').update(buf).digest('hex'), plates: readSliced(buf), count: layout.plates.length });
    });
  });
}

// filaments -> AMS trays: same type, on the nozzle it was sliced for, nearest color, each tray used once where possible; -1 = nothing fits
const rgb = h => [1, 3, 5].map(i => parseInt(String(h || '#888888').slice(i, i + 2), 16) || 0);
const dist = (a, b) => { const x = rgb(a), y = rgb(b); return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); };
const reaches = (f, t) => !t.side || !f.nozzle || t.side === f.nozzle;
export function autoMap(filaments, trays) {
  const used = new Set(), maxId = Math.max(0, ...filaments.map(f => f.id));
  const map = Array(maxId).fill(-1), why = [];
  for (const f of filaments) {
    const type = trays.filter(t => (t.type || '').toUpperCase().startsWith((f.type || '').toUpperCase().slice(0, 3))), same = type.filter(t => reaches(f, t));
    const pick = same.filter(t => !used.has(t.index)).sort((a, b) => dist(a.color, f.color) - dist(b.color, f.color))[0] || same.sort((a, b) => dist(a.color, f.color) - dist(b.color, f.color))[0];
    if (pick) { map[f.id - 1] = pick.index; used.add(pick.index); } else why.push(type.length ? `filament ${f.id} (${f.type}) was sliced for the ${f.nozzle} nozzle, but ${f.type} is only loaded on the ${type[0].side} one` : `no ${f.type} loaded for filament ${f.id}`);
  }
  return { map, why };
}

export async function send(dir, plate, { useAms = true, amsMapping, timelapse = true, bedLeveling = true } = {}) {
  const wrong = (await import('../viewer/printer-setup.js')).wrongModel(); if (wrong) return { ok: false, reason: wrong };
  const pr = await import('../viewer/printer.js'), prep = await prepare(dir, plate); if (prep.error) return { ok: false, reason: prep.error };
  const info = prep.plates.find(p => p.plate === plate) || prep.plates[0];
  const d = pr.details((await pr.currentReport(4000))?.report);
  if (d && /RUNNING|PAUSE|PREPARE/.test(d.state)) return { ok: false, reason: `the printer is busy (${d.state.toLowerCase()})` };
  let map = amsMapping;
  // without the AMS: the external spools, each on its own nozzle
  if (!map?.length) { const a = autoMap(info?.filaments || [], (d?.trays || []).filter(t => useAms || t.slot === 'ext')); if (a.why.length) return { ok: false, reason: a.why.join('; ') }; map = a.map; }
  // a spool cannot feed the other nozzle, and the G-code heats the one it was sliced for
  for (const f of info?.filaments || []) { const t = (d?.trays || []).find(t => t.index === map[f.id - 1]); if (t && !reaches(f, t)) return { ok: false, reason: `filament ${f.id} (${f.type}) was sliced for the ${f.nozzle} nozzle, but the spool you picked feeds the ${t.side} one` }; }
  await pr.upload(readFileSync(prep.path), prep.name);
  const r = await pr.startPrint({ name: prep.name, plate, useAms, amsMapping: map, dual: (d?.nozzles?.length ?? 2) > 1, timelapse, bedLeveling, md5: prep.md5 });
  if (r.ok) { const { noteSent } = await import('../viewer/printwatch.js'); noteSent(basename(dir)); }
  return { ...r, name: prep.name, plate: info, mapping: map };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2), flag = k => { const i = args.indexOf(k); if (i < 0) return false; args.splice(i, 1); return true; };
  const opt = k => { const i = args.indexOf(k); return i >= 0 ? args.splice(i, 2)[1] : null; };
  const [cmd, a1, a2] = args, dirOf = s => join(process.env.SHAPES_PROJECTS || join(ROOT, 'projects'), s || '');
  const { planCost, money } = await import('./cost.js');
  const show = p => `plate ${p.plate}: ${Math.floor(p.seconds / 3600)} h ${Math.round(p.seconds % 3600 / 60)} min, ${p.grams} g, costs about ${money(planCost(p).total)}, ${p.layers} layers, ${p.changes} filament changes; ${p.filaments.map(f => `${f.id}: ${f.type} ${f.color} ${f.grams} g (${f.nozzle})`).join(', ')}`;
  try {
    if (cmd === 'prepare' && a1) { const r = await prepare(dirOf(a1), +a2 || 1); if (r.error) throw new Error(r.error); console.log(`${r.path} (${Math.round(r.size / 1024)} KB${r.cached ? ', unchanged' : ''})`); for (const p of r.plates) console.log('  ' + show(p)); }
    else if (cmd === 'send' && a1 && a2) { const map = opt('--map'); const r = await send(dirOf(a1), +a2, { useAms: !flag('--no-ams'), timelapse: !flag('--no-timelapse'), amsMapping: map ? map.split(',').map(Number) : undefined }); console.log(r.ok ? `printing ${r.name} (AMS ${JSON.stringify(r.mapping)})` : 'not sent: ' + r.reason); }
    else if (cmd === 'control' && a1) { const { control } = await import('../viewer/printer.js'); const r = await control(a1, a2); console.log(r.ok ? 'done' : 'refused: ' + r.reason); }
    else if (cmd === 'discover') { const { discover } = await import('../viewer/printer.js'); const l = await discover(); console.log(l.length ? l.map(p => `${p.host}  ${p.model} ${p.name} ${p.serial} ${p.mode}`).join('\n') : 'no Bambu printer announced itself in 6 s'); }
    else console.log('usage: node lib/printsend.js prepare <slug> [plate] | send <slug> <plate> [--no-ams] [--no-timelapse] [--map 0,1] | control <action> [value] | discover');
  } catch (e) { console.error(e.message); process.exitCode = 1; }
  process.exit();
}
