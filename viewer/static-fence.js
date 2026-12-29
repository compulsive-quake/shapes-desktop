// Which files the static route hands out. Everything in the repo used to be reachable by anyone signed in (and by the chat
// agent over loopback), also projects/_app/private/ (accounts, the Drive token, connector grants). Now it is a list of
// what the page needs:
//   viewer/ and lib/ (page code), two packages of node_modules, library/ without its hidden files, and projects/<slug>/
//   with the hidden entries only where the page shows them (revisions, pictures pasted into the chat).
// The same rule is applied to the real path, so a link made inside a project cannot point out of it.
import { resolve, relative, sep, extname } from 'node:path';
import { realpathSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { DESKTOP } from './desktop.js';

const PACKAGES = ['@micropython/micropython-webassembly-pyscript', 'esptool-js', 'three/build', 'three/examples/jsm'];
const HIDDEN_OK = ['_revisions', '_chat-images'];   // directly under a project

function allowedParts(p) {
  if (!p.length || p.some(s => s === '..' || s.startsWith('.') || /[:~]|[. ]$/.test(s))) return false;   // dot files; Windows' other spellings of a name
  const top = p[0];
  if (top === 'viewer' || top === 'lib') return p.length > 1;
  if (top === 'node_modules') { const rest = p.slice(1).join('/'); return PACKAGES.some(n => rest.startsWith(n + '/')); }
  if (top === 'library') return p.length > 1 && !p.slice(1).some(s => s.startsWith('_'));
  if (top === 'projects') {
    if (p.length < 3 || p[1].startsWith('_')) return false;
    return !p.slice(2).some((s, i) => s.startsWith('_') && !(i === 0 && HIDDEN_OK.includes(s)));
  }
  return false;
}
const partsOf = (root, f) => { const r = relative(root, f); return r ? r.split(sep) : []; };

// the file to serve for a decoded URL path, or null
export function staticFile(root, urlPath) {
  if (/\0/.test(urlPath)) return null;
  const base = resolve(root), file = resolve(base, '.' + urlPath);
  const p = partsOf(base, file); if (!allowedParts(p)) return null;
  let real; try { real = realpathSync(file); } catch { return null; }
  // projects/ and library/ may themselves be mounts or links: compare inside the real top folder
  let top; try { top = realpathSync(resolve(base, p[0])); } catch { return null; }
  const q = partsOf(top, real); if (!q.length || q[0] === '..' || !allowedParts([p[0], ...q])) return null;
  if (p[0] === 'projects' && q[0] !== p[1]) return null;   // another project's file through a link
  return { file: real, top: p[0], slug: p[0] === 'projects' ? p[1] : null, rest: p.slice(2) };
}
// files people upload are shown, never run: an svg, web page or script opened on its own gets no scripts and no session
export function uploadHeaders(top, file) {
  const h = { 'X-Content-Type-Options': 'nosniff' };
  if ((top === 'projects' || top === 'library') && /^\.(svg|html?|xhtml|xml|js|mjs)$/i.test(extname(file))) h['Content-Security-Policy'] = "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:";
  return h;
}
// project and library files that a browser could run as code are handed out as plain text
export const asText = (top, file) => (top === 'projects' || top === 'library') && /^\.(html?|xhtml|xml|js|mjs)$/i.test(extname(file));
// The page itself: scripts only from this server's own files and the three.js CDN, inline ones only with the nonce of this
// answer. Names, notes and READMEs of other people's projects are shown in it, so nothing in them may ever run.
// index.html names three.js on its CDN; the server swaps in its own copy (npm `three`, the same version), so the page
// also works without the internet. The CDN stays as the fallback for an install without the package.
const CDN = 'https://cdn.jsdelivr.net/npm/three@0.169.0/';
const ownThree = existsSync(fileURLToPath(new URL('../node_modules/three/build/three.module.js', import.meta.url)));
export function pageWithPolicy(html) {
  if (DESKTOP) html = html.replace(/<body(?: class="([^"]*)")?/, (_, c) => `<body class="${c ? c + ' ' : ''}desktop"`);
  if (ownThree) html = html.split(CDN).join('/node_modules/three/');
  const nonce = randomBytes(18).toString('base64');
  return { html: html.replace(/<script(?=[\s>])/g, `<script nonce="${nonce}"`), policy: `script-src 'self' 'nonce-${nonce}' 'wasm-unsafe-eval'${ownThree ? '' : ' ' + CDN}; worker-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'` };
}
// The firmware emulator's worker runs the project's MicroPython: it may load its own two modules and the interpreter,
// and talk to nothing else (a worker is bound by the policy of its own file)
export const workerPolicy = origin => `default-src 'none'; script-src ${origin}/viewer/ ${origin}/lib/ ${origin}/node_modules/@micropython/ 'wasm-unsafe-eval' 'unsafe-eval'; connect-src ${origin}/node_modules/@micropython/`;
