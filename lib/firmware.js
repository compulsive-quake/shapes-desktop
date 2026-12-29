// A project's firmware (projects/<slug>/firmware/): read it, save versions of it, run it in the emulator.
//
//   node lib/firmware.js run <slug> ["<steps>"] [--version n]
//       runs the firmware in lib/firmware-sim.js against wiring.json + firmware/sim.json, prints what it prints and
//       the hardware state. Steps, separated by ";":  wait <s> | press <part.pin> [<s>] (default 0.15 s) |
//       hold <part.pin> | release <part.pin> | shot <file.png> | state
//       e.g. "wait 1; shot _boot.png; press joy.rht; wait 0.3; shot _page2.png"   (PNG paths relative to the cwd)
//       The settings the firmware writes to its flash are kept in firmware/_flash/ between runs (--fresh: start empty).
//   node lib/firmware.js save <slug> [note]   -> firmware-versions/<n>/ (the files that get flashed + version.json)
//   node lib/firmware.js versions <slug>
import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync, statSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { deflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { createDevice } from './firmware-sim.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const firmwareDir = dir => join(dir, 'firmware');
const versionsDir = dir => join(dir, 'firmware-versions');
// The files that go onto the board: every top-level file in firmware/ except sim.json and hidden "_" ones.
const flashable = n => n !== 'sim.json' && !n.startsWith('_') && !n.startsWith('.');

// ---- configs (2.24.0): one project, several builds (a mini and a mega, with or without GPS) ----
// firmware/configs/<name>.json are the variants; the active one is firmware/sim.json "config" (default: the first).
// The firmware gets /config.json on the board (and in the emulator) = { variant, parts, ...the variant's own keys }:
// `parts` is made from wiring.json by itself (every part id: true, false when the part is off), and a variant may turn
// parts off ("parts": { "gps": false }), which also leaves them out of the emulator. A firmware/config.json written by
// hand is flashed as it is instead (older projects). The firmware reads it with json.load(open('config.json')).
const configsDir = dir => join(firmwareDir(dir), 'configs');
const readJson = (f, d) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return d; } };
export function autoParts(dir) {
  const w = readJson(join(dir, 'wiring.json'), {}), parts = {};
  for (const p of w.parts || []) if (p.id) parts[p.id] = !p.off;
  return parts;
}
export function listConfigs(dir) {
  const d = configsDir(dir); if (!existsSync(d)) return [];
  return readdirSync(d).filter(n => n.endsWith('.json') && !n.startsWith('_')).map(n => n.slice(0, -5)).sort();
}
export function activeConfigName(dir) {
  const names = listConfigs(dir), want = simConfig(dir).config;
  return names.includes(want) ? want : names[0] || 'default';
}
export function readConfig(dir, name) { return readJson(join(configsDir(dir), name + '.json'), null); }
export function configFor(dir, name = activeConfigName(dir)) {
  const v = readConfig(dir, name) || {}, auto = autoParts(dir);
  return { variant: name, ...v, parts: { ...auto, ...(v.parts || {}) } };
}
export const configName = n => String(n || '').trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
export function saveConfig(dir, name, data) {
  name = configName(name); if (!name) throw new Error('give the config a name');
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('a config is a JSON object');
  const { variant, ...rest } = data;
  mkdirSync(configsDir(dir), { recursive: true });
  writeFileSync(join(configsDir(dir), name + '.json'), JSON.stringify(rest, null, 2) + '\n');
  return name;
}
export function deleteConfig(dir, name) { const f = join(configsDir(dir), configName(name) + '.json'); if (existsSync(f)) rmSync(f); }
export function setActiveConfig(dir, name) {
  const f = join(firmwareDir(dir), 'sim.json'), sim = readJson(f, {}); sim.config = configName(name);
  mkdirSync(firmwareDir(dir), { recursive: true }); writeFileSync(f, JSON.stringify(sim, null, 2) + '\n');
}
// wiring.json as the active config sees it: parts the config turns off are off
export function wiringForConfig(raw, cfg) {
  if (!raw?.parts || !cfg?.parts) return raw;
  return { ...raw, parts: raw.parts.map(p => cfg.parts[p.id] === false ? { ...p, optional: true, off: true } : p) };   // the wiring only honours off on optional parts
}
// the config.json text the firmware gets (stable key order, so a board check can compare text)
export const configText = cfg => JSON.stringify(cfg, null, 2) + '\n';

export function firmwareFiles(dir, version) {
  const d = version ? join(versionsDir(dir), String(version)) : firmwareDir(dir), files = {};
  if (!existsSync(d)) return files;
  for (const n of readdirSync(d)) if (flashable(n) && n !== 'version.json' && statSync(join(d, n)).isFile()) files[n] = readFileSync(join(d, n), 'utf8');
  if (!version && !files['config.json'] && files['main.py']) files['config.json'] = configText(configFor(dir));   // the active variant (saved versions carry their own)
  return files;
}
export function firmwareMtime(dir) {
  const d = firmwareDir(dir); if (!existsSync(d)) return 0;
  const c = join(d, 'configs'), inC = existsSync(c) ? readdirSync(c).map(n => statSync(join(c, n)).mtimeMs) : [];
  return Math.max(statSync(d).mtimeMs, ...readdirSync(d).filter(n => !n.startsWith('_')).map(n => statSync(join(d, n)).mtimeMs), ...inC);
}
export function simConfig(dir) {
  const f = join(firmwareDir(dir), 'sim.json');
  try { return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : {}; } catch (e) { return { error: 'sim.json: ' + e.message }; }
}
export function listVersions(dir) {
  const d = versionsDir(dir); if (!existsSync(d)) return [];
  return readdirSync(d).filter(n => /^\d+$/.test(n)).map(n => { try { return JSON.parse(readFileSync(join(d, n, 'version.json'), 'utf8')); } catch { return { n: +n }; } }).sort((a, b) => b.n - a.n);
}
export function saveVersion(dir, note = '') {
  const files = firmwareFiles(dir); if (!Object.keys(files).length) throw new Error('no firmware files to save');
  const n = (listVersions(dir)[0]?.n || 0) + 1, d = join(versionsDir(dir), String(n));
  mkdirSync(d, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(d, name), text);
  const v = { n, date: new Date().toISOString(), note: String(note).slice(0, 500), files: Object.keys(files) };
  writeFileSync(join(d, 'version.json'), JSON.stringify(v, null, 2) + '\n');
  return v;
}

// Minimal PNG writer (RGBA, no filter) for the emulated screen.
function png(rgba, w, h) {
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = b => { let c = ~0; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };
  const chunk = (type, data) => { const b = Buffer.alloc(12 + data.length); b.writeUInt32BE(data.length); b.write(type, 4); data.copy(b, 8); b.writeUInt32BE(crc(b.subarray(4, 8 + data.length)), 8 + data.length); return b; };
  const raw = Buffer.alloc(h * (w * 4 + 1));
  for (let y = 0; y < h; y++) Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1);
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

async function run(slug, steps, { version, fresh }) {
  const dir = join(root, 'projects', slug);
  const { loadWiring } = await import('./wiring.js');
  const { loadMicroPython } = await import('@micropython/micropython-webassembly-pyscript/micropython.mjs');
  const w = loadWiring(dir), files = firmwareFiles(dir, version), sim = simConfig(dir);
  if (files['config.json']) try { w.raw = wiringForConfig(w.raw, JSON.parse(files['config.json'])); } catch {}
  if (!w.raw) throw new Error('the project has no wiring.json');
  if (!files['main.py']) throw new Error(`no ${version ? `firmware-versions/${version}/` : 'firmware/'}main.py`);
  if (sim.error) console.log(sim.error);
  const flashDir = join(firmwareDir(dir), '_flash'), flash = {};
  if (fresh) rmSync(flashDir, { recursive: true, force: true });
  if (existsSync(flashDir)) for (const n of readdirSync(flashDir)) flash[n] = readFileSync(join(flashDir, n));
  const t0 = Date.now(), stamp = () => ((Date.now() - t0) / 1000).toFixed(2).padStart(6);
  let reset = false;
  const dev = await createDevice({ loadMicroPython, wiring: w.raw, components: w.components, sim, files, flash,
    print: (s, k) => console.log(`${stamp()} ${k === 'err' ? '!' : '|'} ${s}`), onReset: () => { reset = true; console.log(`${stamp()}   machine.reset()`); } });
  console.log(`buttons: ${dev.buttons.map(b => b.id).join(' ')}   displays: ${dev.displays.map(d => d.id).join(' ') || 'none'}`);
  await dev.start();
  const sleep = s => new Promise(r => setTimeout(r, s * 1000));
  const show = () => { const s = dev.state(); console.log(`${stamp()}   ` + s.servos.map(v => `${v.id} ${v.pulse}us ${v.deg}° ${v.amps}A${v.pushing ? ' PUSHING' : ''}${v.joint ? ` (${v.joint} ${(s.joints[v.joint]).toFixed(1)}°)` : ''}`).join(' · ') + (s.wifi.length ? ` · wifi ${s.wifi.join(',')}` : '')); };
  for (const raw of steps.split(';').map(s => s.trim()).filter(Boolean)) {
    if (reset) break;
    const [cmd, a, b] = raw.split(/\s+/);
    if (cmd === 'wait') await sleep(+a || 0);
    else if (cmd === 'press') { dev.press(a, true); await sleep(+b || 0.15); dev.press(a, false); await sleep(0.06); }   // the gap lets a polled button see the release
    else if (cmd === 'hold') dev.press(a, true);
    else if (cmd === 'release') dev.press(a, false);
    else if (cmd === 'state') show();
    else if (cmd === 'shot') { const f = dev.frame(0, true); if (!f) console.log('no display'); else { writeFileSync(a, png(f, 240, 240)); console.log(`${stamp()}   screen -> ${a}`); } }
    else console.log(`unknown step "${raw}"`);
    if (!dev.buttons.length && /press|hold/.test(cmd)) console.log('no emulated buttons');
  }
  show();
  const kept = dev.flash();
  if (Object.keys(kept).length) { mkdirSync(flashDir, { recursive: true }); for (const [n, b] of Object.entries(kept)) writeFileSync(join(flashDir, n), b); console.log(`flash: ${Object.keys(kept).join(', ')} (kept in firmware/_flash/)`); }
  dev.stop(); process.exit(0);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [cmd, slug, ...rest] = process.argv.slice(2), opt = k => { const i = rest.indexOf(k); return i < 0 ? null : rest.splice(i, k === '--fresh' ? 1 : 2)[k === '--fresh' ? 0 : 1]; };
  const dir = slug && join(root, 'projects', slug);
  if (!dir || !existsSync(dir)) { console.log('usage: node lib/firmware.js run|save|versions <slug> ...'); process.exit(1); }
  // Firmware is untrusted code: MicroPython's js module reaches node (child_process, files, network). So `run` starts
  // itself again under node's permission model: no child processes, workers or code built from strings, reads only
  // lib/ node_modules/ library/ and this project, writes only firmware/_flash/ and the shot files the steps name.
  if (cmd === 'run' && !process.permission && !process.env.SHAPES_FW_NOSANDBOX) {
    const { spawnSync } = await import('node:child_process'), { resolve } = await import('node:path');
    const shots = (rest.join(' ').match(/(?:^|;)\s*shot\s+([^;]+)/g) || []).map(x => resolve(x.replace(/^;?\s*shot\s+/, '').trim()));
    const major = +process.versions.node.split('.')[0], flags = [major >= 22 ? '--permission' : '--experimental-permission', '--disallow-code-generation-from-strings'];
    for (const r of [join(root, 'lib'), join(root, 'node_modules'), join(root, 'library'), join(root, 'package.json'), dir]) flags.push('--allow-fs-read=' + r);
    mkdirSync(join(firmwareDir(dir), '_flash'), { recursive: true });
    for (const w of [join(firmwareDir(dir), '_flash'), ...shots]) flags.push('--allow-fs-write=' + w);
    const r = spawnSync(process.execPath, [...flags, fileURLToPath(import.meta.url), ...process.argv.slice(2)], { stdio: 'inherit' });
    process.exit(r.status ?? 1);
  }
  else if (cmd === 'run') { const version = opt('--version'), fresh = !!opt('--fresh'); run(slug, rest.join(' ') || 'wait 2', { version, fresh }).catch(e => { console.error(e.message); process.exit(1); }); }
  else if (cmd === 'save') console.log(saveVersion(dir, rest.join(' ')));
  else if (cmd === 'versions') for (const v of listVersions(dir)) console.log(`${v.n}  ${v.date}  ${v.note || ''}`);
  else { console.log('usage: node lib/firmware.js run|save|versions <slug> ...'); process.exit(1); }
}
