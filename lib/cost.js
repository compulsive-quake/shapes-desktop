// Print cost settings on disk (library/costs.json; the library volume on a server). Maths in lib/cost-core.js.
//   node lib/cost.js show | set kWh=0.18 watts=170 PLA=18 PETG=22 currency=EUR
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeCosts, costOf, money } from './cost-core.js';
const FILE = join(dirname(fileURLToPath(import.meta.url)), '..', 'library', 'costs.json');
export function loadCosts() { try { return normalizeCosts(JSON.parse(readFileSync(FILE, 'utf8'))); } catch { return normalizeCosts(); } }
export function saveCosts(c) { const out = normalizeCosts(c); mkdirSync(dirname(FILE), { recursive: true }); writeFileSync(FILE, JSON.stringify(out, null, 2) + '\n'); return out; }
export const planCost = est => costOf(est, loadCosts());
export { money };
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, ...kv] = process.argv.slice(2);
  if (cmd === 'set') { const c = loadCosts(); for (const a of kv) { const [k, v] = a.split('='); if (k === 'currency') c.currency = v.toUpperCase(); else if (['kWh', 'watts', 'wearPerHour'].includes(k)) c[k] = +v; else c.perKg[k] = +v; } saveCosts(c); }
  const c = loadCosts();
  console.log(`currency ${c.currency} · electricity ${money(c.kWh, c)}/kWh · printer ${c.watts} W · wear ${money(c.wearPerHour, c)}/h\nper kg: ${Object.entries(c.perKg).map(([k, v]) => `${k} ${money(v, c)}`).join(', ')}`);
}
