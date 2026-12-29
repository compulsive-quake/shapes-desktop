// Print monitoring (roadmap Phase 4). While a print Shapes sent is running (viewer/printwatch.js follows it), a camera
// frame is kept per layer (thinned to about 150 frames for tall prints) in projects/<slug>/prints/frames-<start>/L0001.jpg,
// so the print log can scrub through how it grew. Optional: every `every` layers Claude looks at the newest frame for
// spaghetti, a part come loose, a layer shift or a blob on the nozzle; a confident failure raises an urgent notification
// ("failure"), and with pauseOnFailure Shapes pauses the print (never stops it). The X2D's own camera detections (its
// HMS codes in module 0x0C) are turned into the same notification by viewer/notify.js.
// Settings: projects/_app/monitor.json { frames: true, ai: false, every: 10, pauseOnFailure: false, model }.
//   GET/PUT /api/monitor
import { sdkSpawn } from './sandbox.js';
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { snapshot, control } from './printer.js';
import { record } from './notify.js';

let PROJECTS = '', busy = false;
const FILE = () => join(PROJECTS, '_app', 'monitor.json');
export const DEFAULTS = { frames: true, ai: false, every: 10, pauseOnFailure: false, model: 'claude-haiku-5-5' };
export function initMonitor(projectsDir) { PROJECTS = projectsDir; }
export function monitorSettings() { try { return { ...DEFAULTS, ...JSON.parse(readFileSync(FILE(), 'utf8')) }; } catch { return { ...DEFAULTS }; } }
export function saveMonitorSettings(s) {
  const cur = monitorSettings(), out = {
    frames: s.frames ?? cur.frames, ai: s.ai ?? cur.ai, every: Math.max(2, Math.min(100, Math.round(+(s.every ?? cur.every)) || 10)),
    pauseOnFailure: s.pauseOnFailure ?? cur.pauseOnFailure, model: typeof s.model === 'string' && /^claude-[a-z0-9-]+$/.test(s.model) ? s.model : cur.model,
  };
  mkdirSync(dirname(FILE()), { recursive: true }); writeFileSync(FILE(), JSON.stringify(out, null, 2) + '\n'); return out;
}
export const framesDir = a => `prints/frames-${String(a.started).replace(/[:.]/g, '-').slice(0, 19)}`;

// called by the print watcher on every tick with the active print (after step() updated its layer)
export async function onActive(a) {
  if (!PROJECTS || !a?.slug || busy) return;
  const s = monitorSettings(); if (!s.frames && !s.ai) return;
  const layer = a.layer || 0, layers = a.layers || 0; if (!layer || a.state !== 'RUNNING') return;
  const stride = layers > 150 ? Math.ceil(layers / 150) : 1;
  const want = layer === 1 || layer % stride === 0 || (s.ai && layer % s.every === 0);
  if (!want || a.lastFrame === layer) return;
  busy = true; a.lastFrame = layer;
  try {
    const rel = `${framesDir(a)}/L${String(layer).padStart(4, '0')}.jpg`, file = join(PROJECTS, a.slug, rel);
    const jpg = await snapshot(15000); mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, jpg);
    if (s.ai && layer >= 3 && layer % s.every === 0) await judgeFrame(a, file, rel, s);
  } catch (e) { /* the camera is busy (live view open elsewhere): skip this layer */ }
  finally { busy = false; }
}

// one look by Claude (no tools, one turn) at a frame; urgent notification on a confident failure
export async function judge(file, model = DEFAULTS.model) {
  const { query } = await import('@anthropic-ai/claude-agent-sdk');
  const prompt = `This is a frame from the chamber camera of a Bambu Lab 3D printer, mid-print. Is the print failing? Look for: spaghetti (loose tangled filament), the part detached or knocked over, a layer shift (a step in the walls), a blob of plastic around the nozzle, the nozzle printing in the air. Ordinary stringing wisps, purge lines and the wipe tower are fine. Answer with JSON only: {"verdict": "ok" | "spaghetti" | "detached" | "layer_shift" | "blob" | "air" | "unsure", "confidence": 0..1, "note": "one short sentence on what you see"}`;
  async function* input() { yield { type: 'user', message: { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: readFileSync(file).toString('base64') } }, { type: 'text', text: prompt }] }, parent_tool_use_id: null }; }
  let text = '';
  for await (const m of query({ prompt: input(), options: { model, maxTurns: 1, spawnClaudeCodeProcess: sdkSpawn, allowedTools: [], mcpServers: {}, strictMcpConfig: true, settingSources: [], systemPrompt: 'You check 3D printer camera frames for print failures and answer with JSON only.' } })) {
    if (m.type === 'assistant') for (const c of m.message.content || []) if (c.type === 'text') text += c.text;
  }
  try { const j = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); return { verdict: String(j.verdict || 'unsure'), confidence: Math.max(0, Math.min(1, +j.confidence || 0)), note: String(j.note || '') }; }
  catch { return { verdict: 'unsure', confidence: 0, note: text.slice(0, 200) }; }
}
async function judgeFrame(a, file, rel, s) {
  const j = await judge(file, s.model);
  a.checks = [...(a.checks || []), { layer: a.layer, ...j, frame: rel }].slice(-50);
  const bad = !['ok', 'unsure'].includes(j.verdict);
  if (!bad || j.confidence < 0.75) return;
  let paused = false;
  if (s.pauseOnFailure && j.confidence >= 0.85) { try { paused = (await control('pause')).ok; } catch {} }
  const what = { spaghetti: 'spaghetti', detached: 'the part has come loose', layer_shift: 'a layer shift', blob: 'a blob on the nozzle', air: 'printing in the air' }[j.verdict] || j.verdict;
  record([{ kind: 'failure', title: 'Print may be failing', body: `${a.name || a.slug}, layer ${a.layer}: Claude sees ${what} (${Math.round(j.confidence * 100)} % sure). ${j.note}${paused ? ' Shapes paused the print: check it, then resume or stop.' : ''}`, slug: a.slug, urgent: true, frame: `/projects/${a.slug}/${rel}` }]);
}
export function listFrames(slug, dir) {
  const d = join(PROJECTS, slug, dir); if (!/^prints\/frames-[0-9T-]+$/.test(dir) || !existsSync(d)) return [];
  return readdirSync(d).filter(f => /^L\d+\.jpg$/.test(f)).sort().map(f => ({ layer: +f.slice(1, 5), url: `/projects/${slug}/${dir}/${f}` }));
}
