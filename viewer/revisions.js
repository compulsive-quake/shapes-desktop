// Revision log of every STL model: whenever a model's content changes, a copy goes to
// projects/<slug>/_revisions/<model>/<id>.stl with an entry in index.json { id, time, note, bytes, hash, srcMtime, from }.
// The note says what caused the change: the chat request Claude was working on, a viewer edit (Apply, Open…), or
// "changed on disk" for a script run outside the chat. The browser renders <id>.png previews and POSTs them here.
// Restoring copies a revision back over the model; the state before is captured first, so going back is never lossy,
// and the new top entry records `from` (the id it was restored from) so Ctrl+Z / Ctrl+Y can walk the timeline.
// Underscore folders are hidden from the viewer and ignored by git.
import { existsSync, mkdirSync, readFileSync, writeFileSync, copyFileSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

const KEEP = 40;                 // revisions kept per model
const SETTLE_MS = 800;           // a file younger than this may still be being written: wait for the next poll
const notes = new Map();         // "slug/model" -> note for the next captured change of that file
let agent = null;                // { slug, request, until }: the chat turn that is (or just was) changing files

export function noteNextChange(slug, model, note) { notes.set(slug + '/' + model, note); }
export function agentWorking(slug, request) { agent = { slug, request, until: Infinity }; }
export function agentDone(slug) { if (agent?.slug === slug) agent.until = Date.now() + 15000; }

const revDir = (projectDir, model) => join(projectDir, '_revisions', model.replace(/\.stl$/i, ''));
function readIndex(dir) { try { return JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8')); } catch { return []; } }
function writeIndex(dir, list) { writeFileSync(join(dir, 'index.json'), JSON.stringify(list, null, 1)); }

// Snapshot the model if its content differs from the latest revision. Cheap when nothing changed (a stat compare).
export function capture(slug, projectDir, model, opts = {}) {
  const file = join(projectDir, model);
  if (!existsSync(file)) return null;
  const st = statSync(file);
  if (!opts.force && Date.now() - st.mtimeMs < SETTLE_MS) return null;
  const dir = revDir(projectDir, model), list = readIndex(dir), last = list[list.length - 1];
  if (last && last.srcMtime === st.mtimeMs && last.bytes === st.size) return null;
  const data = readFileSync(file), hash = createHash('sha1').update(data).digest('hex').slice(0, 16);
  if (last && last.hash === hash) { last.srcMtime = st.mtimeMs; writeIndex(dir, list); return null; }   // touched, not changed
  mkdirSync(dir, { recursive: true });
  let id = String(Date.now()); while (list.some(r => r.id === id)) id = String(+id + 1);
  const key = slug + '/' + model;
  let note = notes.get(key); notes.delete(key);
  if (!note && agent && agent.slug === slug && Date.now() < agent.until) note = 'Claude: ' + agent.request.replace(/\s+/g, ' ').slice(0, 160);
  if (!note) note = list.length ? 'changed on disk (script run)' : 'first version seen';
  const rev = { id, time: Date.now(), note, bytes: st.size, hash, srcMtime: st.mtimeMs, from: opts.from || null };
  writeFileSync(join(dir, id + '.stl'), data);
  list.push(rev);
  while (list.length > KEEP) { const old = list.shift(); for (const ext of ['.stl', '.png']) { try { unlinkSync(join(dir, old.id + ext)); } catch {} } }
  writeIndex(dir, list);
  console.log(`revision ${slug}/${model} #${list.length}: ${note}`);
  return rev;
}

export function listRevisions(projectDir, model) {
  const dir = revDir(projectDir, model);
  return readIndex(dir).map(({ srcMtime, ...r }) => ({ ...r, preview: existsSync(join(dir, r.id + '.png')) }));
}

export function restore(slug, projectDir, model, id) {
  const dir = revDir(projectDir, model), rev = readIndex(dir).find(r => r.id === id);
  if (!rev) return false;
  capture(slug, projectDir, model, { force: true });   // keep what is current before overwriting it
  copyFileSync(join(dir, id + '.stl'), join(projectDir, model));
  noteNextChange(slug, model, `back to ${new Date(rev.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · ${rev.note}`);
  capture(slug, projectDir, model, { force: true, from: id });
  return true;
}

export function savePreview(projectDir, model, id, png) {
  const dir = revDir(projectDir, model);
  if (!/^\d+$/.test(id) || !existsSync(join(dir, id + '.stl'))) return false;
  writeFileSync(join(dir, id + '.png'), png);
  return true;
}
