// Loads, build order and tolerance stack-up of an assembly (roadmap Phase 1j). Maths in lib/loads-core.js.
//   node lib/loads.js <slug> [variant] [--infill 0.15] [--density 1.24]
// Per joint: what it carries (grams, centre of gravity), the torque / force it needs at the worst pose (gravity plus an
// estimate of cable drag) against its actuator's rating, the margin and fixes; then the build order and long chains of
// printed joins whose play adds up.
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalize } from './assembly-core.js';
import { massProps, masses, jointLoads, buildOrder, buildOrderAccess, screwAccess, stackUp, tolerance } from './loads-core.js';
import { fitTable } from './hardware.js';
import { readStl } from './measure-core.js';
import { loadComponent } from './wiring.js';
import { normalizeCables, analyze } from './cables-core.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export function assemblyLoads(dir, file = 'assembly.json', print = {}) {
  let raw; try { raw = JSON.parse(readFileSync(join(dir, file), 'utf8')); } catch { return null; }
  const { parts, errors } = normalize(raw);
  // normalize keeps only the fields it knows: take mass / actuator / gear / drag from the file
  const rawById = new Map((raw.parts || []).map(p => [p.id, p]));
  for (const p of parts) { const r = rawById.get(p.id) || {}; if (Number.isFinite(r.mass)) p.mass = r.mass; if (typeof r.fit === 'string') p.fit = r.fit; if (Number.isFinite(r.engage) && r.engage > 0) p.engage = r.engage; if (Number.isFinite(r.tol)) p.tol = r.tol; if (r.library && !p.library) p.library = r.library; if (r.drive === '+z' || r.drive === '-z') p.drive = r.drive; if (p.joint && r.joint) for (const k of ['actuator', 'gear', 'drag']) if (r.joint[k] != null) p.joint[k] = r.joint[k]; }
  const props = new Map(), library = new Map();
  const meshes = new Map();
  for (const p of parts) if (p.model && !p.component && existsSync(join(dir, p.model))) { const P = readStl(readFileSync(join(dir, p.model))); meshes.set(p.id, P); props.set(p.id, massProps(P)); }
  const ids = new Set([...parts.map(p => p.library), ...parts.map(p => p.joint?.actuator)].filter(Boolean));
  for (const id of ids) { try { const r = loadComponent(id); if (r.raw) library.set(id, r.raw); } catch {} }
  const M = masses(parts, { props, library, print });
  let access = {}; try { access = screwAccess(parts, meshes); } catch {}
  let cables = []; try { cables = normalizeCables(raw, parts).cables.map(c => analyze(c, parts)); } catch {}
  return { errors, masses: Object.fromEntries([...M].map(([id, m]) => [id, { g: Math.round(m.g * 10) / 10, c: m.c.map(v => Math.round(v * 100) / 100), how: m.how }])), joints: jointLoads(parts, M, { library, cables }), order: buildOrderAccess(parts, access), access, stack: stackUp(parts), tolerance: tolerance(parts, M, { fits: fitTable(), library }), actuators: Object.fromEntries([...library].filter(([, c]) => c.actuator).map(([id, c]) => [id, { name: c.name, ...c.actuator }])) };
}

export function describeLoads(r) {
  const out = [];
  const total = Object.values(r.masses).reduce((s, m) => s + m.g, 0);
  out.push(`  weight: about ${Math.round(total)} g in all (printed parts weighed from their STL at the given infill)`);
  for (const j of r.joints) {
    out.push(`  ${j.issues.some(i => i.level === 'bad') ? '✗' : j.issues.length ? '!' : j.margin ? '✓' : '·'} ${j.name} (${j.type}): carries ${j.grams} g, needs ${j.need} ${j.unit}${j.type === 'rotate' ? ` (gravity ${j.gravity} + starting / stopping ${j.inertia} + drag ${j.drag})` : ''}${j.actuator ? `; ${j.actuator} gives ${j.rated ?? '?'} ${j.unit}${j.margin != null ? `, margin ${j.margin}x` : ''}` : ''}`);
    for (const i of j.issues) out.push(`      ${i.level === 'bad' ? '✗' : '!'} ${i.text}`);
    for (const t of j.tips) out.push(`      · ${t}`);
  }
  if (r.tolerance?.length) { out.push('  tolerance stack-up (where each part can end up, worst case / likely):'); for (const t of r.tolerance.slice(0, 6)) { out.push(`    ${t.over ? '!' : ' '} ${t.name}: ±${t.worst} / ±${t.rss} mm over ${t.joins} join${t.joins > 1 ? 's' : ''}${t.limit != null ? ` (allowed ${t.limit})` : ''}; most from ${t.top.map(x => `${x.at} ${x.mm}`).join(', ')}`); if (t.over) out.push(`        ${t.tip}`); } }
  const stuck = r.order.filter(s => s.stuck); if (stuck.length) out.push(`  ✗ ${stuck.length} screw${stuck.length > 1 ? 's' : ''} the tool cannot reach: ${stuck.map(s => s.name).join(', ')}`);
  out.push('  build order:'); for (const s of r.order) out.push(`      ${String(s.step).padStart(2)}. ${'  '.repeat(s.depth)}${s.name}${s.on ? '' : ' (base)'}${s.note ? ` · ${s.note}` : ''}`);
  return out.join('\n');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2), opt = k => { const i = args.indexOf(k); return i >= 0 ? +args.splice(i, 2)[1] : undefined; };
  const infill = opt('--infill'), density = opt('--density'), [slug, variant] = args;
  const dir = slug && join(process.env.SHAPES_PROJECTS || join(ROOT, 'projects'), slug);
  if (!dir || !existsSync(dir)) { console.log('usage: node lib/loads.js <slug> [variant] [--infill 0.15] [--density 1.24]'); process.exit(1); }
  const file = variant ? (variant.endsWith('.json') ? variant : `assembly-${variant}.json`) : 'assembly.json';
  const r = assemblyLoads(dir, file, { ...(infill != null ? { infill } : {}), ...(density != null ? { density } : {}) });
  if (!r) { console.log(`no ${file} in ${slug}`); process.exit(1); }
  console.log(`${slug} ${file}`); for (const e of r.errors) console.log('  ! ' + e); console.log(describeLoads(r));
}
