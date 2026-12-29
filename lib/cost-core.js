// What a print costs (roadmap: everyday essentials). No imports: loaded by the page from /lib/ and by node.
// Settings (library/costs.json, GET/PUT /api/costs): { currency, perKg: { <material type or filament id>: price per kg },
// kWh: electricity price, watts: the printer's average draw while printing, wearPerHour: nozzle / belts / plate wear }.
// costOf({ seconds, filaments: [{ type, grams, filament? }] }, cfg) → { filament, electricity, wear, total, lines }.
export const DEFAULT_COSTS = {
  currency: 'USD',
  perKg: { PLA: 20, 'PLA-CF': 35, PETG: 20, 'PETG-CF': 35, TPU: 35, ABS: 22, ASA: 25, PC: 35, PA: 45, 'PA-CF': 60, PVA: 60, HIPS: 25, Support: 40 },
  kWh: 0.15,
  watts: 160,          // an X2D printing PLA averages ~150-200 W (bed and chamber held at temperature)
  wearPerHour: 0.05,   // nozzles, belts, plate: a rough share per printing hour
};
export const CURRENCY = { USD: '$', EUR: '€', GBP: '£', CAD: 'C$', AUD: 'A$', NZD: 'NZ$', JPY: '¥' };
export function normalizeCosts(c = {}) {
  const out = { ...DEFAULT_COSTS, ...c, perKg: { ...DEFAULT_COSTS.perKg, ...(c.perKg || {}) } };
  for (const k of ['kWh', 'watts', 'wearPerHour']) out[k] = Math.max(0, +out[k] || 0);
  for (const k in out.perKg) { const v = +out.perKg[k]; if (!(v >= 0)) delete out.perKg[k]; else out.perKg[k] = v; }
  out.currency = /^[A-Z]{3}$/.test(out.currency) ? out.currency : 'USD';
  return out;
}
// price per kg of one filament: its own id first, then its type (PLA, PETG-CF...), then the base type, then PLA
export function pricePerKg(f, cfg) {
  const p = cfg.perKg, t = String(f.type || '').toUpperCase();
  return p[f.filament] ?? p[t] ?? p[t.replace(/[- ].*$/, '')] ?? p.PLA ?? 20;
}
export function costOf(est, cfg0) {
  const cfg = normalizeCosts(cfg0), lines = [];
  let filament = 0;
  for (const f of est.filaments || []) {
    const kg = (+f.grams || 0) / 1000, pk = pricePerKg(f, cfg), c = kg * pk;
    filament += c; if (f.grams) lines.push({ what: `${f.type || 'filament'} ${(+f.grams).toFixed(1)} g at ${money(pk, cfg)}/kg`, cost: c });
  }
  if (!est.filaments?.length && est.grams) { const pk = cfg.perKg.PLA; filament = est.grams / 1000 * pk; lines.push({ what: `${est.grams} g at ${money(pk, cfg)}/kg`, cost: filament }); }
  const h = (+est.seconds || 0) / 3600;
  const electricity = h * cfg.watts / 1000 * cfg.kWh, wear = h * cfg.wearPerHour;
  if (electricity) lines.push({ what: `electricity ${(h * cfg.watts / 1000).toFixed(2)} kWh at ${money(cfg.kWh, cfg)}`, cost: electricity });
  if (wear) lines.push({ what: `wear ${h.toFixed(1)} h at ${money(cfg.wearPerHour, cfg)}/h`, cost: wear });
  return { filament, electricity, wear, total: filament + electricity + wear, lines, currency: cfg.currency };
}
export function money(v, cfg = DEFAULT_COSTS) {
  const sym = CURRENCY[cfg.currency || 'USD'] || ((cfg.currency || '') + ' ');
  return sym + (v < 0.1 && v > 0 ? v.toFixed(3) : v.toFixed(2));
}
