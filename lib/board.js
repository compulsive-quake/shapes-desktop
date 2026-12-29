// The real board on the user's PC, through the bridge (viewer/bridge.js on the server, bridge/shapes_bridge.py on the PC).
// Talks to the running viewer server (http://localhost:$PORT, APP_PASSWORD from the environment), so it works from the
// chat agent on a server as well as on the PC.
//
//   node lib/board.js status                       bridge, ports, which runs MicroPython / sits in the ROM bootloader
//   node lib/board.js log [n] [--follow s]          the last n console lines (default 40); --follow: keep printing s seconds
//   node lib/board.js exec "<python>" [--restart] [--timeout s] [--port COM5]
//   node lib/board.js ls | cat <file> | rm <file...>
//   node lib/board.js upload <slug> [--version n] [--clean] [--wait s]
//   node lib/board.js reset soft|hard|watchdog|bootloader
//   node lib/board.js interrupt | chip | flash-micropython [board]
//   node lib/board.js check <slug> info|pins|inputs|lcd|pwm|adc|i2c|all [--seconds s]
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, existsSync } from 'node:fs';
import { firmwareFiles } from './firmware.js';
import { CHECKS } from './board-checks.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// the repo's .env (PORT, APP_PASSWORD) when run outside the server's environment
try { for (const l of readFileSync(join(root, '.env'), 'utf8').split(/\r?\n/)) { const m = /^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/.exec(l); if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, ''); } } catch {}
const BASE = process.env.SHAPES_URL || `http://localhost:${process.env.PORT || 3111}`;
const auth = process.env.APP_PASSWORD ? { Authorization: 'Basic ' + Buffer.from('agent:' + process.env.APP_PASSWORD).toString('base64') } : {};

async function call(path, body) {
  let r;
  try { r = await fetch(BASE + path, body === undefined ? { headers: auth } : { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); }
  catch (e) { throw new Error(`the viewer server is not reachable at ${BASE} (${e.cause?.code || e.message})`); }
  if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`);
  return r.json();
}
const run = (op, args = {}, timeout) => call('/bridge/run', { op, args, timeout });
const opt = (a, name, dflt) => { const i = a.indexOf('--' + name); if (i < 0) return dflt; const v = a[i + 1]; a.splice(i, 2); return v; };
const flag = (a, name) => { const i = a.indexOf('--' + name); if (i < 0) return false; a.splice(i, 1); return true; };

function show(r) {
  if (!r.ok) { console.log('FAILED: ' + r.error); process.exitCode = 1; return; }
  const x = r.result;
  if (x == null) return console.log('ok');
  if (typeof x === 'string') return console.log(x);
  if (Array.isArray(x)) return console.log(x.map(e => typeof e === 'object' ? Object.values(e).join('  ') : e).join('\n') || '(none)');
  for (const [k, v] of Object.entries(x)) {
    if (v == null || v === '') continue;
    const t = typeof v === 'object' ? (Array.isArray(v) ? v.join('\n  ') : JSON.stringify(v)) : String(v);
    console.log(t.includes('\n') || k === 'out' || k === 'output' ? `--- ${k}\n${t.replace(/\n$/, '')}` : `${k}: ${t}`);
  }
}

function describe(s) {
  if (!s.connected) {
    console.log('no bridge connected.' + (s.pending.length ? ` Waiting to be allowed in the viewer: ${s.pending.map(p => p.name).join(', ')}.` : ' Start the shapes bridge app on the PC the board is plugged into.'));
    if (s.paired.length) console.log('paired before: ' + s.paired.map(p => `${p.name}${p.online ? ' (online)' : ''}`).join(', '));
    return;
  }
  console.log(`bridge: ${s.name} (v${s.version || '?'})${s.busy ? ', busy: ' + s.busy : ''}`);
  if (!s.ports.length) console.log('no board plugged in');
  for (const p of s.ports) console.log(`  ${p.port}  ${p.mode.padEnd(13)} ${p.vid}:${p.pid}  ${p.desc}${p.open ? '' : '  (not open)'}`);
  if (s.ports.some(p => p.mode.startsWith('bootloader'))) console.log('  (bootloader = the ESP32-S3 ROM: "reset watchdog" starts MicroPython; the USB port changes then)');
}

async function main() {
  const a = process.argv.slice(2), cmd = a.shift();
  const port = opt(a, 'port');
  const withPort = o => (port ? { ...o, port } : o);
  switch (cmd) {
    case 'status': return describe(await call('/bridge/status'));
    case 'log': {
      const follow = Number(opt(a, 'follow', 0)), n = Number(a[0]) || 40;
      let r = await call('/bridge/log?since=0');
      for (const l of r.lines.slice(-n)) console.log(`${new Date(l.t).toLocaleTimeString()} ${l.port} | ${l.text}`);
      const end = Date.now() + follow * 1000; let seq = r.seq;
      while (Date.now() < end) {
        r = await call(`/bridge/log?since=${seq}&wait=1`); seq = r.seq;
        for (const l of r.lines) console.log(`${new Date(l.t).toLocaleTimeString()} ${l.port} | ${l.text}`);
      }
      if (!r.lines.length && !follow) console.log('(nothing printed yet)');
      return;
    }
    case 'exec': {
      const restart = flag(a, 'restart'), timeout = Number(opt(a, 'timeout', 30));
      const code = a.join(' ');
      if (!code) throw new Error('exec needs the code');
      return show(await run('exec', withPort({ code, restart, timeout }), timeout + 20));
    }
    case 'ls': return show(await run('ls', withPort({ path: a[0] || '/' })));
    case 'cat': { const r = await run('cat', withPort({ path: a[0] })); return r.ok ? console.log(r.result.text) : show(r); }
    case 'rm': return show(await run('rm', withPort({ paths: a })));
    case 'upload': {
      const version = opt(a, 'version'), clean = flag(a, 'clean'), wait = Number(opt(a, 'wait', 4)), slug = a[0];
      const dir = join(root, 'projects', slug || '');
      if (!slug || !existsSync(dir)) throw new Error('upload <slug>: no such project');
      const files = firmwareFiles(dir, version);
      if (!Object.keys(files).length) throw new Error(`no firmware files in projects/${slug}/${version ? 'firmware-versions/' + version : 'firmware'}`);
      return show(await run('upload', withPort({ files, clean, wait }), 180));
    }
    case 'reset': return show(await run('reset', withPort({ kind: a[0] || 'soft', wait: Number(opt(a, 'wait', 3)) }), 90));
    case 'interrupt': return show(await run('interrupt', withPort({})));
    case 'chip': return show(await run('chip', withPort({}), 120));
    case 'flash-micropython': return show(await run('flash_micropython', withPort({ board: a[0] || 'esp32s3' }), 400));
    case 'check': {
      const seconds = Number(opt(a, 'seconds', 10)), [slug, which = 'all'] = a;
      if (!CHECKS.includes(which)) throw new Error(`check <slug> ${CHECKS.join('|')}`);
      const r = await call('/bridge/check', { project: slug, which, seconds });
      console.log(`check ${which}: ${r.about || ''}`);
      if (!r.ok) { console.log('FAILED: ' + r.error); process.exitCode = 1; return; }
      if (r.result.out) console.log(r.result.out.replace(/\n$/, ''));
      if (r.result.err) console.log('--- error on the board\n' + r.result.err);
      console.log(`(firmware ${r.result.firmware})`);
      return;
    }
    default:
      console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').filter(l => l.startsWith('//')).slice(0, 13).map(l => l.slice(3)).join('\n'));
  }
}
main().catch(e => { console.error(e.message); process.exitCode = 1; });
