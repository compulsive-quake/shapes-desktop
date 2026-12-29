// Shopping list of a project (projects/<slug>/shopping.json, the Shopping tab of the viewer's Details panel).
// The format and the sums live in shopping-core.js (shared with the page).
//
//   node lib/shopping.js show <slug>     every item with its links and cost, the totals, mistakes in the file, and the
//                                        assembly components that are not on the list yet
import { readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { normalize, itemCost, linkCost, totals, uncovered, money } from './shopping-core.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const shoppingFile = dir => join(dir, 'shopping.json');
export const shoppingMtime = dir => { const f = shoppingFile(dir); return existsSync(f) ? statSync(f).mtimeMs : 0; };
// { raw, currency, items, errors }; raw is null when there is no shopping.json (or it is not JSON)
export function loadShopping(dir) {
  const f = shoppingFile(dir);
  if (!existsSync(f)) return { raw: null, currency: 'USD', items: [], errors: [] };
  let raw; try { raw = JSON.parse(readFileSync(f, 'utf8')); } catch (e) { return { raw: null, currency: 'USD', items: [], errors: ['shopping.json is not valid JSON: ' + e.message] }; }
  return { raw, ...normalize(raw) };
}
// Writes the cleaned list, one item per block and one link per line so diffs stay small. Returns the normalized list.
export function saveShopping(dir, raw) {
  const n = normalize(raw);
  const item = it => { const { links, ...rest } = it; const head = JSON.stringify(rest).slice(0, -1);
    return '    ' + head + ',"links":[' + (links.length ? '\n' + links.map(l => '      ' + JSON.stringify(l)).join(',\n') + '\n    ' : '') + ']}'; };
  writeFileSync(shoppingFile(dir), `{\n  "currency": ${JSON.stringify(n.currency)},\n  "items": [\n${n.items.map(item).join(',\n')}\n  ]\n}\n`);
  return n;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [cmd, slug] = process.argv.slice(2), dir = join(root, 'projects', slug || '');
  if (cmd !== 'show' || !slug || !existsSync(dir)) { console.log('usage: node lib/shopping.js show <slug>'); process.exit(1); }
  const s = loadShopping(dir);
  if (!s.raw && !s.errors.length) console.log('no shopping.json yet');
  for (const it of s.items) {
    const { index, cost } = itemCost(it);
    console.log(`${it.have ? '[have] ' : ''}${it.qty} x ${it.name}  ${cost == null ? '(no price)' : money(cost, s.currency)}${it.parts ? '  <- ' + it.parts.join(', ') : ''}`);
    it.links.forEach((l, i) => console.log(`    ${i === index ? '*' : ' '} ${l.store}: ${l.price == null ? 'no price' : money(l.price, s.currency) + (l.pack ? ` per ${l.pack}` : '') + ' -> ' + money(linkCost(it, l), s.currency)}  ${l.url}`));
    if (!it.links.length) console.log('      no link yet');
  }
  const t = totals(s.items);
  if (s.items.length) console.log(`total ${money(t.total, s.currency)}, still to buy ${money(t.toBuy, s.currency)}${t.unpriced ? `, ${t.unpriced} item(s) without a price` : ''}${t.nolink ? `, ${t.nolink} without a link` : ''}`);
  for (const e of s.errors) console.log('  ! ' + e);
  let asm = null; try { asm = JSON.parse(readFileSync(join(dir, 'assembly.json'), 'utf8')).parts; } catch {}
  const miss = uncovered(s.items, asm);
  if (miss.length) console.log('assembly components not on the list: ' + miss.map(p => p.id).join(', '));
}
