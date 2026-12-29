// Calibration results (Phase 1e), shared by lib/calibration.js and lib/print-settings.js (kept apart so the two do not
// import each other). library/calibration.json: { "<key>": [{ date, filament, nozzle, roll, values }] }, newest first.
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const CAL_FILE = join(ROOT, 'library', 'calibration.json');
export const NOZZLE = 'x2d-0.4';
export const calKey = f => f?.brand && f?.line ? `${f.brand}/${f.line}`.toLowerCase() : f?.id;
export function loadCal() { try { return JSON.parse(readFileSync(CAL_FILE, 'utf8')); } catch { return {}; } }
// newest calibration that applies to this filament (its line's, or its own)
export function calibrationFor(f) { const c = loadCal(); return (c[calKey(f)] || c[f?.id] || [])[0] || null; }
// filament settings from a calibration (filamentLibrary puts them on top of the filament's own overrides)
export function overridesFromCal(entry) {
  const v = entry?.values || {}, o = {};
  if (v.temp) { o.nozzle_temperature = String(v.temp); o.nozzle_temperature_initial_layer = String(v.temp + 5 <= 300 ? v.temp + 5 : v.temp); }
  if (v.flow) o.filament_max_volumetric_speed = String(Math.round(v.flow * 0.9 * 10) / 10);   // 10 % under the fastest clean block
  return o;
}
