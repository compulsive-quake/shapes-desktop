// Component mounts (roadmap Phase 1g): a board's body from the library (library/<id>/component.json "body") turned into
// the posts / clips / rails that hold it and the openings its ports need, placed on any shape.
//
// "body" in component.json (board frame: origin at the board's centre, x along its length, y across, z = 0 its underside):
//   { "board": [length, width, thickness],
//     "above": 3.5, "below": 0.5,                     tallest part above the top face / below the underside (mm)
//     "holes": [{ "x": -11.75, "y": -8.9, "d": 3.3 }], mounting holes (none = clip, rail or edge mount)
//     "ports": [{ "name": "USB-C", "side": "-x", "at": [0, 2.6], "size": [9, 3.3], "plug": [12.5, 7] }],
//         side: +x | -x | +y | -y | top; at = [position along that side from the centre, height of the port's centre
//         above the underside] (for "top": [x, y]); size = the port; plug = what a cable plug needs (the opening)
//     "keepout": [{ "name": "antenna", "box": [x0, y0, x1, y1], "height": 10, "why": "no metal or thick walls" }],
//     "parts": [{ "kind": "button" | "led" | "switch", "name": "BOOT", "at": [x, y], "d": 3, "travel": 0.3 }] }
//
// mount(id, { type, height, ... }) -> { add, cut, envelope, keepout, info } in the mount frame: z = 0 is the surface
// the mount stands on (the board's underside at z = height), x / y as the board's. attach(shape, id, { at, rot, ... })
// places that on a shape: union(shape, add) - cut, and reports collisions of the shape with the board and keep-outs.
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cube, cylinder, union, difference, intersection } from './shape.js';
import { fit, screwHole, insertHole } from './hardware.js';
import { SCREWS, INSERTS } from './hardware-core.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SEG = 48, EPS = 0.01;
export const TYPES = { screw: 'posts with pilot holes: the screw cuts its own thread', insert: 'posts with heat-set inserts (boards that come out often)', peg: 'press-fit pegs through the holes', clip: 'two edge clips with lips over the board (no holes needed)', rail: 'slide-in rails along the long sides', edge: 'a pocket the board drops into, held by a lid or screw head' };

export function body(id) {
  const f = join(ROOT, 'library', id, 'component.json');
  if (!existsSync(f)) throw new Error(`no component "${id}" in library/`);
  const c = JSON.parse(readFileSync(f, 'utf8'));
  if (!c.body?.board) throw new Error(`${id} has no "body" (board size, holes, ports) in its component.json yet`);
  return { name: c.name, ...c.body, above: c.body.above ?? 3, below: c.body.below ?? 0, holes: c.body.holes || [], ports: c.body.ports || [], keepout: c.body.keepout || [], parts: c.body.parts || [] };
}
// the screw that fits a hole of diameter d
export const screwFor = d => d >= 4.3 ? 'M4' : d >= 3.1 ? 'M3' : d >= 2.6 ? 'M2.5' : 'M2';
const box = (x0, y0, z0, x1, y1, z1) => cube([x1 - x0, y1 - y0, z1 - z0]).translate([x0, y0, z0]);
const rod = (d, h) => cylinder(h, d / 2, d / 2, SEG);

// the opening of one port, from inside the board edge out to `reach` mm beyond it
function portCut(b, p, { reach = 25, tight = false, z0 = 0 } = {}) {
  const [L, W, T] = b.board, [w, h] = (tight ? p.size : p.plug || p.size).map(v => v + 2 * fit('loose')), [u, zc] = p.at || [0, T + 1.5];
  if (p.side === 'top') return box(u - w / 2, zc - h / 2, z0 + T, u + w / 2, zc + h / 2, z0 + T + b.above + reach);   // at = [x, y]
  const ax = p.side.endsWith('x'), sg = p.side.startsWith('-') ? -1 : 1, edge = (ax ? L : W) / 2, inset = 2;
  const a0 = sg > 0 ? edge - inset : -edge - reach, a1 = sg > 0 ? edge + reach : -edge + inset;
  const z = z0 + zc;
  return ax ? box(a0, u - w / 2, z - h / 2, a1, u + w / 2, z + h / 2) : box(u - w / 2, a0, z - h / 2, u + w / 2, a1, z + h / 2);
}

export function mount(id, { type, height, wall = 1.6, screw, insertShort = false, reach = 25, tight = false, open = '+x', post } = {}) {
  const b = typeof id === 'string' ? body(id) : id, [L, W, T] = b.board;
  type ||= b.holes.length ? 'screw' : 'clip';
  height ??= Math.max(b.below + 1, type === 'clip' || type === 'rail' || type === 'edge' ? b.below + 0.5 : 4);
  const adds = [], cuts = [], info = { type, height, notes: [] }, z0 = height;
  if (['screw', 'insert', 'peg'].includes(type)) {
    if (!b.holes.length) throw new Error(`${b.name} has no mounting holes: use type "clip", "rail" or "edge"`);
    for (const h of b.holes) {
      const sz = screw || screwFor(h.d), s = SCREWS[sz], ins = INSERTS[sz];
      if (type === 'peg') {
        const pd = h.d - fit('press');
        adds.push(rod(post ?? h.d + 2.4, height).translate([h.x, h.y, 0]), rod(pd, T + 1.2).translate([h.x, h.y, height - EPS]), cylinder(0.6, pd / 2, pd / 2 - 0.4, SEG).translate([h.x, h.y, height + T + 1.2 - EPS]));
      } else {
        const od = post ?? (type === 'insert' ? ins.od + 2.4 : s.d + 3);
        adds.push(rod(od, height).translate([h.x, h.y, 0]));
        const depth = type === 'insert' ? null : Math.min(height + 2, Math.max(4, height));
        cuts.push((type === 'insert' ? insertHole(sz, { short: insertShort }) : screwHole(sz, depth, { thread: 'tap' })).translate([h.x, h.y, height + EPS]));
      }
    }
    const sz = screw || screwFor(b.holes[0].d);
    info.notes.push(type === 'peg' ? `${b.holes.length} press-fit pegs (Ø${(b.holes[0].d - fit('press')).toFixed(2)})` : `${b.holes.length} × ${sz} ${type === 'insert' ? `heat-set inserts (${INSERTS[sz].hole} mm holes)` : `screws into ${SCREWS[sz].tap} mm pilots`}, posts ${height} mm tall`);
  } else {
    // clip / rail / edge hold the board by its edges: a ledge under it, walls beside it
    const g = fit(type === 'rail' ? 'slide' : 'snug'), lw = L + 2 * g, ww = W + 2 * g, top = z0 + T, lip = 1.2;
    const ledge = 1.6;   // the board rests on a ledge this wide along each long side
    if (type === 'edge') {
      adds.push(box(-lw / 2 - wall, -ww / 2 - wall, 0, lw / 2 + wall, ww / 2 + wall, top + 0.2));
      cuts.push(box(-lw / 2, -ww / 2, z0, lw / 2, ww / 2, top + 1), box(-lw / 2 + ledge, -ww / 2 + ledge, -EPS, lw / 2 - ledge, ww / 2 - ledge, z0 + EPS));
      info.notes.push(`a ${lw.toFixed(1)} × ${ww.toFixed(1)} mm pocket, ${T} mm deep, on a ${ledge} mm ledge: hold it with a lid or screw heads over the edge`);
    } else {
      const len = type === 'rail' ? lw : Math.min(lw * 0.5, 14);
      for (const sy of [-1, 1]) {
        const y0 = sy > 0 ? ww / 2 : -ww / 2 - wall, y1 = sy > 0 ? ww / 2 + wall : -ww / 2;
        adds.push(box(-len / 2, y0, 0, len / 2, y1, top + (type === 'rail' ? 1.2 : lip + 0.4)));                 // wall
        adds.push(box(-len / 2, sy > 0 ? ww / 2 - ledge : -ww / 2, 0, len / 2, sy > 0 ? ww / 2 : -ww / 2 + ledge, z0));   // ledge under the edge
        const lipW = type === 'rail' ? 1.2 : 0.8;   // lip over the top face: a rail's is long, a clip's short and chamfered
        const lipBox = box(-len / 2, sy > 0 ? ww / 2 - lipW : -ww / 2, top, len / 2, sy > 0 ? ww / 2 : -ww / 2 + lipW, top + (type === 'rail' ? 1.2 : lip));
        adds.push(lipBox);
      }
      if (type === 'rail') { const sg = open.startsWith('-') ? -1 : 1; adds.push(box(sg > 0 ? -lw / 2 - wall : lw / 2, -ww / 2 - wall, 0, sg > 0 ? -lw / 2 : lw / 2 + wall, ww / 2 + wall, top + 1.2)); info.notes.push(`slides in from ${open}; stop at the other end`); }
      else info.notes.push(`two ${len.toFixed(0)} mm clips with 0.8 mm lips; the walls flex outwards as the board snaps in (print the walls ${wall} mm, PETG flexes better than PLA)`);
    }
  }
  const envelope = box(-L / 2, -W / 2, z0 - b.below, L / 2, W / 2, z0 + T + b.above);
  for (const p of b.ports) cuts.push(portCut(b, p, { reach, tight, z0 }));
  const keepout = b.keepout.map(k => ({ name: k.name, why: k.why, solid: box(k.box[0], k.box[1], z0 - (k.below ?? 2), k.box[2], k.box[3], z0 + T + (k.height ?? 10)) }));
  info.ports = b.ports.map(p => p.name); info.board = b.board;
  return { add: adds.length ? union(adds) : null, cut: cuts.length ? union(cuts) : null, envelope, keepout, info, body: b };
}

// put a component on a shape. at = where the mount frame's origin goes (a point on the shape's surface), rot = [rx, ry, rz]
// applied first (degrees, x then y then z, like manifold). Returns { shape, report }.
export function attach(shape, id, { at = [0, 0, 0], rot = [0, 0, 0], ...opts } = {}) {
  const m = mount(id, opts), place = s => s && s.rotate(rot).translate(at);
  let out = shape;
  const add = place(m.add), cut = place(m.cut), env = place(m.envelope);
  const report = { component: m.body.name, ...m.info, collisions: [] };
  const hit = (a, bm) => { try { return intersection(a, bm).volume(); } catch { return 0; } };
  const inBoard = hit(shape, env);
  if (inBoard > 0.5) report.collisions.push({ what: 'board', volume: +inBoard.toFixed(1), text: `the shape fills ${inBoard.toFixed(1)} mm³ of the board and its parts: move it, raise the posts or cut room` });
  for (const k of m.keepout) { const v = hit(shape, place(k.solid)); if (v > 0.5) report.collisions.push({ what: k.name, volume: +v.toFixed(1), text: `${k.name}: ${v.toFixed(1)} mm³ of the shape inside its keep-out${k.why ? ` (${k.why})` : ''}` }); }
  if (add) out = union(out, add);
  if (cut) out = difference(out, cut);
  return { shape: out, report, envelope: env };
}

// the component as a solid (board + its tallest parts) in the same placement, for assemblies and previews
export function ghost(id, { at = [0, 0, 0], rot = [0, 0, 0], height } = {}) {
  const b = body(id), [L, W, T] = b.board, h = height ?? (b.holes.length ? 4 : b.below + 0.5);
  return union(box(-L / 2, -W / 2, h, L / 2, W / 2, h + T), box(-L / 2 + 1, -W / 2 + 1, h + T, L / 2 - 1, W / 2 - 1, h + T + b.above)).rotate(rot).translate(at);
}

export function list() {
  return readdirSync(join(ROOT, 'library'), { withFileTypes: true }).filter(d => d.isDirectory() && !d.name.startsWith('_')).map(d => { try { const b = body(d.name); return { id: d.name, name: b.name, board: b.board, holes: b.holes.length, ports: b.ports.map(p => p.name), keepout: b.keepout.map(k => k.name) }; } catch { return null; } }).filter(Boolean);
}

export function summary() {
  const l = list();
  return `Component mounts (lib/mounts.js, \`import { attach, mount, ghost } from '../../lib/mounts.js'\`): attach(shape, '<library id>', { at: [x, y, z], rot: [rx, ry, rz], type: ${Object.keys(TYPES).join(' | ')}, height }) adds the mount and cuts the port openings, and returns { shape, report } with collisions (board room, keep-outs such as an antenna). Types: ${Object.entries(TYPES).map(([k, v]) => `${k} = ${v}`).join('; ')}. Components with a body: ${l.map(c => `${c.id} (${c.board.slice(0, 2).join(' × ')} mm, ${c.holes ? c.holes + ' holes' : 'no holes'}${c.ports.length ? ', ' + c.ports.join(', ') : ''}${c.keepout.length ? ', keep-out ' + c.keepout.join(', ') : ''})`).join('; ') || 'none yet'}. Boards that come out often: type insert.`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [cmd, id] = process.argv.slice(2);
  if (cmd === 'list') for (const c of list()) console.log(`${c.id}: ${c.board.join(' × ')} mm, ${c.holes} holes, ports ${c.ports.join(', ') || '-'}, keep-out ${c.keepout.join(', ') || '-'}`);
  else if (cmd === 'show') console.log(JSON.stringify(body(id), null, 2));
  else console.log('node lib/mounts.js list | show <id>');
}
