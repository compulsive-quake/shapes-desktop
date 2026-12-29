// The component library (library/<id>/) and the projects' wiring diagrams (projects/<slug>/wiring.json).
// Formats and the diagram maths live in wiring-core.js (shared with the page).
//
//   node lib/wiring.js library                 every component: id, category, pins, files, projects that use it
//   node lib/wiring.js component <id>          one component in full: specs, pins with what they can do, mounting notes, files
//   node lib/wiring.js show <slug>             the project's diagram: parts, wires (with the pin each end is on), links, mistakes
//   node lib/wiring.js check <slug>            also flags pins used twice, MCU pins with warnings (strapping, boot, LED) and
//                                              parts of the assembly that are not in the diagram
//   node lib/wiring.js pcb <slug> [seed]       the PCB tab's board: size, parts and where they sit, solder lines, jumpers,
//                                              soldered leads, off-board wiring, and a self-check of the layout
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync, mkdirSync, renameSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { normalizeComponent, normalizeWiring, guessKind, slugId, wireActive, pinOf } from './wiring-core.js';
import { layoutBoard, checkBoard, PITCH } from './pcb-core.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const libraryDir = join(root, 'library');
const projectsDir = join(root, 'projects');
const ID = /^[a-z0-9][a-z0-9._-]*$/;
const readJson = f => JSON.parse(readFileSync(f, 'utf8'));

export const componentDir = id => typeof id === 'string' && ID.test(id) && existsSync(join(libraryDir, id, 'component.json')) ? join(libraryDir, id) : null;
export const libraryIds = () => existsSync(libraryDir) ? readdirSync(libraryDir).filter(id => ID.test(id) && existsSync(join(libraryDir, id, 'component.json'))).sort() : [];
// The folder's files besides component.json, with their kind and caption.
export function componentFiles(id, c) {
  const dir = join(libraryDir, id);
  return readdirSync(dir, { withFileTypes: true }).filter(e => e.isFile() && e.name !== 'component.json' && !e.name.startsWith('_') && !e.name.startsWith('.'))
    .map(e => { const st = statSync(join(dir, e.name)), m = c?.files[e.name]; return { name: e.name, size: st.size, mtime: st.mtimeMs, kind: m?.kind || guessKind(e.name), caption: m?.caption || '' }; })
    .sort((a, b) => ['pinout', 'photo', 'drawing', 'texture', 'model', 'datasheet', 'other'].indexOf(a.kind) - ['pinout', 'photo', 'drawing', 'texture', 'model', 'datasheet', 'other'].indexOf(b.kind) || a.name.localeCompare(b.name));
}
// { raw, component, errors } of one component (null raw: missing or not JSON)
export function loadComponent(id) {
  const dir = componentDir(id);
  if (!dir) return { raw: null, component: null, errors: [`no component "${id}" in library/`] };
  let raw; try { raw = readJson(join(dir, 'component.json')); } catch (e) { return { raw: null, component: null, errors: [`library/${id}/component.json is not valid JSON: ${e.message}`] }; }
  return { raw, ...normalizeComponent(raw, id) };
}
// id -> normalized component, for normalizeWiring
export function loadLibrary() {
  const lib = {};
  for (const id of libraryIds()) { const c = loadComponent(id); if (c.component) lib[id] = c.component; }
  return lib;
}
export function saveComponent(id, raw) {
  const { component, errors } = normalizeComponent(raw, id);
  const { id: _, ...keep } = raw;   // the folder name is the id
  writeFileSync(join(libraryDir, id, 'component.json'), JSON.stringify(keep, null, 2) + '\n');
  return { component, errors };
}
// A new, empty component (pins come later: from the chat, or Edit in the Library). Returns its id.
export function createComponent(name, category = 'other') {
  let id = slugId(name) || 'component', n = 2;
  while (existsSync(join(libraryDir, id))) id = `${slugId(name)}-${n++}`;
  mkdirSync(join(libraryDir, id), { recursive: true });
  writeFileSync(join(libraryDir, id, 'component.json'), JSON.stringify({ name: String(name).trim(), category, description: '', specs: {}, pins: [], mounting: '', notes: '' }, null, 2) + '\n');
  return id;
}
// Deleting a library file moves it to library/<id>/_trash/ (never served, never listed).
export function trashComponentFile(id, name) {
  const dir = componentDir(id);
  if (!dir || !name || name === 'component.json' || /[\\/]/.test(name) || name.startsWith('_') || !existsSync(join(dir, name))) return false;
  mkdirSync(join(dir, '_trash'), { recursive: true });
  renameSync(join(dir, name), join(dir, '_trash', Date.now() + '-' + name));
  return true;
}
// Newest change anywhere in the library (the page's 1 s poll reloads the Library when it moves).
export function libraryMtime() {
  if (!existsSync(libraryDir)) return 0;
  let t = statSync(libraryDir).mtimeMs;
  for (const id of libraryIds()) { const d = join(libraryDir, id); t = Math.max(t, statSync(d).mtimeMs, statSync(join(d, 'component.json')).mtimeMs); }
  return t;
}
// Which projects use each component: id -> [slug]
export function usage() {
  const out = {};
  if (!existsSync(projectsDir)) return out;
  for (const slug of readdirSync(projectsDir)) {
    const f = join(projectsDir, slug, 'wiring.json');
    if (slug.startsWith('_') || !existsSync(f)) continue;
    try { for (const p of readJson(f).parts || []) if (p?.component) (out[p.component] ||= []).includes(slug) || out[p.component].push(slug); } catch {}
  }
  return out;
}

export const wiringFile = dir => join(dir, 'wiring.json');
export const wiringMtime = dir => { const f = wiringFile(dir); return existsSync(f) ? statSync(f).mtimeMs : 0; };
// { raw, diagram (normalized), components (the ones it uses), errors }
export function loadWiring(dir) {
  const f = wiringFile(dir), lib = loadLibrary();
  if (!existsSync(f)) return { raw: null, diagram: normalizeWiring(null, lib), components: {}, errors: [] };
  let raw; try { raw = readJson(f); } catch (e) { return { raw: null, diagram: normalizeWiring(null, lib), components: {}, errors: ['wiring.json is not valid JSON: ' + e.message] }; }
  const diagram = normalizeWiring(raw, lib), components = {};
  for (const p of raw.parts || []) if (lib[p?.component]) components[p.component] = lib[p.component];
  return { raw, diagram, components, errors: diagram.errors };
}
// One part, wire and link per line so the file reads well and diffs stay small.
export function saveWiring(dir, raw) {
  const list = (name, a) => `  "${name}": [` + (a?.length ? '\n' + a.map(x => '    ' + JSON.stringify(x)).join(',\n') + '\n  ' : '') + ']';
  const { parts, wires, links, ...rest } = raw;
  const head = Object.entries(rest).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`);
  writeFileSync(wiringFile(dir), '{\n' + [...head, list('parts', parts), list('wires', wires), list('links', links)].join(',\n') + '\n}\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [cmd, arg] = process.argv.slice(2);
  const fn = f => f.length ? ` [${f.join(' ')}]` : '';
  if (cmd === 'library') {
    const used = usage();
    if (!libraryIds().length) console.log('the library is empty');
    for (const id of libraryIds()) {
      const { component: c, errors } = loadComponent(id);
      if (!c) { console.log(`${id}: ${errors.join('; ')}`); continue; }
      console.log(`${id}  (${c.category})  ${c.name} — ${c.pins.length} pins, ${componentFiles(id, c).length} files${c.mounting ? ', mounting notes' : ''}${used[id] ? '  used in: ' + used[id].join(', ') : ''}`);
      for (const e of errors) console.log('  ! ' + e);
    }
  } else if (cmd === 'component' && arg) {
    const { component: c, errors } = loadComponent(arg);
    if (!c) { console.log(errors.join('\n')); process.exit(1); }
    console.log(`${c.name} (${c.id}, ${c.category})\n${c.description}`);
    for (const [k, v] of Object.entries(c.specs)) console.log(`  ${k}: ${v}`);
    console.log('pins:'); for (const p of c.pins) console.log(`  ${p.side.padEnd(5)} ${p.id} "${p.label}" ${p.type}${fn(p.func)}${p.note ? ' — ' + p.note : ''}${p.warn ? ' — WARNING: ' + p.warn : ''}${p.nc ? ' — NEVER CONNECT: ' + p.nc : ''}`);
    if (c.mounting) console.log('mounting:\n' + c.mounting);
    if (c.notes) console.log('notes:\n' + c.notes);
    for (const l of c.links) console.log(`buy: ${l.store} ${l.price ?? ''} ${l.url}`);
    for (const f of componentFiles(arg, c)) console.log(`file: library/${arg}/${f.name} (${f.kind}${f.caption ? ': ' + f.caption : ''})`);
    for (const e of errors) console.log('  ! ' + e);
  } else if ((cmd === 'show' || cmd === 'check') && arg && existsSync(join(projectsDir, arg))) {
    const dir = join(projectsDir, arg), w = loadWiring(dir), d = w.diagram;
    if (!w.raw && !w.errors.length) console.log('no wiring.json yet');
    for (const p of d.parts) console.log(`part ${p.id}: ${p.name} = library/${p.component}${p.hidden ? ' (hidden)' : ''}  at ${p.x},${p.y}${p.rot ? ' rot ' + p.rot : ''}${p.flip ? ' flipped' : ''}`);
    const part = id => d.parts.find(p => p.id === id), lbl = r => `${r[0]}.${pinOf(part(r[0]), r[1])?.label || r[1]}`;
    for (const x of d.wires) console.log(`wire ${x.id} [${x.kind}${x.needs !== 'gpio' ? ', needs ' + x.needs : ''}${x.link ? ', link ' + x.link : ''}${x.unless ? ', unless ' + x.unless : ''}]${wireActive(x, d) ? '' : ' (off)'}: ${lbl(x.from)} -> ${lbl(x.to)}  ${x.label}`);
    for (const l of d.links) console.log(`link ${l.id}: ${l.on ? 'on' : 'off'}  ${l.label}`);
    const problems = [...w.errors];
    if (cmd === 'check') {
      const on = new Map();
      for (const x of d.wires.filter(x => wireActive(x, d))) for (const r of [x.from, x.to]) {
        const pin = pinOf(part(r[0]), r[1]);
        if (pin?.warn) problems.push(`${lbl(r)} (wire ${x.id}): ${pin.warn}`);
        if (pin?.func.length) { const k = r.join('.'); if (on.has(k) && on.get(k) !== x.kind) problems.push(`${lbl(r)} carries two different signals (${on.get(k)} and ${x.kind})`); on.set(k, x.kind); }
      }
      let asm = []; try { asm = readJson(join(dir, 'assembly.json')).parts.filter(p => p.component && p.library); } catch {}
      for (const a of asm) if (!d.parts.some(p => p.component === a.library)) problems.push(`assembly component ${a.id} (library ${a.library}) is not in the wiring diagram`);
    }
    for (const e of [...new Set(problems)]) console.log('  ! ' + e);
  } else if (cmd === 'pcb' && arg && existsSync(join(projectsDir, arg))) {
    const w = loadWiring(join(projectsDir, arg)), seed = process.argv[4] ? Number(process.argv[4]) : undefined, t0 = Date.now();
    const b = layoutBoard(w.diagram, seed), mm = n => (n * PITCH).toFixed(1);
    if (!b.blocks.length) console.log('nothing to put on a board (no part in the build has a "pcb" footprint in the library)');
    else console.log(`board: ${b.cols} x ${b.rows} holes (${mm(b.cols)} x ${mm(b.rows)} mm), fits ${b.board ? b.board.name + ` (${b.board.cols} x ${b.board.rows})` : 'no standard board'}; laid out in ${Date.now() - t0} ms`);
    for (const bl of b.blocks) console.log(`${bl.lead ? 'pads' : 'part'} ${bl.name} at ${bl.x},${bl.y} (${bl.rw} x ${bl.rh}${bl.rot ? ', turned ' + bl.rot + '°' : ''}): ${bl.holes.map(h => `${h.label}@${h.x},${h.y}`).join(' ')}`);
    for (const t of b.traces) console.log(`solder line, ${t.segs.length} holes long: ${b.nets[t.net].label}`);
    for (const j of b.jumpers) console.log(`jumper ${j.a} -> ${j.b}: ${b.nets[j.net].label}`);
    for (const f of b.flies) console.log(`lead from ${f.block} ${f.label} to hole ${f.to ?? '(nothing)'}`);
    for (const x of b.offWires) console.log(`off the board: ${x.label}`);
    if (b.unmarked.length) console.log(`not marked pcb / not pcb in the library: ${b.unmarked.join(', ')}`);
    for (const e of checkBoard(b)) console.log('  ! ' + e);
  } else {
    console.log('usage: node lib/wiring.js library | component <id> | show <slug> | check <slug> | pcb <slug> [seed]');
    process.exit(1);
  }
}
