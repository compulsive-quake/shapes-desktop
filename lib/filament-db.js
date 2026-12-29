// Filament colors from the Open Filament Database (https://openfilamentdatabase.org, MIT, maintained by SimplyPrint),
// for the picker in the Plates view's Print settings box, and the user's own filament library made from it.
//
// lib/filament-db/openfilament.json  the database cut down to brand > product line > colors (shipped with the app):
//   { version, attribution, brands: [{ n: name, s: slug, lines: [{ s: slug, n: name, m: material, t: [min, max] print °C,
//     b: [min, max] bed °C, d: density, c: [[slug, name, hex, [hexes] | 0, traits]] }] }] }
//   node lib/filament-db.js update [all.json.gz]   downloads json/all.json.gz again (or reads a copy) and rewrites the shipped
//                                                  copy (then commit it); status: local vs published version
// library/_filament-db.json          a newer copy fetched by the picker's Update button (on a server: the library volume,
//                                     so it survives rebuilds; git ignores it). loadDb takes whichever copy is newer.
// library/filaments.json              the filaments the user picked: { filaments: [{ id, name, brand, line, material, colour,
//   colours, base, ofd: "brand/line/color", temps, bed, density, added }] }. It sits in the component library's folder, so
//   on a server it is on the library volume and survives rebuilds. lib/print-settings.js merges it into the filament
//   library: each entry prints with a Bambu system profile (its own Bambu profile for Bambu Lab filament, otherwise
//   Bambu's Generic profile for the material) tuned to the maker's temperatures and density.
//   node lib/filament-db.js search <words> | add <brand/line/color> | remove <id> | mine
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

const root = fileURLToPath(new URL('..', import.meta.url));
const DB = join(root, 'lib', 'filament-db', 'openfilament.json');
const MINE = join(root, 'library', 'filaments.json');
const DB_LOCAL = join(root, 'library', '_filament-db.json');   // a newer copy fetched by the Update button (library volume on a server)
const URL_ALL = 'https://api.openfilamentdatabase.org/json/all.json.gz';
const URL_INDEX = 'https://api.openfilamentdatabase.org/api/v1/index.json';   // ~1 KB: version + generated_at of the published data

// Bambu system profile per material for filament of other makers (Bambu Studio's own choice for third-party spools).
export const GENERIC = {
  PLA: 'Generic PLA', 'PLA-CF': 'Generic PLA-CF', 'PLA+': 'Generic PLA', PETG: 'Generic PETG', 'PETG-CF': 'Generic PETG-CF', PET: 'Generic PETG',
  CPE: 'Generic PETG', PCTG: 'Generic PCTG', ABS: 'Generic ABS', ASA: 'Generic ASA', TPU: 'Generic TPU', TPE: 'Generic TPU', PA: 'Generic PA',
  PA6: 'Generic PA', PA12: 'Generic PA', 'PA-CF': 'Generic PA-CF', PC: 'Generic PC', PP: 'Generic PP', HIPS: 'Generic HIPS', PVA: 'Generic PVA', BVOH: 'Generic BVOH',
};
export const genericFor = material => {
  const m = String(material || '').toUpperCase();
  return GENERIC[m] || GENERIC[m.replace(/[^A-Z0-9-].*$/, '')] || (m.startsWith('PLA') ? 'Generic PLA' : m.startsWith('PET') ? 'Generic PETG' : m.startsWith('PA') ? 'Generic PA' : null);
};
const X2D = n => `${n} @BBL X2D 0.4 nozzle`;

// The newer of the shipped copy and one fetched later by Update (versions are dates: "2026.12.16").
const versionOf = f => { try { return /"version":"([^"]+)"/.exec(readFileSync(f, 'utf8').slice(0, 200))?.[1] || ''; } catch { return ''; } };
export function dbFile() { const a = versionOf(DB), b = versionOf(DB_LOCAL); return b && b > a ? DB_LOCAL : DB; }
export const dbVersion = () => versionOf(dbFile());
export function loadDb() { return JSON.parse(readFileSync(dbFile(), 'utf8')); }

// Is there newer data online? One small request, remembered for 12 hours.
let remote = null;
export async function checkRemote(force = false) {
  if (!force && remote && Date.now() - remote.at < 12 * 3600e3) return remote;
  try {
    const r = await fetch(URL_INDEX, { signal: AbortSignal.timeout(10000) }); if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json(); remote = { at: Date.now(), version: j.version, generated: j.generated_at };
  } catch (e) { remote = { at: Date.now() - 11 * 3600e3, error: e.message };   // try again in an hour
  }
  return remote;
}
export async function dbStatus(force) {
  const local = dbVersion(), r = await checkRemote(force);
  return { local, remote: r.version || null, newer: !!(r.version && r.version > local), checked: new Date(r.at).toISOString(), error: r.error || null };
}
export function loadMine() { try { const f = JSON.parse(readFileSync(MINE, 'utf8')); return Array.isArray(f.filaments) ? f.filaments : []; } catch { return []; } }
function saveMine(list) { mkdirSync(join(root, 'library'), { recursive: true }); writeFileSync(MINE, JSON.stringify({ about: 'Filaments the user picked from the Open Filament Database (lib/filament-db.js). Shared by every project.', filaments: list }, null, 1) + '\n'); }

// The Bambu profile an entry prints with: Bambu Lab's own when the product line has one, else the Generic one.
export function baseFor(brand, line, material, systemNames) {
  if (/^bambu/i.test(brand)) {
    const short = line.replace(/^bambu( lab)?\s*/i, '').trim();
    const lower = new Map([...systemNames].map(n => [n.toLowerCase().replace(/[\s-]+/g, ' '), n]));
    const norm = c => X2D(c).toLowerCase().replace(/[\s-]+/g, ' ');
    for (const cand of [`Bambu ${short}`, `Bambu ${material} ${short.replace(new RegExp('^' + material + '\\s*', 'i'), '')}`.trim(), `Bambu ${short.replace(/^matte (.+)$/i, '$1 Matte')}`, `Bambu ${material} Basic`, `Bambu ${material}`])
      if (lower.has(norm(cand))) return lower.get(norm(cand));
  }
  const g = genericFor(material);
  return g && X2D(g);
}

export function findColour(db, path) {
  const [bs, ls, cs] = String(path).split('/');
  const b = db.brands.find(x => x.s === bs), l = b?.lines.find(x => x.s === ls), c = l?.c.find(x => x[0] === cs);
  return c ? { b, l, c } : null;
}
const slug = s => String(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50);

export function addToLibrary(path, systemNames) {
  const db = loadDb(), hit = findColour(db, path);
  if (!hit) throw new Error(`no color ${path} in the filament database`);
  const { b, l, c } = hit, mine = loadMine();
  const have = mine.find(f => f.ofd === path); if (have) return have;
  const base = baseFor(b.n, l.n, l.m, systemNames);
  if (!base) throw new Error(`no Bambu profile for ${l.m} filament`);
  let id = slug(`${b.n} ${l.n.replace(new RegExp('^' + b.n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*', 'i'), '')} ${c[1]}`);
  while (mine.some(f => f.id === id)) id += '-2';
  const entry = { id, name: `${b.n} ${l.n.replace(new RegExp('^' + b.n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*', 'i'), '')} ${c[1]}`.replace(/\s+/g, ' ').trim(), brand: b.n, line: l.n, material: l.m, colour: c[2], colours: c[3] || undefined, base, ofd: path,
    temps: l.t, bed: l.b, density: l.d, added: new Date().toISOString().slice(0, 10) };
  mine.push(entry); saveMine(mine);
  return entry;
}
export function removeFromLibrary(id) { const mine = loadMine(), n = mine.filter(f => f.id !== id); if (n.length === mine.length) throw new Error('no filament ' + id + ' in the library'); saveMine(n); }

// Settings that turn the base profile into this maker's filament.
export function overridesFor(f, sys) {
  const o = { filament_vendor: f.brand };
  const [lo, hi] = f.temps || [];
  if (lo && hi) {
    o.nozzle_temperature_range_low = String(lo); o.nozzle_temperature_range_high = String(hi);
    const cur = +(sys?.nozzle_temperature?.[0] || 0), t = Math.min(Math.max(cur || Math.round((lo + hi) / 2), lo), hi);
    if (t !== cur) { o.nozzle_temperature = String(t); o.nozzle_temperature_initial_layer = String(t); }
  }
  if (f.density) o.filament_density = String(f.density);
  return o;
}

// ---- refresh from the internet (by hand) ----
export async function update(file, out = DB) {
  let gz;
  if (file) gz = readFileSync(file);
  else { const r = await fetch(URL_ALL); if (!r.ok) throw new Error(`download failed: ${r.status}`); gz = Buffer.from(await r.arrayBuffer()); }
  const d = JSON.parse(gunzipSync(gz).toString('utf8'));
  const fil = new Map(); for (const f of d.filaments) fil.set(f.id, { ...f, c: [] });
  for (const v of d.variants) { if (v.discontinued) continue; const f = fil.get(v.filament_id); if (!f || !/^#[0-9a-f]{6}/i.test(v.color_hex)) continue;
    const traits = v.traits ? Object.keys(v.traits).filter(k => v.traits[k] === true).join(',') : '';
    f.c.push([v.slug, v.name, v.color_hex.slice(0, 7).toUpperCase(), Array.isArray(v.color_hexes) && v.color_hexes.length > 1 ? v.color_hexes.map(h => String(h).slice(0, 7).toUpperCase()) : 0, traits]); }
  const brands = d.brands.map(b => ({ n: b.name, s: b.slug, lines: [...fil.values()].filter(f => f.brand_id === b.id && !f.discontinued && f.c.length)
    .map(f => ({ s: f.slug, n: f.name, m: f.material, t: [f.min_print_temperature || 0, f.max_print_temperature || 0], b: [f.min_bed_temperature || 0, f.max_bed_temperature || 0], d: f.density || 0, c: f.c.sort((a, b) => a[1].localeCompare(b[1])) }))
    .sort((a, b) => a.n.localeCompare(b.n)) })).filter(b => b.lines.length).sort((a, b) => a.n.localeCompare(b.n));
  mkdirSync(join(root, 'lib', 'filament-db'), { recursive: true });
  writeFileSync(out, JSON.stringify({ version: d.version, generated: d.generated_at, license: d.license, attribution: d.attribution?.text || 'Filament data from the Open Filament Database (https://openfilamentdatabase.org), MIT', brands }));
  const n = brands.reduce((a, b) => a + b.lines.reduce((x, l) => x + l.c.length, 0), 0);
  remote = null;
  const summary = { version: d.version, brands: brands.length, lines: brands.reduce((a, b) => a + b.lines.length, 0), colours: n };
  console.log(`wrote ${out === DB ? 'lib/filament-db/openfilament.json' : 'library/_filament-db.json'}: ${brands.length} brands, ${brands.reduce((a, b) => a + b.lines.length, 0)} product lines, ${n} colors (database ${d.version})`);
  return summary;
}
// The viewer's Update button: fetch the current data into the library folder (kept on a server, ignored by git).
export const updateLocal = () => update(null, DB_LOCAL);

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, ...rest] = process.argv.slice(2);
  (async () => {
    if (cmd === 'update') return update(rest[0]);
    if (cmd === 'status') { console.log(await dbStatus(true)); return; }
    if (cmd === 'search') {
      const q = rest.join(' ').toLowerCase().split(/\s+/).filter(Boolean), out = [];
      for (const b of loadDb().brands) for (const l of b.lines) for (const c of l.c) { const t = `${b.n} ${l.n} ${l.m} ${c[1]}`.toLowerCase(); if (q.every(w => t.includes(w))) out.push(`${b.s}/${l.s}/${c[0]}  ${b.n} · ${l.n} (${l.m}) · ${c[1]} ${c[2]}`); }
      console.log(out.slice(0, 60).join('\n') + (out.length > 60 ? `\n… ${out.length - 60} more` : out.length ? '' : 'nothing found'));
    } else if (cmd === 'add' && rest[0]) {
      const { systemFilaments } = await import('./print-settings.js');
      const e = addToLibrary(rest[0], new Set(Object.keys(systemFilaments())));
      console.log(`in the library as "${e.id}": ${e.name}, ${e.colour}, prints with ${e.base}`);
    } else if (cmd === 'remove' && rest[0]) { removeFromLibrary(rest[0]); console.log('removed ' + rest[0]); }
    else if (cmd === 'mine') { for (const f of loadMine()) console.log(`${f.id.padEnd(36)} ${f.name}  ${f.colour}  (${f.base})`); }
    else throw new Error('usage: node lib/filament-db.js update | search <words> | add <brand/line/color> | remove <id> | mine');
  })().catch(e => { console.error(e.message); process.exit(1); });
}
