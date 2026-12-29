// Bambu's HMS codes in plain words (2.24.0). Bambu publishes every code's text at e.bambulab.com/query.php?lang=en
// (~320 KB, the same list Bambu Studio and Handy use). The server fetches it when it has no copy or the copy is older
// than 7 days, keeps the English device texts in library/_hms.json (the library volume on a server) and answers
// describe('HMS_0501_0400_0003_0002') -> { code, text: 'Threaded rods need lubrication now.', level: 'notice' }.
// Level from the third group: 1 fatal, 2 serious, 3 common (a notice or reminder), 4 info.
import { readFileSync, writeFileSync, statSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const FILE = join(root, 'library', '_hms.json'), URL_EN = 'https://e.bambulab.com/query.php?lang=en', WEEK = 7 * 864e5;
let table = null, loading = null, failedAt = 0;

function load() {
  if (table) return table;
  try { table = JSON.parse(readFileSync(FILE, 'utf8')).codes || {}; } catch { table = {}; }
  return table;
}
async function refresh() {
  if (loading || Date.now() - failedAt < 3600e3) return loading;
  loading = (async () => {
    try {
      const r = await fetch(URL_EN, { signal: AbortSignal.timeout(30000) });
      const j = await r.json(), list = j?.data?.device_hms?.en || [], codes = {};
      for (const e of list) if (e.ecode && e.intro) codes[e.ecode.toUpperCase()] = e.intro.replace(/\s+/g, ' ').trim();
      for (const e of j?.data?.device_error?.en || []) if (e.ecode && e.intro) codes['E' + e.ecode.toUpperCase()] = e.intro.replace(/\s+/g, ' ').trim();
      if (Object.keys(codes).length < 100) throw new Error('short list');
      mkdirSync(dirname(FILE), { recursive: true });
      writeFileSync(FILE, JSON.stringify({ fetched: new Date().toISOString(), ver: j?.data?.device_hms?.ver || j?.ver, codes }));
      table = codes;
    } catch (e) { failedAt = Date.now(); console.error('hms: could not fetch Bambu\'s code list:', e.message); }
    finally { loading = null; }
  })();
  return loading;
}
export function hmsReady() {
  let age = Infinity; try { age = Date.now() - statSync(FILE).mtimeMs; } catch {}
  if (age > WEEK) refresh();
  return load();
}
const LEVELS = { 1: 'fatal', 2: 'serious', 3: 'notice', 4: 'info' };
// 'HMS_0501_0400_0003_0002' or a print_error like '0500C010' / 'HMS_...'
export function describe(code) {
  const t = hmsReady(), c = String(code).toUpperCase();
  const m = c.match(/^HMS_([0-9A-F]{4})_([0-9A-F]{4})_([0-9A-F]{4})_([0-9A-F]{4})$/);
  if (m) return { code: c, text: t[m.slice(1).join('')] || '', level: LEVELS[parseInt(m[3], 16)] || 'serious', url: articleUrl(m.slice(1).join(''), 'device_hms'), ...muteOf(c) };
  const e = c.replace(/[^0-9A-F]/g, '');
  return { code: c, text: t['E' + e] || t[e] || '', level: 'serious', url: articleUrl(e, 'device_error'), ...muteOf(c) };
}
// Bambu's own page for a code: e.bambulab.com redirects to the wiki article for this printer model (d = the serial's
// first 3 characters, 20P = X2D), e.g. HMS_0501_0400_0003_0002 -> wiki.bambulab.com/en/h2/troubleshooting/hmscode/0501_0400_0003_0002
const articleUrl = (hex, kind) => `https://e.bambulab.com/index.php?e=${hex}&d=${String(process.env.BAMBU_SERIAL || '20P').slice(0, 3)}&s=${kind}&lang=en`;
// plain words only (the code goes in the link); a code Bambu has no text for stays a code
export const describeText = code => { const d = describe(code); return d.text || d.code; };

// ---- snooze / dismiss (2.24.2): projects/_app/hms-mute.json { code: { kind: 'snooze' | 'dismiss', until } }. A snoozed
// code is quiet for a day; a dismissed one until the printer stops reporting it (then a new occurrence counts again).
let MUTE = null;
export function initHmsMute(projectsDir) { MUTE = join(projectsDir, '_app', 'hms-mute.json'); }
const mutes = () => { try { return JSON.parse(readFileSync(MUTE, 'utf8')); } catch { return {}; } };
const saveMutes = m => { try { mkdirSync(dirname(MUTE), { recursive: true }); writeFileSync(MUTE, JSON.stringify(m, null, 1)); } catch {} };
function muteOf(code) { if (!MUTE) return {}; const x = mutes()[code]; return x && (x.kind === 'dismiss' || x.until > Date.now()) ? { muted: x.kind, until: x.until || null } : {}; }
export const isMuted = code => !!muteOf(String(code).toUpperCase()).muted;
export function mute(code, kind) {
  const m = mutes(), c = String(code || '').toUpperCase(); if (!/^[A-Z0-9_]{6,40}$/.test(c)) throw new Error('bad code');
  if (kind === 'clear') delete m[c]; else m[c] = kind === 'dismiss' ? { kind: 'dismiss', at: Date.now() } : { kind: 'snooze', until: Date.now() + 864e5 };
  saveMutes(m); return muteOf(c);
}
// with every report: dismissed codes the printer no longer reports are forgotten, expired snoozes too
export function forgetGone(active) {
  if (!MUTE) return; const m = mutes(), now = Date.now(), set = new Set(active.map(x => String(x).toUpperCase())); let changed = false;
  for (const [c, x] of Object.entries(m)) if ((x.kind === 'dismiss' && !set.has(c)) || (x.kind === 'snooze' && x.until < now && !set.has(c))) { delete m[c]; changed = true; }
  if (changed) saveMutes(m);
}
