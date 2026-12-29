// Wiring diagrams and the component library. Shared by the viewer (loaded by the page from /lib/) and lib/wiring.js
// (node), so it has no imports. The diagram is the one built for an earlier project (orthogonal A* wire router, wire ends that
// drag onto any pin that can do the job, auto pins, flip / rotate, optional links), made data driven: the parts come from
// the shared component library and the wires from the project's wiring.json.
//
// ---- the library: library/<id>/component.json (one folder per component, reused by every project) ----
//   { "name": "ESP32-C3 SuperMini", "category": "mcu",          category: one of CATEGORIES
//     "description": "one or two lines",
//     "specs": { "Size": "22.5 x 18 mm", "Supply": "5 V pin or USB-C" },   free key / value pairs
//     "pins": [                                                   in the order they sit on the part, per side
//       { "id": "gpio4", "label": "GPIO4", "side": "left",         side: left | right (how the diagram draws it)
//         "func": ["gpio", "adc", "pwm", "spi", "i2c", "uart"],     what the pin can do (MCU pins): a wire end that "needs"
//                                                                 one of these can be dragged onto it. No func = fixed pin.
//         "type": "io",                                           power | gnd | io (drawing / sanity only)
//         "note": "ADC1_CH4",                                     tooltip
//         "warn": "strapping pin: keep high at boot",             a catch: shown in the tooltip, listed by "check"
//         "nc": "never connect" } ],                              drawn crossed out, wires refuse it
//     "w": 180,                                                   optional diagram box width (default from the labels)
//     "mounting": "how the user likes it mounted: holes, screws, posts, clips, clearances (markdown)",
//     "notes": "anything else worth remembering about it (markdown)",
//     "model": "model.stl",                                       optional STL of the part (mm, its own frame) for assemblies
//     "shape": { "box": [22.5, 18, 4] },                          or a plain shape, as in assembly.json
//     "color": "#3a7a4a",
//     "texture": { "face": "+z", "file": "top.png" },             optional: which picture goes on which face of a box shape in the
//                                                                 Assembly view (TEXTURE_FACES). Without it: the first file of
//                                                                 kind "texture", on +z. On +z the picture's top edge is +y and its
//                                                                 right edge +x; on -z +y and -x; on the sides its top edge is +z.
//     "links": [{ "store": "AliExpress", "url": "https://...", "price": 2.1, "pack": 1, "note": "" }],   as in shopping.json
//     "files": { "pinout.png": { "kind": "pinout", "caption": "official pinout" } },   captions of the folder's files
//     "pcb": { "size": [7, 9],                                    PCB-mountable (perfboard, 2.54 mm holes): footprint in holes, top view
//              "holes": { "tx": [0, 0], "5v": [6, 0] },            pin -> [column, row] of the hole its leg / header pin goes into
//              "pads": { "gpio14": [5, 7.4] },                      optional: where a pin WITHOUT a hole sits (back pad, terminal),
//                                                          in holes (fractions allowed); its soldered lead starts there
//              "edge": "top",                                      optional: this side of the footprint must be on the board's edge (USB)
//              "note": "rows 0.6 in apart (unverified)" } }        pins without a hole (back pads, screw terminals) get a soldered lead
//   "pcb": false = not mounted on a board (XT60, servo, battery): the PCB tab gives it solder pads for its leads. Absent = not marked yet.
//   The id is the folder name. Every other file in the folder (pictures, STLs, PDFs, textures) belongs to the component;
//   "files" only adds a kind (FILE_KINDS) and a caption. Kinds are guessed from the name when missing.
//
// ---- a project's diagram: projects/<slug>/wiring.json ----
//   { "parts": [{ "id": "esp", "component": "esp32-c3-supermini", "name": "ESP32", "x": 600, "y": 200,
//                 "rot": 0 | 90 | 180 | 270, "flip": false, "hidden": false, "note": "project specific",
//                 "optional": true,        not needed for the thing to work (a current sensor); default: required
//                 "off": false }],         an optional part left out of the build: not drawn, its wires and links go, in
//                                          the Wiring and PCB tabs alike ("hidden" only tidies the diagram)
//     "wires": [{ "id": "lcd-scl", "from": "esp.gpio4", "to": "lcd.scl", "kind": "spi", "label": "SPI clock",
//                 "needs": "spi",          capability the MCU end needs (default "gpio"); only used on pins with a func list
//                 "link": "lcd-cs",        only drawn while that optional link is on
//                 "unless": "lcd-cs",      only drawn while that link is off (a stand-in: CS tied to GND)
//                 "resistor": "1k" }],
//     "links": [{ "id": "lcd-cs", "label": "Display CS", "hint": "off: tie CS to GND", "on": true,
//                 "part": "ina" }],        optional: the link is only listed, and only on, while that part (or every
//                                          part of a list: ["curp", "curt"]) is shown
//     "kinds": { "crsf": { "label": "CRSF", "color": "#4cc2ff", "width": 2 } },   extra wire kinds besides WIRE_KINDS
//     "autoPins": false,
//     "pcb": { "seed": 1 } }   the PCB tab's layout pick (lib/pcb-core.js)
//   x / y: top-left corner on the canvas (10 px grid). The page writes x, y, rot, flip, hidden, the links' "on" and the
//   MCU end of a wire it was dragged to; everything else is Claude's or the user's.

export const GRID = 10, PIN_PITCH = 20, HEADER_H = 50;
export const CATEGORIES = ['mcu', 'display', 'input', 'sensor', 'power', 'motor', 'rf', 'connector', 'module', 'other'];
export const FILE_KINDS = ['pinout', 'photo', 'drawing', 'texture', 'model', 'datasheet', 'other'];
export const WIRE_KINDS = {
  bat: { label: 'Battery +', color: '#ff4d4d', width: 3 },
  gnd: { label: 'Ground', color: '#7d8796', width: 2.5 },
  vin: { label: 'Supply rail (BEC / regulator in)', color: '#ff9f43', width: 2.5 },
  v5: { label: '5 V', color: '#ff6fd8', width: 2.5 },
  v3: { label: '3.3 V', color: '#91a7ff', width: 2 },
  pwm: { label: 'PWM / servo signal', color: '#ffd43b', width: 2 },
  spi: { label: 'SPI (3.3 V logic)', color: '#fd7e14', width: 2 },
  i2c: { label: 'I2C', color: '#38d9c9', width: 2 },
  uart: { label: 'UART / serial', color: '#4cc2ff', width: 2 },
  gpio: { label: 'Digital in / out', color: '#a9e34b', width: 2 },
  analog: { label: 'Analog', color: '#b197fc', width: 2 },
  i2s: { label: 'I2S audio', color: '#94d82d', width: 2 },
  video: { label: 'Video', color: '#e6edf3', width: 2 },
  rf: { label: 'RF coax', color: '#c0c7d1', width: 3 },
  motor: { label: 'Motor phases', color: '#adb5bd', width: 3 },
};

const ID = /^[a-z0-9][a-z0-9._-]*$/;
export const slugId = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);
const str = (v, max = 4000) => typeof v === 'string' ? v.slice(0, max) : '';
export function guessKind(name) {
  const n = name.toLowerCase();
  if (/\.(stl|3mf|obj|step|stp)$/.test(n)) return 'model';
  if (/\.pdf$/.test(n)) return 'datasheet';
  for (const k of ['pinout', 'texture', 'drawing', 'datasheet']) if (n.includes(k)) return k;
  if (/dimension|dims|mechanical/.test(n)) return 'drawing';
  return /\.(png|jpe?g|webp|gif|svg)$/.test(n) ? 'photo' : 'other';
}

// Faces of a box a texture can go on, in three.js BoxGeometry's material order.
export const TEXTURE_FACES = ['+x', '-x', '+y', '-y', '+z', '-z'];
// { face, file, mtime } of the picture drawn on a component's box, or null. `files`: the folder's files [{ name, kind, mtime }].
export function textureOf(raw, files) {
  const t = raw?.texture && typeof raw.texture === 'object' ? raw.texture : {}, pics = (files || []).filter(f => /\.(png|jpe?g|webp|gif|svg)$/i.test(f.name));
  const f = t.file ? pics.find(f => f.name === t.file) : pics.find(f => f.kind === 'texture');
  return f ? { face: TEXTURE_FACES.includes(t.face) ? t.face : '+z', file: f.name, mtime: f.mtime || 0 } : null;
}

// ---- library components ----
// Returns { component, errors }: the component with defaults filled in, and what is wrong with it in plain words.
export function normalizeComponent(raw, id) {
  const errors = [];
  const r = raw && typeof raw === 'object' ? raw : (errors.push('component.json must be an object'), {});
  const c = {
    id, name: str(r.name, 120).trim() || id, category: CATEGORIES.includes(r.category) ? r.category : 'other',
    description: str(r.description), mounting: str(r.mounting, 20000), notes: str(r.notes, 20000),
    specs: {}, pins: [], w: Number.isFinite(r.w) && r.w >= 80 ? Math.round(r.w / GRID) * GRID : 0,
    model: typeof r.model === 'string' && /^[^/\\]+\.stl$/i.test(r.model) ? r.model : '',
    shape: r.shape && typeof r.shape === 'object' ? r.shape : null, color: /^#[0-9a-f]{6}$/i.test(r.color) ? r.color : '',
    links: [], files: {}, pcb: r.pcb === false ? false : null,
  };
  if (r.category && !CATEGORIES.includes(r.category)) errors.push(`category "${r.category}" is not one of ${CATEGORIES.join(', ')}`);
  if (r.specs && typeof r.specs === 'object') for (const [k, v] of Object.entries(r.specs)) if (k && (typeof v === 'string' || typeof v === 'number')) c.specs[k.slice(0, 80)] = String(v).slice(0, 400);
  const seen = new Set();
  (Array.isArray(r.pins) ? r.pins : []).forEach((p, i) => {
    if (!p || typeof p.id !== 'string' || !ID.test(p.id)) return errors.push(`pin ${i + 1}: needs an "id" (lower case, digits, - . _)`);
    if (seen.has(p.id)) return errors.push(`pin "${p.id}" is listed twice`);
    seen.add(p.id);
    // shortcut: pins are drawn on the left or right edge only; top / bottom sides are drawn on the right until a part needs them
    c.pins.push({ id: p.id, label: str(p.label, 40) || p.id, side: p.side === 'left' ? 'left' : 'right',
      func: Array.isArray(p.func) ? p.func.filter(f => typeof f === 'string').map(f => f.toLowerCase()) : [],
      type: ['power', 'gnd', 'io'].includes(p.type) ? p.type : 'io', note: str(p.note, 300), warn: str(p.warn, 300), nc: str(p.nc, 300) });
  });
  if (r.pcb && typeof r.pcb === 'object') {
    const s = r.pcb.size, ok = v => Array.isArray(v) && v.length === 2 && v.every(Number.isInteger);
    if (!ok(s) || s[0] < 1 || s[1] < 1) errors.push('pcb.size must be [columns, rows] in holes');
    else {
      c.pcb = { size: s, holes: {}, pads: {}, note: str(r.pcb.note, 400), edge: ['top', 'right', 'bottom', 'left'].includes(r.pcb.edge) ? r.pcb.edge : '' };
      for (const [pin, at] of Object.entries(r.pcb.holes || {})) {
        if (!seen.has(pin)) errors.push(`pcb.holes: no pin "${pin}"`);
        else if (!ok(at) || at[0] < 0 || at[1] < 0 || at[0] >= s[0] || at[1] >= s[1]) errors.push(`pcb.holes.${pin} must be [column, row] inside the ${s[0]} x ${s[1]} footprint`);
        else c.pcb.holes[pin] = at;
      }
      for (const [pin, at] of Object.entries(r.pcb.pads || {})) {
        if (!seen.has(pin)) errors.push(`pcb.pads: no pin "${pin}"`);
        else if (!Array.isArray(at) || at.length !== 2 || !at.every(Number.isFinite)) errors.push(`pcb.pads.${pin} must be [column, row] (fractions allowed)`);
        else c.pcb.pads[pin] = at;
      }
    }
  }
  if (raw && !Array.isArray(r.pins)) errors.push('no "pins" list: the component cannot be wired');
  for (const l of Array.isArray(r.links) ? r.links : []) if (l && /^https?:\/\//i.test(l.url)) c.links.push({ store: str(l.store, 80), url: l.url.slice(0, 1000), price: Number.isFinite(l.price) ? l.price : null, pack: Number.isFinite(l.pack) ? l.pack : 1, note: str(l.note, 300) });
  if (r.files && typeof r.files === 'object') for (const [f, m] of Object.entries(r.files)) if (m && typeof m === 'object') c.files[f] = { kind: FILE_KINDS.includes(m.kind) ? m.kind : guessKind(f), caption: str(m.caption, 300) };
  return { component: c, errors };
}

// ---- wiring.json ----
const ref = s => { const m = typeof s === 'string' && /^([^.\s]+)\.(.+)$/.exec(s); return m ? [m[1], m[2]] : null; };
// Returns { parts, wires, links, kinds, autoPins, errors }. `lib`: component id -> normalized component.
export function normalizeWiring(raw, lib) {
  const errors = [], parts = [], wires = [], links = [], kinds = { ...WIRE_KINDS };
  if (!raw || typeof raw !== 'object') return { parts, wires, links, kinds, autoPins: false, pcb: { seed: 1 }, errors: raw === null ? [] : ['wiring.json must be an object'] };
  if (raw.kinds && typeof raw.kinds === 'object') for (const [k, v] of Object.entries(raw.kinds)) if (v && /^#[0-9a-f]{3,8}$/i.test(v.color)) kinds[k] = { label: str(v.label, 80) || k, color: v.color, width: Number.isFinite(v.width) ? v.width : 2 };
  const ids = new Set();
  (Array.isArray(raw.parts) ? raw.parts : []).forEach((p, i) => {
    const at = `part ${i + 1}${p?.id ? ` ("${p.id}")` : ''}`;
    if (!p || typeof p.id !== 'string' || !ID.test(p.id)) return errors.push(`${at}: needs an "id" (lower case, digits, - . _)`);
    if (ids.has(p.id)) return errors.push(`${at}: the id is used twice`);
    const comp = lib[p.component];
    if (!comp) return errors.push(`${at}: component "${p.component}" is not in the library`);
    ids.add(p.id);
    parts.push({ id: p.id, component: p.component, comp, name: str(p.name, 120).trim() || comp.name, note: str(p.note, 2000),
      x: Number.isFinite(p.x) ? p.x : 0, y: Number.isFinite(p.y) ? p.y : 0, rot: [0, 90, 180, 270].includes(p.rot) ? p.rot : 0, flip: !!p.flip, hidden: !!p.hidden,
      optional: !!p.optional, off: !!p.optional && !!p.off });
  });
  const byId = new Map(parts.map(p => [p.id, p]));
  for (const l of Array.isArray(raw.links) ? raw.links : []) if (l && typeof l.id === 'string') links.push({ id: l.id, label: str(l.label, 120) || l.id, hint: str(l.hint, 400), on: l.on !== false, parts: [].concat(l.part || []).filter(x => typeof x === 'string') });
  const linkIds = new Set(links.map(l => l.id)), wids = new Set();
  (Array.isArray(raw.wires) ? raw.wires : []).forEach((w, i) => {
    const at = `wire ${i + 1}${w?.id ? ` ("${w.id}")` : ''}`;
    if (!w || typeof w.id !== 'string' || !w.id) return errors.push(`${at}: needs an "id"`);
    if (wids.has(w.id)) return errors.push(`${at}: the id is used twice`);
    const a = ref(w.from), b = ref(w.to);
    for (const [r, s] of [[a, w.from], [b, w.to]]) {
      if (!r) return errors.push(`${at}: "${s}" must be "part.pin"`);
      const p = byId.get(r[0]);
      if (!p) return errors.push(`${at}: no part "${r[0]}" in the diagram`);
      const pin = p.comp.pins.find(q => q.id === r[1]);
      if (!pin) return errors.push(`${at}: ${p.comp.name} has no pin "${r[1]}" (it has ${p.comp.pins.map(q => q.id).join(', ')})`);
      if (pin.nc) return errors.push(`${at}: ${r[0]}.${r[1]} must never be connected (${pin.nc})`);
    }
    if (w.link && !linkIds.has(w.link)) errors.push(`${at}: link "${w.link}" is not in "links"`);
    if (w.unless && !linkIds.has(w.unless)) errors.push(`${at}: link "${w.unless}" is not in "links"`);
    const kind = kinds[w.kind] ? w.kind : 'gpio';
    if (w.kind && !kinds[w.kind]) errors.push(`${at}: kind "${w.kind}" is unknown (${Object.keys(kinds).join(', ')})`);
    const needs = typeof w.needs === 'string' ? w.needs.toLowerCase() : 'gpio';
    for (const r of [a, b]) { const pin = pinOf(byId.get(r[0]), r[1]); if (pin.func.length && !pin.func.includes(needs)) errors.push(`${at}: ${r[0]}.${r[1]} cannot do "${needs}" (it does ${pin.func.join(', ')})`); }
    wids.add(w.id);
    wires.push({ id: w.id, from: a, to: b, kind, label: str(w.label, 300) || `${w.from} → ${w.to}`, needs, link: w.link || '', unless: w.unless || '', resistor: str(w.resistor, 20) });
  });
  return { parts, wires, links, kinds, autoPins: !!raw.autoPins, pcb: { seed: Number.isInteger(raw.pcb?.seed) ? raw.pcb.seed : 1 }, errors };
}
export const pinOf = (part, id) => part?.comp.pins.find(q => q.id === id);
const key = r => r[0] + '.' + r[1];

// all = true: every part in the build counts (the PCB), else only the ones shown in the diagram (hidden only tidies it up).
export const shown = (d, id, all) => { const p = d.parts.find(p => p.id === id); return !!p && !p.off && (all || !p.hidden); };
// A link counts as on when it is ticked and the parts it belongs to (if any) are shown.
export const linkOn = (d, id, all) => { const l = d.links.find(l => l.id === id); return !!l && l.on && l.parts.every(p => shown(d, p, all)); };
// Wires drawn right now: both parts shown, the link (if any) on, the "unless" link (if any) off.
export function wireActive(w, d, all) {
  return shown(d, w.from[0], all) && shown(d, w.to[0], all) && (!w.link || linkOn(d, w.link, all)) && (!w.unless || !linkOn(d, w.unless, all));
}
// Pins that only exist for an optional link that is off disappear from their part (MCU pins, with a func list, stay).
export function hiddenPins(d) {
  const out = new Set(), part = id => d.parts.find(p => p.id === id);
  for (const w of d.wires) if (w.link && !linkOn(d, w.link)) for (const r of [w.from, w.to]) if (!pinOf(part(r[0]), r[1])?.func.length) out.add(key(r));
  for (const w of d.wires) if (!w.link && wireActive(w, d)) { out.delete(key(w.from)); out.delete(key(w.to)); }
  return out;
}
// A pin a wire end can move to: it has the capability, and it is not marked never-connect.
export const canUse = (pin, needs) => !!pin && !pin.nc && pin.func.length > 0 && pin.func.includes(needs || 'gpio');

// ---- geometry: a part is a box with its pins down the left and right edges (the earlier PartBox) ----
// A diagram part = a wiring part with its component's pins (minus hidden ones); see diagramParts().
export function partWidth(part) {
  const c = part.comp;
  if (c.w) return c.w;
  const len = side => Math.max(0, ...part.pins.filter(p => p.side === side).map(p => p.label.length));
  const w = Math.max(140, part.name.length * 7.5 + 24, (part.sub || '').length * 6 + 24, (len('left') + len('right')) * 6.6 + 50);
  return Math.ceil(w / (2 * GRID)) * 2 * GRID;
}
export function partHeight(part) {
  const l = part.pins.filter(p => p.side === 'left').length;
  return HEADER_H + Math.max(l, part.pins.length - l, 1) * PIN_PITCH;
}
export const pinSide = (pin, flip) => flip ? (pin.side === 'left' ? 'right' : 'left') : pin.side;
export function partSize(p, rot = 0) { const h = partHeight(p); return rot === 90 || rot === 270 ? { w: h, h: p.w } : { w: p.w, h }; }
export function rotTransform(p, rot) {
  const h = partHeight(p);
  if (rot === 90) return `translate(${h},0) rotate(90)`;
  if (rot === 180) return `translate(${p.w},${h}) rotate(180)`;
  if (rot === 270) return `translate(0,${p.w}) rotate(270)`;
  return '';
}
const SIDES_CW = ['top', 'right', 'bottom', 'left'];
export const rotateSide = (side, rot) => SIDES_CW[(SIDES_CW.indexOf(side) + rot / 90) % 4];
export function rotatePoint(p, x, y, rot) {
  const w = p.w, h = partHeight(p);
  if (rot === 90) return { x: h - y, y: x };
  if (rot === 180) return { x: w - x, y: h - y };
  if (rot === 270) return { x: y, y: w - x };
  return { x, y };
}
// Pin position on the part's edge (grid aligned), flipped and then turned. `pinId` must be one of p.pins.
export function pinPos(p, pinId, x0 = p.x, y0 = p.y, rot = p.rot) {
  const pin = p.pins.find(q => q.id === pinId);
  if (!pin) return null;
  const side = pinSide(pin, p.flip);
  const x = side === 'left' ? 0 : p.w, y = HEADER_H + p.pins.filter(q => q.side === pin.side).indexOf(pin) * PIN_PITCH;
  const r = rotatePoint(p, x, y, rot);
  return { x: x0 + r.x, y: y0 + r.y, side: rotateSide(side, rot) };
}
// The parts as drawn: pins of switched-off links removed, width worked out, subtitle = the component when renamed.
export function diagramParts(d) {
  const hidden = hiddenPins(d);
  return d.parts.map(p => {
    const q = { ...p, hidden: p.hidden || p.off, sub: p.name !== p.comp.name ? p.comp.name : (p.comp.description.split(/[.;\n]/)[0] || p.comp.category).slice(0, 48),
      pins: p.comp.pins.filter(pin => !hidden.has(p.id + '.' + pin.id)) };
    q.w = partWidth(q);
    return q;
  });
}
export function canvasSize(parts) {
  let w = 1320, h = 880;
  for (const p of parts) { const s = partSize(p, p.rot); w = Math.max(w, p.x + s.w + 200); h = Math.max(h, p.y + s.h + 160); }
  return { w: Math.ceil(w / 100) * 100, h: Math.ceil(h / 100) * 100 };
}
// A free spot for a new part: the first place on a 40 px raster that clears every part by 40 px.
export function freeSpot(parts, size) {
  const clear = (x, y) => parts.every(p => { const s = partSize(p, p.rot); return x + size.w + 40 <= p.x || p.x + s.w + 40 <= x || y + size.h + 40 <= p.y || p.y + s.h + 40 <= y; });
  for (let y = 40; y < 4000; y += 40) for (let x = 40; x < 1300; x += 40) if (clear(x, y)) return { x, y };
  return { x: 40, y: 40 };
}

// Wires that share a pin are one net, and every ground wire is one net.
export function netIds(wires) {
  const parent = new Map();
  const find = k => { let p = parent.get(k) ?? k; if (p !== k) { p = find(p); parent.set(k, p); } return p; };
  const union = (a, b) => parent.set(find(a), find(b));
  for (const w of wires) { union('w:' + w.id, key(w.from)); union(key(w.from), key(w.to)); if (w.kind === 'gnd') union(key(w.from), 'GND'); }
  const ids = new Map(), roots = new Map();
  for (const w of wires) { const r = find('w:' + w.id); if (!roots.has(r)) roots.set(r, roots.size); ids.set(w.id, roots.get(r)); }
  return ids;
}

// ---- orthogonal wire router (A*) ----
// A* on a grid with a turn penalty. Parts are obstacles, wires leave a pin straight out of the part's edge, wires of
// different nets pay to run on top of each other (so they spread into lanes) but share freely within a net. When some
// still end up on top of each other (or touching end-on), every wire is routed again with the lanes that were shared
// made dearer each pass (PathFinder-style negotiated congestion), so neighbouring wires cascade over into lanes of their
// own; the pass with the fewest shared lanes wins.
const DX = [1, 0, -1, 0], DY = [0, 1, 0, -1], TURN = 6, OVERLAP = 12, CROSS = 1, HUG = 1, HISTORY = 10, PASSES = 12;
class Heap {
  constructor() { this.k = []; this.v = []; }
  get size() { return this.k.length; }
  push(k, v) {
    const ks = this.k, vs = this.v; let i = ks.length; ks.push(k); vs.push(v);
    while (i > 0) { const p = (i - 1) >> 1; if (ks[p] <= k) break; ks[i] = ks[p]; vs[i] = vs[p]; i = p; }
    ks[i] = k; vs[i] = v;
  }
  pop() {
    const ks = this.k, vs = this.v, top = vs[0], k = ks.pop(), v = vs.pop(), n = ks.length;
    if (n) {
      let i = 0;
      for (;;) { const l = 2 * i + 1; if (l >= n) break; const r = l + 1, c = r < n && ks[r] < ks[l] ? r : l; if (ks[c] >= k) break; ks[i] = ks[c]; vs[i] = vs[c]; i = c; }
      ks[i] = k; vs[i] = v;
    }
    return top;
  }
}
// reqs: [{ id, net, a: {x, y, side}, b: {x, y, side} }] (shortest first works best); rects: part footprints.
export function routeAll(reqs, rects, width, height, grid = GRID) {
  const cols = Math.floor(width / grid) + 1, rows = Math.floor(height / grid) + 1, n = cols * rows;
  const blocked = new Uint8Array(n), near = new Uint8Array(n);
  for (const r of rects) {
    const x0 = Math.round(r.x / grid), y0 = Math.round(r.y / grid), x1 = Math.round((r.x + r.w) / grid), y1 = Math.round((r.y + r.h) / grid);
    for (let y = Math.max(0, y0 - 1); y <= Math.min(rows - 1, y1 + 1); y++) for (let x = Math.max(0, x0 - 1); x <= Math.min(cols - 1, x1 + 1); x++) {
      if (x >= x0 && x <= x1 && y >= y0 && y <= y1) blocked[y * cols + x] = 1; else near[y * cols + x] = 1;
    }
  }
  const occH = new Int32Array(n), occV = new Int32Array(n), histH = new Float32Array(n), histV = new Float32Array(n);
  const mark = (arr, c, net) => { const v = arr[c]; if (v === 0) arr[c] = net; else if (v !== net) arr[c] = -1; };
  const g = new Float64Array(n * 4), from = new Int32Array(n * 4);
  // A pass scores its shared lanes first, then length + bends. The wires caught sharing go first in the next pass, so
  // they keep the straight lanes and their neighbours step around them (the cascade), instead of zig-zagging.
  let best = null, bestScore = Infinity, order = reqs;
  for (let pass = 0; pass < PASSES; pass++) {
    occH.fill(0); occV.fill(0);
    const { out, cellsOf } = routePass(order);
    let shared = 0;
    for (let c = 0; c < n; c++) {
      if (occH[c] === -1) { shared++; histH[c] += 1; }
      if (occV[c] === -1) { shared++; histV[c] += 1; }
    }
    let score = shared * 1000;
    for (const [id, pts] of out) score += (cellsOf.get(id)?.length || 0) + TURN * Math.max(0, pts.length - 2);
    if (score < bestScore) { best = out; bestScore = score; }
    if (!shared) break;
    const clash = new Set();
    for (const [id, cells] of cellsOf) for (let i = 1; i < cells.length; i++) {
      const horiz = Math.abs(cells[i] - cells[i - 1]) === 1, occ = horiz ? occH : occV;
      if (occ[cells[i]] === -1 || occ[cells[i - 1]] === -1) { clash.add(id); break; }
    }
    order = [...order.filter(r => clash.has(r.id)), ...order.filter(r => !clash.has(r.id))];
  }
  return best;

  function routePass(order) {
  const out = new Map(), cellsOf = new Map();
  for (const req of order) {
    const net = req.net + 1;
    const sx = Math.round(req.a.x / grid), sy = Math.round(req.a.y / grid), tx = Math.round(req.b.x / grid), ty = Math.round(req.b.y / grid);
    if (sx < 0 || sy < 0 || tx < 0 || ty < 0 || sx >= cols || tx >= cols || sy >= rows || ty >= rows) continue;
    const start = sy * cols + sx, goal = ty * cols + tx, startDir = { right: 0, bottom: 1, left: 2, top: 3 }[req.a.side];
    g.fill(Infinity);
    const heap = new Heap(), s0 = start * 4 + startDir;
    g[s0] = 0; from[s0] = -1; heap.push(Math.abs(sx - tx) + Math.abs(sy - ty), s0);
    let found = -1;
    while (heap.size) {
      const s = heap.pop(), cell = s >> 2, d = s & 3;
      if (cell === goal) { found = s; break; }
      const cx = cell % cols, cy = (cell - cx) / cols, gs = g[s];
      for (let nd = 0; nd < 4; nd++) {
        if (nd === ((d + 2) & 3)) continue;
        if (cell === start && nd !== startDir) continue;   // leave the start pin straight out
        const nx = cx + DX[nd], ny = cy + DY[nd];
        if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
        const nc = ny * cols + nx;
        if (blocked[nc] && nc !== goal) continue;
        let cost = 1;
        if (nd !== d) cost += TURN;
        const horiz = nd === 0 || nd === 2, same = horiz ? occH[nc] : occV[nc], other = horiz ? occV[nc] : occH[nc];
        if (same !== 0 && same !== net) cost += OVERLAP;
        cost += HISTORY * (horiz ? histH[nc] : histV[nc]);
        if (other !== 0 && other !== net) cost += CROSS;
        if (near[nc]) cost += HUG;
        const ns = nc * 4 + nd, ng = gs + cost;
        if (ng < g[ns]) { g[ns] = ng; from[ns] = s; heap.push(ng + Math.abs(nx - tx) + Math.abs(ny - ty), ns); }
      }
    }
    const cells = [];
    if (found >= 0) { for (let s = found; s >= 0; s = from[s]) cells.push(s >> 2); cells.reverse(); }
    if (cells.length < 2) {   // no route (parts on top of each other): a plain elbow
      const mx = (req.a.x + req.b.x) / 2;
      out.set(req.id, [req.a, { x: mx, y: req.a.y }, { x: mx, y: req.b.y }, req.b]);
      continue;
    }
    for (let i = 1; i < cells.length; i++) { const horiz = Math.abs(cells[i] - cells[i - 1]) === 1; mark(horiz ? occH : occV, cells[i], net); mark(horiz ? occH : occV, cells[i - 1], net); }
    const pts = [];
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      if (i > 0 && i < cells.length - 1 && c - cells[i - 1] === cells[i + 1] - c) continue;   // corners only
      pts.push({ x: (c % cols) * grid, y: Math.floor(c / cols) * grid });
    }
    out.set(req.id, pts); cellsOf.set(req.id, cells);
  }
  return { out, cellsOf };
  }
}
export function roundedPath(pts, radius = 6) {
  if (pts.length < 2) return '';
  let d = `M${pts[0].x},${pts[0].y}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i - 1], c = pts[i], nx = pts[i + 1];
    const r = Math.min(radius, Math.hypot(c.x - p.x, c.y - p.y) / 2, Math.hypot(nx.x - c.x, nx.y - c.y) / 2);
    d += ` L${c.x - Math.sign(c.x - p.x) * r},${c.y - Math.sign(c.y - p.y) * r} Q${c.x},${c.y} ${c.x + Math.sign(nx.x - c.x) * r},${c.y + Math.sign(nx.y - c.y) * r}`;
  }
  const last = pts[pts.length - 1];
  return d + ` L${last.x},${last.y}`;
}
export function longestSegment(pts) {
  let best = { x: pts[0].x, y: pts[0].y, horiz: true, len: -1 };
  for (let i = 1; i < pts.length; i++) { const a = pts[i - 1], b = pts[i], len = Math.abs(b.x - a.x) + Math.abs(b.y - a.y); if (len > best.len) best = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, horiz: a.y === b.y, len }; }
  return best;
}
// Every active wire routed: Map wire id -> points.
export function routeDiagram(d, parts, size) {
  const byId = new Map(parts.map(p => [p.id, p]));
  const active = d.wires.filter(w => wireActive(w, d) && byId.get(w.from[0])?.pins.some(q => q.id === w.from[1]) && byId.get(w.to[0])?.pins.some(q => q.id === w.to[1]));
  const nets = netIds(active);
  const reqs = active.map(w => { const a = pinPos(byId.get(w.from[0]), w.from[1]), b = pinPos(byId.get(w.to[0]), w.to[1]); return { id: w.id, net: nets.get(w.id), a, b, dist: Math.abs(a.x - b.x) + Math.abs(a.y - b.y) }; });
  reqs.sort((x, y) => x.dist - y.dist);
  const rects = parts.filter(p => !p.hidden).map(p => ({ x: p.x, y: p.y, ...partSize(p, p.rot) }));
  return { active, routes: routeAll(reqs, rects, size.w, size.h) };
}

// ---- moving wire ends between pins of an MCU ----
// The wires that end on part.pin (one signal can fan out to several places): they move together.
const endsAt = (wires, part, pin) => wires.flatMap(w => [['from', w], ['to', w]].filter(([e, x]) => x[e][0] === part && x[e][1] === pin).map(([e]) => ({ w, e })));
// Moves the signal on part.pin `from` to pin `to` of the same part. A signal already on `to` swaps onto `from` when that
// pin can do its job. Returns the new wires (only the "from"/"to" refs change), or null when the move is not possible.
export function moveSignal(d, partId, fromPin, toPin) {
  const part = d.parts.find(p => p.id === partId), a = pinOf(part, fromPin), b = pinOf(part, toPin);
  if (!a || !b || fromPin === toPin) return null;
  const mine = endsAt(d.wires, partId, fromPin), theirs = endsAt(d.wires, partId, toPin);
  if (!mine.length || !mine.every(({ w }) => canUse(b, w.needs))) return null;
  if (theirs.length && !theirs.every(({ w }) => canUse(a, w.needs))) return null;   // occupied by something that cannot swap
  const swap = new Map(); for (const { w, e } of mine) swap.set(w.id + e, toPin); for (const { w, e } of theirs) swap.set(w.id + e, fromPin);
  return d.wires.map(w => ({ ...w, from: swap.has(w.id + 'from') ? [partId, swap.get(w.id + 'from')] : w.from, to: swap.has(w.id + 'to') ? [partId, swap.get(w.id + 'to')] : w.to }));
}
// Pins a signal could be dragged to: pin id -> true (empty) or 'swap'.
export function dropTargets(d, partId, fromPin) {
  const part = d.parts.find(p => p.id === partId), out = new Map();
  for (const pin of part?.comp.pins || []) if (pin.id !== fromPin && moveSignal(d, partId, fromPin, pin.id)) out.set(pin.id, endsAt(d.wires, partId, pin.id).length ? 'swap' : true);
  return out;
}

// ---- auto pins: re-pick the MCU pins of a part's signals when it is dropped (the earlier "Auto pins") ----
const STUB = 20, CROSSING = 300, WARN_COST = 600;   // a pin with a warning (strapping, boot log) only when nothing else is near
const stub = p => ({ x: p.side === 'left' ? p.x - STUB : p.side === 'right' ? p.x + STUB : p.x, y: p.side === 'bottom' ? p.y + STUB : p.side === 'top' ? p.y - STUB : p.y });
// Rough wire length from a pin to a point, going round the part when the point is behind the pin.
function padCost(p, t, box) {
  const s = stub(p), dx = Math.abs(s.x - t.x), dy = Math.abs(s.y - t.y);
  const behind = p.side === 'left' ? t.x > s.x : p.side === 'right' ? t.x < s.x : p.side === 'top' ? t.y > s.y : t.y < s.y;
  if (!behind) return dx + dy;
  if (p.side === 'bottom' || p.side === 'top') { const xl = Math.min(t.x, box.x - STUB), xr = Math.max(t.x, box.x + box.w + STUB); return dy + Math.min(s.x - xl + (t.x - xl), xr - s.x + (xr - t.x)); }
  const yt = Math.min(t.y, box.y - STUB), yb = Math.max(t.y, box.y + box.h + STUB);
  return dx + Math.min(s.y - yt + (t.y - yt), yb - s.y + (yb - t.y));
}
function crosses(a, b, c, e) {
  const o = (p, q, r) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
  return o(a, b, c) * o(a, b, e) < 0 && o(c, e, a) * o(c, e, b) < 0;
}
// d: normalized wiring with the positions to use; parts: diagramParts(d); dropped: part ids that moved.
// Returns new wires, or null when nothing changes.
export function autoPins(d, parts, dropped) {
  const byId = new Map(parts.map(p => [p.id, p]));
  let wires = d.wires;
  // jobs: (mcu part, other part) pairs with signals between them
  const jobs = new Map();
  for (const w of wires) {
    if (!wireActive(w, d)) continue;
    for (const [m, o] of [[w.from, w.to], [w.to, w.from]]) {
      const pin = pinOf(byId.get(m[0]), m[1]);
      if (!pin?.func.length || m[0] === o[0] || !(dropped.includes(o[0]) || dropped.includes(m[0]))) continue;
      const k = m[0] + '|' + o[0];
      if (!jobs.has(k)) jobs.set(k, { mcu: m[0], other: o[0], pins: new Set() });
      jobs.get(k).pins.add(m[1]);
    }
  }
  const list = [...jobs.values()].sort((a, b) => b.pins.size - a.pins.size);   // the busiest part picks first
  for (const job of list) {
    const mcu = byId.get(job.mcu), box = { x: mcu.x, y: mcu.y, ...partSize(mcu, mcu.rot) };
    const cur = { ...d, wires };
    // the signals to place: mcu pins wired to `other`; everything else on the mcu keeps its pin
    const sigs = [...job.pins].map(pin => ({ pin, ends: endsAt(wires, job.mcu, pin).filter(({ w }) => wireActive(w, d)) }));
    const placing = new Set(sigs.map(s => s.pin));
    const blocked = new Set(wires.flatMap(w => [w.from, w.to]).filter(r => r[0] === job.mcu && !placing.has(r[1])).map(r => r[1]));
    const target = ({ w, e }) => { const o = e === 'from' ? w.to : w.from; return pinPos(byId.get(o[0]), o[1]); };
    const cands = sigs.map(s => {
      const opts = mcu.comp.pins.filter(p => !blocked.has(p.id) && mcu.pins.includes(p) && s.ends.every(({ w }) => canUse(p, w.needs)))
        .map(p => { const at = pinPos(mcu, p.id); return { pin: p.id, at, c: s.ends.reduce((sum, end) => sum + padCost(at, target(end), box), 0) + (p.warn ? WARN_COST : 0) }; })
        .sort((a, b) => a.c - b.c).slice(0, 8);
      return { s, opts };
    }).sort((a, b) => a.opts.length - b.opts.length);   // most constrained first
    if (cands.some(c => !c.opts.length)) continue;
    let best = null; const taken = new Set(), choice = [];
    const dfs = (i, sum) => {
      if (best && sum >= best.cost) return;
      if (i === cands.length) {
        const segs = choice.flatMap(({ s, o }) => s.ends.map(end => [stub(o.at), target(end)]));
        let n = 0; for (let a = 0; a < segs.length; a++) for (let b = a + 1; b < segs.length; b++) if (crosses(...segs[a], ...segs[b])) n++;
        const total = sum + n * CROSSING;
        if (!best || total < best.cost) best = { cost: total, pick: choice.map(({ s, o }) => [s.pin, o.pin]) };
        return;
      }
      for (const o of cands[i].opts) { if (taken.has(o.pin)) continue; taken.add(o.pin); choice.push({ s: cands[i].s, o }); dfs(i + 1, sum + o.c); choice.pop(); taken.delete(o.pin); }
    };
    dfs(0, 0);
    if (!best) continue;
    const to = new Map(best.pick);
    wires = cur.wires.map(w => ({ ...w,
      from: w.from[0] === job.mcu && to.has(w.from[1]) && placing.has(w.from[1]) ? [job.mcu, to.get(w.from[1])] : w.from,
      to: w.to[0] === job.mcu && to.has(w.to[1]) && placing.has(w.to[1]) ? [job.mcu, to.get(w.to[1])] : w.to }));
  }
  return wires === d.wires || JSON.stringify(wires) === JSON.stringify(d.wires) ? null : wires;
}

// Back to the file format (what the page PUTs): the file as it was with what the page can change written into it
// (positions, turns, flips, hidden, the links' "on", wire ends, autoPins). Entries that did not validate stay untouched.
export function toRaw(d, raw = {}) {
  const P = new Map(d.parts.map(p => [p.id, p])), Wm = new Map(d.wires.map(w => [w.id, w])), L = new Map(d.links.map(l => [l.id, l]));
  const parts = (raw.parts || []).map(p => { const n = P.get(p?.id); return n ? { ...p, x: n.x, y: n.y, rot: n.rot, flip: n.flip, hidden: n.hidden, ...(n.optional ? { off: n.off } : {}) } : p; });
  for (const n of d.parts) if (!parts.some(p => p?.id === n.id)) parts.push({ id: n.id, component: n.component, name: n.name, x: n.x, y: n.y, rot: n.rot, flip: n.flip, hidden: n.hidden });
  return { ...raw, parts,
    wires: (raw.wires || []).map(w => { const n = Wm.get(w?.id); return n ? { ...w, from: key(n.from), to: key(n.to) } : w; }),
    links: (raw.links || []).map(l => L.has(l?.id) ? { ...l, on: L.get(l.id).on } : l),
    autoPins: d.autoPins, ...(raw.pcb || d.pcb.seed !== 1 ? { pcb: { ...raw.pcb, seed: d.pcb.seed } } : {}) };
}
