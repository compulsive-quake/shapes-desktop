// The desktop app's printer setup: find Bambu printers on this network, check the access code, remember the printer.
// Nothing here leaves the local network. (The server versions keep using BAMBU_* in .env.)
//
//   GET  /printer/find                         -> { printers: [{ host, serial, model, name, mode, via: scan | announced }], networks }
//   POST /printer/setup {host, code, serial?}  -> { ok, serial } after the printer accepted the code, or { ok: false, reason }
//   POST /printer/forget                       -> { ok }
//
// Found by a scan of this computer's own /24 networks for the printer's MQTT port (TCP 8883, outgoing only, so no firewall
// in the way); when that finds nothing, by the printers' own announcements (SSDP on UDP 2021, which a firewall may hide). Bambu's certificate there is issued by "BBL Device CA <model>" to
// the serial number, so a printer found by the scan is known to be one, and which, before any code is sent.
// Kept in projects/_app/private/printer.json { host, code, serial, name, model }. When the printer stops answering at its
// address (the router gave it another one) it is looked up again by its serial.
import { connect as tlsConnect } from 'node:tls';
import { networkInterfaces } from 'node:os';
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import mqtt from 'mqtt';
import { DESKTOP } from './desktop.js';
import { privateFile } from './sandbox.js';

const FILE = () => privateFile(join(fileURLToPath(new URL('..', import.meta.url)), 'projects'), 'printer.json');
const MODELS = { 'BL-P001': 'X1 Carbon', 'BL-P002': 'X1', C13: 'X1E', C11: 'P1P', C12: 'P1S', N1: 'A1 mini', N2S: 'A1', N6: 'X2D', N7: 'P2S', O1D: 'H2D' };
const modelName = m => MODELS[m] || m || '';

export function loadPrinter() {
  if (!DESKTOP) return null;
  let p; try { p = JSON.parse(readFileSync(FILE(), 'utf8')); } catch { return null; }
  if (!p?.host || !p?.code) return null;
  process.env.BAMBU_HOST = p.host; process.env.BAMBU_ACCESS_CODE = p.code; process.env.BAMBU_SERIAL = p.serial || '';
  return p;
}
// Everything Shapes slices is for the X2D (lib/bambu/project_settings.config): its G-code must not go to another model.
// null = fine, else why not. Only the desktop app knows its printer's model; unknown counts as another one.
export function wrongModel() {
  if (!DESKTOP) return null;
  const p = loadPrinter(); if (!p || p.model === 'X2D') return null;
  return `Shapes slices for the Bambu Lab X2D, and your printer is ${p.model ? "the " + p.model : "another model"}: use Open in Bambu Studio, choose your printer there and print from it`;
}
function savePrinter(p) { writeFileSync(FILE(), JSON.stringify(p, null, 2), { mode: 0o600 }); loadPrinter(); }

const PRIVATE = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/;
const isHost = h => typeof h === 'string' && /^\d{1,3}(\.\d{1,3}){3}$/.test(h) && h.split('.').every(n => +n < 256) && PRIVATE.test(h);
// this computer's own addresses, one per /24
export function networks() {
  const out = new Map();
  for (const list of Object.values(networkInterfaces())) for (const a of list || []) if (a.family === 'IPv4' && !a.internal && PRIVATE.test(a.address)) out.set(a.address.split('.').slice(0, 3).join('.'), a.address);
  return out;
}
// who answers at host:8883, by its certificate: { host, serial, model } for a Bambu printer, else null
export function probe(host, ms = 1500) {
  return new Promise(res => {
    let done = false; const end = v => { if (done) return; done = true; clearTimeout(t); s.destroy(); res(v); };
    const s = tlsConnect({ host, port: 8883, rejectUnauthorized: false }, () => {
      const c = s.getPeerCertificate(), by = String(c?.issuer?.CN || ''), org = String(c?.issuer?.O || '');
      if (!/^BBL\b/i.test(by) && !/BBL/i.test(org)) return end(null);
      const code = /Device CA ([A-Z0-9-]+?)(-V\d+)?$/i.exec(by)?.[1] || '';
      end({ host, serial: String(c.subject?.CN || ''), model: modelName(code), name: '', mode: '', via: 'scan' });
    });
    const t = setTimeout(() => end(null), ms); s.on('error', () => end(null));
  });
}
async function scan() {
  const hosts = [...networks()].flatMap(([net, own]) => Array.from({ length: 254 }, (_, i) => `${net}.${i + 1}`).filter(h => h !== own)), found = [];
  const worker = async () => { while (hosts.length) { const p = await probe(hosts.shift()); if (p) found.push(p); } };
  await Promise.all(Array.from({ length: 128 }, worker));   // about 3 s for a /24 where nobody answers
  return found;
}
let finding = null;
export function findPrinters() {
  return finding ||= (async () => {
    const seen = await scan(), out = new Map();
    for (const p of seen) out.set(p.serial || p.host, p);
    // listening makes Windows ask about its firewall, so only when the scan found nothing (a network larger than a /24)
    const said = seen.length ? [] : await (await import('./printer.js')).discover(6000).catch(() => []);
    for (const p of said) { const host = String(p.host).replace(/^\w+:\/\//, '').replace(/[:/].*$/, ''), k = p.serial || host; out.set(k, { ...out.get(k), ...p, host, model: modelName(p.model), via: 'announced' }); }
    return [...out.values()].filter(p => isHost(p.host));
  })().finally(() => { finding = null; });
}

// does the printer take this access code?
function tryCode(host, code, ms = 9000) {
  return new Promise(res => {
    const c = mqtt.connect(`mqtts://${host}:8883`, { username: 'bblp', password: code, rejectUnauthorized: false, reconnectPeriod: 0, connectTimeout: ms - 1000 });
    const end = v => { clearTimeout(t); c.removeAllListeners(); c.on('error', () => {}); c.end(true); res(v); };
    const t = setTimeout(() => end('the printer did not answer in time'), ms);
    c.on('connect', () => end(null));
    c.on('error', e => end(/not authori|bad user|password/i.test(e.message) ? 'the printer refused this access code: check it on the printer\'s screen' : e.message));
    c.on('close', () => end('the printer closed the connection: check the access code'));
  });
}
export async function setupPrinter({ host, code, name = '' }) {
  host = String(host || '').trim(); code = String(code || '').trim();
  if (!isHost(host)) return { ok: false, reason: 'that is not an address on a home network (like 192.168.1.50)' };
  if (!/^[\w-]{4,32}$/.test(code)) return { ok: false, reason: 'type the access code from the printer\'s screen' };
  const p = await probe(host, 5000);   // never hand the code to something that is not a Bambu printer
  if (!p) return { ok: false, reason: `no Bambu printer answers at ${host}` };
  const why = await tryCode(host, code); if (why) return { ok: false, reason: why };
  savePrinter({ host, code, serial: p.serial, model: p.model, name: String(name).slice(0, 60) });
  (await import('./printer.js')).reconnect();
  return { ok: true, serial: p.serial };
}
export async function forgetPrinter() {
  rmSync(FILE(), { force: true });
  for (const k of ['BAMBU_HOST', 'BAMBU_ACCESS_CODE', 'BAMBU_SERIAL']) delete process.env[k];
  (await import('./printer.js')).reconnect();
  return { ok: true };
}

// the printer does not answer: maybe its address changed. Looked up by serial, at most every two minutes.
let lookedAt = 0;
export async function relocate() {
  const p = loadPrinter(); if (!p?.serial || Date.now() - lookedAt < 120000) return;
  lookedAt = Date.now();
  if ((await probe(p.host, 3000))?.serial === p.serial) return;   // still there: something else is wrong
  const now = (await findPrinters()).find(x => x.serial === p.serial);
  if (!now || now.host === p.host) return;
  console.log(`printer: ${p.serial} moved from ${p.host} to ${now.host}`);
  savePrinter({ ...p, host: now.host }); (await import('./printer.js')).reconnect();
}

const readJson = async req => { let b = ''; for await (const c of req) { b += c; if (b.length > 1e4) throw new Error('too long'); } return JSON.parse(b || '{}'); };
export async function handleSetup(req, res, url) {   // true when it was one of ours
  const send = d => (res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(d)), true);
  if (!DESKTOP) return false;
  if (url.pathname === '/printer/find' && req.method === 'GET') return send({ printers: await findPrinters(), networks: [...networks().keys()].map(n => n + '.x') });
  if (url.pathname === '/printer/setup' && req.method === 'POST') return send(await setupPrinter(await readJson(req)));
  if (url.pathname === '/printer/forget' && req.method === 'POST') return send(await forgetPrinter());
  return false;
}
