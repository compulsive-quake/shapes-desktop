// Assembly: how a project's parts fit together (projects/<slug>/assembly.json, shown by the viewer's Assembly view).
// The format and the maths live in assembly-core.js (shared with the page).
//
//   node lib/assembly.js show  <slug> [variant]   parts, joints, where each part sits (bounding box in the assembly), mistakes
//   node lib/assembly.js check <slug> [variant]   also intersects the printed parts with each other (manifold) in the opening
//                                         pose and at both ends of every joint, and lists pairs that overlap by more than 1 mm3
//   Without a variant both go through every assembly of the project: assembly.json and each assembly-<variant>.json.
//
// From a shape script:  import { writeAssembly } from '../../lib/assembly.js';
//                       writeAssembly({ parts: [...] }, 'assembly.json');     // lands next to the script, like toSTL
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, resolve, isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { normalize, placements, jointsOf, apply, shapeHalf } from './assembly-core.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const projectsDir = join(root, 'projects');
const r1 = v => +v.toFixed(1);

export const assemblyFile = (dir, file = 'assembly.json') => join(dir, file);
export const assemblyMtime = (dir, file) => { const f = assemblyFile(dir, file); return existsSync(f) ? statSync(f).mtimeMs : 0; };
// Every assembly of a project: assembly.json first, then its variants assembly-<variant>.json
export const assemblyFiles = dir => readdirSync(dir).filter(f => /^assembly(-[a-z0-9._-]+)?\.json$/i.test(f)).sort((a, b) => a.slice(0, -5).localeCompare(b.slice(0, -5)));
const names = new Map();   // path -> [mtime, the file's "name"], so the viewer's 1 s poll does not parse every file every time
// [{ file, name, mtime, preview (mtime of previews/<file>.png, 0 if none) }] for the viewer's list of assemblies
export const assemblyList = dir => assemblyFiles(dir).map(file => {
  const f = join(dir, file), mtime = statSync(f).mtimeMs, png = join(dir, 'previews', file.replace(/\.json$/i, '.png'));
  if (names.get(f)?.[0] !== mtime) { let name = ''; try { name = JSON.parse(readFileSync(f, 'utf8')).name; } catch {} names.set(f, [mtime, typeof name === 'string' ? name.trim() : '']); }
  return { file, name: names.get(f)[1] || file.slice(9, -5).replace(/[-_]+/g, ' ') || 'Assembly', mtime, preview: existsSync(png) ? statSync(png).mtimeMs : 0 };
});
const stlNames = dir => readdirSync(dir).filter(f => f.toLowerCase().endsWith('.stl') && !f.startsWith('_'));
// { raw, parts, errors } of a project folder; raw is null when there is no assembly.json (or it is not JSON)
export function loadAssembly(dir, file = 'assembly.json') {
  const f = assemblyFile(dir, file);
  if (!existsSync(f)) return { raw: null, parts: [], errors: [] };
  let raw; try { raw = JSON.parse(readFileSync(f, 'utf8')); } catch (e) { return { raw: null, parts: [], errors: [file + ' is not valid JSON: ' + e.message] }; }
  return { raw, ...normalize(raw, stlNames(dir)) };
}

// Numbers rounded to 0.001 and one part per line, so the file reads well and diffs stay small.
const round = v => typeof v === 'number' ? +v.toFixed(3) : Array.isArray(v) ? v.map(round) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, round(x)])) : v;
export function writeAssembly(asm, path = 'assembly.json') {
  if (!isAbsolute(path) && process.argv[1]) path = resolve(dirname(process.argv[1]), path);
  const { parts, errors } = normalize(asm);
  writeFileSync(path, '{\n' + (asm.name ? `  "name": ${JSON.stringify(asm.name)},\n` : '') + '  "parts": [\n' + asm.parts.map(p => '    ' + JSON.stringify(round(p))).join(',\n') + '\n  ]' +
    (Array.isArray(asm.cables) && asm.cables.length ? ',\n  "cables": [\n' + asm.cables.map(c => '    ' + JSON.stringify(round(c))).join(',\n') + '\n  ]' : '') + '\n}\n');
  console.log(`${path}: ${parts.filter(p => !p.component).length} printed parts, ${parts.filter(p => p.component).length} components, ${jointsOf(parts).length} joints`);
  for (const e of errors) console.log('  ! ' + e);
}

function readStl(file) {
  const buf = readFileSync(file), n = buf.length >= 84 ? buf.readUInt32LE(80) : 0;
  if (buf.length >= 84 && 84 + n * 50 === buf.length) {
    const pos = new Float32Array(n * 9);
    for (let t = 0; t < n; t++) { const o = 84 + t * 50 + 12; for (let i = 0; i < 9; i++) pos[t * 9 + i] = buf.readFloatLE(o + i * 4); }
    return pos;
  }
  return Float32Array.from([...buf.toString('latin1').matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)].flatMap(m => [+m[1], +m[2], +m[3]]));
}
// Bounding box of a part in the assembly for one placement matrix
function boxOf(dir, p, m, cache) {
  let pts;
  if (p.model) {
    const f = join(dir, p.model); if (!existsSync(f)) return null;
    if (!cache.has(f)) cache.set(f, readStl(f));
    pts = cache.get(f);
  } else { const [x, y, z] = shapeHalf(p.shape); pts = []; for (const sx of [-x, x]) for (const sy of [-y, y]) for (const sz of [-z, z]) pts.push(sx, sy, sz); }
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pts.length; i += 3) { const v = apply(m, [pts[i], pts[i + 1], pts[i + 2]]); for (let k = 0; k < 3; k++) { if (v[k] < min[k]) min[k] = v[k]; if (v[k] > max[k]) max[k] = v[k]; } }
  return { min, max };
}

function show(dir, slug, file) {
  const { raw, parts, errors } = loadAssembly(dir, file);
  if (!raw && !errors.length) return console.log(`projects/${slug}/${file} does not exist yet. Models: ${stlNames(dir).join(', ') || 'none'}`);
  const place = placements(parts), cache = new Map(), byId = new Map(parts.map(p => [p.id, p]));
  console.log(`projects/${slug}/${file}${raw?.name ? ` ("${raw.name}")` : ''}: ${parts.filter(p => !p.component).length} printed parts, ${parts.filter(p => p.component).length} components, ${jointsOf(parts).length} joints (boxes in the opening pose, mm)`);
  for (const p of parts) {
    const b = boxOf(dir, p, place.get(p.id), cache);
    const box = b ? `x ${r1(b.min[0])}..${r1(b.max[0])}  y ${r1(b.min[1])}..${r1(b.max[1])}  z ${r1(b.min[2])}..${r1(b.max[2])}` : '(file missing)';
    const what = p.hardware || p.model || Object.entries(p.shape).map(([k, v]) => `${k} ${[].concat(v).join(' x ')}`)[0];
    console.log(`  ${p.component ? 'component' : 'printed  '} ${p.id.padEnd(16)} ${what.padEnd(22)} ${box}${p.parent ? `  on ${p.parent}` : ''}`);
  }
  for (const j of jointsOf(parts)) console.log(`  joint "${j.name}": ${j.type}s ${j.id}${[...byId.values()].filter(q => { for (let a = q; a.parent; a = byId.get(a.parent)) if (a.parent === j.id) return true; return false; }).map(q => ', ' + q.id).join('')} about/along [${j.axis.map(r1).join(', ')}]${j.type === 'rotate' ? ` through (${j.origin.map(r1).join(', ')})` : ''}, ${j.min}..${j.max} ${j.type === 'rotate' ? 'deg' : 'mm'}, opens at ${j.value}`);
  const used = new Set(parts.map(p => p.model)), unused = stlNames(dir).filter(m => !used.has(m));
  if (unused.length) console.log(`  not in the assembly: ${unused.join(', ')}`);
  for (const e of errors) console.log('  ! ' + e);
  return { parts, errors };
}

async function check(dir, slug, file) {
  const r = show(dir, slug, file); if (!r || !r.parts.length) return;
  const { fromSTL } = await import('./importStl.js'), { intersection } = await import('./shape.js');
  const printed = r.parts.filter(p => !p.component && existsSync(join(dir, p.model))), solids = new Map();
  for (const p of printed) if (!solids.has(p.model)) { try { solids.set(p.model, fromSTL(join(dir, p.model))); } catch (e) { console.log(`  ! ${p.model} is not a closed solid, skipped (${e.message})`); solids.set(p.model, null); } }
  // the full sweep (Phase 1j): every joint through its range in 8 steps, and every combination of the ends of up to four
  // joints at once (pan at one end with tilt at the other is where things meet)
  const poses = [['opening pose', {}]], JS = jointsOf(r.parts);
  for (const j of JS) for (let k = 0; k <= 8; k++) { const v = +(j.min + (j.max - j.min) * k / 8).toFixed(2); poses.push([`${j.name} at ${v}`, { [j.id]: v }]); }
  const few = JS.slice(0, 4);
  for (let m = 0; m < 1 << few.length; m++) { const v = {}; few.forEach((j, i) => { v[j.id] = m & (1 << i) ? j.max : j.min; }); poses.push([few.map(j => `${j.name} ${v[j.id]}`).join(', '), v]); }
  const pairs = new Map();   // "a / b" -> [[pose, mm3]]
  for (const [label, values] of poses) {
    const place = placements(r.parts, values), at = printed.filter(p => solids.get(p.model)).map(p => ({ p, m: solids.get(p.model).transform(place.get(p.id)) }));
    for (let a = 0; a < at.length; a++) for (let b = a + 1; b < at.length; b++) {
      const A = at[a].m.boundingBox(), B = at[b].m.boundingBox(); if ([0, 1, 2].some(k => A.max[k] < B.min[k] || B.max[k] < A.min[k])) continue;
      const v = intersection(at[a].m, at[b].m).volume(), key = `${at[a].p.id} / ${at[b].p.id}`;
      if (v > 1) pairs.set(key, [...(pairs.get(key) || []), [label, v]]);
    }
  }
  for (const [key, hits] of pairs) console.log(`  overlap: ${key}  ` + (hits.length === poses.length ? `${hits[0][1].toFixed(1)} mm3 in every pose (a fit or a design overlap)` : `hits while moving: ` + hits.sort((x, y) => y[1] - x[1]).slice(0, 4).map(([l, v]) => `${v.toFixed(1)} mm3 (${l})`).join(', ') + (hits.length > 4 ? ` and ${hits.length - 4} more poses` : '')));
  console.log(pairs.size ? `  ${pairs.size} pair${pairs.size === 1 ? '' : 's'} of printed parts overlap` : `  no printed parts overlap (checked ${poses.length} poses)`);
  const { checkCables, describeCables } = await import('./cables.js'), cr = checkCables(dir, file);   // Phase 1i
  if (cr.cables.length || cr.errors.length) console.log(`  cables:\n${describeCables(cr)}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [cmd, slug, variant] = process.argv.slice(2), dir = slug && join(projectsDir, slug);
  if (!['show', 'check'].includes(cmd) || !dir || !existsSync(dir)) { console.log('usage: node lib/assembly.js show|check <project-slug> [variant]'); process.exit(1); }
  const files = variant ? [/\.json$/i.test(variant) ? variant : `assembly-${variant}.json`] : assemblyFiles(dir);
  for (const file of files.length ? files : ['assembly.json']) { if (cmd === 'show') show(dir, slug, file); else await check(dir, slug, file); }
}
