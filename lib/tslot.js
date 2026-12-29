// T-slot extrusion frames (roadmap Phase 1k). Format and maths: lib/tslot-core.js. The viewer's Frame view edits
// projects/<slug>/frame.json by hand; Claude edits the same file (or a script that calls writeFrame).
//   node lib/tslot.js show <slug> [--kerf 3] [--load 50]   members, joints and their connectors, clashes, bill of
//                                       materials, cut list (bars on hand first), what to buy, deflection, assembly order
//   node lib/tslot.js profiles | connectors
// From a shape script:
//   import { writeFrame, slotBracket } from '../../lib/tslot.js';
//   writeFrame({ members: [...] }, 'frame.json');            next to the script, like toSTL
//   toSTL(await slotBracket('2020', { legs: [40, 40], width: 20, thickness: 4 }), 'bracket.stl');   a printed L bracket
//     whose faces carry keys that sit in the slot, with screw holes for the series' screw (M5 for 20 series)
import { readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { join, dirname, resolve, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROFILES, CONNECTORS, normalizeFrame, joints, connectorsFor, clashes, bom, cutList, deflection, orderCheck, shortfall, lengthOf, panelReport } from './tslot-core.js';
import { loadInventory } from './inventory.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const frameFile = dir => join(dir, 'frame.json');
export const frameMtime = dir => existsSync(frameFile(dir)) ? statSync(frameFile(dir)).mtimeMs : 0;
export function loadFrame(dir) { try { const raw = JSON.parse(readFileSync(frameFile(dir), 'utf8')); return { raw, ...normalizeFrame(raw) }; } catch (e) { return existsSync(frameFile(dir)) ? { raw: null, ...normalizeFrame({}), errors: ['frame.json is not valid JSON: ' + e.message] } : null; } }
const round = v => typeof v === 'number' ? +v.toFixed(2) : Array.isArray(v) ? v.map(round) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, round(x)])) : v;
export function writeFrame(frame, path = 'frame.json') {
  if (!isAbsolute(path) && process.argv[1]) path = resolve(dirname(process.argv[1]), path);
  const f = normalizeFrame(frame);
  writeFileSync(path, JSON.stringify({ ...frame, members: frame.members.map(round) }, null, 2) + '\n');
  console.log(`${path}: ${f.members.length} members, ${joints(f).length} joints`); for (const e of f.errors) console.log('  ! ' + e);
}

// the whole report as data (the server's GET …/frame adds it for the Frame view)
export function frameReport(frame, { kerf = 3, load = 0 } = {}) {
  const inv = loadInventory(), b = bom(frame), cl = cutList(b.cuts, { kerf, owned: inv.extrusion || [] });
  return {
    joints: b.joints.map(j => ({ ...j, options: connectorsFor(j, frame.connectors[j.key]) })),
    clashes: clashes(frame), cuts: b.cuts, parts: Object.fromEntries(b.parts), screws: b.screws, tnuts: b.tnuts, machining: b.machining, weight: b.weight,
    bars: cl.bars, buy: shortfall(b, cl, inv), order: orderCheck(frame),
    deflection: frame.members.map(m => ({ id: m.id, name: m.name, ...(deflection(m, load) || {}) })).filter(d => d.mm != null),
    owned: inv.extrusion || [], ownedParts: inv.tslotParts || {}, panels: panelReport(frame),
  };
}

export function describeFrame(frame, r) {
  const o = [], name = id => frame.members.find(m => m.id === id)?.name || id;
  o.push(`  ${frame.members.length} members, ${r.joints.length} joints, about ${r.weight} kg of extrusion`);
  for (const m of frame.members) o.push(`    ${m.id.padEnd(6)} ${m.profile.padEnd(6)} ${String(lengthOf(m)).padStart(7)} mm  ${m.name}`);
  o.push('  joints:'); for (const j of r.joints) o.push(`    ${j.kind.padEnd(6)} ${name(j.a)} / ${name(j.b)} at (${j.at.join(', ')}): ${j.options[0] ? CONNECTORS[j.options[0]].name : 'no connector fits'}${j.options.length > 1 ? `  (or ${j.options.slice(1, 4).join(', ')})` : ''}`);
  for (const c of r.clashes) o.push(`  ✗ ${name(c.a)} and ${name(c.b)} run through each other at (${c.at.join(', ')}) by ${c.depth} mm`);
  o.push('  parts:'); for (const [id, n] of Object.entries(r.parts)) o.push(`    ${String(n).padStart(3)} x ${CONNECTORS[id].name}`);
  for (const [s, n] of Object.entries(r.screws)) o.push(`    ${String(n).padStart(3)} x ${s} screw`); for (const [s, n] of Object.entries(r.tnuts)) o.push(`    ${String(n).padStart(3)} x ${s} T-nut`);
  for (const m of r.machining) o.push(`  machining: ${m}`);
  o.push('  cut list:'); for (const b of r.bars) o.push(`    ${b.owned ? 'on hand' : 'buy    '} ${b.profile} ${b.length} mm: ${b.pieces.map(p => `${p.length}${p.name ? ` (${p.name})` : ''}`).join(' + ')}, ${b.left} mm left`);
  const missing = r.buy.parts.filter(p => p.buy); if (Object.keys(r.buy.bars).length || missing.length) { o.push('  to buy:'); for (const [p, ls] of Object.entries(r.buy.bars)) o.push(`    ${p}: ${ls.join(', ')} mm bars`); for (const p of missing) o.push(`    ${p.buy} x ${p.name}${p.have ? ` (have ${p.have})` : ''}`); }
  for (const d of r.deflection) if (!d.ok) o.push(`  ! ${d.name || d.id} sags ${d.mm} mm under its own weight${r.load ? ' and the load' : ''} (limit ${d.limit}): a deeper profile (2040 on edge) or a brace / support in the middle`);
  if (r.panels?.panels.length) { o.push('  panels:'); for (const g of r.panels.panels) { o.push(`    ${(g.name || g.id).padEnd(12)} ${g.size ? `${g.size[0]} x ${g.size[1]} x ${g.thickness} mm ${g.material}, ${g.grams} g; ${g.mount}` : ''}`); for (const x of g.problems) o.push(`      ! ${x}`); }
    o.push('  sheets:'); for (const sh of r.panels.sheets) o.push(`    ${sh.name} ${sh.thickness} mm: ${sh.pieces.length} piece${sh.pieces.length > 1 ? 's' : ''}, ${sh.area} m² (${sh.pieces.map(x => x.size.join(' x ')).join(', ')})`); }
  for (const x of r.order) o.push(`  order: ${x.text}`);
  return o.join('\n');
}

// a printed L bracket for a profile: two legs at 90°, each with a key down its middle that drops into the slot, the
// series' screw holes (clearance) in each leg and triangular ribs; returned lying on its side for printing (the L in x/y).
export async function slotBracket(profileId, { legs = [40, 40], width, thickness = 4, holes = 1 } = {}) {
  const { cube, cylinder, union, difference, hull } = await import('./shape.js');
  const p = PROFILES[profileId] || PROFILES['2020'], w = width || p.size[0], key = Math.min(p.slot - 0.4, 6), kh = 1.6;
  const clear = { M3: 3.4, M5: 5.5, M6: 6.6, M8: 8.8, '1/4-20': 6.8, '5/16-18': 8.6 }[p.screw] || 5.5;
  const legX = union(cube([legs[0], w, thickness]), cube([legs[0] - thickness, key, kh]).translate([thickness, (w - key) / 2, -kh]));
  const legZ = union(cube([thickness, w, legs[1]]), cube([kh, key, legs[1] - thickness]).translate([-kh, (w - key) / 2, thickness]));
  let b = union(legX, legZ);
  const g = Math.min(legs[0], legs[1]) * 0.5, rib = y => hull(cube([g, 2.4, 0.01]).translate([thickness, y, thickness]), cube([0.01, 2.4, g]).translate([thickness, y, thickness]));
  b = union(b, rib(0), rib(w - 2.4));   // triangular ribs on both sides keep it square
  for (let i = 0; i < holes; i++) {
    const at = thickness + (legs[0] - thickness) * (i + 1) / (holes + 1);
    b = difference(b, cylinder(thickness + kh * 2 + 2, clear / 2, clear / 2, 32).translate([at, w / 2, -kh - 1]));
    const az = thickness + (legs[1] - thickness) * (i + 1) / (holes + 1);
    b = difference(b, cylinder(thickness + kh * 2 + 2, clear / 2, clear / 2, 32).rotate([0, 90, 0]).translate([-kh - 1, w / 2, az]));
  }
  // printed on its side: the cross-section is the L with its keys, so nothing overhangs and the layers run across the legs
  b = b.rotate([90, 0, 0]); const bb = b.boundingBox();
  return b.translate([-bb.min[0], -bb.min[1], -bb.min[2]]);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? +args.splice(i, 2)[1] : d; };
  const kerf = opt('--kerf', 3), load = opt('--load', 0), [cmd, slug] = args;
  if (cmd === 'profiles') { for (const [id, p] of Object.entries(PROFILES)) console.log(`${id.padEnd(8)} ${p.name}: slot ${p.slot}, ${p.screw}, ${p.kgm} kg/m${p.vslot ? ', V-slot' : ''}, stock ${p.stock.join('/')} mm`); process.exit(0); }
  if (cmd === 'connectors') { for (const [id, c] of Object.entries(CONNECTORS)) console.log(`${id.padEnd(16)} ${c.name}: ${c.joint.join('/')}${c.machining ? `; machining: ${c.machining}` : ''}${c.note ? ` (${c.note})` : ''}`); process.exit(0); }
  const dir = slug && join(process.env.SHAPES_PROJECTS || join(ROOT, 'projects'), slug);
  if (cmd !== 'show' || !dir || !existsSync(dir)) { console.log('usage: node lib/tslot.js show <slug> [--kerf 3] [--load N] | profiles | connectors'); process.exit(1); }
  const f = loadFrame(dir); if (!f) { console.log(`no frame.json in ${slug}`); process.exit(1); }
  for (const e of f.errors) console.log('  ! ' + e);
  const r = frameReport(f, { kerf, load }); r.load = load; console.log(`${slug} frame.json`); console.log(describeFrame(f, r));
}
