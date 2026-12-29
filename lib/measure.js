// Feature measurement on the command line (roadmap Phase 1h; the viewer's Dimension tool does the same in 3D).
//   node lib/measure.js features <slug> <model.stl>         holes, bosses, slots and faces with their numbers
//   node lib/measure.js between <slug> <model.stl> <i> <j>  the measurement between feature i and j of that list
//   node lib/measure.js <slug> [model.stl] [--save]         the pinned dimensions (project.json "dims") measured
//                                                           again on the STL as it is now; --save stores the values
// Coordinates are the STL's own (the numbers the shape script uses).
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { segment, allFeatures, describe, measure, rematchDim, readStl } from './measure-core.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const projectDir = slug => join(process.env.SHAPES_PROJECTS || join(ROOT, 'projects'), slug);
const cache = new Map();
export function featuresOf(dir, model) {
  const file = join(dir, model); if (!existsSync(file)) throw new Error(`no ${model} in ${dir}`);
  const P = readStl(readFileSync(file)), seg = segment(P);
  return allFeatures(seg, P).filter(f => f.kind !== 'curved').sort((a, b) => ['hole', 'boss', 'slot', 'face'].indexOf(a.kind) - ['hole', 'boss', 'slot', 'face'].indexOf(b.kind));
}
const fmt = r => `${r.label} ${r.value}${r.unitOf || ' mm'} (dx ${r.vec[0]}, dy ${r.vec[1]}, dz ${r.vec[2]})${r.extra.map(e => `; ${e.label}${e.value !== '' ? ' ' + e.value + ' ' + e.unit : ''}`).join('')}`;

// pinned dimensions measured again: [{ ...dim, now, lost }]
export function recheck(dir, model) {
  let pj = {}; try { pj = JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8')); } catch {}
  const dims = pj.dims?.[model] || []; if (!dims.length) return [];
  const feats = featuresOf(dir, model);
  return dims.map(d => { const { a, b } = rematchDim(d, feats); if (!a || !b) return { ...d, lost: !a ? 'a' : 'b' }; const r = measure(a, b); return { ...d, a, b, now: r }; });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [cmd, ...rest] = process.argv.slice(2);
  try {
    if (cmd === 'features') {
      const [slug, model] = rest; featuresOf(projectDir(slug), model).forEach((f, i) => console.log(`${String(i).padStart(3)}  ${describe(f)}`));
    } else if (cmd === 'between') {
      const [slug, model, i, j] = rest, F = featuresOf(projectDir(slug), model);
      if (!F[+i] || !F[+j]) throw new Error('no such feature number: run features first');
      console.log(`${describe(F[+i])}\n${describe(F[+j])}\n${fmt(measure(F[+i], F[+j]))}`);
    } else if (cmd) {
      const slug = cmd, dir = projectDir(slug), save = rest.includes('--save');
      let pj = {}; try { pj = JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8')); } catch {}
      const models = rest.filter(x => x.endsWith('.stl')); const list = models.length ? models : Object.keys(pj.dims || {});
      if (!list.length) console.log('no pinned dimensions in this project (pin them with the Dimension tool in the viewer)');
      for (const m of list) {
        console.log(m);
        const out = recheck(dir, m);
        for (const d of out) console.log(d.lost ? `  "${d.name}": ${d.lost === 'a' ? 'the first' : 'the second'} feature is gone (was ${describe(d[d.lost])})` : `  "${d.name}": ${fmt(d.now)}${Math.abs(d.now.value - d.value) > 0.005 ? `  (was ${d.value})` : ''}${d.target != null ? `  target ${d.target}${Math.abs(d.now.value - d.target) > 0.02 ? '  NOT MET' : '  met'}` : ''}`);
        if (save && out.length) { pj.dims[m] = out.map(({ now, lost, ...d }) => lost ? d : { ...d, value: now.value, vec: now.vec }); }
      }
      if (save) writeFileSync(join(dir, 'project.json'), JSON.stringify(pj, null, 2) + '\n');
    } else console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').filter(l => l.startsWith('//')).join('\n'));
  } catch (e) { console.error(e.message); process.exit(1); }
}
