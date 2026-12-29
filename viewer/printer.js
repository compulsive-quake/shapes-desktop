// the user's Bambu printer on the LAN: a camera frame (RTSPS on port 322, grabbed with ffmpeg) and the live status report
// (MQTT over TLS on port 8883, user "bblp", password = the access code from the printer's screen). Works in cloud mode with
// "LAN Only Liveview" switched on; no Developer Mode needed for reading.
// Config (from the environment or the repo's .env): BAMBU_HOST, BAMBU_ACCESS_CODE, optional BAMBU_SERIAL (found by itself otherwise).
//
//   GET /printer/status     -> { configured, connected, summary, updated }   (summary is the text the chat gets)
//   GET /printer/snapshot   -> image/jpeg, one camera frame
// Command line, for the chat agent (no HTTP auth in the way):
//   node viewer/printer.js status
//   node viewer/printer.js snapshot out.jpg
import { describe, describeText } from './hms.js';
import { track, cooldown } from './cooldown.js';
import mqtt from 'mqtt';
import { DESKTOP } from './desktop.js';
import { loadPrinter, relocate, handleSetup } from './printer-setup.js';
import { spawn } from 'node:child_process';
import { writeFileSync, readFileSync, mkdirSync, renameSync, existsSync, statSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

try { process.loadEnvFile(fileURLToPath(new URL('../.env', import.meta.url))); } catch {}
if (DESKTOP) loadPrinter();   // the desktop app keeps the printer in projects/_app/private/printer.json
const cfg = () => ({ host: process.env.BAMBU_HOST || '', code: process.env.BAMBU_ACCESS_CODE || '', serial: process.env.BAMBU_SERIAL || '' });
export const configured = () => !!(cfg().host && cfg().code);

// ---- the camera picture: 4:3 and blocked zones (2.30.0; outlines 2.31.0) ----
// The X2D's camera sees 4:3 but sends (and records) it squeezed into 1920x1080. Every picture Shapes makes or keeps is
// scaled back to 4:3 (1440 x 1080, or the live view's smaller size), then the blocked zones the user drew (a mirror, a
// window) are laid over it in black before anything leaves ffmpeg: the live view, snapshots, the monitor's layer
// frames, downloaded timelapses. projects/_app/camera-mask.json { zones: [{ pts: [[x, y], ...] }] } (fractions of the
// 4:3 picture; old { x, y, w, h } boxes are read as four points) and camera-mask.png, the same zones as a 1440 x 1080
// picture (black where blocked, transparent elsewhere) drawn by the page and used by ffmpeg's overlay.
let maskFile = '', maskPng = '';
export function initCameraMask(projectsDir) { maskFile = join(projectsDir, '_app', 'camera-mask.json'); maskPng = join(projectsDir, '_app', 'camera-mask.png'); }
const clamp01 = v => Math.max(0, Math.min(1, +v || 0));
const asPoly = z => Array.isArray(z?.pts) ? z.pts.map(p => [clamp01(p[0]), clamp01(p[1])])
  : z && 'w' in z ? [[z.x, z.y], [z.x + z.w, z.y], [z.x + z.w, z.y + z.h], [z.x, z.y + z.h]].map(p => [clamp01(p[0]), clamp01(p[1])]) : [];
export function cameraMask() {
  try { const z = JSON.parse(readFileSync(maskFile, 'utf8')).zones; return { zones: (Array.isArray(z) ? z : []).map(z => ({ pts: asPoly(z) })).filter(z => z.pts.length >= 3) }; } catch { return { zones: [] }; }
}
// the mask picture is drawn here from the zones (not taken from the page, so any client, an old page or an old box
// format all give the same result): 1440 x 1080 RGBA PNG, black and opaque inside any zone, transparent elsewhere
const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = b => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const t = Buffer.from(type), len = Buffer.alloc(4), crc = Buffer.alloc(4); len.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(Buffer.concat([t, data]))); return Buffer.concat([len, t, data, crc]); };
export function maskPicture(zones, W = 1440, H = 1080) {
  const raw = Buffer.alloc((W * 4 + 1) * H);   // filter byte 0 per row, then RGBA (all zero = transparent)
  for (const z of zones) {
    const pts = z.pts.map(p => [p[0] * W, p[1] * H]);
    for (let y = 0; y < H; y++) {
      const yc = y + 0.5, xs = [];
      for (let i = 0; i < pts.length; i++) {
        const [x0, y0] = pts[i], [x1, y1] = pts[(i + 1) % pts.length];
        if ((y0 <= yc && y1 > yc) || (y1 <= yc && y0 > yc)) xs.push(x0 + (yc - y0) / (y1 - y0) * (x1 - x0));
      }
      xs.sort((a, b) => a - b);
      for (let i = 0; i + 1 < xs.length; i += 2) {
        const a = Math.max(0, Math.floor(xs[i] - 1)), b = Math.min(W, Math.ceil(xs[i + 1] + 1));   // a pixel wider each side: no edge slips through
        for (let x = a; x < b; x++) raw[y * (W * 4 + 1) + 1 + x * 4 + 3] = 255;
      }
    }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
// the zones are there: make sure the picture is too, and newer than the zones file
const hasMask = () => {
  try {
    const zones = cameraMask().zones; if (!maskPng || !zones.length) return false;
    if (!existsSync(maskPng) || statSync(maskPng).mtimeMs < statSync(maskFile).mtimeMs) writeFileSync(maskPng, maskPicture(zones));
    return true;
  } catch (e) { console.error('camera mask:', e.message); return false; }
};
export function setCameraMask(zones) {
  const clean = (Array.isArray(zones) ? zones : []).slice(0, 40).map(z => ({ pts: asPoly(z).slice(0, 200) })).filter(z => z.pts.length >= 3);
  mkdirSync(dirname(maskFile), { recursive: true }); writeFileSync(maskFile, JSON.stringify({ zones: clean, at: new Date().toISOString() }, null, 1));
  if (clean.length) writeFileSync(maskPng, maskPicture(clean));
  if (liveFf) { try { liveFf.kill(); } catch {} }   // the live view restarts with the new zones (start() builds its arguments again)
  return { zones: clean };
}
// ffmpeg arguments after the camera's (or the file's) own -i: the mask picture as a second input, then the filter. The
// mask is ONE frame that overlay repeats: with -loop 1 it was a 25 fps video of its own, and when the camera's clock
// jumped (during a print the X2D's leapt 11 hours, several times a minute) ffmpeg made every mask frame in between, stopped reading the
// camera and froze the picture (found 2026-12-22). `live` also numbers the camera's frames instead of using its clock.
export function cameraArgs(height = 1080, live = false) {
  const h = Math.round(height / 2) * 2, w = Math.round(h * 4 / 3 / 2) * 2;
  const clock = live ? 'setpts=N/30/TB,' : '';
  if (!hasMask()) return ['-vf', `${clock}scale=${w}:${h}`];
  return ['-i', maskPng, '-filter_complex', `[0:v]${clock}scale=${w}:${h}[v];[1:v]scale=${w}:${h}:flags=neighbor,format=rgba[m];[v][m]overlay=format=auto[out]`, '-map', '[out]'];
}
export function maskMedia(src, out = src) {
  return new Promise((ok, fail) => {
    const video = /\.(mp4|avi|mov)$/i.test(src), tmp = out + '.part' + (video ? '.mp4' : '.jpg');
    const args = ['-y', '-loglevel', 'error', '-i', src, ...cameraArgs(), ...(video ? ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an'] : ['-q:v', '3']), tmp];
    const ff = spawn('ffmpeg', args);
    ff.on('error', fail);
    ff.on('close', code => { if (code) return fail(new Error('ffmpeg ' + code)); try { renameSync(tmp, out); ok(out); } catch (e) { fail(e); } });
  });
}

// ---- status: one MQTT connection kept open; reports can be partial, so they are merged into one object ----
let client = null, report = {}, serial = '', updated = 0, waiters = [], stateHook = null;
export const onStateChange = fn => { stateHook = fn; };   // called as soon as the printer pushes another state or job name
const pending = new Map();   // sequence_id -> resolve, for commands waiting on the printer's answer
const merge = (a, b) => { for (const [k, v] of Object.entries(b)) a[k] = v && typeof v === 'object' && !Array.isArray(v) && a[k] && typeof a[k] === 'object' && !Array.isArray(a[k]) ? merge(a[k], v) : v; return a; };
function connect() {
  if (client || !configured()) return;
  const { host, code } = cfg();
  serial = cfg().serial;
  client = mqtt.connect(`mqtts://${host}:8883`, { username: 'bblp', password: code, rejectUnauthorized: false, reconnectPeriod: 10000, connectTimeout: 8000 });
  client.on('connect', () => { client.subscribe(serial ? `device/${serial}/report` : 'device/+/report'); if (serial) pushall(); });
  client.on('message', (topic, msg) => {
    let j; try { j = JSON.parse(msg); } catch { return; }
    if (!serial) { serial = topic.split('/')[1]; pushall(); }
    for (const v of Object.values(j)) { const w = v && typeof v === 'object' && pending.get(String(v.sequence_id)); if (w && v.command !== 'push_status') { pending.delete(String(v.sequence_id)); w(v); } }   // a command's answer
    if (!j.print) return;
    const was = report.gcode_state + '|' + report.subtask_name;
    merge(report, j.print); updated = Date.now();
    try { track(report); } catch (e) { console.warn('cooldown:', e.message); }
    if (stateHook && report.gcode_state && report.gcode_state + '|' + report.subtask_name !== was) setTimeout(stateHook, 0);   // a job started, paused or ended
    if (Object.keys(report).length > 40) { for (const w of waiters) w(); waiters = []; }
  });
  client.on('error', e => console.warn('printer mqtt:', e.message));
  if (DESKTOP) client.on('close', () => relocate().catch(() => {}));   // gone: a new address?
}
// another printer, or the same one at another address (printer-setup.js)
export function reconnect() {
  const c = client; client = null; report = {}; serial = ''; updated = 0;
  if (c) { c.removeAllListeners(); c.on('error', () => {}); c.end(true); }
  connect();
}
const pushall = () => client?.publish(`device/${serial}/request`, JSON.stringify({ pushing: { sequence_id: String(Date.now()), command: 'pushall' } }));
// The latest full report; waits up to `ms` for the first one after (re)connecting.
async function latest(ms = 6000) {
  connect();
  if (Object.keys(report).length > 40) return report;
  await new Promise(r => { waiters.push(r); setTimeout(r, ms); });
  return report;
}

// the merged report for the print watcher (viewer/printwatch.js): connects if needed, never waits long
// the printer's own storage over FTPS (port 990, user bblp, the access code): timelapses live in /timelapse
export async function ftpClient() {
  const { Client } = (await import('basic-ftp')).default ?? await import('basic-ftp');
  const { host, code } = cfg(), c = new Client(30000);
  await c.access({ host, port: 990, user: 'bblp', password: code, secure: 'implicit', secureOptions: { rejectUnauthorized: false } });
  return c;
}
export async function currentReport(ms = 4000) { if (!configured()) return null; const p = await latest(ms); return { report: p, updated, connected: !!client?.connected }; }

const SPEED = { 1: 'silent', 2: 'standard', 3: 'sport', 4: 'ludicrous' };
const hex = n => (Number(n) >>> 0).toString(16).toUpperCase().padStart(8, '0');
// Plain-text digest of the report for Claude: job, progress, temperatures, filament, errors.
export function summarize(p) {
  if (!p || !p.gcode_state) return 'no status from the printer yet';
  const L = [];
  L.push(`state ${p.gcode_state}` + (p.subtask_name ? `, job "${p.subtask_name}"` : '') + (p.total_layer_num ? `, layer ${p.layer_num}/${p.total_layer_num}` : '') + `, ${p.mc_percent ?? 0}%` + (p.mc_remaining_time ? `, ${p.mc_remaining_time} min left` : ''));
  if (p.fail_reason && p.fail_reason !== '0') L.push(`fail_reason ${p.fail_reason} (0x${hex(p.fail_reason)})`);
  if (p.print_error) L.push(`print_error ${p.print_error} (0x${hex(p.print_error)})`);
  if (p.mc_print_error_code && p.mc_print_error_code !== '0') L.push(`mc_print_error_code ${p.mc_print_error_code}`);
  const hms = (p.hms || []).map(h => `HMS_${hex(h.attr).slice(0, 4)}_${hex(h.attr).slice(4)}_${hex(h.code).slice(0, 4)}_${hex(h.code).slice(4)}`);
  L.push(hms.length ? `HMS: ${hms.map(describeText).join('; ')}` : 'no HMS errors');
  const ex = p.device?.extruder?.info;
  // extruder temp packs two numbers: low 16 bits = current °C, high 16 bits = target °C (0x0028002D = 45 °C heading for 40)
  if (Array.isArray(ex) && ex.length > 1) L.push('nozzles: ' + ex.map(e => `${e.id === 0 ? 'right' : 'left'} ${e.temp & 0xffff} °C / target ${e.temp >>> 16} °C`).join(', ') + ` (${p.nozzle_diameter} mm ${p.nozzle_type || ''})`);
  else L.push(`nozzle ${p.nozzle_temper} °C / target ${p.nozzle_target_temper} °C (${p.nozzle_diameter} mm ${p.nozzle_type || ''})`);
  L.push(`bed ${p.bed_temper} °C / target ${p.bed_target_temper} °C` + (p.chamber_temper != null ? `, chamber ${p.chamber_temper} °C` : ''));
  L.push(`fans: part ${p.cooling_fan_speed}, aux ${p.big_fan1_speed}, chamber ${p.big_fan2_speed} (0-15); speed ${SPEED[p.spd_lvl] || p.spd_lvl} ${p.spd_mag}%`);
  const trays = [];
  for (const a of p.ams?.ams || []) for (const t of a.tray || []) if (t.tray_type) trays.push(`AMS ${Number(a.id) + 1} slot ${Number(t.id) + 1}: ${t.tray_type}${t.tray_sub_brands ? ' ' + t.tray_sub_brands : ''} #${(t.tray_color || '').slice(0, 6)} (${t.nozzle_temp_min}-${t.nozzle_temp_max} °C)`);
  for (const v of p.vir_slot || []) if (v.tray_type) trays.push(`external spool: ${v.tray_type}${v.tray_sub_brands ? ' ' + v.tray_sub_brands : ''} #${(v.tray_color || '').slice(0, 6)}`);
  if (trays.length) L.push('filament loaded: ' + trays.join('; '));
  for (const a of p.ams?.ams || []) if (a.humidity_raw) L.push(`AMS ${Number(a.id) + 1}: ${a.temp} °C, humidity ${a.humidity_raw}%`);
  return L.join('\n');
}
// the report as plain fields for the status panel (the pill in the viewer's top bar)
export function details(p) {
  if (!p || !p.gcode_state) return null;
  const ex = p.device?.extruder?.info, nozzles = Array.isArray(ex) && ex.length > 1
    ? ex.map(e => ({ side: e.id === 0 ? 'right' : 'left', temp: e.temp & 0xffff, target: e.temp >>> 16 }))
    : [{ side: '', temp: Math.round(+p.nozzle_temper || 0), target: Math.round(+p.nozzle_target_temper || 0) }];
  const trays = [];
  for (const a of p.ams?.ams || []) for (const t of a.tray || []) if (t.tray_type) trays.push({ slot: String.fromCharCode(65 + Number(a.id)) + (Number(t.id) + 1), type: t.tray_type, name: t.tray_sub_brands || '', color: '#' + (t.tray_color || '888888').slice(0, 6), remain: t.remain >= 0 ? +t.remain : null, active: String(p.ams?.tray_now) === String(Number(a.id) * 4 + Number(t.id)) });
  for (const t of trays) { const [a, n] = [t.slot.charCodeAt(0) - 65, +t.slot.slice(1) - 1]; t.index = a * 4 + n; }   // what ams_mapping uses
  // which nozzle each AMS feeds (dual-nozzle printers): bits 8-11 of the AMS's info, extruder 0 = right, 1 = left (found on the X2D 2026-12-17:
  // info 11002103 on the AMS that feeds the left nozzle); single-nozzle printers leave it ''
  const dual = Array.isArray(ex) && ex.length > 1, sideOf = id => id === 0 ? 'right' : id === 1 ? 'left' : '';
  const amsSide = {}; for (const a of p.ams?.ams || []) amsSide[a.id] = dual && a.info ? sideOf((parseInt(a.info, 16) >> 8) & 0xf) : '';
  for (const t of trays) t.side = amsSide[String(t.slot.charCodeAt(0) - 65)] || '';
  // the AMS units themselves: humidity (%, humidity_raw; the 1-5 'humidity' is the old level), temperature, drying
  const ams = (p.ams?.ams || []).map(a => ({ id: +a.id, name: 'AMS ' + String.fromCharCode(65 + Number(a.id)), side: amsSide[a.id] || '', humidity: a.humidity_raw != null && a.humidity_raw !== '' ? +a.humidity_raw : null, level: a.humidity != null ? +a.humidity : null, temp: a.temp != null ? +a.temp : null,
    drying: (+a.dry_time || 0) > 0, dryMinutes: +a.dry_time || 0, dryTemp: a.dry_setting?.dry_temperature > 0 ? a.dry_setting.dry_temperature : null, dryFilament: a.dry_setting?.dry_filament || '', dryBlocked: (a.dry_sf_reason || []).length ? a.dry_sf_reason : null, canDry: a.dry_setting != null }));
  // external spools: 254 feeds the left nozzle, 255 the right one on dual-nozzle printers (X2D: the right nozzle's current source was 255)
  for (const v of p.vir_slot || []) if (v.tray_type) trays.push({ index: +v.id || 254, slot: 'ext', side: dual ? (+v.id === 254 ? 'left' : +v.id === 255 ? 'right' : '') : '', type: v.tray_type, name: v.tray_sub_brands || '', color: '#' + (v.tray_color || '888888').slice(0, 6), remain: null, active: false });
  const hex8 = n => (Number(n) >>> 0).toString(16).toUpperCase().padStart(8, '0');
  return {
    state: p.gcode_state, job: p.subtask_name || '', file: p.gcode_file || '', percent: +p.mc_percent || 0, remaining: +p.mc_remaining_time || 0,
    layer: +p.layer_num || 0, layers: +p.total_layer_num || 0, stage: p.stg_cur ?? null,
    nozzles, bed: { temp: Math.round(+p.bed_temper || 0), target: Math.round(+p.bed_target_temper || 0) }, chamber: p.chamber_temper != null ? Math.round(+p.chamber_temper) : null,
    fans: { part: +p.cooling_fan_speed || 0, aux: +p.big_fan1_speed || 0, chamber: +p.big_fan2_speed || 0 }, speed: SPEED[p.spd_lvl] || String(p.spd_lvl ?? ''), nozzle: `${p.nozzle_diameter || ''} mm ${p.nozzle_type || ''}`.trim(),
    cooldown: cooldown(p),   // when the plate is cool enough to take the print out
    trays, ams, hms: (p.hms || []).map(h => `HMS_${hex8(h.attr).slice(0, 4)}_${hex8(h.attr).slice(4)}_${hex8(h.code).slice(0, 4)}_${hex8(h.code).slice(4)}`),
    hmsText: (p.hms || []).map(h => describe(`HMS_${hex8(h.attr).slice(0, 4)}_${hex8(h.attr).slice(4)}_${hex8(h.code).slice(0, 4)}_${hex8(h.code).slice(4)}`)),
    error: p.print_error && p.print_error !== 0 ? hex8(p.print_error) : null,
  };
}
export async function panel() {
  if (!configured()) return { configured: false };
  const p = await latest(3000);
  return { configured: true, connected: !!client?.connected, updated, details: details(p) };
}
export async function status() {
  if (!configured()) return { configured: false };
  const p = await latest();
  return { configured: true, connected: !!client?.connected, serial, updated, summary: summarize(p) };
}

// ---- control (roadmap Phase 3): commands over the same MQTT connection; each waits for the printer's answer ----
// Works in cloud mode (the chamber light answered success, 2026-12-17); Bambu's newer firmware may refuse some commands
// without Developer Mode: a refused or unanswered command comes back as { ok: false, reason }.
export async function command(section, body, { wait = 6000 } = {}) {
  if (!configured()) throw new Error('printer not configured (BAMBU_HOST / BAMBU_ACCESS_CODE)');
  await latest(4000); if (!client?.connected || !serial) throw new Error('not connected to the printer');
  const seq = String(Date.now() % 1e9 + Math.floor(Math.random() * 1000));
  const answer = new Promise(r => { pending.set(seq, r); setTimeout(() => { if (pending.delete(seq)) r(null); }, wait); });
  client.publish(`device/${serial}/request`, JSON.stringify({ [section]: { sequence_id: seq, ...body } }));
  const a = await answer;
  if (!a) return { ok: false, reason: 'the printer did not answer (it may need Developer Mode for this command)' };
  const bad = a.result && !/^success$/i.test(a.result);
  let why = bad ? (a.reason || a.result) : '';
  // Bambu's firmware (2025 on) only takes print and motion commands from Bambu's own apps unless the printer is in
  // LAN Only mode with Developer Mode on; it answers "mqtt message verify failed" (84033543) otherwise
  if (bad && /verify failed|84033543/i.test(JSON.stringify(a))) why = 'the printer only takes this from Bambu\'s own apps (MQTT message verify failed): turn on LAN Only mode and Developer Mode on the printer (Settings > Network) to print from Shapes, or use Open in Bambu Studio';
  return { ok: !bad, reason: why, answer: a };
}
// pause / resume / stop / speed 1-4 / light on|off / nozzle °C / bed °C
export async function control(action, value) {
  if (action === 'pause' || action === 'resume' || action === 'stop') return command('print', { command: action, param: '' });
  if (action === 'speed') { const v = Math.round(+value); if (!(v >= 1 && v <= 4)) throw new Error('speed is 1 (silent) to 4 (ludicrous)'); return command('print', { command: 'print_speed', param: String(v) }); }
  if (action === 'light') return command('system', { command: 'ledctrl', led_node: 'chamber_light', led_mode: value === 'off' ? 'off' : 'on', led_on_time: 500, led_off_time: 500, loop_times: 0, interval_time: 0 });
  if (action === 'nozzle' || action === 'bed') {
    const v = Math.round(+value), max = action === 'bed' ? 120 : 320; if (!(v >= 0 && v <= max)) throw new Error(`${action} temperature 0-${max} °C`);
    return command('print', { command: 'gcode_line', param: `${action === 'bed' ? 'M140' : 'M104'} S${v}\n` });
  }
  // AMS drying (AMS 2 Pro / AMS HT): not an official command; found in the printers' MQTT traffic by the community
  // (ha-bambulab issue 1448): print.ams_filament_drying, temp and cooling_temp >= 45, duration in hours, all zero = stop.
  // Bambu refuses it while filament sits in the AMS's hub (pull it back first); the answer says so.
  if (action === 'dry') {
    const v = value || {}, id = Math.round(+v.ams); if (!(id >= 0 && id < 16) && id !== 128 && !(id >= 128 && id < 136)) throw new Error('which AMS?');
    if (v.stop) return command('print', { command: 'ams_filament_drying', ams_id: id, temp: 0, cooling_temp: 0, duration: 0, humidity: 0, mode: 0, rotate_tray: false, close_power_conflict: false });
    const temp = Math.round(+v.temp), hours = Math.round(+v.hours);
    if (!(temp >= 45 && temp <= 85)) throw new Error('drying temperature 45-85 °C (AMS 2 Pro: at most 65)');
    if (!(hours >= 1 && hours <= 24)) throw new Error('drying time 1-24 hours');
    return command('print', { command: 'ams_filament_drying', ams_id: id, temp, cooling_temp: 45, duration: hours, humidity: 0, mode: 1, rotate_tray: !!v.rotate, close_power_conflict: false });
  }
  throw new Error('unknown action ' + action);
}
// put a file on the printer's storage (FTPS) and print one of its plates
export async function upload(buf, name) {
  const { Readable } = await import('node:stream'), c = await ftpClient();
  try { await c.uploadFrom(Readable.from(buf), '/' + name); } finally { c.close(); }
}
// tray indexes -> what the printer takes, the way Bambu Studio sends it (SelectMachine.cpp get_ams_mapping_result): an external
// spool (254 left, 255 right) is -1 in ams_mapping and named only in ams_mapping2; its raw number there gives "Failed to
// get AMS mapping table" (07FF8012). use_ams is off when every filament comes from an external spool.
export function trayMapping(map, dual = true) {
  const ext = t => t === 254 || t === 255, used = map.filter(t => t >= 0);
  return {
    use_ams: !(used.length && used.every(ext)), ams_mapping: map.map(t => ext(t) || !(t >= 0) ? -1 : t),
    ams_mapping2: map.map(t => !(t >= 0) ? { ams_id: 255, slot_id: 255 } : ext(t) ? { ams_id: dual ? t : 255, slot_id: 0 } : t >= 128 ? { ams_id: t, slot_id: 0 } : { ams_id: t >> 2, slot_id: t & 3 }),
  };
}
export async function startPrint({ name, plate = 1, useAms = true, amsMapping = [], dual = true, timelapse = true, bedLeveling = true, flowCali = true, md5 = '' }) {
  return command('print', {
    command: 'project_file', param: `Metadata/plate_${plate}.gcode`, url: `ftp:///${name}`, file: name, md5, subtask_name: name.replace(/\.gcode\.3mf$|\.3mf$/, ''),
    project_id: '0', profile_id: '0', task_id: '0', subtask_id: '0', bed_type: 'auto', timelapse, bed_leveling: bedLeveling, flow_cali: flowCali,
    vibration_cali: false, layer_inspect: true, ...(amsMapping.length ? trayMapping(amsMapping, dual) : { use_ams: useAms, ams_mapping: [] }),
  }, { wait: 15000 });
}
// Bambu printers announce themselves on the LAN (SSDP NOTIFY to UDP 2021 every few seconds)
export function discover(ms = 6000) {
  return new Promise(async res => {
    const dgram = await import('node:dgram'), found = new Map(), socks = [];
    for (const port of [2021, 1990]) {
      const s = dgram.createSocket({ type: 'udp4', reuseAddr: true }); socks.push(s);
      s.on('message', (m, from) => {
        const t = m.toString(), h = k => new RegExp(`^${k}:\\s*(.+)$`, 'im').exec(t)?.[1]?.trim();
        if (!/bambu/i.test(t)) return;
        const id = h('USN') || from.address; found.set(id, { host: h('Location') || from.address, serial: h('USN') || '', model: h('DevModel.bambu.com') || '', name: h('DevName.bambu.com') || '', mode: h('DevConnect.bambu.com') || '' });
      });
      s.on('error', () => {}); try { s.bind(port); } catch {}
    }
    setTimeout(() => { for (const s of socks) try { s.close(); } catch {} res([...found.values()]); }, ms);
  });
}

// ---- live camera (MJPEG for an <img>): ffmpeg reads the RTSPS stream (LAN Only Liveview) while someone watches. The
// printer serves one viewer at a time, so a new viewer ends the previous one, and Handy / Bambu Studio cannot show live
// view meanwhile. ----
let liveFf = null;
// Live view: ffmpeg always reads the camera at full speed and only the newest JPEG goes out, when the browser has taken
// the last one; a slow browser or network drops frames instead of making ffmpeg (and the printer's RTSP stream) wait,
// which made the delay grow until the printer dropped the stream and the picture froze. A dropped stream restarts.
// Live view diagnostics (2.24.0): every stream session logs what ffmpeg and the camera did (start, first frame, ffmpeg's
// warnings, exits, restarts, per 5 s: frames from the camera, frames sent, frames dropped as stale, the longest gap
// between camera frames, time spent waiting on a slow connection) into a ring of the last 600 events; GET
// /printer/live/log answers it and the page shows it beside its own log (Diagnostics under the live picture). The
// access code never reaches the log (redact). While a live stream runs, snapshot() hands out its newest frame instead
// of opening a second RTSP connection (the camera may serve one viewer at a time: a per-layer picture used to cut it).
const liveLog = []; let liveSeq = 0, liveNow = null;
const redact = t => { const c = cfg().code; return c ? String(t).split(c).join('••••') : String(t); };
function llog(sess, kind, text, data) {
  liveLog.push({ at: Date.now(), sess, kind, text: redact(text), ...(data ? { data } : {}) });
  if (liveLog.length > 600) liveLog.splice(0, liveLog.length - 600);
}
export const liveLogView = (since = 0) => ({ events: liveLog.filter(e => e.at > since), live: liveNow ? { sess: liveNow.sess, since: liveNow.since, lastFrame: liveNow.at } : null });

export function live(req, res) {
  if (!configured()) return res.writeHead(404).end('printer not configured');
  const { host, code } = cfg();
  const sess = ++liveSeq;
  if (liveFf) liveFf.kill('SIGKILL');
  res.writeHead(200, { 'Content-Type': 'multipart/x-mixed-replace; boundary=frame', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no', Connection: 'close' });
  res.socket?.setNoDelay(true);
  let closed = false, latest = null, busy = false, ff = null, restarts = 0;
  const started = Date.now(), url = new URL(req.url, 'http://x');
  const fps = [5, 10, 15, 20, 30].includes(+url.searchParams.get('fps')) ? +url.searchParams.get('fps') : 15;   // the camera sends 30 at most
  const w = +url.searchParams.get('w'), width = [960, 1280, 1920].includes(w) ? w : fps >= 30 ? 1280 : 960;   // 1920 = the camera's full 1080p (full screen)
  let stamp = 0;
  const st = { fromCam: 0, sent: 0, dropped: 0, maxGap: 0, lastCam: 0, waits: 0, waitMs: 0, bytes: 0 };
  llog(sess, 'start', `live view opened: ${fps} fps, ${width} wide, from ${req.headers['x-forwarded-for'] || req.socket.remoteAddress}`);
  liveNow = { sess, since: Date.now(), at: 0, jpg: null };
  const statTimer = setInterval(() => {
    if (closed) return;
    llog(sess, 'stats', `camera ${(st.fromCam / 5).toFixed(1)} fps, sent ${(st.sent / 5).toFixed(1)} fps, ${Math.round(st.bytes / 5 / 1024)} KB/s, longest camera gap ${st.maxGap} ms, dropped ${st.dropped}, waited on the connection ${st.waits}x / ${st.waitMs} ms`, { ...st });
    Object.assign(st, { fromCam: 0, sent: 0, dropped: 0, maxGap: 0, waits: 0, waitMs: 0, bytes: 0 });
  }, 5000);
  // ffmpeg's fps filter turned jumps in the camera's timestamps into bursts of copies (thousands a second, found
  // 2026-12-17): frames now pass through at the camera's 30 and only `fps` of them a second go out
  let sentAt = 0, later = null;
  const pump = () => {
    if (closed || busy || !latest) return;
    const wait = sentAt + 1000 / fps - Date.now();
    if (wait > 2) { if (!later) later = setTimeout(() => { later = null; pump(); }, wait); return; }
    sentAt = Date.now();
    const jpg = latest; latest = null; st.sent++; st.bytes += jpg.length;
    // X-Shapes-T: when ffmpeg handed this frame over, so the page can tell how far behind the picture is
    busy = !res.write(`--frame\r\nContent-Type: image/jpeg\r\nContent-Length: ${jpg.length}\r\nX-Shapes-T: ${stamp}\r\n\r\n`);
    busy = !res.write(jpg) || busy; res.write('\r\n');
    if (busy) { const t0 = Date.now(); st.waits++; res.once('drain', () => { busy = false; st.waitMs += Date.now() - t0; pump(); }); }
  };
  const start = () => {
    if (closed) return;
    ff = liveFf = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'warning', '-fflags', 'nobuffer', '-flags', 'low_delay', '-probesize', '500000', '-analyzeduration', '500000',
      '-rtsp_transport', 'tcp', '-i', `rtsps://bblp:${code}@${host}:322/streaming/live/1`, ...cameraArgs(Math.round(width * 9 / 16), true), '-an', '-fps_mode', 'passthrough', '-q:v', '5', '-f', 'image2pipe', '-c:v', 'mjpeg', 'pipe:1']);
    let buf = Buffer.alloc(0), first = true; const spawned = Date.now();
    // no frame for 10 s: end this connection and make a new one (during a print the camera went quiet for 5-28 s at a time;
    // in the test a new connection had a picture after about 2 s)
    let frameAt = spawned; const me = ff;
    const watch = setInterval(() => { if (Date.now() - frameAt > 10e3) { clearInterval(watch); llog(sess, 'stall', 'no picture for 10 s: connecting to the camera again'); me.kill('SIGKILL'); } }, 1000);
    ff.on('close', () => clearInterval(watch));
    llog(sess, 'ffmpeg', restarts ? `ffmpeg restart ${restarts}` : 'ffmpeg started, connecting to the camera');
    let errBuf = '';
    ff.stderr.on('data', d => { errBuf += d; const lines = errBuf.split('\n'); errBuf = lines.pop(); for (const l of lines) { if (!l.trim()) continue; if (/deprecated pixel format|non monotonically increasing dts/.test(l)) { st.noise = (st.noise || 0) + 1; continue; } llog(sess, 'ffmpeg-msg', l.trim().slice(0, 300)); } });   // two harmless warnings ffmpeg repeats for every frame are only counted
    ff.stdout.on('data', d => {
      buf = buf.length ? Buffer.concat([buf, d]) : d;
      // cut whole JPEGs (FFD8 ... FFD9) out of the stream, keep only the newest
      for (;;) {
        const a = buf.indexOf(Buffer.from([0xff, 0xd8])); if (a < 0) { buf = Buffer.alloc(0); break; }
        const b = buf.indexOf(Buffer.from([0xff, 0xd9]), a + 2); if (b < 0) { if (a) buf = buf.subarray(a); break; }
        if (latest) st.dropped++;
        latest = Buffer.from(buf.subarray(a, b + 2)); stamp = frameAt = Date.now(); buf = buf.subarray(b + 2); restarts = 0;
        st.fromCam++; if (st.lastCam) st.maxGap = Math.max(st.maxGap, stamp - st.lastCam); st.lastCam = stamp;
        if (stamp - (liveNow?.at || 0) > 3000 && liveNow?.sess === sess && liveNow.at) llog(sess, 'gap', `camera sent nothing for ${stamp - liveNow.at} ms`);
        if (liveNow?.sess === sess) { liveNow.at = stamp; liveNow.jpg = latest; }
        if (first) { first = false; llog(sess, 'first', `first frame after ${stamp - spawned} ms`); }
      }
      if (buf.length > 8e6) buf = Buffer.alloc(0);
      pump();
    });
    ff.on('error', e => { llog(sess, 'error', 'ffmpeg failed to start: ' + e.message); closed = true; res.end(); });
    ff.on('exit', (codeX, sig) => { llog(sess, 'exit', `ffmpeg ended (${sig || 'code ' + codeX})${closed ? '' : ': the camera stream stopped'}`); if (liveFf === ff) liveFf = null; if (!closed && ++restarts <= 5 && Date.now() - started < 30 * 60e3) setTimeout(start, 1000 * restarts); else { closed = true; res.end(); } });
  };
  start();
  req.on('close', () => { if (!closed) llog(sess, 'close', 'the page closed the stream'); closed = true; ff?.kill('SIGKILL'); clearInterval(statTimer); if (liveNow?.sess === sess) liveNow = null; });
  res.on('close', () => { clearInterval(statTimer); if (liveNow?.sess === sess) liveNow = null; });
  setTimeout(() => { closed = true; ff?.kill('SIGKILL'); res.end(); }, 30 * 60e3);   // never hold the camera longer than half an hour
}
// ---- camera: one frame from the RTSPS stream ----
export function snapshot(timeoutMs = 20000) {
  // a live stream is running: its newest frame, no second connection to the camera
  if (liveNow?.jpg && Date.now() - liveNow.at < 3000) { llog(liveNow.sess, 'snapshot', 'picture taken from the live stream'); return Promise.resolve(liveNow.jpg); }
  if (liveNow) llog(liveNow.sess, 'snapshot', 'a picture needed a second camera connection (live has no fresh frame)');
  const { host, code } = cfg();
  return new Promise((ok, fail) => {
    if (!configured()) return fail(new Error('printer not configured: set BAMBU_HOST and BAMBU_ACCESS_CODE in .env'));
    const ff = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-rtsp_transport', 'tcp', '-i', `rtsps://bblp:${code}@${host}:322/streaming/live/1`, ...cameraArgs(), '-frames:v', '1', '-q:v', '3', '-f', 'image2', '-c:v', 'mjpeg', 'pipe:1']);
    const out = [], err = [];
    const timer = setTimeout(() => { ff.kill(); fail(new Error('camera did not answer: it is busy (print start-up checks, or live view open in Bambu Studio / Handy) or LAN Only Liveview is off')); }, timeoutMs);
    ff.stdout.on('data', d => out.push(d)); ff.stderr.on('data', d => err.push(d));
    ff.on('error', e => { clearTimeout(timer); fail(new Error(e.code === 'ENOENT' ? 'ffmpeg is not installed' : e.message)); });
    ff.on('close', c => { clearTimeout(timer); const buf = Buffer.concat(out); buf.length ? ok(buf) : fail(new Error('no camera frame: ' + (Buffer.concat(err).toString().trim().split('\n').pop() || 'ffmpeg exit ' + c))); });
  });
}

export async function handlePrinter(req, res, url) {
  try {
    if (DESKTOP && await handleSetup(req, res, url)) return;
    if (url.pathname === '/printer/panel') return res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify({ ...await panel(), ...(DESKTOP ? { setup: true } : {}) }));
    if (url.pathname === '/printer/live') return live(req, res);
    if (url.pathname === '/printer/live/log') return res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(liveLogView(+url.searchParams.get('since') || 0)));
    if (url.pathname === '/printer/discover') return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ printers: await discover(), configured: cfg().host || null }));
    if (url.pathname === '/printer/control' && req.method === 'POST') {
      let body = ''; for await (const c of req) body += c; const { action, value } = JSON.parse(body || '{}');
      return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(await control(action, value)));
    }
    if (url.pathname === '/printer/status') return res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(await status()));
    if (url.pathname === '/printer/snapshot') { const jpg = await snapshot(); return res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' }).end(jpg); }
    res.writeHead(404).end('not found');
  } catch (e) { res.writeHead(502).end(e.message); }
}

// ---- command line ----
if (process.argv[1] && fileURLToPath(import.meta.url) === (await import('node:path')).resolve(process.argv[1])) {
  const [cmd, out] = process.argv.slice(2);
  try {
    if (cmd === 'status') { const s = await status(); console.log(s.configured ? s.summary : 'printer not configured'); }
    else if (cmd === 'snapshot' && out) { writeFileSync(out, await snapshot()); console.log('wrote ' + out); }
    else console.log('usage: node viewer/printer.js status | snapshot <out.jpg>');
  } catch (e) { console.error(e.message); process.exitCode = 1; }
  process.exit();
}
