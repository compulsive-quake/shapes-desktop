// Gemini as a backup chat model (for when Claude's plan limits run out): a small agent loop over Google's Gemini API
// with the same jobs as the Claude agent: run commands, read, write and edit files in the repo, with the same Shapes
// context as its instructions. Key: GEMINI_API_KEY in .env (a free key from Google AI Studio, aistudio.google.com; it
// is not the Google AI plan and not the Google sign-in). GEMINI_MODEL picks the model, otherwise the newest Pro model the
// key can use. Usage is counted per day (Pacific time, when Google's free quotas reset) in projects/_app/gemini-usage.json;
// GEMINI_DAILY_LIMIT (requests a day) turns the count into a bar.
import { spawnAsAgent, fencePath } from './sandbox.js';
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';

const API = process.env.GEMINI_API_URL || 'https://generativelanguage.googleapis.com/v1beta';   // (the override is for tests)
const key = () => process.env.GEMINI_API_KEY || '';
export const geminiConfigured = () => !!key();
let DIR = null, ROOT = null;
export function initGemini(root, projectsDir) { ROOT = root; DIR = join(projectsDir, '_app'); }

// ---- usage per Pacific day ----
const pacificDay = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
function usageFile() { return join(DIR, 'gemini-usage.json'); }
function readUsage() { let u = {}; try { u = JSON.parse(readFileSync(usageFile(), 'utf8')); } catch {} if (u.day !== pacificDay()) u = { day: pacificDay(), requests: 0, tokens: 0, limited: null }; return u; }
function addUsage(tokens, limited = null) { const u = readUsage(); if (!limited) { u.requests++; u.tokens += tokens || 0; } else u.limited = limited; mkdirSync(DIR, { recursive: true }); writeFileSync(usageFile(), JSON.stringify(u)); }
function nextReset() { const now = new Date(), la = new Date(now.toLocaleString('en-US', { timeZone: 'America/Los_Angeles' })); const mid = new Date(la); mid.setHours(24, 0, 0, 0); return new Date(now.getTime() + (mid - la)).toISOString(); }
export function geminiUsage() {
  if (!key()) return { configured: false };
  const u = readUsage(), limit = +process.env.GEMINI_DAILY_LIMIT || 0;
  return { configured: true, model: chosen || process.env.GEMINI_MODEL || null, requests: u.requests, tokens: u.tokens, limit, percent: limit ? Math.min(100, u.requests / limit * 100) : null, limited: u.limited, resets: nextReset() };
}

// ---- which model ----
let chosen = null;
async function pickModel() {
  if (process.env.GEMINI_MODEL) return chosen = process.env.GEMINI_MODEL;
  if (chosen) return chosen;
  const r = await fetch(`${API}/models?pageSize=200`, { headers: { 'x-goog-api-key': key() }, signal: AbortSignal.timeout(15000) });
  const j = await r.json(); if (!r.ok) throw new Error(j.error?.message || `Gemini answered ${r.status}`);
  const ok = (j.models || []).filter(m => (m.supportedGenerationMethods || []).includes('generateContent')).map(m => m.name.replace(/^models\//, ''))
    .filter(n => /^gemini-\d/.test(n) && !/(tts|image|audio|live|embedding|vision|lite|computer)/.test(n));
  const ver = n => +((n.match(/^gemini-(\d+(?:\.\d+)?)/) || [])[1] || 0);
  const score = n => ver(n) * 10 + (/-pro/.test(n) ? 3 : /-flash/.test(n) ? 1 : 0) - (/(preview|exp)/.test(n) ? 0.5 : 0);
  ok.sort((a, b) => score(b) - score(a));
  if (!ok.length) throw new Error('this key can use no Gemini model');
  return chosen = ok[0];
}

// ---- tools ----
const TOOLS = [{ functionDeclarations: [
  { name: 'bash', description: 'Run a shell command (bash) in the Shapes repository root and get its output. Use it to run shape scripts (node projects/<slug>/<model>.js), the lib CLIs, ls, grep and so on. 2 minute limit.', parameters: { type: 'OBJECT', properties: { command: { type: 'STRING' }, description: { type: 'STRING', description: 'a few words on what it does' } }, required: ['command'] } },
  { name: 'read_file', description: 'Read a text file (path relative to the repo root, or absolute). Optional 1-based line offset and limit.', parameters: { type: 'OBJECT', properties: { path: { type: 'STRING' }, offset: { type: 'INTEGER' }, limit: { type: 'INTEGER' } }, required: ['path'] } },
  { name: 'view_image', description: 'Look at a picture (png, jpg, webp) in the repo: a rendered preview (projects/<slug>/previews/<model>.png, or one made with python3 lib/preview.py in.stl out.png), a photo or drawing in reference/, a library picture.', parameters: { type: 'OBJECT', properties: { path: { type: 'STRING' } }, required: ['path'] } },
  { name: 'write_file', description: 'Create or overwrite a text file with the given content.', parameters: { type: 'OBJECT', properties: { path: { type: 'STRING' }, content: { type: 'STRING' } }, required: ['path', 'content'] } },
  { name: 'edit_file', description: 'Replace old_text with new_text in a file. old_text must occur exactly once (include surrounding lines to make it unique).', parameters: { type: 'OBJECT', properties: { path: { type: 'STRING' }, old_text: { type: 'STRING' }, new_text: { type: 'STRING' } }, required: ['path', 'old_text', 'new_text'] } },
] }];
const at = (p, write) => fencePath(ROOT, p, write);   // the agent's fence (viewer/sandbox.js)
// Pictures: the conversation keeps { picture: <path> } (files, not their bytes); each request sends the newest ones as data.
const PICTURE = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' }, PICTURES_SENT = 6, PICTURE_MAX = 4e6;
const pictureType = p => PICTURE[String(p).toLowerCase().split('.').pop()];
export function withPictures(contents) {
  let left = PICTURES_SENT;
  const part = p => {
    if (!p.picture) return p;
    try { if (left > 0) { const data = readFileSync(at(p.picture)); left--; return { inlineData: { mimeType: pictureType(p.picture), data: data.toString('base64') } }; } } catch {}
    return { text: `[the picture ${p.picture}, no longer attached: view_image shows it again]` };
  };
  return contents.slice().reverse().map(c => c.parts.some(p => p.picture) ? { ...c, parts: c.parts.slice().reverse().map(part).reverse() } : c).reverse();   // newest first gets the places
}
const cap = (s, n = 30000) => s.length > n ? s.slice(0, n) + `\n… (${s.length - n} more characters cut)` : s;
function runBash(command, signal) {
  return new Promise(ok => {
    const p = spawnAsAgent('bash', ['-lc', command], { cwd: ROOT, env: process.env });
    let out = ''; const add = d => { out += d; if (out.length > 200000) out = out.slice(-200000); };
    p.stdout.on('data', add); p.stderr.on('data', add);
    const kill = () => p.kill('SIGKILL'); const timer = setTimeout(kill, 120000); signal?.addEventListener('abort', kill);
    p.on('error', e => { clearTimeout(timer); ok({ error: e.message }); });
    p.on('close', code => { clearTimeout(timer); ok({ exit_code: code, output: cap(out) }); });
  });
}
async function callTool(name, a, signal) {
  try {
    if (name === 'bash') return await runBash(String(a.command || ''), signal);
    if (name === 'read_file') { const lines = readFileSync(at(a.path), 'utf8').split('\n'), from = Math.max(1, a.offset || 1), n = a.limit || 2000; return { content: cap(lines.slice(from - 1, from - 1 + n).map((l, i) => `${from + i}\t${l}`).join('\n')), lines: lines.length }; }
    if (name === 'view_image') { const f = at(a.path); if (!pictureType(f)) return { error: 'not a png, jpg or webp picture' }; if (statSync(f).size > PICTURE_MAX) return { error: 'too big (over 4 MB): shrink it first, e.g. with python3 and Pillow' }; return { ok: true, note: 'the picture follows' }; }
    if (name === 'write_file') { const f = at(a.path, true); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, String(a.content ?? '')); return { ok: true }; }
    if (name === 'edit_file') {
      const f = at(a.path, true), s = readFileSync(f, 'utf8'), old = String(a.old_text ?? ''), n = old ? s.split(old).length - 1 : 0;
      if (n !== 1) return { error: n ? `old_text occurs ${n} times: include more lines` : 'old_text not found' };
      writeFileSync(f, s.replace(old, () => String(a.new_text ?? ''))); return { ok: true };
    }
    return { error: 'unknown tool ' + name };
  } catch (e) { return { error: e.message }; }
}
export const geminiToolName = n => ({ bash: 'Bash', read_file: 'Read', view_image: 'Read', write_file: 'Write', edit_file: 'Edit' })[n] || n;

// ---- one turn ----
// history: the stored Gemini contents of this project's conversation (kept verbatim, thought signatures included)
// emit(type, data) reports into the chat like the Claude agent does
// images: paths of the message's pictures, relative to the repo root
export async function geminiTurn({ prompt, images = [], system, history, emit, signal, maxSteps = 40 }) {
  if (!key()) throw new Error('Gemini is not set up: put a free key from aistudio.google.com in GEMINI_API_KEY in the server\'s .env and restart Shapes');
  const model = await pickModel();
  const contents = [...history, { role: 'user', parts: [...images.filter(pictureType).map(picture => ({ picture })), { text: prompt }] }];
  let steps = 0;
  for (;;) {
    if (signal?.aborted) throw new Error('stopped');
    if (++steps > maxSteps) { emit('meta', `stopped after ${maxSteps} steps`); break; }
    const r = await fetch(`${API}/models/${model}:generateContent`, { method: 'POST', signal, headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key() },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: withPictures(contents), tools: TOOLS, generationConfig: { temperature: 0.4 } }) });
    const j = await r.json().catch(() => ({}));
    if (r.status === 429) { addUsage(0, new Date().toISOString()); throw new Error(`Gemini's free limit for ${model} is used up for now (${j.error?.message?.split('.')[0] || 'quota'}). It resets by midnight Pacific; switch back to Claude meanwhile.`); }
    if (!r.ok) throw new Error(j.error?.message || `Gemini answered ${r.status}`);
    addUsage(j.usageMetadata?.totalTokenCount || 0);
    const content = j.candidates?.[0]?.content;
    if (!content?.parts?.length) { const why = j.candidates?.[0]?.finishReason || j.promptFeedback?.blockReason || 'no answer'; throw new Error(`Gemini gave no answer (${why})`); }
    contents.push({ role: 'model', parts: content.parts });
    const text = content.parts.filter(p => p.text && !p.thought).map(p => p.text).join('');
    if (text.trim()) { emit('text_start', {}); emit('text', text); }
    const calls = content.parts.filter(p => p.functionCall);
    if (!calls.length) break;
    const results = [], shown = [];
    for (const c of calls) {
      const id = 'g' + Math.random().toString(36).slice(2, 10), { name, args = {} } = c.functionCall;
      emit('tool', { id, name: geminiToolName(name), input: name === 'bash' ? (args.description || args.command || '') : String(args.path || ''), done: false, error: false });
      const out = await callTool(name, args, signal);
      emit('tool_done', { id, error: !!out.error || (out.exit_code != null && out.exit_code !== 0) });
      results.push({ functionResponse: { name, response: out } });
      if (name === 'view_image' && out.ok) shown.push({ picture: String(args.path) });
    }
    contents.push({ role: 'user', parts: [...results, ...shown] });
  }
  return { model, contents, steps };
}
