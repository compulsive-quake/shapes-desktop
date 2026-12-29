// Saved perfboards of a project (the PCB tab): projects/<slug>/boards/<name>.json, one file per board or revision.
//   { name, note, size: { cols, rows }, only: [wiring part ids on this board] | null (= every board-mountable part),
//     place: { blockId: [x, y, quarter turns] }, fixed: [blockIds kept where they are by Auto arrange], seed, saved }
// Block ids are wiring part ids, "lead:<part id>" for the solder pads of a part that is not on the board.
// The layout itself is lib/pcb-core.js layoutBoard(d, seed, { only, size, place, fixed, manual }).
//   node lib/boards.js list <slug> | show <slug> <name>
import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync, statSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const boardsDir = dir => join(dir, 'boards');
export const boardName = n => String(n || '').trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
export function boardsMtime(dir) {
  const d = boardsDir(dir); if (!existsSync(d)) return 0;
  return Math.max(statSync(d).mtimeMs, ...readdirSync(d).map(n => statSync(join(d, n)).mtimeMs));
}
export function normalizeBoard(b, name) {
  const int = (v, lo, hi, d) => Number.isFinite(+v) ? Math.max(lo, Math.min(hi, Math.round(+v))) : d;
  const size = b?.size ? { cols: int(b.size.cols, 2, 200, 20), rows: int(b.size.rows, 2, 200, 28) } : null;
  const place = {};
  for (const [k, v] of Object.entries(b?.place || {})) if (Array.isArray(v) && typeof k === 'string' && k.length < 80) place[k] = [int(v[0], -50, 250, 0), int(v[1], -50, 250, 0), int(v[2], 0, 3, 0)];
  return {
    name, title: String(b?.title || name).slice(0, 80), note: String(b?.note || '').slice(0, 2000), size,
    only: Array.isArray(b?.only) ? b.only.filter(x => typeof x === 'string').slice(0, 100) : null,
    place, fixed: Array.isArray(b?.fixed) ? b.fixed.filter(x => typeof x === 'string' && place[x]).slice(0, 100) : [],
    seed: int(b?.seed, 1, 1e6, 1), saved: b?.saved || null,
  };
}
export function listBoards(dir) {
  const d = boardsDir(dir); if (!existsSync(d)) return [];
  return readdirSync(d).filter(n => n.endsWith('.json') && !n.startsWith('_')).map(n => {
    const name = n.slice(0, -5);
    try { return { ...normalizeBoard(JSON.parse(readFileSync(join(d, n), 'utf8')), name), mtime: statSync(join(d, n)).mtimeMs }; }
    catch (e) { return { name, error: e.message }; }
  }).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}
export function saveBoard(dir, name, data) {
  name = boardName(name); if (!name) throw new Error('give the board a name');
  const b = normalizeBoard(data, name); b.saved = new Date().toISOString();
  mkdirSync(boardsDir(dir), { recursive: true });
  const { name: _n, ...rest } = b;
  writeFileSync(join(boardsDir(dir), name + '.json'), JSON.stringify(rest, null, 1) + '\n');
  return { ...b };
}
export function deleteBoard(dir, name) { const f = join(boardsDir(dir), boardName(name) + '.json'); if (existsSync(f)) rmSync(f); }

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [cmd, slug, name] = process.argv.slice(2), dir = slug && join(dirname(fileURLToPath(import.meta.url)), '..', 'projects', slug);
  if (!dir || !existsSync(dir)) { console.log('usage: node lib/boards.js list|show <slug> [name]'); process.exit(1); }
  if (cmd === 'list') for (const b of listBoards(dir)) console.log(`${b.name}  ${b.size ? b.size.cols + ' x ' + b.size.rows + ' holes' : ''}  ${b.only ? 'parts: ' + b.only.join(', ') : 'all board parts'}  ${b.note || ''}`);
  else if (cmd === 'show') {
    const b = listBoards(dir).find(x => x.name === name); if (!b) { console.log('no such board'); process.exit(1); }
    const { loadWiring } = await import('./wiring.js'), { normalizeWiring } = await import('./wiring-core.js'), { layoutBoard, checkBoard } = await import('./pcb-core.js');
    const w = loadWiring(dir), lay = layoutBoard(normalizeWiring(w.raw, w.components), b.seed, { only: b.only, size: b.size, place: b.place, fixed: b.fixed, manual: true });
    console.log(`${b.title}: ${lay.cols} x ${lay.rows} holes, ${lay.jumpers.length} jumpers`);
    for (const x of lay.blocks) console.log(`  ${x.name}${x.lead ? ' (pads)' : ''} at ${x.x},${x.y} turned ${x.rot}°`);
    for (const p of checkBoard(lay)) console.log('  ! ' + p);
  } else console.log('usage: node lib/boards.js list|show <slug> [name]');
}
