// Colors on a print plate (roadmap "Color revamp"): which filament every object on a plate prints in, which spool on hand
// and AMS slot each color maps to, about how many filament changes the plate takes, and what to warn about. Used by the
// Plates view's object list and color picker (viewer/plate-colors-ui.js) and `node lib/plates.js colors <slug>`.
// Saved data keeps its old key names (a filament's `colour`, the paint kind 'colour'). No node imports: the page loads it.
import { resolveSettings, checkSettings } from './print-core.js';
import { inlayHosts } from './plates-geom.js';

const rgb = h => [1, 3, 5].map(i => parseInt(String(h || '#888888').slice(i, i + 2), 16) || 0);
export const colorDistance = (a, b) => { const x = rgb(a), y = rgb(b); return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); };
export const NEAR = 60;   // a spool this close (RGB distance) counts as the same color
const base = t => String(t || '').toUpperCase().split(/[\s-]/)[0];
const special = t => /-(CF|GF|S)\b/i.exec(String(t || ''))?.[1]?.toUpperCase() || '';
export const sameMaterial = (a, b) => !!base(a) && base(a) === base(b) && special(a) === special(b);
export const slotName = t => t.slot === 'ext' ? (t.side ? `ext ${t.side}` : 'ext') : t.slot;

// The tray that holds this filament: the printer's own report first (same material, nearest color), else the slot noted
// in the inventory when the printer says nothing. → { slot, remain, side } | null
export function loadedIn(f, { trays, stock } = {}) {
  if (!f) return null;
  if (trays) {
    const t = trays.filter(t => sameMaterial(t.type, f.type)).map(t => ({ t, d: colorDistance(t.color, f.colour) })).filter(x => x.d <= NEAR).sort((a, b) => a.d - b.d)[0]?.t;
    return t ? { slot: slotName(t), remain: t.remain ?? null, side: t.side || '' } : null;
  }
  const s = stock?.[f.id]?.slot;
  return s ? { slot: s, remain: null, side: '' } : null;
}

// Every object of a plate with the filament it prints in: [{ item, index, id, filament, from }] (from: the level that chose
// it, null = nothing chosen, the default filament).
export function plateObjects(layout, pi, { filaments = {}, defaultId } = {}) {
  return (layout?.plates?.[pi]?.items || []).map((item, index) => {
    const r = resolveSettings(layout, pi, item), id = r.filament || defaultId;
    return { item, index, id, filament: filaments[id] || null, from: r.from.filament || null };
  });
}

// The project's models that are on no plate: [{ model, item, id, filament, from }]. item = { model, settings?, with? } from
// layout.unplaced; the filament is the one it would print in on plate pi.
export function unplacedParts(layout, pi, models, { filaments = {}, defaultId } = {}) {
  const on = new Set((layout?.plates || []).flatMap(p => p.items.map(it => it.model)));
  return models.filter(m => !on.has(m)).map(model => {
    const item = { model, ...(layout?.unplaced?.[model] || {}) }, r = resolveSettings(layout, pi, item), id = r.filament || defaultId;
    return { model, item, id, filament: filaments[id] || null, from: r.from.filament || null };
  });
}

// The plate's colors: { colors: [{ id, filament, count, painted, support, loaded, onHand }], changes, warnings: [{ id, text }] }
// changes = estimated: a layer with k filaments has k - 1 changes (the slicer starts each layer with the last one used).
// sizes = { model: [x, y, z] }. Painted faces and support interfaces count as colors but not in the estimate (`more`: true then).
export function plateColors(layout, pi, { filaments = {}, defaultId, stock, trays, sizes = {} } = {}) {
  const objs = plateObjects(layout, pi, { filaments, defaultId }), by = new Map(), tops = new Map(); let lh = 0.2, more = false;
  const add = id => { if (!by.has(id)) by.set(id, { id, filament: filaments[id] || null, count: 0, painted: false, support: false }); return by.get(id); };
  for (const o of objs) {
    add(o.id).count++;
    const r = resolveSettings(layout, pi, o.item); if (+r.process.layer_height) lh = +r.process.layer_height;
    tops.set(o.id, Math.max(tops.get(o.id) || 0, sizes[o.item.model]?.[2] || 0));
    for (const x of layout.paint?.[o.item.model] || []) if (x.kind === 'colour' && x.filament !== o.id) { add(x.filament).painted = true; more = true; }
    if (r.supportInterface && r.process.enable_support !== '0' && r.supportInterface !== o.id) { add(r.supportInterface).support = true; more = true; }
  }
  const colors = [...by.values()].map(c => ({ ...c, loaded: loadedIn(c.filament, { trays, stock }), onHand: (stock?.[c.id]?.spools || 0) > 0 }));
  const hs = [...tops.values()].sort((a, b) => b - a); let changes = 0;
  for (let k = 2; k <= hs.length; k++) changes += Math.round((hs[k - 1] - (hs[k] || 0)) / lh) * (k - 1);
  const warnings = [], used = new Map();
  for (const c of colors) {
    const name = c.filament?.name || c.id;
    if (!c.filament) { warnings.push({ id: c.id, kind: 'unknown', text: `${name} is not in the filament library` }); continue; }
    // only once something is known: an empty inventory or a printer that does not answer is no reason to warn
    if (stock && Object.values(stock).some(s => s.spools > 0) && !c.onHand && !c.loaded) warnings.push({ id: c.id, kind: 'stock', text: `${name}: no spool on hand` });
    else if (trays?.length && !c.loaded) warnings.push({ id: c.id, kind: 'load', text: `${name} is not loaded in the printer` });
    if (c.loaded) { const other = used.get(c.loaded.slot); if (other) warnings.push({ id: c.id, kind: 'shared', text: `${name} and ${other} would both print from ${c.loaded.slot}` }); else used.set(c.loaded.slot, name); }
  }
  for (const x of checkSettings(layout, filaments)) if (x.plate === pi) warnings.push({ kind: x.kind, text: x.text.replace(/^plate \d+: /, '') });
  return { objects: objs, colors, changes, more, warnings };
}

// What sits in the printer now, for the Plates box: [{ name, side, humidity, slots: [{ slot, tray, filament }] }], one group per
// AMS (empty slots have tray null) plus the external spools. filament = the library filament a spool stands for: same
// material, near in color, the tray's own product name and spools on hand first; null = nothing like it in the library.
export function loadedNow({ trays, ams, stock, filaments = {} } = {}) {
  if (!trays) return [];
  const match = t => Object.values(filaments).filter(f => sameMaterial(t.type, f.type)).map(f => ({ f, d: colorDistance(t.color, f.colour) })).filter(x => x.d <= NEAR)
    .map(x => ({ f: x.f, r: x.d - (t.name && x.f.name.toLowerCase().includes(t.name.toLowerCase()) ? 40 : 0) - (stock?.[x.f.id]?.spools > 0 ? 20 : 0) }))
    .sort((a, b) => a.r - b.r)[0]?.f || null;
  const cell = (slot, t) => ({ slot, tray: t || null, filament: t ? match(t) : null });
  const out = (ams || []).filter(a => +a.id < 26).map(a => {
    const l = String.fromCharCode(65 + +a.id);
    return { name: a.name || `AMS ${l}`, side: a.side || '', humidity: a.humidity ?? null, slots: [1, 2, 3, 4].map(n => cell(l + n, trays.find(t => t.slot === l + n))) };
  });
  const shown = new Set(out.flatMap(g => g.slots.map(s => s.slot))), rest = trays.filter(t => !shown.has(t.slot)), ext = rest.filter(t => t.slot === 'ext'), odd = rest.filter(t => t.slot !== 'ext');
  if (odd.length) out.push({ name: 'Other slots', side: '', humidity: null, slots: odd.map(t => cell(t.slot, t)) });
  if (ext.length) out.push({ name: 'External spools', side: '', humidity: null, slots: ext.map(t => cell(slotName(t), t)) });
  return out;
}

// Swaps to filaments that are already loaded, to cut filament changes or save putting in a spool: [{ from, to, slot, items,
// saved, load, chosen, same }], best first. from / to = filament ids, items = the objects to change, saved = estimated changes
// less, load = `from` is not in the printer, same = both print
// from one spool (two profiles of it). Same material only, and only a color about like it (SWAP_NEAR), unless nobody
// chose a color for those objects and the default filament is not loaded: then any loaded color will do. Left alone: a
// color that is also painted on or used for supports, and a swap that would hide an inlay or painted faces.
export const SWAP_NEAR = 110;
export function colorSwaps(layout, pi, opts = {}) {
  const { filaments = {}, trays, stock } = opts, plate = layout?.plates?.[pi]; if (!plate) return [];
  const loaded = new Map();
  if (trays) { for (const g of loadedNow(opts)) for (const s of g.slots) if (s.filament && !loaded.has(s.filament.id)) loaded.set(s.filament.id, s.slot); }
  else for (const [id, s] of Object.entries(stock || {})) if (s.slot && filaments[id]) loaded.set(id, s.slot);
  if (!loaded.size) return [];
  const now = plateColors(layout, pi, opts), idOf = new Map(now.objects.map(o => [o.item, o.id])), hosts = inlayHosts(plate), out = [];
  // would these objects, printed in `to`, blend into the part or inlay they touch, or into their own painted faces?
  const hides = (items, to) => {
    const near = id => id === to || (filaments[id] && colorDistance(filaments[id].colour, filaments[to].colour) <= NEAR);
    return [...hosts].some(([a, b]) => items.has(a) !== items.has(b) && near(idOf.get(items.has(a) ? b : a))) ||
      [...items].some(it => (layout.paint?.[it.model] || []).some(x => x.kind === 'colour' && near(x.filament)));
  };
  for (const c of now.colors) {
    if (!c.filament || !c.count || c.painted || c.support) continue;
    const objs = now.objects.filter(o => o.id === c.id), items = new Set(objs.map(o => o.item)), load = !c.loaded, chosen = objs.some(o => o.from);
    let best = null;
    for (const [to, slot] of loaded) {
      if (to === c.id || !sameMaterial(filaments[to].type, c.filament.type)) continue;
      const d = colorDistance(filaments[to].colour, c.filament.colour), other = now.colors.find(x => x.id === to);
      if (d > SWAP_NEAR && !(load && !chosen)) continue;
      if (!load && !(other?.count > c.count || (other?.count === c.count && to < c.id))) continue;   // two loaded colors: the smaller group changes
      if (hides(items, to)) continue;
      const after = { ...layout, plates: layout.plates.map((p, i) => i !== pi ? p : { ...p, items: p.items.map(it => items.has(it) ? { ...it, settings: { ...it.settings, filament: to } } : it) }) };
      const saved = now.changes - plateColors(after, pi, opts).changes;
      if (saved <= 0 && !load) continue;
      if (!best || (saved > 0) - (best.saved > 0) > 0 || ((saved > 0) === (best.saved > 0) && d < best.d)) best = { from: c.id, to, slot, items: [...items], saved: Math.max(0, saved), load, chosen, same: c.loaded?.slot === slot, d };
    }
    if (best) out.push(best);
  }
  return out.sort((a, b) => b.load - a.load || b.saved - a.saved).map(({ d, ...x }) => x);
}

// The picker's swatches: [{ type, list: [{ id, filament, loaded, onHand }] }], grouped by material; a material with
// something loaded or on hand comes first, and inside it loaded spools, then on hand, then picked ones, then the rest.
export function pickerGroups(filaments, { stock, trays } = {}) {
  const groups = new Map();
  for (const f of filaments) {
    const e = { id: f.id, filament: f, loaded: loadedIn(f, { trays, stock }), onHand: (stock?.[f.id]?.spools || 0) > 0 };
    e.rank = (e.onHand ? 4 : 0) + (e.loaded ? 2 : 0) + (f.mine ? 1 : 0);
    const k = f.type || 'Other'; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(e);
  }
  const top = l => l[0].rank;
  return [...groups].map(([type, list]) => ({ type, list: list.sort((a, b) => b.rank - a.rank || a.filament.name.localeCompare(b.filament.name)) }))
    .sort((a, b) => top(b.list) - top(a.list));
}
