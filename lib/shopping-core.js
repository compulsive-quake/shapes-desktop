// Shopping list: what has to be bought for a project and where (projects/<slug>/shopping.json, the Shopping tab of the
// Details panel). No imports: the page loads this file from /lib/ and node uses it too.
//
//   { "currency": "USD",
//     "items": [
//       { "id": "gimbal-motor", "name": "2204 260KV gimbal motor", "qty": 2,
//         "parts": ["pan-motor", "tilt-motor"],        // ids of the assembly.json components this buys (optional)
//         "links": [                                   // none, one or several places to buy it
//           { "store": "RCDrone", "url": "https://...", "price": 8.6, "pack": 1, "note": "24 g, hollow shaft" }
//         ],
//         "pick": 0,                                   // which link counts for the cost (optional: the cheapest priced one)
//         "have": false,                               // already owned: stays on the list, leaves "still to buy"
//         "note": "check the hole pattern" } ] }
//
// price is what one order of that listing costs in the list's currency, pack how many pieces that order holds (default 1).
// An item costs ceil(qty / pack) * price of its picked link; the list total is the sum, items without a price are counted.

const str = (v, max) => typeof v === 'string' ? v.trim().slice(0, max) : '';
const num = v => typeof v === 'number' && isFinite(v) && v >= 0 ? v : typeof v === 'string' && v.trim() && isFinite(+v) && +v >= 0 ? +v : null;
export const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'item';
export const validUrl = u => { try { return /^https?:$/.test(new URL(u).protocol); } catch { return false; } };

// -> { currency, items, errors }: a clean copy (unknown fields dropped) plus what was wrong with the input
export function normalize(raw) {
  const errors = [], items = [], seen = new Set();
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.items)) return { currency: 'USD', items, errors: ['shopping.json needs { "items": [...] }'] };
  for (const [i, r] of raw.items.entries()) {
    if (!r || typeof r !== 'object') { errors.push(`item ${i + 1} is not an object`); continue; }
    const name = str(r.name, 120); if (!name) { errors.push(`item ${i + 1} has no name`); continue; }
    let id = str(r.id, 48) ? slug(r.id) : slug(name);
    for (let n = 2, base = id; seen.has(id); n++) id = `${base}-${n}`;
    seen.add(id);
    const qty = num(r.qty), it = { id, name, qty: qty ? Math.ceil(qty) : 1 };
    if (Array.isArray(r.parts)) { const p = r.parts.map(x => str(x, 64)).filter(Boolean); if (p.length) it.parts = p; }
    it.links = [];
    for (const l of Array.isArray(r.links) ? r.links : []) {
      if (!l || typeof l !== 'object') continue;
      const url = str(l.url, 600);
      if (!validUrl(url)) { errors.push(`${name}: "${url.slice(0, 60)}" is not an http(s) link`); continue; }
      const link = { store: str(l.store, 60) || new URL(url).hostname.replace(/^www\./, ''), url }, price = num(l.price), pack = num(l.pack);
      if (price != null) link.price = +price.toFixed(2);
      if (pack > 1) link.pack = Math.floor(pack);
      if (str(l.note, 200)) link.note = str(l.note, 200);
      it.links.push(link);
    }
    if (Number.isInteger(r.pick) && r.pick >= 0 && r.pick < it.links.length) it.pick = r.pick;
    if (r.have) it.have = true;
    if (str(r.note, 400)) it.note = str(r.note, 400);
    items.push(it);
  }
  return { currency: /^[A-Z]{3}$/.test(raw.currency) ? raw.currency : 'USD', items, errors };
}

export const linkCost = (item, link) => link.price == null ? null : +(Math.ceil(item.qty / (link.pack || 1)) * link.price).toFixed(2);
// The link that counts for an item (the picked one, else the cheapest with a price, else the first) and what it costs.
export function itemCost(item) {
  let index = item.pick ?? -1;
  if (index < 0) { let best = null; item.links.forEach((l, i) => { const c = linkCost(item, l); if (c != null && (best == null || c < best)) { best = c; index = i; } }); }
  if (index < 0 && item.links.length) index = 0;
  const link = item.links[index] || null;
  return { index, link, cost: link ? linkCost(item, link) : null };
}
// -> { total, toBuy, unpriced (items with no price), nolink (items with no link), count }
export function totals(items) {
  const t = { total: 0, toBuy: 0, unpriced: 0, nolink: 0, count: items.length };
  for (const it of items) {
    const { cost } = itemCost(it);
    if (!it.links.length) t.nolink++;
    if (cost == null) { t.unpriced++; continue; }
    t.total += cost; if (!it.have) t.toBuy += cost;
  }
  t.total = +t.total.toFixed(2); t.toBuy = +t.toBuy.toFixed(2);
  return t;
}
// Assembly components (parts of assembly.json with "component": true) that no item's "parts" names.
export const uncovered = (items, asmParts) => { const have = new Set(items.flatMap(i => i.parts || [])); return (asmParts || []).filter(p => p && p.component && !have.has(p.id)); };
export const money = (v, currency = 'USD') => { try { return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(v); } catch { return v.toFixed(2) + ' ' + currency; } };
