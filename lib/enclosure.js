// Enclosure helpers (roadmap Phase 1g): the openings and small printed pieces a box round a board needs.
// Frame for every helper: a wall lying in x / y, its inside face at z = 0, +z out through it (wall thickness `wall`).
// Each returns { cut } (subtract it from the wall, placed with .rotate / .translate like the wall) and, where there is
// a separate piece, that piece laid ready to print (flat side on z = 0, centred on x = y = 0) plus `info`.
//
//   buttonCap({ d, wall, reach, travel })   a cap through the wall onto a tactile switch, a flange inside keeps it in
//   lightPipe({ d, wall, reach })           a rod that carries an LED's light out through the wall (print in clear PETG)
//   vents({ w, h, wall, slot, bar, angle }) parallel slots over a w x h area; angle tilts them (louvres)
//   cableChannel(points, { w, h })          a groove / tunnel along a polyline [[x, y, z], ...] (subtract it)
//   cableExit({ d, plug, wall, edge })      a round hole for the cable with a slot from the edge wide enough for it
//   panel(id, { wall, gap, height })        every button / LED / switch of a library body: cuts in the mount frame of
//                                            lib/mounts.js (board underside at z = height) for a lid `gap` above the
//                                            tallest part, and the caps and pipes to print
import { cube, cylinder, union, hull } from './shape.js';
import { fit } from './hardware.js';
import { body } from './mounts.js';

const SEG = 48, EPS = 0.01;
const PART_H = { switch: 1.5, led: 0.8 };   // height above the board when a part gives no "h" (buttons: the body's "above")
const rod = (d, h, z = 0) => cylinder(h, d / 2, d / 2, SEG).translate([0, 0, z]);
const box = (x0, y0, z0, x1, y1, z1) => cube([x1 - x0, y1 - y0, z1 - z0]).translate([x0, y0, z0]);

// a cap of Ø d standing `proud` out of the wall, a flange under the wall (1 mm, d + 3) so it cannot fall out, and a stem
// down `reach` (from the wall's inside face to the switch's top) less `travel`, so it rests just clear of the switch
export function buttonCap({ d = 8, wall = 2, reach = 2, travel = 0.3, proud = 1, flange = 3, stem } = {}) {
  const g = fit('slide'), ft = 1;
  const cut = rod(d + g, wall + 2 * EPS + 2, -1);
  const sd = stem ?? Math.min(d, 4), sl = Math.max(0, reach - ft - travel);
  // printed flange down: stem (if any) at the bottom would need support, so the cap prints top down instead:
  // knob on the plate, flange, stem up
  const top = rod(d, wall + proud);
  const fl = rod(d + flange, ft, wall + proud - EPS);
  const st = sl > 0.2 ? rod(sd, sl, wall + proud + ft - EPS) : null;
  const cap = st ? union([top, fl, st]) : union(top, fl);
  return { cut, cap, info: { hole: +(d + g).toFixed(2), length: +(wall + proud + ft + (st ? sl : 0)).toFixed(2), note: `cap Ø${d} through a Ø${(d + g).toFixed(2)} hole, ${proud} mm proud; prints knob down, no support; put it in from inside before the board` } };
}

// a light pipe: a straight rod of Ø d from `reach` below the wall's inside face (just over the LED) to 0.5 mm proud,
// pressed into the wall (a collar under the wall stops it being pushed in)
export function lightPipe({ d = 3, wall = 2, reach = 2, proud = 0.5, gap = 0.3 } = {}) {
  const press = fit('press');
  const cut = rod(d + press, wall + 2, -1);
  const len = wall + proud + Math.max(0, reach - gap);
  const pipe = union(rod(d, len), rod(d + 2, 1, len - wall - proud - 1 - EPS).translate([0, 0, 0]));
  return { cut, pipe, info: { hole: +(d + press).toFixed(2), length: +len.toFixed(2), note: `Ø${d} pipe, ${len.toFixed(1)} mm, pressed into a Ø${(d + press).toFixed(2)} hole; print it standing in clear / natural PETG or PLA, 100 % infill, no top / bottom pattern` } };
}

// slots `slot` wide with `bar` between them across a w x h area centred on 0, 0, running along x; angle tilts each slot
// about its long axis (degrees: louvres that hide the inside, keep it ≤ 45 on a wall printed upright)
export function vents({ w = 30, h = 20, wall = 2, slot = 2, bar = 2, angle = 0, round = true } = {}) {
  const n = Math.max(1, Math.floor((h + bar) / (slot + bar))), span = n * slot + (n - 1) * bar, cuts = [];
  for (let i = 0; i < n; i++) {
    const y = -span / 2 + slot / 2 + i * (slot + bar);
    let s = box(-w / 2 + (round ? slot / 2 : 0), -slot / 2, -1 - wall, w / 2 - (round ? slot / 2 : 0), slot / 2, 2 * wall + 1);
    if (round) s = union([s, rod(slot, 3 * wall + 2, -1 - wall).translate([-w / 2 + slot / 2, 0, 0]), rod(slot, 3 * wall + 2, -1 - wall).translate([w / 2 - slot / 2, 0, 0])]);
    if (angle) s = s.translate([0, 0, -wall / 2]).rotate([angle, 0, 0]).translate([0, 0, wall / 2]);
    cuts.push(s.translate([0, y, 0]));
  }
  return { cut: union(cuts), info: { slots: n, open: +((w - (round ? slot * (1 - Math.PI / 4) : 0)) * slot * n / 100).toFixed(2), note: `${n} slots ${slot} × ${w} mm (${bar} mm bars)${angle ? `, tilted ${angle}°` : ''}; ~${((w * slot * n) / 100).toFixed(1)} cm² open` } };
}

// a channel w wide and h deep along a polyline (each point [x, y, z] is the channel's bottom centre): a hull of two
// boxes per leg, so corners are mitred; subtract it from a floor or wall, or use h larger than the wall for a tunnel
export function cableChannel(points, { w = 4, h = 3 } = {}) {
  if (!Array.isArray(points) || points.length < 2) throw new Error('cableChannel needs at least two points');
  const leg = (a, b) => hull([box(-w / 2, -w / 2, 0, w / 2, w / 2, h).translate(a), box(-w / 2, -w / 2, 0, w / 2, w / 2, h).translate(b)]);
  const legs = []; for (let i = 1; i < points.length; i++) legs.push(leg(points[i - 1], points[i]));
  let len = 0; for (let i = 1; i < points.length; i++) len += Math.hypot(...points[i].map((v, k) => v - points[i - 1][k]));
  return { cut: union(legs), info: { length: +len.toFixed(1), note: `${w} × ${h} mm channel, ${len.toFixed(0)} mm long` } };
}

// a round hole of Ø plug (the connector has to go through) at 0, 0 with a slot `d` wide (the cable) out to the wall's
// edge at y = edge (> 0), so a cable with its plug already on can be laid in; a grommet / clip closes it
export function cableExit({ d = 4, plug, wall = 2, edge = 10 } = {}) {
  const g = fit('loose'), hole = (plug ?? d) + g;
  const cut = union(rod(hole, wall + 2, -1), box(-(d + g) / 2, 0, -1, (d + g) / 2, edge + 1, wall + 1));
  return { cut, info: { hole: +hole.toFixed(2), slot: +(d + g).toFixed(2), note: `Ø${hole.toFixed(1)} for the plug, a ${(d + g).toFixed(1)} mm slot to the edge for the cable` } };
}

// every button, LED and switch on a library body, through a lid `gap` above the board's tallest part.
// Mount frame (lib/mounts.js): the board's underside at z = height, so the lid's inside face is at
// lidZ = height + thickness + above + gap. Returns { cut, pieces: [{ name, kind, solid, info }], lidZ }.
// A part's "h" (height above the board) is used when it has one, else 1.5 mm for a switch, 0.8 for an LED, the body's
// "above" for a button. A part that reaches within 1.5 mm of the lid gets a hole ("hole", else d + 2) and no piece.
export function panel(id, { wall = 2, gap = 1, height = 4, only } = {}) {
  const b = body(id), [, , T] = b.board, lidZ = height + T + b.above + gap, cuts = [], pieces = [];
  for (const p of b.parts) {
    if (only && !only.includes(p.name)) continue;
    const top = height + T + (p.h ?? PART_H[p.kind] ?? b.above), reach = lidZ - top, at = p.at || [0, 0];
    let r;
    if (reach < 1.5 && p.kind !== 'led') {   // it reaches the lid by itself (a joystick knob, a tall button): a hole round it
      const hole = p.hole ?? (p.d || 6) + 2;
      cuts.push(rod(hole, wall + 2, -1).translate([at[0], at[1], lidZ]));
      pieces.push({ name: p.name, kind: 'hole', solid: null, info: { hole, note: `${p.name} pokes through a Ø${hole} hole` } });
      continue;
    }
    if (p.kind === 'led') r = { ...lightPipe({ d: p.d ? Math.min(3, p.d + 1) : 3, wall, reach }), kind: 'led' };
    else if (p.kind === 'button' || p.kind === 'switch') r = { ...buttonCap({ d: p.kind === 'switch' ? Math.max(4, (p.d || 3) + 1) : (p.d || 6), wall, reach, travel: p.travel ?? 0.3 }), kind: p.kind };
    else continue;
    cuts.push(r.cut.translate([at[0], at[1], lidZ]));
    pieces.push({ name: p.name, kind: r.kind, solid: r.cap || r.pipe, info: r.info });
  }
  return { cut: cuts.length ? union(cuts) : null, pieces, lidZ: +lidZ.toFixed(2) };
}

export function summary() {
  return 'Enclosure helpers (lib/enclosure.js; frame: wall in x / y, inside face z = 0, +z outwards; each gives { cut } to subtract and a piece to print): buttonCap({ d, wall, reach, travel }) → { cut, cap }, lightPipe({ d, wall, reach }) → { cut, pipe }, vents({ w, h, wall, slot, bar, angle }), cableChannel([[x, y, z], ...], { w, h }), cableExit({ d, plug, wall, edge }), panel(libraryId, { wall, gap, height }) → cuts and caps for every button / LED / switch of a library body in the lib/mounts.js mount frame (lid inside face at lidZ). Use them for any box round a board instead of bare holes.';
}
