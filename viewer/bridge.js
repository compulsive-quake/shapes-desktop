// Board bridge: boards plugged into the user's PC (USB), reachable from this server (the server) and its chat agent.
//
// The bridge is a small app on the PC (bridge/shapes_bridge.py, tray icon). It connects OUT to this server, so nothing
// on the PC listens: it long-polls for jobs, runs them on the serial port (MicroPython raw REPL, esptool) and posts the
// results and everything the board prints back. It only offers a fixed set of operations (OPS below); none of them
// touches the PC's files or runs anything on the PC.
//
// Pairing: a bridge sends a random token it made on first start. An unknown token is "pending" until the user allows it
// in the viewer (the banner at the top); allowed tokens are kept (hashed) in projects/_bridges.json (the persistent
// volume when deployed). Everything here sits behind APP_PASSWORD like the rest of the server.
//
// The app's own routes (hello, poll, result, POST log, all with X-Bridge-Token) skip APP_PASSWORD: the pairing (with the PIN the app shows) guards
// them, and an unpaired bridge can only show up in the banner (at most MAX_PENDING at a time). So the downloaded app
// needs no password: download, run, Allow.
//   GET  /bridge/download                       -> bridge/dist/shapes-bridge.exe (built by bridge/build.ps1)
// Bridge side (header X-Bridge-Token, X-Bridge-Name):
//   POST /bridge/hello {name, version, ports}   -> { trusted, pending }
//   GET  /bridge/poll                           -> { trusted, jobs: [{ id, op, args }] }   (waits up to 25 s for a job)
//   POST /bridge/result {id, ok, result, error}
//   POST /bridge/log {lines: [{port, text}], ports?, busy?}
// Page / agent side:
//   GET  /bridge/status                         -> summary (see summary())
//   POST /bridge/pair {id, allow, pin}               -> allow or refuse a pending bridge (id = its short id)
//   POST /bridge/forget {id}                    -> drop a paired bridge
//   POST /bridge/run {op, args, timeout}        -> runs one operation on the paired bridge and answers its result
//   GET  /bridge/log?since=<seq>                -> { seq, lines: [{ seq, t, port, text }] }   the boards' console
//   POST /bridge/check {project, which}         -> a hardware check from lib/board-checks.js, run on the board
import { privateFile } from './sandbox.js';
import { readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { checkCode } from '../lib/board-checks.js';

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const storeFile = () => privateFile(join(root, 'projects'), 'bridges.json', join(root, 'projects', '_bridges.json'));   // viewer/sandbox.js
export const OPS = ['ports', 'exec', 'ls', 'cat', 'put', 'rm', 'upload', 'reset', 'interrupt', 'chip', 'flash_micropython'];
const ONLINE_MS = 40_000, MAX_PENDING = 5;
const exe = join(root, 'bridge', 'dist', 'shapes-bridge.exe');
// the newest bridge this server has: bridge/dist/shapes-bridge.json (written by build.ps1), else the source's VERSION
export function latestBridge() {
  try { return JSON.parse(readFileSync(join(root, 'bridge', 'dist', 'shapes-bridge.json'), 'utf8')).version || null; } catch {}
  try { return /^VERSION = '([^']+)'/m.exec(readFileSync(join(root, 'bridge', 'shapes_bridge.py'), 'utf8'))?.[1] || null; } catch { return null; }
}
// '1.0' < '1.1' < '1.10'
export const olderThan = (a, b) => { const x = String(a || '0').split('.').map(Number), y = String(b || '0').split('.').map(Number); for (let i = 0; i < Math.max(x.length, y.length); i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0); } return false; };
// requests the app makes itself: no APP_PASSWORD needed (server.js asks this before its password check)
export const appRequest = (req, url) => !!req.headers['x-bridge-token'] && (['/bridge/hello', '/bridge/poll', '/bridge/result'].includes(url.pathname) || (url.pathname === '/bridge/log' && req.method === 'POST'));
const download = () => { try { const st = statSync(exe); return { size: st.size, mtime: st.mtimeMs }; } catch { return null; } };

const bridges = new Map();   // short id -> { id, hash, name, version, ports, lastSeen, trusted, waiter, jobs, busy }
const pendingJobs = new Map();   // job id -> { resolve, timer, bridge }
const consoleLines = []; let seq = 0;
const listeners = new Set();   // (res) of /bridge/log?wait=1

const hashOf = token => createHash('sha256').update(String(token)).digest('hex');
function trustedList() { try { return JSON.parse(readFileSync(storeFile(), 'utf8')).trusted || []; } catch { return []; } }
function saveTrusted(list) { try { writeFileSync(storeFile(), JSON.stringify({ trusted: list }, null, 2) + '\n'); } catch (e) { console.error('bridge: cannot save', storeFile(), e.message); } }

const readJson = req => new Promise(r => { let b = ''; req.on('data', c => { b += c; if (b.length > 8e6) req.destroy(); }); req.on('end', () => { try { r(JSON.parse(b || '{}')); } catch { r({}); } }); });
const send = (res, data, code = 200) => res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(data));

// The pairing PIN: 6 digits from the token's sha256, the same number the bridge app shows (pairing_pin in shapes_bridge.py).
// Allowing a waiting bridge needs that PIN, so only the PC the user is sitting at can be let in.
// 4 digits since bridge 1.4 (6 before): the typed length says which one; three wrong tries turn the bridge away either way
export const pinOf = (hash, digits = 4) => { const m = 10n ** BigInt(digits); const n = Number(BigInt('0x' + hash.slice(0, 12)) % m); return String(n).padStart(digits, '0'); };
function bridgeOf(req) {
  const token = req.headers['x-bridge-token']; if (!token || String(token).length < 16) return null;
  const hash = hashOf(token), id = hash.slice(0, 12);
  let b = bridges.get(id);
  if (!b && [...bridges.values()].filter(x => !x.trusted && online(x)).length >= MAX_PENDING && !trustedList().some(t => t.hash === hash)) return null;
  if (!b) { b = { id, hash, name: '', version: '', ports: [], lastSeen: 0, trusted: false, waiter: null, jobs: [], busy: null }; bridges.set(id, b); }
  b.name = String(req.headers['x-bridge-name'] || b.name || 'PC').slice(0, 64);
  b.trusted = trustedList().some(t => t.hash === hash);
  b.lastSeen = Date.now();
  return b;
}
const online = b => Date.now() - b.lastSeen < ONLINE_MS;
// the bridge jobs go to: the paired one seen last
const active = () => [...bridges.values()].filter(b => b.trusted && online(b)).sort((a, c) => c.lastSeen - a.lastSeen)[0] || null;

export function summary() {
  const b = active();
  return {
    connected: !!b, name: b?.name || null, version: b?.version || null, latest: latestBridge(), outdated: !!b && olderThan(b.version, latestBridge()), ports: b?.ports || [], busy: b?.busy || null,
    pending: [...bridges.values()].filter(x => !x.trusted && online(x)).map(x => ({ id: x.id, name: x.name })),
    paired: trustedList().map(t => ({ id: t.hash.slice(0, 12), name: t.name, added: t.added, online: !!bridges.get(t.hash.slice(0, 12)) && online(bridges.get(t.hash.slice(0, 12))) })),
    seq, download: download(),
  };
}

// one line for the chat agent's context
export function bridgeContext() {
  const s = summary();
  if (!s.connected) return `Board bridge: no bridge is connected${s.pending.length ? ` (${s.pending.map(p => p.name).join(', ')} is waiting for the user to allow it in the viewer)` : ''}${s.paired.length ? '' : '; none has ever been paired'}. Boards on the user's PC can only be reached while the shapes bridge app runs there (tray icon): ask him to click Start bridge in the Software tab's Flash menu (or Download for Windows there the first time, run it once, then Allow in the banner).`;
  const ports = s.ports.length ? s.ports.map(p => `${p.port} ${p.mode}${p.desc ? ' (' + p.desc + ')' : ''}`).join(', ') : 'no board plugged in';
  const tail = consoleLines.slice(-8).map(l => l.text).join(' | ');
  return `Board bridge: connected to ${s.name} (${ports})${s.busy ? `, busy with ${s.busy}` : ''}.${tail ? ` Last console lines: ${tail}` : ''}`;
}

function pushLines(lines) {
  for (const l of lines) {
    consoleLines.push({ seq: ++seq, t: Date.now(), port: String(l.port || ''), text: String(l.text ?? '').slice(0, 2000) });
  }
  if (consoleLines.length > 3000) consoleLines.splice(0, consoleLines.length - 3000);
  for (const res of listeners) { listeners.delete(res); clearTimeout(res.timer); logAnswer(res, res.since); }
}
const logAnswer = (res, since) => send(res, { seq, lines: consoleLines.filter(l => l.seq > since).slice(-1000) });

function deliver(b) {
  if (!b.waiter || !b.jobs.length) return;
  const res = b.waiter; b.waiter = null; clearTimeout(res.timer);
  send(res, { trusted: true, jobs: b.jobs.splice(0) });
}

// Run one operation on the paired bridge; resolves { ok, result, error }.
export function run(op, args = {}, timeout = 60_000) {
  if (!OPS.includes(op)) return Promise.resolve({ ok: false, error: `unknown operation "${op}" (${OPS.join(', ')})` });
  const b = active();
  if (!b) return Promise.resolve({ ok: false, error: summary().pending.length ? 'the bridge is waiting to be allowed in the viewer (banner at the top)' : 'no bridge connected: start the shapes bridge app on the PC the board is plugged into' });
  const id = randomUUID();
  return new Promise(resolve => {
    const timer = setTimeout(() => { pendingJobs.delete(id); resolve({ ok: false, error: `no answer from the bridge within ${Math.round(timeout / 1000)} s` }); }, timeout);
    pendingJobs.set(id, { resolve, timer, bridge: b.id });
    b.jobs.push({ id, op, args, timeout }); deliver(b);
  });
}

export async function handleBridge(req, res, url) {
  const p = url.pathname;
  // ---- the bridge app ----
  if (p === '/bridge/hello' && req.method === 'POST') {
    const b = bridgeOf(req); if (!b) return send(res, { error: 'token missing, or too many bridges waiting to be allowed' }, 400);
    const body = await readJson(req); b.version = String(body.version || ''); if (Array.isArray(body.ports)) b.ports = body.ports;
    if (b.trusted) { const list = trustedList(), t = list.find(t => t.hash === b.hash); if (t && t.name !== b.name) { t.name = b.name; saveTrusted(list); } }
    return send(res, { trusted: b.trusted, pending: !b.trusted, id: b.id, latest: latestBridge() });
  }
  if (p === '/bridge/poll' && req.method === 'GET') {
    const b = bridgeOf(req); if (!b) return send(res, { error: 'token missing, or too many bridges waiting to be allowed' }, 400);
    if (b.waiter) { clearTimeout(b.waiter.timer); send(b.waiter, { trusted: b.trusted, jobs: [] }); }
    b.waiter = res;
    if (!b.trusted) { res.timer = setTimeout(() => { if (b.waiter === res) { b.waiter = null; send(res, { trusted: false, jobs: [] }); } }, 10_000); return; }
    res.timer = setTimeout(() => { if (b.waiter === res) { b.waiter = null; send(res, { trusted: true, jobs: [] }); } }, 25_000);
    // the app dropped its waiting poll (quit from the tray, killed, PC asleep): it is gone now, not in 40 s
    req.on('close', () => { if (b.waiter === res && !res.writableEnded) { b.waiter = null; clearTimeout(res.timer); b.lastSeen = 0; } });
    return deliver(b);
  }
  if (p === '/bridge/result' && req.method === 'POST') {
    const b = bridgeOf(req); if (!b?.trusted) return send(res, { error: 'not paired' }, 403);
    const body = await readJson(req), j = pendingJobs.get(body.id);
    if (j) { pendingJobs.delete(body.id); clearTimeout(j.timer); j.resolve({ ok: !!body.ok, result: body.result ?? null, error: body.error || null }); }
    return send(res, { ok: true });
  }
  if (p === '/bridge/log' && req.method === 'POST') {
    const b = bridgeOf(req); if (!b?.trusted) return send(res, { error: 'not paired' }, 403);
    const body = await readJson(req);
    if (Array.isArray(body.ports)) b.ports = body.ports;
    if ('busy' in body) b.busy = body.busy || null;
    if (Array.isArray(body.lines) && body.lines.length) pushLines(body.lines);
    return send(res, { ok: true });
  }
  // ---- the page and the agent ----
  if (p === '/bridge/download' && req.method === 'GET') {
    if (!download()) return res.writeHead(404, { 'Content-Type': 'text/plain' }).end('The bridge app has not been built on this server: run .\\bridge\\build.ps1 on the PC, then deploy.');
    return res.writeHead(200, { 'Content-Type': 'application/vnd.microsoft.portable-executable', 'Content-Disposition': 'attachment; filename="shapes-bridge' + (latestBridge() ? '-' + latestBridge() : '') + '.exe"', 'Cache-Control': 'no-store' }).end(readFileSync(exe));
  }
  if (p === '/bridge/status' && req.method === 'GET') return send(res, summary());
  if (p === '/bridge/log' && req.method === 'GET') {
    const since = Number(url.searchParams.get('since')) || 0;
    if (url.searchParams.get('wait') && !consoleLines.some(l => l.seq > since)) {
      res.since = since; res.timer = setTimeout(() => { listeners.delete(res); logAnswer(res, since); }, 20_000);
      listeners.add(res); req.on('close', () => { listeners.delete(res); clearTimeout(res.timer); }); return;
    }
    return logAnswer(res, since);
  }
  if (p === '/bridge/pair' && req.method === 'POST') {
    const { id, allow, pin } = await readJson(req), b = bridges.get(String(id));
    if (!b) return send(res, { error: 'no such bridge waiting' }, 404);
    if (allow) {   // wrong PINs: three tries per waiting bridge, then it is turned away (it can ask again with a restart)
      const typed = String(pin || '').replace(/\D/g, '');
      if (!(typed.length === 4 || typed.length === 6) || typed !== pinOf(b.hash, typed.length)) { b.tries = (b.tries || 0) + 1; if (b.tries >= 3) bridges.delete(b.id); return send(res, { error: b.tries >= 3 ? 'wrong PIN three times: that bridge was turned away' : 'wrong PIN', ...summary() }, 403); }
    }
    if (allow) { const list = trustedList().filter(t => t.hash !== b.hash); list.push({ hash: b.hash, name: b.name, added: new Date().toISOString() }); saveTrusted(list); b.trusted = true;
      if (b.waiter) { const w = b.waiter; b.waiter = null; clearTimeout(w.timer); send(w, { trusted: true, jobs: [] }); } }
    else bridges.delete(b.id);
    return send(res, summary());
  }
  if (p === '/bridge/forget' && req.method === 'POST') {
    const { id } = await readJson(req);
    saveTrusted(trustedList().filter(t => t.hash.slice(0, 12) !== String(id)));
    const b = bridges.get(String(id)); if (b) b.trusted = false;
    return send(res, summary());
  }
  if (p === '/bridge/run' && req.method === 'POST') {
    const { op, args, timeout } = await readJson(req);
    const ms = Math.min(Math.max(Number(timeout) || (op === 'flash_micropython' ? 300 : 60), 2), 600) * 1000;
    return send(res, await run(op, args || {}, ms));
  }
  if (p === '/bridge/check' && req.method === 'POST') {
    const { project, which, seconds } = await readJson(req);
    let c; try { c = checkCode(project, which, { seconds }); } catch (e) { return send(res, { ok: false, error: e.message }); }
    const r = await run('exec', { code: c.code, timeout: c.timeout, restart: true }, (c.timeout + 30) * 1000);
    return send(res, { ...r, check: c.name, about: c.about });
  }
  return send(res, { error: 'not found' }, 404);
}
