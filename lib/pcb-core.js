// The PCB tab: a project's wiring (wiring.json) laid out on perfboard / stripless protoboard (2.54 mm holes), with the
// solder lines that join the holes on the underside. Shared by the page (/lib/) and lib/wiring.js (node), no other imports.
//
// What goes on the board: every part in the build (not "off") whose library component has a "pcb" footprint (see
// wiring-core.js). A part without one (XT60, servo, UBEC, LCD on a cable) gets a row of solder pads, one per pin that has a
// connection to something on the board, where its leads are soldered in. Wires between off-board parts only (battery ->
// XT60 -> UBEC) are listed as off-board wiring. A pin of a board part with no hole (a back pad, a screw terminal) gets a
// soldered lead ("fly") to the nearest hole of its net.
//
// The layout is worked out, not drawn by hand: simulated annealing places the parts (small board, short nets, a free
// hole between parts), then every net is routed on the hole grid (A* with a turn penalty, a hole belongs to one net), and
// whatever cannot be routed becomes a jumper wire on the top side. Seeded, so the same wiring.json gives the same board;
// "pcb": { "seed": n } in wiring.json picks another of the good layouts.
import { wireActive } from './wiring-core.js';

export const PITCH = 2.54;
// Common perfboard sizes as sold (holes); smallest first. shortcut: typical listings, the board in hand may differ by a hole.
export const BOARDS = [
  { name: '2 x 8 cm', cols: 8, rows: 28 }, { name: '3 x 7 cm', cols: 10, rows: 24 }, { name: '4 x 6 cm', cols: 14, rows: 20 },
  { name: '5 x 7 cm', cols: 18, rows: 24 }, { name: '6 x 8 cm', cols: 20, rows: 28 }, { name: '7 x 9 cm', cols: 24, rows: 30 },
  { name: '9 x 15 cm', cols: 34, rows: 52 },
];
export const fitBoard = (w, h) => BOARDS.find(b => (w <= b.cols && h <= b.rows) || (h <= b.cols && w <= b.rows)) || null;

const rng = seed => () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const dims = (b, r) => r % 2 ? [b.h, b.w] : [b.w, b.h];
// a footprint hole [c, r] after turning the block r x 90° clockwise
const turn = (b, r, [c, y]) => r === 0 ? [c, y] : r === 1 ? [b.h - 1 - y, c] : r === 2 ? [b.w - 1 - c, b.h - 1 - y] : [y, b.w - 1 - c];

// What has to go on the board: blocks (parts and lead pads), nets with their terminals, and the wiring that stays off it.
export function boardModel(d, only = null) {
  const part = id => d.parts.find(p => p.id === id), key = r => r[0] + '.' + r[1];
  const wires = d.wires.filter(w => wireActive(w, d, true));
  const up = new Map(), find = k => { while (up.has(k) && up.get(k) !== k) k = up.get(k); return k; };
  for (const w of wires) { const a = find(key(w.from)), b = find(key(w.to)); if (a !== b) up.set(a, b); }
  const nets = new Map();
  for (const w of wires) {
    const root = find(key(w.from));
    if (!nets.has(root)) nets.set(root, { id: nets.size, kind: w.kind, pins: new Map(), wires: [] });
    const n = nets.get(root); n.wires.push(w);
    for (const r of [w.from, w.to]) n.pins.set(key(r), r);
  }
  const onBoard = p => !!p?.comp.pcb && (!only || only.includes(p.id)), isBoard = id => onBoard(part(id));
  const board = [...nets.values()].filter(n => [...n.pins.values()].some(r => isBoard(r[0])));
  const offWires = [...nets.values()].filter(n => !board.includes(n)).flatMap(n => n.wires);
  board.forEach((n, i) => { n.id = i; });
  const netOf = new Map(); for (const n of board) for (const k of n.pins.keys()) netOf.set(k, n.id);
  const blocks = [];
  for (const p of d.parts) {
    if (p.off) continue;
    const pins = p.comp.pins.filter(pin => netOf.has(p.id + '.' + pin.id));
    if (onBoard(p)) {
      const f = p.comp.pcb;
      blocks.push({ id: p.id, part: p.id, name: p.name, comp: p.comp, lead: false, w: f.size[0], h: f.size[1], edge: f.edge,
        holes: Object.entries(f.holes).map(([pin, at]) => ({ pin, label: p.comp.pins.find(q => q.id === pin)?.label || pin, at, net: netOf.get(p.id + '.' + pin) ?? -1 })),
        flies: pins.filter(pin => !f.holes[pin.id]).map(pin => ({ pin: pin.id, label: pin.label, at: f.pads[pin.id] || null, net: netOf.get(p.id + '.' + pin.id) })) });
    } else if (pins.length) {
      blocks.push({ id: 'lead:' + p.id, part: p.id, name: p.name, comp: p.comp, lead: true, w: 1, h: pins.length, flies: [],
        holes: pins.map((pin, i) => ({ pin: pin.id, label: pin.label, at: [0, i], net: netOf.get(p.id + '.' + pin.id) })) });
    }
  }
  for (const n of board) {
    const names = [...n.pins.values()].map(r => { const p = part(r[0]); return `${p.name} ${p.comp.pins.find(q => q.id === r[1])?.label || r[1]}`; });
    n.label = names.join(' · ');
  }
  return { blocks, nets: board, offWires, unmarked: d.parts.filter(p => !p.off && p.comp.pcb === null).map(p => p.id), elsewhere: only ? d.parts.filter(p => !p.off && p.comp.pcb && !only.includes(p.id)).map(p => p.id) : [] };
}

// ---- placement ----
const SIDES = ['top', 'right', 'bottom', 'left'];   // clockwise, so a turn of r x 90° moves a side r places on
const GAP = 1;   // free holes between two parts' bodies, for solder lines to pass
function placed(m, s) {
  return m.blocks.map((b, i) => { const [w, h] = dims(b, s.r[i]); return { x: s.x[i], y: s.y[i], w, h }; });
}
// Terminal points per net: holes (exact) and fly pins (the part's centre).
function points(m, s) {
  const pts = m.nets.map(() => []);
  m.blocks.forEach((b, i) => {
    for (const h of b.holes) if (h.net >= 0) { const [c, r] = turn(b, s.r[i], h.at); pts[h.net].push([s.x[i] + c, s.y[i] + r]); }
    const [w, h] = dims(b, s.r[i]);
    for (const f of b.flies) pts[f.net].push(padAt(b, s.x[i], s.y[i], s.r[i], f));
  });
  return pts;
}
function cost(m, s, size) {
  const rs = placed(m, s);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, over = 0;
  for (let i = 0; i < rs.length; i++) {
    const a = rs[i]; x0 = Math.min(x0, a.x); y0 = Math.min(y0, a.y); x1 = Math.max(x1, a.x + a.w); y1 = Math.max(y1, a.y + a.h);
    for (let j = i + 1; j < rs.length; j++) {
      const b = rs[j], ox = Math.min(a.x + a.w + GAP, b.x + b.w + GAP) - Math.max(a.x, b.x), oy = Math.min(a.y + a.h + GAP, b.y + b.h + GAP) - Math.max(a.y, b.y);
      if (ox > 0 && oy > 0) over += ox * oy;
    }
  }
  // a footprint side that must face out (USB plug) sits on the board's edge; lead pads (wires leave the board) near one
  let edge = 0;
  m.blocks.forEach((b, i) => {
    const a = rs[i], gap = { top: a.y - y0, right: x1 - a.x - a.w, bottom: y1 - a.y - a.h, left: a.x - x0 };
    if (b.edge) edge += 20 * gap[SIDES[(SIDES.indexOf(b.edge) + s.r[i]) % 4]];
    else if (b.lead) edge += 2 * Math.min(...Object.values(gap));
  });
  let len = 0;
  for (const p of points(m, s)) if (p.length > 1) { let a = Infinity, b = -Infinity, c = Infinity, e = -Infinity; for (const [x, y] of p) { a = Math.min(a, x); b = Math.max(b, x); c = Math.min(c, y); e = Math.max(e, y); } len += b - a + e - c; }
  // a squarish board: standard perfboards are, and a long strip wastes most of the board it has to be cut from
  const long = Math.max(x1 - x0, y1 - y0);
  if (size) {   // a board of a set size: stay on it (and the edge rules count against its real edges)
    let out = 0, e2 = 0;
    for (const [i, a] of rs.entries()) {
      out += Math.max(0, -a.x) + Math.max(0, -a.y) + Math.max(0, a.x + a.w - size.cols) + Math.max(0, a.y + a.h - size.rows);
      const b = m.blocks[i], gap = { top: a.y, right: size.cols - a.x - a.w, bottom: size.rows - a.y - a.h, left: a.x };
      if (b.edge) e2 += 20 * Math.max(0, gap[SIDES[(SIDES.indexOf(b.edge) + s.r[i]) % 4]]);
      else if (b.lead) e2 += 2 * Math.max(0, Math.min(...Object.values(gap)));
    }
    return 2 * len + 400 * over + 300 * out + e2 + 0.2 * (x1 - x0) * (y1 - y0);
  }
  return (x1 - x0) * (y1 - y0) + long * long * 0.6 + 2 * len + 400 * over + edge;
}
function anneal(m, rand, { size = null, init = null, fixed = [] } = {}) {
  const n = m.blocks.length, s = { x: [], y: [], r: [] };
  let x = 0; for (const b of m.blocks) { s.x.push(x); s.y.push(0); s.r.push(0); x += b.w + GAP + 1; }
  if (size) m.blocks.forEach((b, i) => { s.x[i] = Math.floor(rand() * Math.max(1, size.cols - b.w)); s.y[i] = Math.floor(rand() * Math.max(1, size.rows - b.h)); });
  if (init) m.blocks.forEach((b, i) => { const p = init[b.id]; if (p) { s.x[i] = p[0]; s.y[i] = p[1]; s.r[i] = (p[2] || 0) % 4; } });
  const free = m.blocks.map((b, i) => i).filter(i => !fixed.includes(m.blocks[i].id));
  if (!free.length) return s;
  let c = cost(m, s, size);
  const N = 15000 + 2000 * n;
  for (let k = 0; k < N; k++) {
    const T = 30 * Math.pow(0.002, k / N), i = free[Math.floor(rand() * free.length)], old = { x: s.x.slice(), y: s.y.slice(), r: s.r.slice() }, u = rand();
    if (u < 0.6) { s.x[i] += Math.round((rand() - 0.5) * 8); s.y[i] += Math.round((rand() - 0.5) * 8); }
    else if (u < 0.8) s.r[i] = (s.r[i] + 1 + Math.floor(rand() * 3)) % 4;
    else { const j = free[Math.floor(rand() * free.length)]; [s.x[i], s.x[j]] = [s.x[j], s.x[i]]; [s.y[i], s.y[j]] = [s.y[j], s.y[i]]; }
    const nc = cost(m, s, size);
    if (nc <= c || rand() < Math.exp((c - nc) / T)) c = nc; else Object.assign(s, old);
  }
  return s;
}

// ---- routing on the hole grid ----
// where a pin without a hole is on the board: its pad (footprint "pads", may be between holes), else the part's centre
function padAt(b, x, y, r, f) {
  if (f.at) { const [c, q] = turn(b, r, f.at); return [x + c, y + q]; }
  const [w, h] = dims(b, r); return [x + (w - 1) / 2, y + (h - 1) / 2];
}
const DX = [1, 0, -1, 0], DY = [0, 1, 0, -1];
function route(m, s, order, size = null) {
  const rs = placed(m, s);
  let x0 = Math.min(...rs.map(r => r.x)) - 1, y0 = Math.min(...rs.map(r => r.y)) - 1;
  let W = Math.max(...rs.map(r => r.x + r.w)) - x0 + 1, H = Math.max(...rs.map(r => r.y + r.h)) - y0 + 1;
  if (size) { x0 = Math.min(0, x0 + 1); y0 = Math.min(0, y0 + 1); W = Math.max(size.cols, Math.max(...rs.map(r => r.x + r.w))) - x0; H = Math.max(size.rows, Math.max(...rs.map(r => r.y + r.h))) - y0; }
  const occ = new Int16Array(W * H).fill(-1), terms = m.nets.map(() => []), cell = (x, y) => (y - y0) * W + (x - x0);
  m.blocks.forEach((b, i) => { for (const h of b.holes) { const [c, r] = turn(b, s.r[i], h.at), k = cell(s.x[i] + c, s.y[i] + r); occ[k] = h.net >= 0 ? h.net : -2; if (h.net >= 0) terms[h.net].push(k); } });
  const traces = [], jumpers = [], xy = k => [k % W + x0, Math.floor(k / W) + y0];
  const dist = new Int32Array(W * H * 4), prev = new Int32Array(W * H * 4);
  for (const net of order) {
    const t = terms[net]; if (t.length < 2) continue;
    const tree = new Set([t[0]]), left = new Set(t.slice(1)), segs = [];
    while (left.size) {
      // Dijkstra from the whole tree (step 1, turn 3) through free holes and this net's own
      dist.fill(1e9); const buckets = [[]];
      for (const k of tree) for (let d = 0; d < 4; d++) { dist[k * 4 + d] = 0; prev[k * 4 + d] = -1; buckets[0].push(k * 4 + d); }
      let hit = -1;
      for (let c = 0; c < buckets.length && hit < 0; c++) for (const st of buckets[c] || []) {
        if (dist[st] !== c) continue;
        const k = st >> 2, d = st & 3;
        if (left.has(k)) { hit = st; break; }
        const x = k % W, y = (k - x) / W;
        for (let nd = 0; nd < 4; nd++) {
          const nx = x + DX[nd], ny = y + DY[nd]; if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          const nk = ny * W + nx; if (occ[nk] !== -1 && occ[nk] !== net) continue;
          const ns = nk * 4 + nd, nc = c + 1 + (tree.has(k) || nd === d ? 0 : 3);
          if (nc < dist[ns]) { dist[ns] = nc; prev[ns] = st; (buckets[nc] ||= []).push(ns); }
        }
      }
      if (hit < 0) {   // no way through: a jumper wire from the closest stray terminal to the tree
        let best = null;
        for (const a of left) for (const b of tree) { const [ax, ay] = xy(a), [bx, by] = xy(b), dd = Math.abs(ax - bx) + Math.abs(ay - by); if (!best || dd < best.dd) best = { a, b, dd }; }
        jumpers.push({ net, a: xy(best.a), b: xy(best.b) }); tree.add(best.a); left.delete(best.a);
        continue;
      }
      for (let st = hit; prev[st] >= 0; st = prev[st]) {
        const a = st >> 2, b = prev[st] >> 2; occ[a] = net; tree.add(a); left.delete(a);
        segs.push([...xy(b), ...xy(a)]);
      }
      left.delete(hit >> 2); tree.add(hit >> 2);
    }
    traces.push({ net, segs });
  }
  // fly leads: a pin without a hole goes to the nearest hole of its net (or the next fly pin when the net has no holes)
  const flies = [];
  m.blocks.forEach((b, i) => {
    for (const f of b.flies) {
      const from = padAt(b, s.x[i], s.y[i], s.r[i], f);
      const holes = [...occ.keys()].filter(k => occ[k] === f.net).map(xy);
      const others = flies.filter(g => g.net === f.net).map(g => g.from);
      const cands = holes.length ? holes : others;
      const to = cands.sort((a, c) => Math.hypot(a[0] - from[0], a[1] - from[1]) - Math.hypot(c[0] - from[0], c[1] - from[1]))[0] || null;
      flies.push({ net: f.net, block: b.id, pin: f.pin, label: f.label, from, to });
    }
  });
  return { traces, jumpers, flies };
}

// The board for a wiring diagram: { blocks (placed), nets, traces, jumpers, flies, offWires, cols, rows, board, unmarked }
// opts (a saved board, lib/boards.js): only = part ids on this board (the others' wires get solder pads), size = { cols, rows }
// (a set board: parts stay on it, coordinates are the board's own), place = { blockId: [x, y, quarter turns] } where parts
// are, fixed = block ids that stay where they are; manual = keep every placed part and only route.
export function layoutBoard(d, seed = d.pcb?.seed ?? 1, opts = {}) {
  const { only = null, size = null, place = null, fixed = [], manual = false } = opts;
  const m = boardModel(d, only);
  if (!m.blocks.length) return { ...m, blocks: [], traces: [], jumpers: [], flies: [], cols: size?.cols || 0, rows: size?.rows || 0, size, board: size ? null : null };
  const allPlaced = place && m.blocks.every(b => place[b.id]);
  const fixedIds = manual && allPlaced ? m.blocks.map(b => b.id) : manual ? Object.keys(place || {}) : fixed;
  let best = null;
  for (let k = 0; k < (fixedIds.length === m.blocks.length ? 1 : 6); k++) {
    const rand = rng(seed * 7919 + k), s = anneal(m, rand, { size, init: place, fixed: fixedIds });
    const pts = points(m, s), span = p => p.length ? Math.max(...p.map(q => q[0])) - Math.min(...p.map(q => q[0])) + Math.max(...p.map(q => q[1])) - Math.min(...p.map(q => q[1])) : 0;
    // a few net orders: short nets first, big nets (ground, supply) first, shuffled; keep the one with fewest jumpers
    const ids = m.nets.map(n => n.id), netSize = i => pts[i].length;
    const orders = [ids.slice().sort((a, b) => span(pts[a]) - span(pts[b])), ids.slice().sort((a, b) => netSize(b) - netSize(a) || span(pts[a]) - span(pts[b]))];
    let r = null;
    for (let o = 0; o < 12; o++) {
      const order = orders[o] || orders[o - 2 + (o % 2)] || orders[0];
      const q = route(m, s, order, size), l = q.traces.reduce((a, t) => a + t.segs.length, 0);
      if (!r || q.jumpers.length * 60 + l < r.jumpers.length * 60 + r.l) r = Object.assign(q, { l });
      if (!q.jumpers.length) break;
      // rip up and reroute: the nets that needed a jumper go first next time
      const failed = [...new Set(q.jumpers.map(j => j.net))];
      orders.push([...failed, ...order.filter(i => !failed.includes(i))]);
    }
    const rs = placed(m, s);
    const all = [...rs.flatMap(q => [[q.x, q.y], [q.x + q.w - 1, q.y + q.h - 1]]), ...r.traces.flatMap(t => t.segs.flatMap(g => [[g[0], g[1]], [g[2], g[3]]]))];
    let x0 = Math.min(...all.map(p => p[0])), y0 = Math.min(...all.map(p => p[1]));
    let cols = Math.max(...all.map(p => p[0])) - x0 + 1, rows = Math.max(...all.map(p => p[1])) - y0 + 1;
    if (size) { x0 = 0; y0 = 0; cols = size.cols; rows = size.rows; }
    const len = r.traces.reduce((a, t) => a + t.segs.length, 0) + r.flies.reduce((a, f) => a + (f.to ? Math.hypot(f.to[0] - f.from[0], f.to[1] - f.from[1]) : 0), 0);
    const score = r.jumpers.length * 60 + cols * rows + len * 0.5;
    if (!best || score < best.score) best = { score, s, r, rs, x0, y0, cols, rows };
  }
  const { s, r, rs, x0, y0, cols, rows } = best, mv = ([x, y]) => [x - x0, y - y0];
  return {
    ...m, cols, rows, size, board: size ? BOARDS.find(x => x.cols === size.cols && x.rows === size.rows) || null : fitBoard(cols, rows),
    offBoard: size ? rs.filter(q => q.x < 0 || q.y < 0 || q.x + q.w > size.cols || q.y + q.h > size.rows).length : 0,
    blocks: m.blocks.map((b, i) => ({ ...b, x: rs[i].x - x0, y: rs[i].y - y0, rw: rs[i].w, rh: rs[i].h, rot: s.r[i] * 90, q: s.r[i],
      holes: b.holes.map(h => { const [c, y] = turn(b, s.r[i], h.at); return { ...h, x: rs[i].x + c - x0, y: rs[i].y + y - y0 }; }) })),
    traces: r.traces.map(t => ({ net: t.net, segs: t.segs.map(g => [...mv([g[0], g[1]]), ...mv([g[2], g[3]])]) })),
    jumpers: r.jumpers.map(j => ({ net: j.net, a: mv(j.a), b: mv(j.b) })),
    flies: r.flies.map(f => ({ ...f, from: mv(f.from), to: f.to && mv(f.to) })),
  };
}

// Self-check of a laid-out board: every solder line joins neighbouring holes, no hole carries two nets, every hole of a
// net is reached. Returns a list of problems (empty = fine).
export function checkBoard(b) {
  const out = [], owner = new Map(), mark = (x, y, net, what) => { const k = x + ',' + y, o = owner.get(k); if (o !== undefined && o !== net) out.push(`hole ${k} is on two nets (${what})`); owner.set(k, net); };
  for (const bl of b.blocks) for (const h of bl.holes) mark(h.x, h.y, h.net, `${bl.name} ${h.label}`);
  b.blocks.forEach((p, i) => b.blocks.slice(i + 1).forEach(q => { if (p.x < q.x + q.rw && q.x < p.x + p.rw && p.y < q.y + q.rh && q.y < p.y + p.rh) out.push(`${p.name} and ${q.name} sit on top of each other`); }));
  const adj = new Map();
  for (const t of b.traces) for (const [x1, y1, x2, y2] of t.segs) {
    if (Math.abs(x1 - x2) + Math.abs(y1 - y2) !== 1) out.push(`solder line ${x1},${y1}-${x2},${y2} skips a hole`);
    mark(x1, y1, t.net, 'line'); mark(x2, y2, t.net, 'line');
    for (const [a, c] of [[x1 + ',' + y1, x2 + ',' + y2], [x2 + ',' + y2, x1 + ',' + y1]]) { if (!adj.has(a)) adj.set(a, []); adj.get(a).push(c); }
  }
  for (const j of b.jumpers) for (const [a, c] of [[j.a.join(), j.b.join()], [j.b.join(), j.a.join()]]) { if (!adj.has(a)) adj.set(a, []); adj.get(a).push(c); }
  for (const n of b.nets) {
    const holes = b.blocks.flatMap(bl => bl.holes.filter(h => h.net === n.id).map(h => h.x + ',' + h.y));
    if (holes.length < 2) continue;
    const seen = new Set([holes[0]]), todo = [holes[0]];
    while (todo.length) for (const c of adj.get(todo.pop()) || []) if (!seen.has(c)) { seen.add(c); todo.push(c); }
    for (const h of holes) if (!seen.has(h)) out.push(`net ${n.label}: hole ${h} is not connected`);
  }
  return out;
}
