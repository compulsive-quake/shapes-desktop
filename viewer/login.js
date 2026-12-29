// Claude sign-in from the page.
//
// `claude auth login` works without a terminal: it prints the sign-in link, then reads the code that the sign-in page shows
// from stdin and saves the login in ~/.claude/.credentials.json. So:
//   POST /chat/login/start   starts it and answers { url }            (the page shows the link)
//   POST /chat/login/code    { code } is written to its stdin         (the page's code field)
//   POST /chat/login/cancel  stops a sign-in that was not finished
//   GET  /chat/login         { method, pending, url }                 method: login | token | apikey | none
// One sign-in at a time; one left unfinished is stopped after 10 minutes. Nothing here sees a password: the approval happens
// on claude.ai in the user's browser, and the code is a one-time code for this one sign-in.
//
// A saved login goes before CLAUDE_CODE_OAUTH_TOKEN from .env: a `claude setup-token` token only carries the inference
// scope, so with it /usage has no plan limits. preferSavedLogin() takes the token out of this process's environment as soon
// as a saved login exists (the Agent SDK's CLI inherits the environment); .env itself is left alone, as the fallback.
import { spawnAsAgent, agentEnv } from './sandbox.js';
import { bundledClaude, DESKTOP } from './desktop.js';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const credFile = () => join(agentEnv().CLAUDE_CONFIG_DIR || process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), '.credentials.json');
let envToken = false;
export function preferSavedLogin() {
  if (existsSync(credFile()) && process.env.CLAUDE_CODE_OAUTH_TOKEN) { envToken = true; delete process.env.CLAUDE_CODE_OAUTH_TOKEN; }
}
preferSavedLogin();
export const method = () => (preferSavedLogin(), existsSync(credFile())) ? 'login' : process.env.CLAUDE_CODE_OAUTH_TOKEN ? 'token' : process.env.ANTHROPIC_API_KEY ? 'apikey' : 'none';

let pending = null;   // { proc, out, url, exited: Promise<code>, timer }
// Terminal codes out: colors, and the hyperlink wrapper (OSC 8) newer CLI versions put around the link, which leaves its visible text.
const clean = s => s.replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, '').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\r/g, '');
const tail = p => clean(p.out).split('\n').map(l => l.trim()).filter(l => l && !/^https?:|visit: http|Paste code here/i.test(l)).slice(-3).join(' ').slice(0, 400);
function stop() {
  if (!pending) return;
  clearTimeout(pending.timer); try { pending.proc.kill(); } catch {}
  pending = null;
}
const json = (res, code, body) => res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
const readJson = async req => { let b = ''; for await (const c of req) b += c; return JSON.parse(b || '{}'); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

export function handleLoginStatus(req, res) { json(res, 200, { method: method(), envToken, pending: !!pending && pending.code === null, desktop: DESKTOP, url: pending?.url || null }); }

export async function handleLoginStart(req, res) {
  stop();
  const env = { ...process.env }; delete env.CLAUDE_CODE_OAUTH_TOKEN; delete env.ANTHROPIC_API_KEY;
  let proc;
  try { proc = spawnAsAgent(bundledClaude() || 'claude', ['auth', 'login'], { env, stdio: 'pipe', shell: process.platform === 'win32' && !bundledClaude(), windowsHide: true }); }
  catch (e) { return json(res, 500, { error: 'could not start the Claude Code CLI: ' + e.message }); }
  const p = pending = { proc, out: '', url: null, code: null, timer: setTimeout(() => { if (pending === p) stop(); }, 10 * 60000) };
  p.exited = new Promise(done => { proc.on('exit', c => { p.code = c ?? 1; done(p.code); }); proc.on('error', e => { p.out += '\n' + e.message; p.code = 1; done(1); }); });
  const take = d => { p.out += d; const m = clean(p.out).match(/https:\/\/\S*oauth\/authorize\S+/); if (m) p.url = m[0]; };
  proc.stdout.on('data', take); proc.stderr.on('data', take); proc.stdin.on('error', () => {});
  for (let i = 0; i < 100 && !p.url && p.code === null; i++) await sleep(200);   // the link comes within a second or two
  if (!p.url) {
    const why = tail(p) || (p.code === null ? 'no sign-in link after 20 s' : 'the Claude Code CLI ended without a sign-in link (is `claude` installed?)');
    if (pending === p) stop();
    return json(res, 500, { error: why });
  }
  json(res, 200, { url: p.url });
}

export async function handleLoginCode(req, res) {
  const { code } = await readJson(req), p = pending;
  if (!p) return json(res, 409, { error: 'no sign-in is waiting for a code: start again' });
  if (typeof code !== 'string' || !code.trim() || /[\r\n]/.test(code.trim())) return json(res, 400, { error: 'paste the code from the sign-in page' });
  p.out = ''; p.proc.stdin.write(code.trim() + '\n');
  const done = await Promise.race([p.exited, sleep(45000).then(() => null)]);
  if (done === null) return json(res, 504, { error: tail(p) || 'no answer from the sign-in after 45 s: try again or cancel' });
  if (pending === p) stop();
  if (done !== 0 || !existsSync(credFile())) return json(res, 400, { error: tail(p) || 'the sign-in did not go through: start again for a new link' });
  preferSavedLogin();
  json(res, 200, { ok: true, method: method() });
}

export function handleLoginCancel(req, res) { stop(); json(res, 200, { ok: true }); }
