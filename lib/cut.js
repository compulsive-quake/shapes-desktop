// Cut tool (Bambu Studio parity): split a model's STL at a plane (across an axis, or tilted any way) into two parts, each
// laid on the bed, with a connector so the halves line up: dowel holes for separate pins (printed as their own STL, or
// bought pins / 1.75 mm filament), pegs printed on one half, or a dovetail rail that slides into a slot. The original STL
// stays; the halves are new models.
//   cut(dir, 'body.stl', { axis: 'z', at: 40, dowels: 2, dowelD: 4, dowelLen: 12 })
//   cut(dir, 'body.stl', { normal: [0, 0.5, 0.87], point: [50, 40, 30], connector: 'dovetail' })
//   node lib/cut.js <slug> <model.stl> <x|y|z> <at mm> [--dowels n] [--d mm] [--len mm] [--connector dowels|pegs|snap|dovetail] [--names a.stl,b.stl]
//   node lib/cut.js <slug> <model.stl> --normal nx,ny,nz --point x,y,z [...]
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Manifold, CrossSection, cylinder, cube } from './shape.js';
import { fromSTL } from './importStl.js';
import { toSTL } from './export.js';

const AX = { x: 0, y: 1, z: 2 };
const BED = 256, BED_H = 260;

const unit = a => { const l = Math.hypot(...a) || 1; return a.map(v => v / l); };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const crs = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
// rotation (3 x 3, rows) that turns unit vector a onto unit vector b
function rotTo(a, b) {
  const c = dot(a, b);
  if (c > 1 - 1e-9) return [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  if (c < -1 + 1e-9) { const p = Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0], k = unit(crs(a, p)); return [0, 1, 2].map(i => [0, 1, 2].map(j => 2 * k[i] * k[j] - (i === j ? 1 : 0))); }
  const v = crs(a, b), K = [[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]], f = 1 / (1 + c);
  return [0, 1, 2].map(i => [0, 1, 2].map(j => (i === j ? 1 : 0) + K[i][j] + f * [0, 1, 2].reduce((s, k) => s + K[i][k] * K[k][j], 0)));
}
const mat4 = R => [R[0][0], R[1][0], R[2][0], 0, R[0][1], R[1][1], R[2][1], 0, R[0][2], R[1][2], R[2][2], 0, 0, 0, 0, 1];   // column-major
const FLIP = mat4([[1, 0, 0], [0, -1, 0], [0, 0, -1]]);   // half a turn about x

function bounds(m) { const b = m.boundingBox(); return { min: [...b.min], max: [...b.max] }; }

// Spots on the cut section (a CrossSection), at least `edge` from its boundary, as far apart as possible (n = 1: the
// one nearest the middle)
function spotsOn(sec, n, edge) {
  if (!n) return [];
  const polys = sec.offset(-edge, 'Round').toPolygons();
  if (!polys.length) return [];
  const inside = (x, y) => { let c = false; for (const poly of polys) for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, yi] = poly[i], [xj, yj] = poly[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; };
  const b = sec.bounds(), cand = [];
  const step = Math.max(0.5, Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1]) / 60);
  for (let x = b.min[0]; x <= b.max[0]; x += step) for (let y = b.min[1]; y <= b.max[1]; y += step) if (inside(x, y)) cand.push([x, y]);
  if (!cand.length) return [];
  const mid = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2], d2 = (p, q) => (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2;
  const picks = [n === 1 ? cand.reduce((a, c) => d2(c, mid) < d2(a, mid) ? c : a) : cand.reduce((a, c) => d2(c, mid) > d2(a, mid) ? c : a)];
  while (picks.length < n) { let best = null, bd = -1; for (const c of cand) { const d = Math.min(...picks.map(p => d2(p, c))); if (d > bd) { bd = d; best = c; } } if (bd < (edge * 2) ** 2) break; picks.push(best); }
  return picks;
}

// The cut: a plane across an axis at `at` mm, or any plane (`normal` + `point` on it, both in the STL's frame).
// connector: 'dowels' (holes in both halves for separate pins, the default when dowels > 0), 'pegs' (pins printed on
// half a, holes in half b), 'dovetail' (a dovetail rail on a that slides into a slot in b), or none.
// Half a is the side the normal points to. Each half lies cut face down; a half that carries pegs or the rail lies cut
// face up so they print standing.
export function cut(dir, model, { axis = 'z', at, normal, point, connector, dowels = 0, dowelD = 4, dowelLen = 12, fit = 0.15, names, dry = false } = {}) {
  const file = join(dir, model);
  if (!/\.stl$/i.test(model) || !existsSync(file)) throw new Error(`no model ${model}`);
  const m = fromSTL(file), bb = bounds(m);
  let n;
  if (normal) { if (!Array.isArray(normal) || normal.length !== 3 || !normal.every(Number.isFinite) || !Math.hypot(...normal)) throw new Error('normal must be [x, y, z]'); n = unit(normal); }
  else { if (!(axis in AX)) throw new Error('axis must be x, y or z'); n = [0, 0, 0]; n[AX[axis]] = 1; }
  if (point) { if (!Array.isArray(point) || point.length !== 3 || !point.every(Number.isFinite)) throw new Error('point must be [x, y, z]'); at = dot(n, point); }
  if (!Number.isFinite(at)) throw new Error('where to cut: at (mm) or a point');
  connector = connector || (dowels > 0 ? 'dowels' : 'none');
  if (!['none', 'dowels', 'pegs', 'snap', 'dovetail'].includes(connector)) throw new Error('connector must be none, dowels, pegs, snap or dovetail');
  if (connector === 'snap' && (dowelD < 3 || dowelLen < 8)) throw new Error('snap pegs need Ø 3 mm or more and a length of 8 mm or more');
  // build the halves for the plane (normal nn, offset att): half a = the side nn points to, and it carries the pegs or the
  // rail; worked in a frame where the plane is z = att (R turns the STL's frame into it)
  function build(nn, att) {
    // work in a frame where the plane is z = att
    const R = rotTo(nn, [0, 0, 1]), T = m.transform(mat4(R)), tb = bounds(T);
    if (!(att > tb.min[2] + 0.2 && att < tb.max[2] - 0.2)) throw new Error(`the cut att ${+att.toFixed(2)} misses the model (${tb.min[2].toFixed(1)} .. ${tb.max[2].toFixed(1)} along the plane's normal)`);
    let [a, b] = T.splitByPlane([0, 0, 1], att);
    if (a.isEmpty() || b.isEmpty()) throw new Error('the cut leaves one side empty');
    // a plane that lies exactly on a face (the underside of an overhang) can leave a zero-thickness sheet of that face on
    // the wrong half: trim each half 1 µm back from the plane on its own side, which drops such sheets
    { const big = Math.max(...tb.max.map((v, k) => v - tb.min[k])) * 4 + 10, c = [(tb.min[0] + tb.max[0]) / 2, (tb.min[1] + tb.max[1]) / 2];
      a = a.intersect(cube([big, big, big]).translate([c[0] - big / 2, c[1] - big / 2, att + 0.001]));
      b = b.intersect(cube([big, big, big]).translate([c[0] - big / 2, c[1] - big / 2, att - 0.001 - big])); }
    // where both halves meet: a cut along a face (the underside of an overhang) has more section on one side than the
    // other, and pins / rails only belong where there is material on both
    const sec = T.slice(att + 0.05).intersect(T.slice(att - 0.05)), info = { connector };
    if (sec.isEmpty()) throw new Error('the halves do not meet at this cut');
    const depth = dowelLen / 2 + 0.5;
    if (connector === 'dowels' || connector === 'pegs' || connector === 'snap') {
      const spots = spotsOn(sec, Math.max(1, Math.min(6, dowels | 0 || 2)), dowelD / 2 + 2);
      if (!spots.length) throw new Error('the cut face has no room for pins that size');
      const hole = (s, r, z0, h) => cylinder(h, r, r, 32).translate([s[0], s[1], z0]);
      if (connector === 'dowels') {
        const holes = Manifold.union(spots.map(s => hole(s, (dowelD + fit) / 2, att - depth, depth * 2)));
        a = a.subtract(holes); b = b.subtract(holes);
      } else if (connector === 'snap') {
        // snap pegs: split down the middle from the tip, with a barb (lead-in cone, then a 0.35 mm shoulder) that springs
        // out into a wider seat at the bottom of b's hole and holds the halves together without glue
        const len = dowelLen / 2, r = dowelD / 2, B = 1.8, lip = 0.35, sw = Math.max(0.8, r * 0.4), z0 = att - len;
        const peg = s => Manifold.union([
          cylinder(len - B + 0.3, r, r, 32).translate([s[0], s[1], z0 + B]),
          cylinder(B, Math.max(0.6, r - 0.4), r + lip, 32).translate([s[0], s[1], z0]),
        ]).subtract(cube([sw, 2 * r + 2, len * 0.65 + 0.1]).translate([s[0] - sw / 2, s[1] - r - 1, z0 - 0.1]));
        a = a.add(Manifold.union(spots.map(peg)).intersect(b.add(a)));
        b = b.subtract(Manifold.union(spots.map(s => Manifold.union([
          hole(s, r + fit, z0 + B, len - B + 0.01),
          hole(s, r + fit + lip, z0 - 0.4, B + 0.4 + 0.1),
        ]))));
      } else {
        // pegs on a, standing out of its cut face into b: a small chamfer att the tip helps them find the holes
        const len = dowelLen / 2, r = dowelD / 2;
        const pegs = Manifold.union(spots.map(s => Manifold.union([cylinder(len - 0.6 + 0.3, r, r, 32).translate([s[0], s[1], att - len + 0.6]), cylinder(0.6, Math.max(0.4, r - 0.5), r, 32).translate([s[0], s[1], att - len])])));
        a = a.add(pegs.intersect(b.add(a)));   // never outside the part
        b = b.subtract(Manifold.union(spots.map(s => hole(s, r + fit, att - len - 0.4, len + 0.4 + 0.01))));
      }
      info.pins = spots.length;
    }
    if (connector === 'dovetail') {
      // a rail along the section's longer side, through the whole part so the halves slide together: it widens by 15°
      // per side away from a's cut face, so b cannot pull straight off
      const sb = sec.bounds(), ext = [sb.max[0] - sb.min[0], sb.max[1] - sb.min[1]], along = ext[0] >= ext[1] ? 0 : 1, across = 1 - along;
      const spot = spotsOn(sec, 1, Math.min(ext[across] * 0.2, 6))[0] || [(sb.min[0] + sb.max[0]) / 2, (sb.min[1] + sb.max[1]) / 2];
      const w = Math.max(3, Math.min(14, ext[across] * 0.3)), h = Math.max(2, Math.min(8, w * 0.6, (att - tb.min[2]) * 0.6)), flare = h * Math.tan(15 * Math.PI / 180);
      const L = Math.hypot(ext[0], ext[1]) * 2 + 20;
      const trap = (ww, hh, f) => CrossSection.ofPolygons([[[-ww / 2, 0.3], [-ww / 2 - f, -hh], [ww / 2 + f, -hh], [ww / 2, 0.3]]]);
      // profile in (across, z), extruded along `along`: X -> across, Y -> z, Z -> along (a proper turn either way)
      const place = cs => { const e = Manifold.extrude(cs, L).translate([0, 0, -L / 2]); const M = along === 0 ? [0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0] : [-1, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0]; return e.transform([...M, spot[0], spot[1], att, 1]); };
      const rail = place(trap(w, h, flare)).intersect(b), slot = place(trap(w + 2 * fit, h + fit, flare)).intersect(b);
      a = a.add(rail); b = b.subtract(slot);
      const dirv = R[along].map(v => Math.abs(v) < 1e-6 ? 0 : v), ax = dirv.findIndex(v => Math.abs(Math.abs(v) - 1) < 1e-6);   // back in the STL's frame (R's rows)
      info.dovetail = { width: +w.toFixed(1), depth: +h.toFixed(1), along: ax >= 0 ? 'xyz'[ax] : dirv.map(v => +v.toFixed(2)).join(', ') };
    }
    return { a, b, info, R, tb };
  }
  // lay each half on the bed, centred where the original was. Plain cuts: both cut face down. Pegs / rail: the other half
  // lies cut face down; the keyed half is whichever side, cut face up or as it was in the STL, gives the two halves together
  // the most bed (so a cut under an overhang keeps the wide half cut face down and puts the keys on the narrow one)
  const keyed = connector === 'pegs' || connector === 'snap' || connector === 'dovetail';
  const contact = h => { const z = h.boundingBox().min[2]; try { return h.slice(z + 0.05).area(); } catch { return 0; } };
  const tr = R => [[R[0][0], R[1][0], R[2][0]], [R[0][1], R[1][1], R[2][1]], [R[0][2], R[1][2], R[2][2]]];
  let pick;
  if (!keyed) { const r = build(n, at); pick = { r, flip: false, A: r.a, B: r.b.transform(FLIP), how: 'cut face down' }; }
  else {
    const cands = [];
    for (const sg of [1, -1]) {
      let r; try { r = build(n.map(v => v * sg), at * sg); } catch (e) { if (sg === 1) throw e; continue; }
      const other = contact(r.b.transform(FLIP));
      for (const [how, M] of [['cut face up', FLIP], ['as it was in the STL', mat4(tr(r.R))]]) {
        const k = r.a.transform(M), area = contact(k); cands.push({ r, flip: sg < 0, K: k, area, total: area + other, how });
      }
    }
    const best = cands.reduce((x, c) => c.total > x.total * 1.15 ? c : x);
    pick = { r: best.r, flip: best.flip, how: best.how, area: best.area, K: best.K, O: best.r.b };
    // the half without keys lies cut face down; in build() that is r.b, cut face looking up -> half a turn
    pick.O = best.r.b.transform(FLIP);
    // files keep a = the side n points to
    if (best.flip) { pick.A = pick.O; pick.B = pick.K; } else { pick.A = pick.K; pick.B = pick.O; }
  }
  const { info } = pick.r;
  const lay = h => { const tb2 = h.boundingBox(); const cx = (bb.min[0] + bb.max[0]) / 2, cy = (bb.min[1] + bb.max[1]) / 2; return h.translate([cx - (tb2.min[0] + tb2.max[0]) / 2, cy - (tb2.min[1] + tb2.max[1]) / 2, -tb2.min[2]]); };
  const A = lay(pick.A), B = lay(pick.B);
  const keyWord = connector === 'pegs' ? 'pegs' : connector === 'snap' ? 'snap pegs' : 'rail', keyedSide = !keyed ? null : pick.flip ? 'b' : 'a';
  const thin = keyed && pick.area < 25 ? ' (little of it touches the bed: turn it in Bambu Studio or add supports)' : '';
  const base = basename(model).replace(/\.stl$/i, '');
  const [na, nb] = names?.length === 2 ? names : [`${base}-cut-a.stl`, `${base}-cut-b.stl`];
  const side = normal || point ? 'side the normal points to' : `${axis} > ${+at.toFixed(2)}`;
  const sideB = normal || point ? 'the other side' : `${axis} < ${+at.toFixed(2)}`;
  const note = (k, s0) => !keyed ? s0 : keyedSide === k ? `${s0}; carries the ${keyWord}, lies ${pick.how}${thin}` : `${s0}; lies cut face down`;
  const out = [{ model: na, m: A, side: note('a', side) }, { model: nb, m: B, side: note('b', sideB) }];
  if (connector === 'dowels') {
    const pin = cylinder(dowelLen, dowelD / 2, dowelD / 2, 32).translate([(bb.min[0] + bb.max[0]) / 2, (bb.min[1] + bb.max[1]) / 2, 0]);
    out.push({ model: `${base}-dowel.stl`, m: pin, side: `print ${info.pins} (or use Ø${dowelD} x ${dowelLen} mm pins)`, count: info.pins });
  }
  const log = console.log; console.log = () => {};
  if (!dry) try { for (const o of out) toSTL(o.m, join(dir, o.model)); } finally { console.log = log; } else console.log = log;   // dry: nothing written, the halves come back as manifolds
  const files = out.map(o => { const b = bounds(o.m), size = b.max.map((v, i) => +(v - b.min[i]).toFixed(1)); return { model: o.model, side: o.side, size, volume: +(o.m.volume() / 1000).toFixed(2), count: o.count || 1, fits: size[0] <= BED && size[1] <= BED && size[2] <= BED_H }; });
  if (dry) return { halves: out.filter(o => !o.count).map(o => o.m), pegs: connector === 'pegs' || connector === 'snap' ? info.pins : 0, dowels: connector === 'dowels' ? info.pins : 0, files };
  return { from: model, keyed: keyedSide, axis: normal || point ? null : axis, normal: n.map(v => +v.toFixed(4)), at: +at.toFixed(2), connector, dowels: connector === 'dowels' ? info.pins : 0, pegs: connector === 'pegs' || connector === 'snap' ? info.pins : 0, snap: connector === 'snap', dovetail: info.dovetail || null, dowelD, dowelLen, holeD: +(dowelD + fit).toFixed(2), files };
}

if (resolve(process.argv[1] || '') === fileURLToPath(import.meta.url)) {
  const a = process.argv.slice(2), flag = (n, d) => { const i = a.indexOf(n); return i >= 0 ? a.splice(i, 2)[1] : d; };
  const dowels = +flag('--dowels', 0), d = +flag('--d', 4), len = +flag('--len', 12), names = flag('--names', '')?.split(',').filter(Boolean);
  const normal = flag('--normal', '')?.split(',').map(Number), point = flag('--point', '')?.split(',').map(Number), connector = flag('--connector', '');
  const [slug, model, axis, at] = a;
  const usage = 'node lib/cut.js <slug> <model.stl> <x|y|z> <at mm> [--dowels n] [--d mm] [--len mm] [--connector dowels|pegs|snap|dovetail] [--names a.stl,b.stl]\n   or node lib/cut.js <slug> <model.stl> --normal nx,ny,nz --point x,y,z [...]';
  if (!slug || !model || (!(normal?.length === 3 && point?.length === 3) && (!axis || at === undefined))) { console.log(usage); process.exit(1); }
  const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'projects', slug);
  try {
    const r = cut(dir, model, normal?.length === 3 ? { normal, point, dowels, dowelD: d, dowelLen: len, names, connector: connector || undefined } : { axis, at: +at, dowels, dowelD: d, dowelLen: len, names, connector: connector || undefined });
    console.log(`cut ${r.from} ${r.axis ? `at ${r.axis} = ${r.at}` : `across normal (${r.normal.join(', ')}) at ${r.at}`}${r.dowels ? `, ${r.dowels} dowel holes Ø${r.holeD}` : ''}${r.pegs ? `, ${r.pegs} pegs Ø${r.dowelD}` : ''}${r.dovetail ? `, dovetail ${r.dovetail.width} x ${r.dovetail.depth} mm along ${r.dovetail.along}` : ''}`);
    for (const f of r.files) console.log(`  ${f.model}  ${f.size.join(' x ')} mm  ${f.volume} cm³  ${f.side}${f.fits ? '' : '  (too big for the bed)'}`);
  } catch (e) { console.log('error: ' + e.message); process.exit(1); }
}
