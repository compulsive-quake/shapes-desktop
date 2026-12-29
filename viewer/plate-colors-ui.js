// The Plates view's object list and color picker: what is on the current plate, the filament each object prints in, and a
// picker built from the filament library (spools on hand first, AMS slots marked) that sets one object or several at once.
// The logic is in lib/plate-colors.js; index.html owns the layout, the selection and saving (the `app` hooks below).
import { plateColors, colorSwaps, unplacedParts, pickerGroups, loadedIn, loadedNow } from '/lib/plate-colors.js';

const css = `
#platebox{max-height:calc(100vh - 120px - var(--footh) - var(--bottomh, 0px) - 16px);overflow-y:auto;box-sizing:border-box}
#platebox>*{flex:none}
body.phone #platebox{max-height:45vh}
#platebox .pcl{display:flex;flex-direction:column;gap:1px;max-height:38vh;overflow-y:auto;margin:0 -4px}
#platebox .pcr{display:flex;align-items:center;gap:8px;padding:3px 4px;border-radius:6px;cursor:pointer;border:1px solid transparent;user-select:none}
#platebox .pcr:hover{background:#1c222a}#platebox .pcr.on{background:#1d3350;border-color:#4f9cf0}
#platebox .pcr.kid{padding-left:20px}#platebox .pcr.reg{padding-left:28px;cursor:default}#platebox .pcr.reg button.csw{width:18px;height:18px}
#platebox .fm{background:#1b2430;border-radius:6px;padding:6px 8px;display:flex;flex-direction:column;gap:5px;font-size:12px;line-height:1.35}#platebox .fm .pcb button{flex:none}
#platebox .off{border-top:1px solid #262c34;padding-top:6px;display:flex;flex-direction:column;gap:4px}#platebox .off .pcr{cursor:grab}
#platebox .pcr button.put{flex:none;width:24px;height:24px;padding:0;font-size:15px;line-height:1}#platebox .off.drag .pcr.on{opacity:.45}
#platebox .pcr .t{flex:1;min-width:0;line-height:1.25}#platebox .pcr .t>*{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#platebox .pcr small{color:#8f99a6;font-size:11px}#platebox .pcr .w{color:#f0c48a;flex:none}
#platebox button.csw,#colorpop button.csw{flex:none;width:24px;height:24px;padding:0;border-radius:6px;border:1px solid #6b7480;cursor:pointer}
#platebox button.csw.def{border-style:dashed}#platebox button.csw:hover,#colorpop button.csw:hover{border-color:#fff}
#platebox .pcb{display:flex;gap:6px;align-items:center}#platebox .pcb span{flex:1}#platebox .pcb button{font-size:11.5px;padding:2px 9px}
#platebox .pcs{border-top:1px solid #262c34;padding-top:6px;display:flex;flex-direction:column;gap:3px}
#platebox .pcc{display:flex;align-items:center;gap:7px;cursor:pointer;border-radius:5px}#platebox .pcc:hover{background:#1c222a}
#platebox .pcc i{width:12px;height:12px;border-radius:3px;border:1px solid #6b7480;flex:none;box-sizing:border-box}#platebox .pcc span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#platebox .pcc .slot{flex:none}#platebox .slot,#colorpop .slot{font-size:10.5px;color:#cfe3ff;background:#233a5e;border-radius:4px;padding:0 5px;flex:none}
#platebox .ams{border-top:1px solid #262c34;padding-top:6px;display:flex;flex-direction:column;gap:4px}
#platebox .ams .g{font-size:11px;color:#8f99a6}#platebox .ams .r{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:5px}
#platebox .ams button{display:flex;flex-direction:column;align-items:center;gap:2px;padding:4px 2px;min-width:0;border-radius:6px;font-size:11px;line-height:1.2}
#platebox .ams button i{width:100%;max-width:34px;height:16px;border-radius:4px;border:1px solid #6b7480;box-sizing:border-box}#platebox .ams button.empty i{border-style:dashed}
#platebox .ams button span{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#8f99a6}#platebox .ams button.used{box-shadow:inset 0 0 0 1px #4f9cf0}
#platebox .sw{display:flex;align-items:center;gap:7px;background:#1b2430;border-radius:6px;padding:5px 7px;font-size:11.5px;line-height:1.3}#platebox .sw>span{flex:1;min-width:0}#platebox .sw small{display:block;color:#8f99a6;font-size:11px}#platebox .sw i{width:12px;height:12px;border-radius:3px;border:1px solid #6b7480;flex:none;box-sizing:border-box}#platebox .sw button{flex:none;font-size:11.5px;padding:2px 9px}
#platebox .pcw{color:#f0c48a;font-size:11.5px}
#colorpop{position:fixed;z-index:6;display:none;flex-direction:column;gap:8px;width:300px;max-height:min(520px,70vh);background:#14171c;border:1px solid #3d434a;border-radius:10px;padding:10px 12px;font-size:12.5px;box-shadow:0 8px 30px #000a;box-sizing:border-box}
#colorpop.show{display:flex}#colorpop .h{display:flex;align-items:center;gap:6px;font-weight:600;color:#e6edf3}#colorpop .h span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#colorpop .l{overflow-y:auto;min-height:0;display:flex;flex-direction:column;gap:9px}
#colorpop .g{font-size:11px;color:#8f99a6;margin-bottom:4px}#colorpop .s{display:flex;flex-wrap:wrap;gap:8px}
#colorpop .c{position:relative;width:34px;display:flex;flex-direction:column;align-items:center;gap:2px}
#colorpop .c button.csw{width:34px;height:30px}#colorpop .c.on button.csw{outline:2px solid #4f9cf0;outline-offset:2px}
#colorpop .c.have button.csw::after{content:'';position:absolute;right:-3px;top:-3px;width:9px;height:9px;border-radius:50%;background:#4a9a5a;border:2px solid #14171c}
#colorpop .n{color:#cfd6df;font-size:11.5px;min-height:2.6em;line-height:1.3}#colorpop .f{display:flex;gap:6px;justify-content:space-between;border-top:1px solid #262c34;padding-top:8px}#colorpop .f button{font-size:12px;padding:3px 9px}
body.phone #colorpop{left:8px!important;right:8px;top:auto!important;bottom:calc(var(--footh) + 8px);width:auto}
`;
const paintOf = f => !f ? 'repeating-linear-gradient(45deg,#555 0 4px,#333 4px 8px)' : f.colours?.length > 1 ? `linear-gradient(135deg,${f.colours.join(',')})` : f.colour;

export function initPlateColors(app) {
  const { esc, plates } = app;
  document.head.appendChild(Object.assign(document.createElement('style'), { textContent: css }));
  const pop = document.body.appendChild(Object.assign(document.createElement('div'), { id: 'colorpop' }));
  pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', 'Pick a color');
  const live = { trays: null, ams: null, off: false, stock: null, at: 0 };
  const box = document.getElementById('platebox');
  let lastRow = -1, lastOff = null;
  // the selected parts that are on no plate (model names); picking one lets go of the plate's selection and the other way round
  const loose = new Set();
  const offParts = () => { const o = opts(); return plates.layout && o ? unplacedParts(plates.layout, app.plate(), app.models(), o) : []; };
  const picked = () => loose.size ? offParts().filter(x => loose.has(x.model)).map(x => x.item) : app.selected();
  const setFilament = id => loose.size ? app.setLooseFilament([...loose], id) : app.setFilament(id);
  function pickLoose(list) { if (app.selected().length) app.select([]); loose.clear(); for (const m of list) loose.add(m); app.redraw(); }

  // the printer's loaded spools and the inventory; neither is there for other users or with the printer off
  async function refresh(force) {
    if (!app.isAdmin() || (!force && Date.now() - live.at < 30000)) return;
    live.at = Date.now();
    const get = u => fetch(u).then(r => r.ok ? r.json() : null).catch(() => null);
    const [p, inv] = await Promise.all([get('/printer/panel'), get('/api/inventory')]);
    const d = p?.details;   // the panel's answer: { configured, connected, updated, details: { trays, ams, ... } }
    live.trays = Array.isArray(d?.trays) ? d.trays : null; live.ams = d?.ams || null; live.off = !!p?.configured && !live.trays; live.stock = inv?.stock || null;
    if (app.active()) app.redraw();
    if (pop.classList.contains('show')) renderPop();
  }
  setInterval(() => { if (app.active() && !document.hidden) refresh(false); }, 5000);

  const opts = () => {
    const cat = app.catalog(); if (!cat?.filaments) return null;
    return { filaments: Object.fromEntries(cat.filaments.map(f => [f.id, f])), defaultId: cat.default, stock: live.stock, trays: live.trays, ams: live.ams, sizes: Object.fromEntries(Object.entries(plates.infos).map(([k, v]) => [k, v.size])) };
  };
  const short = m => m.replace(/\.stl$/i, '');
  const levelName = { project: 'project', plate: 'plate', part: '' };

  // what is in the printer now; a click prints the selected objects in that spool's filament
  function amsHtml(o, colors) {
    if (live.off) return '<div class="ams"><div class="dim">The printer is not answering, so its spools are not shown.</div></div>';
    const gs = loadedNow(o); if (!gs.length) return '';
    const used = new Set(colors.map(c => c.loaded?.slot).filter(Boolean)), n = picked().length;
    return '<div class="ams"><span class="h">In the printer</span>' + gs.map(g => `<div class="g">${esc(g.name)}${g.side ? ` · ${esc(g.side)} nozzle` : ''}${g.humidity != null ? ` · humidity ${g.humidity}%` : ''}</div><div class="r">` + g.slots.map(s => {
      const t = s.tray; if (!t) return `<button class="ghost empty" disabled title="${esc(s.slot)}: empty"><i></i><b>${esc(s.slot)}</b><span>empty</span></button>`;
      const what = `${s.slot}: ${t.name || t.type}${t.remain != null ? `, ${t.remain}% left` : ''}${t.active ? ', feeding now' : ''}`;
      const does = !s.filament ? 'Nothing like it in your filament library: click to add it' : n ? `Click to print the selected object${n > 1 ? 's' : ''} in ${s.filament.name}` : `Select objects on the plate, then click to print them in ${s.filament.name}`;
      return `<button class="ghost${used.has(s.slot) ? ' used' : ''}" data-pc="tray" data-id="${esc(s.filament?.id || '')}" title="${esc(what)}. ${esc(does)}"><i style="background:${esc(t.color)}"></i><b>${esc(s.slot.replace('ext ', ''))}</b><span>${esc(t.type)}${t.remain != null ? ` ${t.remain}%` : ''}</span></button>`;
    }).join('') + '</div>').join('') + (n ? '' : '<div class="dim">Select objects, then click a spool to print them in it.</div>') + '</div>';
  }

  // the project's parts on no plate: color them, + or drag puts them on
  function offHtml(o) {
    const list = offParts(), names = new Set(list.map(x => x.model)); for (const m of loose) if (!names.has(m)) loose.delete(m);
    if (!list.length) return '';
    const pi = app.plate(), n = loose.size;
    return `<div class="off"><div class="pcb"><span class="h">Not on a plate · ${list.length}</span>` + (n > 1 ? `<button data-pc="pick">Color for ${n}…</button><button data-pc="putall" title="Put the selected parts on plate ${pi + 1}, or where there is room">Add ${n}</button>` : '') + '</div><div class="pcl offl">' + list.map(x => {
      const name = short(x.model), why = x.from === 'part' ? '' : x.from ? ` · from the ${levelName[x.from]}` : ' · default', slot = loadedIn(x.filament, o)?.slot;
      return `<div class="pcr${loose.has(x.model) ? ' on' : ''}" draggable="true" data-pc="off" data-m="${esc(x.model)}" title="${esc(x.model)}: drag it onto a plate, or + to put it on plate ${pi + 1}. Ctrl-click or Shift-click for several"><button class="csw${x.from === 'part' ? '' : ' def'}" data-pc="offswatch" style="background:${esc(paintOf(x.filament))}" title="Pick the color for ${esc(name)}" aria-label="Color of ${esc(name)}: ${esc(x.filament?.name || x.id)}"></button><span class="t"><b>${esc(name)}</b><small>${x.item.with ? `inlay of ${esc(short(x.item.with))} · ` : ''}${esc(x.filament?.name || x.id)}${why}</small></span>${slot ? `<span class="slot">${esc(slot)}</span>` : ''}<button class="ghost put" data-pc="put" title="Put ${esc(name)} on plate ${pi + 1}, or where there is room" aria-label="Put ${esc(name)} on a plate">+</button></div>`;
    }).join('') + '</div></div>';
  }

  // objects that could print in a spool that is already loaded (lib/plate-colors.js colorSwaps)
  let swaps = [];
  function swapHtml(o) {
    swaps = colorSwaps(plates.layout, app.plate(), o).slice(0, 3); if (!swaps.length) return '';
    return swaps.map((s, i) => {
      const a = o.filaments[s.from], b = o.filaments[s.to], n = s.items.length, what = n === 1 ? short(s.items[0].model) : `${n} objects`;
      const why = [s.same ? `the same spool, with the settings of ${b.name}` : '', s.load ? `${a.name} is not loaded` : '', s.saved ? `about ${s.saved} fewer filament change${s.saved === 1 ? '' : 's'}` : '', s.chosen ? '' : 'no color was chosen'].filter(Boolean).join(' · ');
      return `<div class="sw"><i style="background:${esc(paintOf(a))}" title="${esc(a.name)}"></i>→<i style="background:${esc(paintOf(b))}" title="${esc(b.name)}"></i><span>${esc(what)} in ${esc(b.name)} (${esc(s.slot)})?<small>${esc(why)}</small></span><button data-pc="swap" data-i="${i}" title="Print ${esc(s.items.map(it => short(it.model)).join(', '))} in ${esc(b.name)}; Ctrl+Z undoes it">Swap</button></div>`;
    }).join('');
  }

  // the part of the Plates box for the current plate
  function html() {
    if (app.selected().length) loose.clear();
    const L = plates.layout, pi = app.plate(), o = opts(); if (!L?.plates[pi]) return ''; if (!o) return '<div class="dim">loading filaments…</div>';
    const r = plateColors(L, pi, o), sel = new Set(app.selected()), bad = new Set((r.colors.length > 1 ? r.warnings : []).filter(w => w.id).map(w => w.id));
    const totals = {}, seen = {}; for (const x of r.objects) totals[x.item.model] = (totals[x.item.model] || 0) + 1;
    const fm = app.faces.on();
    let h = `<div class="pcb"><span class="h">On plate ${pi + 1}</span>` + (sel.size > 1 ? `<button data-pc="pick">Color for ${sel.size} objects…</button>` : sel.size === 1 && !fm ? '<button data-pc="faces" title="Click single faces of this part in the 3D view and give them their own color">Color faces…</button>' : r.objects.length > 1 && !fm ? '<button class="ghost" data-pc="all" title="Select every object on this plate, to give them one color">Select all</button>' : '') + '</div>';
    if (!r.objects.length) return h + '<div class="dim">nothing on this plate yet</div>' + offHtml(o) + amsHtml(o, []);
    if (fm) h += `<div class="fm"><span>Click the faces of <b>${esc(short(fm.model))}</b> to color; click one again to let it go.</span><div class="pcb"><span>${fm.n} face${fm.n === 1 ? '' : 's'}</span><button data-pc="facepick"${fm.n ? '' : ' disabled'}>Color…</button><button class="ghost" data-pc="facedone">Done</button></div></div>`;
    // a model's painted faces, one row per color, under its first copy on the plate
    const regions = m => (L.paint?.[m] || []).filter(p => p.kind === 'colour').map(p => {
      const f = o.filaments[p.filament], n = p.faces.length, slot = loadedIn(f, o)?.slot, what = `${n} face${n === 1 ? '' : 's'}`;
      return `<div class="pcr reg" title="Painted on ${esc(m)}: the same on every copy of it"><button class="csw" data-pc="region" data-m="${esc(m)}" data-f="${esc(p.filament)}" style="background:${esc(paintOf(f))}" title="Pick another color for ${what === '1 face' ? 'this face' : 'these faces'}" aria-label="Color of ${what} of ${esc(short(m))}: ${esc(f?.name || p.filament)}"></button><span class="t"><b>${what}</b><small>${esc(f?.name || p.filament)}</small></span>${slot ? `<span class="slot">${esc(slot)}</span>` : ''}</div>`;
    }).join('');
    h += '<div class="pcl">' + r.objects.map(x => {
      const m = x.item.model, n = seen[m] = (seen[m] || 0) + 1, name = short(m) + (totals[m] > 1 ? ` ${n}` : ''), f = x.filament;
      const why = x.from === 'part' ? '' : x.from ? ` · from the ${levelName[x.from]}` : ' · default', slot = loadedIn(f, o)?.slot;
      return `<div class="pcr${sel.has(x.item) ? ' on' : ''}${x.item.with ? ' kid' : ''}" data-pc="row" data-i="${x.index}" title="${esc(m)}: click to select, Ctrl-click or Shift-click for several"><button class="csw${x.from === 'part' ? '' : ' def'}" data-pc="swatch" style="background:${esc(paintOf(f))}" title="Pick the color for ${esc(name)}" aria-label="Color of ${esc(name)}: ${esc(f?.name || x.id)}"></button><span class="t"><b>${esc(name)}</b><small>${esc(f?.name || x.id)}${why}</small></span>${bad.has(x.id) ? `<span class="w" title="${esc(r.warnings.filter(w => w.id === x.id).map(w => w.text).join('; '))}">⚠</span>` : ''}${slot ? `<span class="slot">${esc(slot)}</span>` : ''}</div>` + (n === 1 ? regions(m) : '');
    }).join('') + '</div>';
    const cs = r.colors;
    h += offHtml(o) + amsHtml(o, cs) + `<div class="pcs"><div>${cs.length} color${cs.length === 1 ? '' : 's'} · ${cs.length === 1 ? 'no filament changes' : r.changes || !r.more ? `about ${r.changes} filament change${r.changes === 1 ? '' : 's'}${r.more ? ', plus painted faces or supports' : ''}` : 'changes only for painted faces or supports'}</div>` +
      cs.map(c => `<div class="pcc" data-pc="color" data-id="${esc(c.id)}" title="${c.count ? 'Select every object in this color' : ''}"><i style="background:${esc(paintOf(c.filament))}"></i><span>${esc(c.filament?.name || c.id)}${c.count > 1 ? ` × ${c.count}` : ''}${c.count ? '' : c.painted ? ' (painted faces)' : ' (support interface)'}</span>${c.loaded ? `<span class="slot">${esc(c.loaded.slot)}${c.loaded.remain != null ? ` · ${c.loaded.remain}%` : ''}</span>` : ''}</div>`).join('') +
      swapHtml(o) + r.warnings.map(w => `<div class="pcw">⚠ ${esc(w.text)}</div>`).join('') + '</div>';
    return h;
  }

  // ---- the picker ----
  // target = { title, current, reset, resetTitle, set(id | null), at } picks a color for something else than whole objects
  // (faces); null = the selected objects
  let target = null;
  function renderPop() {
    const items = target ? [] : picked(), o = opts(), L = plates.layout; if ((!target && !items.length) || !o) return close();
    const own = new Set(items.map(it => it.settings?.filament || '')), cur = target ? target.current : own.size === 1 ? [...own][0] : null;
    const pi = app.plate(), up = target ? '' : L.plates[pi]?.settings?.filament || L.settings?.filament || o.defaultId;
    const keep = pop.querySelector('.l')?.scrollTop || 0;
    pop.innerHTML = `<div class="h"><span>Color for ${target ? esc(target.title) : items.length > 1 ? items.length + ' objects' : esc(short(items[0].model))}</span><button class="ghost" data-pc="close" title="Close (Esc)" aria-label="Close">×</button></div><div class="l">` +
      pickerGroups(Object.values(o.filaments), o).map(g => `<div><div class="g">${esc(g.type)}</div><div class="s">` + g.list.map(e => `<div class="c${cur === e.id ? ' on' : ''}${e.onHand ? ' have' : ''}"><button class="csw" data-pc="set" data-id="${esc(e.id)}" data-n="${esc([e.filament.name, e.loaded && `loaded in ${e.loaded.slot}${e.loaded.remain != null ? `, ${e.loaded.remain}% left` : ''}`, e.onHand && 'on hand'].filter(Boolean).join(' · '))}" style="background:${esc(paintOf(e.filament))}" aria-label="${esc(e.filament.name)}"></button>${e.loaded ? `<span class="slot">${esc(e.loaded.slot)}</span>` : ''}</div>`).join('') + '</div></div>').join('') +
      `</div><div class="n"></div><div class="f"><button class="ghost" data-pc="reset"${cur === '' ? ' disabled' : ''} title="${target ? 'Take the painted color off: they print in the color of the part' : `Use what the plate or project says: ${esc(o.filaments[up]?.name || up)}`}">${target ? 'Color of the part' : 'Same as plate'}</button><button class="ghost" data-pc="library" title="Find a filament by maker and color and add it to your library">Add to library…</button></div>`;
    pop.querySelector('.l').scrollTop = keep; say(null);
  }
  function say(b) {
    const o = opts(), items = target ? [target] : picked(), id = target ? target.current : items[0]?.settings?.filament;
    const n = pop.querySelector('.n'); if (n) n.textContent = b?.dataset.n || (items.length === 1 && id ? 'Now: ' + (o?.filaments[id]?.name || id) : 'Green dot = spool on hand. The tag is its AMS slot.');
  }
  function open(t = null) {
    target = t; if (!t && !picked().length) return;
    pop.classList.add('show'); renderPop();
    const b = (t?.at || box).getBoundingClientRect(), row = t?.at ? null : (box.querySelector('.pcr.reg.now') || box.querySelector('.pcr.on'))?.getBoundingClientRect(), h = pop.offsetHeight;
    pop.style.left = Math.max(8, Math.min(b.right + 8, innerWidth - pop.offsetWidth - 8)) + 'px';
    pop.style.top = Math.max(60, Math.min(row?.top ?? b.top, innerHeight - h - 40)) + 'px';
    (pop.querySelector('.c.on button') || pop.querySelector('.csw'))?.focus({ preventScroll: true });
    refresh(true);
  }
  const close = () => { pop.classList.remove('show'); target = null; };

  box.addEventListener('click', e => {
    const el = e.target.closest('[data-pc]'); if (!el) return;
    const items = plates.layout?.plates[app.plate()]?.items || [], act = el.dataset.pc;
    if (act === 'pick') return open();
    if (act === 'all') return app.select(items.slice());
    if (act === 'color') { const o = opts(), ids = o && plateColors(plates.layout, app.plate(), o).objects.filter(x => x.id === el.dataset.id).map(x => x.item); if (ids?.length) app.select(ids); return; }
    if (act === 'tray') { if (!el.dataset.id) app.openLibrary(); else if (picked().length) setFilament(el.dataset.id); return; }
    if (act === 'swap') { const s = swaps[+el.dataset.i]; if (s) app.setFilamentOn(s.items, s.to); return; }
    if (act === 'faces') return app.faces.start(app.selected()[0]);
    if (act === 'facedone') return app.faces.stop();
    if (act === 'facepick') return open(app.faces.target());
    if (act === 'region') { const { m, f } = el.dataset, x = plates.layout.paint?.[m]?.find(p => p.kind === 'colour' && p.filament === f); if (x) { for (const q of box.querySelectorAll('.reg')) q.classList.toggle('now', q.contains(el)); open({ title: `${x.faces.length} face${x.faces.length === 1 ? '' : 's'} of ${short(m)}`, current: f, set: id => app.paintFaces(m, x.faces, id) }); } return; }
    if (!act || (el.closest('.reg'))) return;
    if (act === 'putall') return app.place([...loose]);
    if (el.closest('.off')) return offClick(e, act, el.closest('.pcr')?.dataset.m);
    const row = el.closest('.pcr'), i = +row.dataset.i, it = items[i], sel = app.selected(); if (!it) return;
    if (act === 'swatch') { if (!sel.includes(it)) app.select([it]); lastRow = i; return open(); }
    if (e.shiftKey && items[lastRow]) app.select([...new Set([...sel, ...items.slice(Math.min(i, lastRow), Math.max(i, lastRow) + 1)])]);
    else if (e.ctrlKey || e.metaKey) app.select(sel.includes(it) ? sel.filter(x => x !== it) : [...sel, it]);
    else app.select([it]);
    lastRow = i;
  });
  function offClick(e, act, m) {
    const names = offParts().map(x => x.model); if (!names.includes(m)) return;
    if (act === 'put') return app.place([m]);
    if (act === 'offswatch') { if (!loose.has(m)) pickLoose([m]); lastOff = m; return open(); }
    if (e.shiftKey && names.includes(lastOff)) { const [a, b] = [names.indexOf(m), names.indexOf(lastOff)].sort((a, b) => a - b); pickLoose([...new Set([...loose, ...names.slice(a, b + 1)])]); }
    else if (e.ctrlKey || e.metaKey) pickLoose(loose.has(m) ? [...loose].filter(x => x !== m) : [...loose, m]);
    else pickLoose([m]);
    lastOff = m;
  }
  // drag a part (or the selected ones) onto a plate in the 3D view; index.html draws where it lands and puts it there
  let dragging = null;
  box.addEventListener('dragstart', e => {
    const m = e.target.closest?.('.off .pcr')?.dataset.m; if (!m) return;
    dragging = loose.has(m) ? [m, ...[...loose].filter(x => x !== m)] : [m];
    e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('application/x-shapes-part', m); box.querySelector('.off')?.classList.add('drag');
  });
  document.addEventListener('dragover', e => { if (dragging && app.dragOver(dragging[0], e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; } });
  document.addEventListener('drop', e => { if (!dragging) return; const list = dragging, at = app.dragOver(list[0], e); if (at) { e.preventDefault(); dragging = null; app.dragOver(null); app.place(list, at); } });   // (the row is gone after this, so no dragend comes)
  document.addEventListener('dragend', () => { if (!dragging) return; dragging = null; app.dragOver(null); app.redraw(); });
  pop.addEventListener('click', e => {
    const el = e.target.closest('[data-pc]'); if (!el) return; const act = el.dataset.pc;
    if (act === 'close') close();
    else if (act === 'set') { if (target) target.set(el.dataset.id); else setFilament(el.dataset.id); close(); }
    else if (act === 'reset') { if (target) target.set(null); else setFilament(null); close(); }
    else if (act === 'library') { const t = target; close(); app.openLibrary(t && { label: t.title, set: t.set }); }
  });
  for (const ev of ['pointerover', 'focusin']) pop.addEventListener(ev, e => say(e.target.closest('[data-pc=set]')));
  addEventListener('pointerdown', e => { if (pop.classList.contains('show') && !pop.contains(e.target)) close(); }, true);
  addEventListener('keydown', e => { if (e.key === 'Escape' && pop.classList.contains('show')) { e.stopImmediatePropagation(); e.preventDefault(); close(); } }, true);

  return { html, refresh, close, pickFor: open, loose: () => [...loose], clear: () => loose.clear() };
}
