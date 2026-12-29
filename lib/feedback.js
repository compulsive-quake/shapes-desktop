// The checklist (features to confirm) and the to-do list, in projects/_app/checklist.json and todo.json:
//   checklist { "items": [{ id, text, how, area, since, added, status: null | "works" | "broken", note, at }] }
//   todo      { "items": [{ id, text, project, view, added, done, doneAt }] }
// The viewer's Checklist window and light bulb edit them; Claude reads them.
//   node lib/feedback.js show | add-check "<text>" [--how "<how to try it>"] [--area <area>] | todo "<text>" | done <id>
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const DIR = join(root, 'projects', '_app');
const FILES = { checklist: join(DIR, 'checklist.json'), todo: join(DIR, 'todo.json') };
const newId = () => Date.now().toString(36) + randomBytes(2).toString('hex');
const clean = (s, n = 2000) => String(s ?? '').replace(/\r/g, '').slice(0, n).trim();

export function load(kind) {
  try { const d = JSON.parse(readFileSync(FILES[kind], 'utf8')); return { items: Array.isArray(d.items) ? d.items : [] }; } catch { return { items: [] }; }
}
function save(kind, d) {
  mkdirSync(DIR, { recursive: true });
  const tmp = FILES[kind] + '.tmp'; writeFileSync(tmp, JSON.stringify(d, null, 1) + '\n'); renameSync(tmp, FILES[kind]);
  return d;
}
export const both = () => ({ checklist: load('checklist').items, todo: load('todo').items });

// ---- checklist ----
export function addCheck({ text, how, area, since }) {
  text = clean(text, 400); if (!text) throw new Error('text is empty');
  const d = load('checklist');
  const same = d.items.find(i => i.text.toLowerCase() === text.toLowerCase());
  if (same) { Object.assign(same, { how: clean(how) || same.how, area: clean(area, 60) || same.area, since: clean(since, 20) || same.since }); save('checklist', d); return same; }
  const it = { id: newId(), text, how: clean(how), area: clean(area, 60), since: clean(since, 20), added: new Date().toISOString(), status: null, note: '', at: null };
  d.items.push(it); save('checklist', d); return it;
}
// status: "works" | "broken" | null (back to unconfirmed); note optional
export function setCheck(id, { status, note }) {
  const d = load('checklist'), it = d.items.find(i => i.id === id); if (!it) throw new Error('no checklist item ' + id);
  if (status !== undefined) { if (![null, 'works', 'broken'].includes(status)) throw new Error('status: works, broken or null'); it.status = status; it.at = status ? new Date().toISOString() : null; }
  if (note !== undefined) it.note = clean(note);
  save('checklist', d); return it;
}
export function removeCheck(id) { const d = load('checklist'); d.items = d.items.filter(i => i.id !== id); save('checklist', d); }

// ---- to-do ----
export function addTodo({ text, project, view }) {
  text = clean(text, 1000); if (!text) throw new Error('text is empty');
  const d = load('todo'), it = { id: newId(), text, project: clean(project, 80), view: clean(view, 40), added: new Date().toISOString(), done: false, doneAt: null };
  d.items.push(it); save('todo', d); return it;
}
export function setTodo(id, { done, text }) {
  const d = load('todo'), it = d.items.find(i => i.id === id); if (!it) throw new Error('no to-do ' + id);
  if (done !== undefined) { it.done = !!done; it.doneAt = done ? new Date().toISOString() : null; }
  if (text !== undefined && clean(text)) it.text = clean(text, 1000);
  save('todo', d); return it;
}
export function removeTodo(id) { const d = load('todo'); d.items = d.items.filter(i => i.id !== id); save('todo', d); }

// One paragraph for the chat agent's context: what is broken, what waits for the user, his open to-dos.
export function summary() {
  const { checklist, todo } = both();
  const broken = checklist.filter(i => i.status === 'broken'), open = checklist.filter(i => !i.status), todos = todo.filter(i => !i.done);
  if (!broken.length && !open.length && !todos.length) return '';
  const q = s => '"' + s.replace(/\s+/g, ' ').slice(0, 140) + '"';
  return [broken.length && `the user marked these BROKEN in his checklist: ${broken.map(i => q(i.text) + (i.note ? ` (his note: ${q(i.note)})` : '')).join('; ')}.`,
    open.length && `${open.length} checklist item(s) still wait for him to confirm.`,
    todos.length && `His open to-dos (ideas he jotted down while using Shapes): ${todos.slice(-15).map(i => q(i.text) + (i.project ? ` [${i.project}]` : '')).join('; ')}.`].filter(Boolean).join(' ');
}

// ---- CLI ----
function print({ checklist, todo }) {
  const mark = { works: '✓ works ', broken: '✗ BROKEN', null: '· to try' };
  console.log(`Checklist (${checklist.filter(i => i.status === 'works').length} works, ${checklist.filter(i => i.status === 'broken').length} broken, ${checklist.filter(i => !i.status).length} to try)`);
  for (const i of checklist) console.log(`  ${mark[i.status]}  ${i.id}  ${i.since ? `[${i.since}${i.area ? ' ' + i.area : ''}] ` : ''}${i.text}${i.note ? `\n             note: ${i.note}` : ''}`);
  console.log(`\nTo-do (${todo.filter(i => !i.done).length} open)`);
  for (const i of todo) console.log(`  ${i.done ? '[x]' : '[ ]'}  ${i.id}  ${i.text}${i.project ? `  (${i.project})` : ''}`);
}

if (process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('lib/feedback.js')) {
  const args = process.argv.slice(2), opt = k => { const i = args.indexOf('--' + k); return i >= 0 ? args.splice(i, 2)[1] : undefined; };
  const how = opt('how'), area = opt('area'), since = opt('since') || JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
  const [cmd, a] = args;
  try {
    if (!cmd || cmd === 'show') print(both());
    else if (cmd === 'add-check') { const it = server ? (await api(server, '/api/feedback/checklist', 'POST', { text: a, how, area, since })).item : addCheck({ text: a, how, area, since }); console.log('on the checklist: ' + it.id + '  ' + it.text); }
    else if (cmd === 'todo') { const it = server ? (await api(server, '/api/feedback/todo', 'POST', { text: a })).item : addTodo({ text: a }); console.log('to-do added: ' + it.id); }
    else if (cmd === 'done') { server ? await api(server, '/api/feedback/todo/' + a, 'PUT', { done: true }) : setTodo(a, { done: true }); console.log('done: ' + a); }
    else { console.log('node lib/feedback.js show | add-check "<text>" [--how …] [--area …] [--since …] | todo "<text>" | done <id>'); process.exit(1); }
  } catch (e) { console.error(e.message); process.exit(1); }
}
