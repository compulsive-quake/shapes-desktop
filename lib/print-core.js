// Print settings shared by the viewer (browser) and lib/print-settings.js (node): part presets, the process settings
// Shapes may set per plate or part, and how plates.json's settings resolve (roadmap Phase 1, "tuned settings in every export").
//
// plates.json carries settings at three levels; the closer one wins key by key:
//   { "settings": S, "plates": [{ "name", "settings": S, "items": [{ model, x, y, rot, "settings": S }] }] }
//   S = { "preset": "strong", "filament": "petg-slow", "process": { "wall_loops": "4" } }   (every field optional)
// preset = an id from PRESETS (process settings for a kind of part); filament = an id from lib/bambu/filaments.json
// (the project's first filament is the default); process = single settings from PROCESS_KEYS, on top of the preset.
// Bambu Studio has no per-plate layer height or walls: plate settings are written onto every part of that plate.
// No imports: loaded by the page from /lib/.

export const PRESETS = {
  standard: { name: 'Standard', note: "Bambu's 0.20 mm Standard as it is", process: {} },
  fine: { name: 'Fine detail', note: 'QR codes, lettering, keycaps, small parts: 0.12 mm layers, 3 walls, ironed top', process: { layer_height: '0.12', wall_loops: '3', top_shell_layers: '7', bottom_shell_layers: '5', seam_position: 'back', ironing_type: 'top' } },
  strong: { name: 'Strong', note: 'Mounts, arms, clips, anything that takes load: 4 walls, thicker skins, 40 % gyroid', process: { wall_loops: '4', top_shell_layers: '6', bottom_shell_layers: '5', sparse_infill_density: '40%', sparse_infill_pattern: 'gyroid' } },
  draft: { name: 'Draft', note: 'Test fits and mock-ups: 0.28 mm layers, 2 walls, 10 % infill', process: { layer_height: '0.28', wall_loops: '2', sparse_infill_density: '10%' } },
};

// The process settings that can differ per part (Bambu Studio's per-object settings), with what the inspector shows.
export const PROCESS_KEYS = {
  layer_height: { label: 'Layer height', unit: 'mm', options: ['0.08', '0.12', '0.16', '0.20', '0.24', '0.28'] },
  wall_loops: { label: 'Walls', options: ['1', '2', '3', '4', '5', '6'] },
  top_shell_layers: { label: 'Top layers', options: ['3', '4', '5', '6', '7', '8', '10'] },
  bottom_shell_layers: { label: 'Bottom layers', options: ['2', '3', '4', '5', '6', '8'] },
  sparse_infill_density: { label: 'Infill', options: ['0%', '5%', '10%', '15%', '20%', '30%', '40%', '60%', '100%'] },
  sparse_infill_pattern: { label: 'Infill pattern', options: ['grid', 'gyroid', 'cubic', 'honeycomb', 'adaptivecubic', 'zig-zag', 'crosshatch'] },
  enable_support: { label: 'Supports', options: ['0', '1'], names: { 0: 'off', 1: 'on' } },
  support_type: { label: 'Support type', options: ['tree(auto)', 'normal(auto)', 'tree(manual)', 'normal(manual)'] },
  brim_type: { label: 'Brim', options: ['auto_brim', 'no_brim', 'outer_only', 'inner_only', 'outer_and_inner'] },
  brim_width: { label: 'Brim width', unit: 'mm', options: ['3', '5', '8', '10'] },
  seam_position: { label: 'Seam', options: ['aligned', 'back', 'nearest', 'random'] },
  ironing_type: { label: 'Ironing', options: ['no ironing', 'top', 'topmost', 'solid'] },
  wall_generator: { label: 'Wall generator', options: ['classic', 'arachne'] },
  fuzzy_skin: { label: 'Fuzzy skin', options: ['none', 'external', 'all', 'allwalls'], names: { none: 'off', external: 'outside', all: 'outside and holes', allwalls: 'every wall' } },
};
// what may differ between heights of one part (plates.json `ranges`)
export const RANGE_KEYS = ['layer_height', 'wall_loops', 'sparse_infill_density', 'sparse_infill_pattern', 'top_shell_layers', 'bottom_shell_layers', 'fuzzy_skin'];

// Build plates (Phase 1c): the project's plate, written into the 3MF as Bambu's curr_bed_type. finish = what the
// faces that print on the plate look like.
export const PLATES = {
  textured: { name: 'Textured PEI', bambu: 'Textured PEI Plate', finish: 'textured' },
  smooth: { name: 'Smooth PEI / High Temp', bambu: 'High Temp Plate', finish: 'smooth' },
  cool: { name: 'Cool Plate', bambu: 'Cool Plate', finish: 'smooth' },
  engineering: { name: 'Engineering Plate', bambu: 'Engineering Plate', finish: 'smooth' },
  supertack: { name: 'Cool Plate SuperTack', bambu: 'Supertack Plate', finish: 'smooth' },
};
export const DEFAULT_PLATE = 'textured';
export const plateOf = layout => PLATES[layout?.settings?.plate] ? layout.settings.plate : DEFAULT_PLATE;

// Keys only the calibration plate sets (Phase 1e, lib/calibration.js): accepted in plates.json, not shown in the
// Print settings box. CAL_FILAMENT_KEYS: filament settings a calibration project may change for its own export
// (settings.filamentOverrides on the project level), e.g. lifting the flow cap to find the real one.
export const CAL_KEYS = new Set(['outer_wall_speed', 'inner_wall_speed', 'sparse_infill_speed', 'internal_solid_infill_speed', 'top_surface_speed', 'sparse_infill_density', 'top_shell_layers', 'bottom_shell_layers', 'wall_loops', 'enable_support', 'overhang_speed_classic', 'enable_overhang_speed', 'bridge_speed', 'slow_down_layers', 'min_layer_time']);
export const CAL_FILAMENT_KEYS = new Set(['filament_max_volumetric_speed', 'slow_down_min_speed', 'slow_down_layer_time', 'fan_min_speed', 'fan_max_speed', 'nozzle_temperature', 'nozzle_temperature_initial_layer']);

export function normalizeSettings(s) {
  if (!s || typeof s !== 'object') return null;
  const out = {};
  if (typeof s.preset === 'string' && PRESETS[s.preset]) out.preset = s.preset;
  if (typeof s.filament === 'string' && /^[a-z0-9][a-z0-9-]{0,60}$/.test(s.filament)) out.filament = s.filament;
  if (typeof s.plate === 'string' && PLATES[s.plate]) out.plate = s.plate;   // only meaningful on the project level
  // support interface in another filament (Phase 1f): PLA interface layers on PETG support peel off cleanly
  if (typeof s.supportInterface === 'string' && /^[a-z0-9][a-z0-9-]{0,60}$/.test(s.supportInterface)) out.supportInterface = s.supportInterface;
  const p = {};
  for (const [k, v] of Object.entries(s.process || {})) if ((PROCESS_KEYS[k] || CAL_KEYS.has(k)) && v !== '' && v != null) p[k] = String(v).slice(0, 40);
  const fo = Object.fromEntries(Object.entries(s.filamentOverrides || {}).filter(([k, v]) => CAL_FILAMENT_KEYS.has(k) && v != null && v !== '').map(([k, v]) => [k, String(v).slice(0, 20)]));
  if (Object.keys(fo).length) out.filamentOverrides = fo;
  if (Object.keys(p).length) out.process = p;
  return Object.keys(out).length ? out : null;
}

// Settings for one part: project < plate < part. Returns { preset, filament, process (preset + own), from: { key: level } }.
// loads: models with pieces marked "takes load" (project.json features, load: true). Such a part with no preset chosen
// at any level prints with the Strong preset (Phase 1d: raise walls and infill for load-bearing parts).
export function resolveSettings(layout, plateIndex, item, { loads } = {}) {
  const levels = [['project', layout?.settings], ['plate', layout?.plates?.[plateIndex]?.settings], ['part', item?.settings]];
  let preset = 'standard', filament = null, supportInterface = null; const from = {}, own = {};
  for (const [lv, s] of levels) {
    if (!s) continue;
    if (s.preset) { preset = s.preset; from.preset = lv; }
    if (s.filament) { filament = s.filament; from.filament = lv; }
    if (s.supportInterface) { supportInterface = s.supportInterface; from.supportInterface = lv; }
    for (const [k, v] of Object.entries(s.process || {})) { own[k] = v; from[k] = lv; }
  }
  if (!from.preset && item?.model && loads?.has?.(item.model)) { preset = 'strong'; from.preset = 'load'; }
  const process = { ...(PRESETS[preset]?.process || {}), ...own };
  for (const k of Object.keys(PRESETS[preset]?.process || {})) if (!(k in own)) from[k] = 'preset';
  return { preset, filament, supportInterface, process, from };
}

// The project's filaments in slot order: the project-level filament first (or the library's default), then every other one
// a plate or part asks for, in the order they first appear.
export function filamentsUsed(layout, defaultId) {
  const list = [layout?.settings?.filament || defaultId];
  (layout?.plates || []).forEach((p, pi) => p.items.forEach(it => { const r = resolveSettings(layout, pi, it); for (const f of [r.filament, r.process.enable_support !== '0' && r.supportInterface]) if (f && !list.includes(f)) list.push(f);
    for (const x of layout.paint?.[it.model] || []) if (x.kind === 'colour' && !list.includes(x.filament)) list.push(x.filament); }));
  return list.filter(Boolean);
}

// Problems with the settings, for the plates box and `node lib/plates.js settings`: unknown filaments, layer heights that
// differ on a plate that changes filament (the prime tower needs one layer height), flexible filament next to others.
export function checkSettings(layout, filaments) {
  const out = [], known = f => !f || filaments[f];
  const all = [layout?.settings, ...(layout?.plates || []).flatMap(p => [p.settings, ...p.items.map(i => i.settings)])].filter(Boolean);
  if (!all.length) out.push({ kind: 'untuned', text: "no print settings chosen yet: every part prints with Bambu's defaults (pick a filament and presets in the Plates view)" });
  for (const [m, l] of Object.entries(layout?.paint || {})) for (const x of l) if (x.kind === 'colour' && !known(x.filament)) out.push({ kind: 'filament', text: `${m} is painted with the unknown filament "${x.filament}"` });
  for (const s of all) if (!known(s.filament)) out.push({ kind: 'filament', text: `unknown filament "${s.filament}"` });
  (layout?.plates || []).forEach((p, pi) => {
    const rs = p.items.map(it => resolveSettings(layout, pi, it)), fils = new Set(rs.map(r => r.filament || layout?.settings?.filament || 'default'));
    for (const it of p.items) for (const x of layout?.paint?.[it.model] || []) if (x.kind === 'colour') fils.add(x.filament);
    const lh = new Set(rs.map(r => r.process.layer_height || '0.20').map(v => (+v).toFixed(2)));
    for (const it of p.items) for (const r of layout?.ranges?.[it.model] || []) if (r.process.layer_height) lh.add((+r.process.layer_height).toFixed(2));
    if (fils.size > 1 && lh.size > 1) out.push({ kind: 'layers', plate: pi, text: `plate ${pi + 1}: ${fils.size} filaments with different layer heights (${[...lh].join(', ')} mm): the prime tower needs one layer height` });
    // bed temperatures: PLA wants a cool bed, PETG / ABS / ASA / PC a hot one; one plate has one bed temperature
    const hot = [...fils].filter(f => /^(PETG|ABS|ASA|PC|PA)/i.test(filaments[f]?.type || '')), cool = [...fils].filter(f => /^PLA/i.test(filaments[f]?.type || ''));
    if (hot.length && cool.length) out.push({ kind: 'bed', plate: pi, text: `plate ${pi + 1}: ${cool.map(f => filaments[f]?.name || f).join(', ')} and ${hot.map(f => filaments[f]?.name || f).join(', ')} want different bed temperatures: the plate uses one, so one of them sticks badly or sags; put them on separate plates` });
    const flex = [...fils].filter(f => /^TPU/i.test(filaments[f]?.type || ''));
    if (flex.length && fils.size > 1) out.push({ kind: 'tpu', plate: pi, text: `plate ${pi + 1}: TPU shares the plate with other filaments (TPU feeds poorly through the AMS; print it on a plate of its own)` });
  });
  return out;
}
