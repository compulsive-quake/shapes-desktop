// Follows the bed for the printer panel's "Take the print out" countdown (math: lib/cooldown-core.js).
// printer.js calls track(report) on every message, cooldown(report) goes out with /printer/panel as details.cooldown.
// State: projects/_app/cooldown.json { job, types: filament types the job used, tau: last measured cooling, minutes }.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { releaseFor, fitTau, secondsTo, DEFAULT_TAU } from '../lib/cooldown-core.js';

const BUSY = /^(RUNNING|PAUSE|PREPARE|SLICING)$/, ENDED = /^(FINISH|FAILED)$/;
let FILE = '', s = { job: '', types: [], tau: null }, samples = [], live = null, at = null;   // at: when the bed reached the whole degree it reports now
export function initCooldown(projectsDir) {
  FILE = join(projectsDir, '_app', 'cooldown.json');
  try { s = { ...s, ...JSON.parse(readFileSync(FILE, 'utf8')) }; } catch {}
}
const save = () => { if (!FILE) return; try { mkdirSync(dirname(FILE), { recursive: true }); writeFileSync(FILE, JSON.stringify(s) + '\n'); } catch (e) { console.warn('cooldown:', e.message); } };

// Filament types feeding the hot nozzles now. Dual-nozzle printers: extruder.info[].snow = AMS id << 8 | slot
// (0xFE00 / 0xFF00 = external spool 254 / 255), temp's high 16 bits = target. Others: tray_now.
export function typesInUse(p) {
  const ext = id => ((p.vir_slot || []).find(v => +v.id === id) || (id === 254 ? p.vt_tray : null))?.tray_type;
  const tray = (a, t) => (p.ams?.ams || []).find(x => +x.id === a)?.tray?.find(x => +x.id === t)?.tray_type;
  const ex = p.device?.extruder?.info;
  if (Array.isArray(ex) && ex.length > 1) return ex.filter(e => (e.temp >>> 16) >= 150 && e.snow != null).map(e => { const a = e.snow >> 8, t = e.snow & 0xff; return a >= 254 ? ext(a) : tray(a, t); }).filter(Boolean);
  const n = p.ams?.tray_now == null ? NaN : +p.ams.tray_now;
  return [n === 254 ? ext(254) : n < 254 ? tray(n >> 2, n & 3) : null].filter(Boolean);
}

export function track(p, now = Date.now()) {
  if (!p?.gcode_state) return;
  if (BUSY.test(p.gcode_state)) {
    samples = []; live = null; at = null;
    const job = `${p.task_id || ''}|${p.subtask_name || ''}`;
    let ch = false;
    if (job !== s.job) { s = { ...s, job, types: [] }; ch = true; }
    if (p.gcode_state === 'RUNNING') for (const t of typesInUse(p)) if (!s.types.includes(t)) { s.types.push(t); ch = true; }
    if (ch) save();
    return;
  }
  if (+p.bed_target_temper > 0) { samples = []; return; }
  const temp = +p.bed_temper; if (!Number.isFinite(temp)) return;
  if (at?.temp !== temp) at = { temp, t: now };
  const last = samples.at(-1);
  if (last && now - last.t < 5000) return;
  samples.push({ t: now, temp }); if (samples.length > 400) samples.shift();
  const tau = fitTau(samples);
  if (tau) { live = tau; if (!s.tau || Math.abs(tau - s.tau) > 0.5) { s.tau = Math.round(tau * 10) / 10; save(); } }
}

// { phase: 'printing' (wait = after the print ends) | 'heating' (bed still on) | 'cooling' | 'ready', release, type, types, seconds, measured } or null
export function cooldown(p, now = Date.now()) {
  if (!p?.gcode_state || p.bed_temper == null) return null;
  const bed = +p.bed_temper, target = +p.bed_target_temper || 0, { type, temp: release } = releaseFor(s.types), tau = live || s.tau || DEFAULT_TAU;
  const out = { release, type, types: s.types, measured: !!(live || s.tau) };
  if (BUSY.test(p.gcode_state)) return p.gcode_state !== 'RUNNING' && p.gcode_state !== 'PAUSE' ? null : { ...out, phase: 'printing', seconds: secondsTo(Math.max(target, bed), release, tau) };
  if (!ENDED.test(p.gcode_state) && bed <= release) return null;   // idle and cool: nothing to say
  if (target > release) return { ...out, phase: 'heating', seconds: null };
  return bed <= release ? { ...out, phase: 'ready', seconds: 0 } : { ...out, phase: 'cooling', seconds: Math.max(0, secondsTo(bed, release, tau) - (at?.temp === bed ? Math.round((now - at.t) / 1000) : 0)) };
}
