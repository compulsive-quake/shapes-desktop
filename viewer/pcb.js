// The PCB tab: the project's wiring (wiring.json) laid out on perfboard by lib/pcb-core.js. Shows the board size and the
// standard board it fits, the board-mountable parts where they sit, the solder lines between holes, jumper wires, soldered
// leads (pins without a hole) and the pads where off-board parts' leads go in. Component side or solder side (mirrored, as
// you see it while soldering). Optional parts are ticked in or out of the build here and in the Wiring tab alike (the
// part's "off" in wiring.json); "Another layout" picks the next seed ("pcb": { "seed" } in wiring.json).
import { normalizeWiring } from '/lib/wiring-core.js';
import { layoutBoard, checkBoard, PITCH, BOARDS } from '/lib/pcb-core.js';

const esc = t => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const P = 26;   // px per hole
const CSS = `
#pcb{position:fixed;top:var(--viewtop);left:var(--railw);right:var(--chatw);bottom:var(--footh);display:none;background:#171a1f;z-index:1}
body.pcbmode #pcb{display:flex}
body.pcbmode #viewtools,body.pcbmode #piecebox,body.pcbmode #pinlbls,body.pcbmode #mlabels,body.pcbmode #history{display:none!important}
body.leftdock #pcb{left:var(--leftw)}
#pcb .pside{width:270px;flex:none;overflow-y:auto;border-right:1px solid #2a2f37;padding:10px;font-size:12.5px;display:flex;flex-direction:column;gap:6px;box-sizing:border-box}
#pcb .ph{font-size:10.5px;color:#6b7480;text-transform:uppercase;letter-spacing:.05em;margin-top:8px}
#pcb .big{font-size:15px;font-weight:600}#pcb .mut{color:#8f99a6;font-size:11.5px;line-height:1.4}
#pcb ul{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:1px}
#pcb li{display:flex;align-items:center;gap:6px;padding:3px 4px;border-radius:4px;line-height:1.3}
#pcb li[data-net],#pcb li[data-block]{cursor:pointer}#pcb li[data-net]:hover,#pcb li[data-block]:hover,#pcb li.sel{background:#22324a}
#pcb li.off span{text-decoration:line-through;color:#6b7480}
#pcb .sw{width:12px;height:4px;border-radius:2px;flex:none}
#pcb .tag{font-size:10px;color:#e0c06a;border:1px solid #6a5a30;border-radius:3px;padding:0 4px;flex:none}
#pcb .btns{display:flex;gap:4px;flex-wrap:wrap}#pcb button{font-size:12px;padding:4px 9px}#pcb button.on{background:#3b5f8f}
#pcb .warn{color:#e0a86a;font-size:12px;white-space:pre-wrap}
#pcb .card{background:#1f242b;border-radius:8px;padding:8px;display:flex;flex-direction:column;gap:5px}
#pcb .card img{height:64px;max-width:120px;object-fit:contain;background:#fff;border-radius:4px;cursor:zoom-in}
#pcb .pmain{flex:1;position:relative;min-width:0;display:flex;flex-direction:column}
#pcb svg{flex:1;width:100%;min-height:0;display:block;user-select:none}
#pcb .pinfo{flex:none;padding:6px 12px;border-top:1px solid #2a2f37;font-size:12.5px;color:#cfd6df;min-height:18px}
#pcb .pempty{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:10px;color:#8f99a6;text-align:center;padding:30px}
.psvg .board{fill:#2f5d3a;stroke:#1c3a24;stroke-width:2}.psvg.solder .board{fill:#b8874a;stroke:#7a5428}
.psvg .hole{fill:#d8b36a;stroke:#8a6a2a;stroke-width:.8}.psvg .hole i{}
.psvg .drill{fill:#14171c}
.psvg .body{fill:#1d2430cc;stroke:#6aa0e0;stroke-width:1.5}.psvg .body.lead{fill:#3a2f1ccc;stroke:#e0a040}.psvg.solder .body{fill:none;stroke-dasharray:5 4}
.psvg .body.sel{stroke:#fff;stroke-width:2.5}
.psvg .bname.lname{fill:#e0c06a;font-size:11px;paint-order:stroke;stroke:#14171c;stroke-width:3px}.psvg .bname{fill:#e6edf3;font:600 12px system-ui;pointer-events:none}.psvg .pinlbl{fill:#e6edf3;font:9.5px system-ui;pointer-events:none;paint-order:stroke;stroke:#14171c;stroke-width:3px}
.psvg .pin{stroke-width:2.5}
.psvg .trace{stroke:#e8ecf0;stroke-linecap:round;fill:none}.psvg .tcore{stroke-linecap:round;fill:none}
.psvg:not(.solder) .tr{opacity:.45}
.psvg .jumper{fill:none;stroke-width:3;stroke-dasharray:7 4;stroke-linecap:round}
.psvg .fly{fill:none;stroke-width:1.8;stroke-dasharray:3 3}
.psvg .dim{opacity:.12}
.psvg [data-block]{cursor:grab}.psvg.dragging,.psvg.dragging [data-block]{cursor:grabbing}.psvg .body.pinned{stroke-width:2.2}.psvg .body.clash{stroke:#ff6b5e;fill:#4a1f1fcc}
.psvg .pinmark{font-size:11px;pointer-events:none}.psvg .outside{fill:#0006}
#pcb select{width:100%;background:#0f1216;color:#e6edf3;border:1px solid #2f3640;border-radius:6px;padding:4px 6px;font-size:12px}
#pcb .pal{display:flex;flex-direction:column;gap:2px;max-height:180px;overflow:auto}#pcb .pal div{padding:3px 6px;border-radius:4px;background:#1f242b;cursor:grab;font-size:12px}#pcb .pal div:hover{background:#22324a}
#pcb.dropping .pmain{outline:2px dashed #6aa0e0;outline-offset:-6px}
`;

export function initPcb(host) {
  // host: { api(path, opts), lib(path), project(), status(text), ask(text), lightbox(src) }
  const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
  const root = document.getElementById('pcb');
  root.innerHTML = `<aside class="pside"></aside><div class="pmain"><svg class="psvg"></svg><div class="pinfo"></div><div class="pempty"></div></div>`;
  const side = root.querySelector('.pside'), svg = root.querySelector('svg'), info = root.querySelector('.pinfo'), empty = root.querySelector('.pempty');
  const S = { on: false, project: '', mtime: -1, libM: -1, bM: -1, raw: null, comps: {}, d: null, b: null, key: '', solder: false, hot: null, sel: null, cards: new Map(), problems: [], boards: [], cur: '', lib: null };
  const curBoard = () => S.boards.find(b => b.name === S.cur) || null;

  async function load() {
    const project = host.project(); if (!project) return;
    try {
      const gen = S.gen = (S.gen || 0) + 1;   // a newer load, pick or edit makes this answer stale
      const [r, bs] = await Promise.all([host.api(`/${project}/wiring`), host.api(`/${project}/boards`).catch(() => ({ boards: [], mtime: 0 }))]);
      if (host.project() !== project || gen !== S.gen) return;
      if (S.project !== project) { S.project = project; S.sel = null; S.cur = localStorage.getItem('pcbboard:' + project) || ''; }
      S.boards = bs.boards.filter(b => !b.error); S.bM = bs.mtime;
      if (S.cur && !curBoard()) S.cur = '';
      S.mtime = r.mtime; S.raw = r.wiring; S.comps = r.components;
      S.d = normalizeWiring(S.raw, S.comps);
      // the layout takes a second: only redo it when what it depends on changed
      const cb = curBoard();
      const key = JSON.stringify([S.raw?.parts?.map(p => [p.id, p.component, p.off]), S.raw?.wires, S.raw?.links, S.d.pcb.seed, S.comps, cb && [cb.size, cb.only, cb.place, cb.fixed, cb.seed]]);
      if (key !== S.key) {
        info.textContent = 'laying out the board…'; await new Promise(r => setTimeout(r, 30));
        S.b = cb ? layoutBoard(S.d, cb.seed, { only: cb.only, size: cb.size, place: cb.place, fixed: cb.fixed, manual: true }) : layoutBoard(S.d);
        S.problems = checkBoard(S.b); S.key = key;
      }
      render();
    } catch (e) { host.status(' pcb: ' + e.message); }
  }
  // change wiring.json (an optional part in / out, another layout seed); 409 = changed on disk: reload, nothing lost
  async function save(fn) {
    if (!S.raw) return;
    const raw = JSON.parse(JSON.stringify(S.raw)); fn(raw);
    try { const r = await host.api(`/${S.project}/wiring?base=${S.mtime}`, { method: 'PUT', body: JSON.stringify(raw) }); S.mtime = r.mtime; }
    catch (e) { host.status(' wiring not saved: ' + e.message); }
    load();
  }

  // ---- saved boards (lib/boards.js): every edit saves the file; Copy makes a revision to try something else ----
  const placeOf = b => Object.fromEntries(b.blocks.map(x => [x.id, [x.x, x.y, x.q || 0]]));
  const pick = name => { S.gen = (S.gen || 0) + 1; S.cur = name; localStorage.setItem('pcbboard:' + S.project, name); S.key = ''; };
  async function putBoard(name, data) {
    try { const r = await host.api(`/${S.project}/boards?name=${encodeURIComponent(name)}`, { method: 'PUT', body: JSON.stringify(data) }); return r.board; }
    catch (e) { host.status(' board not saved: ' + e.message); return null; }
  }
  const nextName = base => { let n = 1; while (S.boards.some(b => b.name === `${base}-${n}`)) n++; return `${base}-${n}`; };
  // the board being edited: the shown saved one, or a new one made from the automatic layout (so a drag never loses it)
  async function editable() {
    let b = curBoard(); if (b) return { ...b };
    const lay = S.b, size = lay.board ? { cols: Math.max(lay.board.cols, lay.cols), rows: Math.max(lay.board.rows, lay.rows) } : { cols: lay.cols + 2, rows: lay.rows + 2 };
    if (lay.board && lay.cols > lay.board.cols) [size.cols, size.rows] = [lay.board.rows, lay.board.cols];   // the board turned to fit
    const name = nextName('board');
    b = await putBoard(name, { title: 'Board ' + name.split('-').pop(), size, place: placeOf(lay), fixed: [], seed: S.d.pcb.seed || 1 });
    if (!b) return null;
    S.boards.push(b); pick(name); host.status(` saved as ${b.title} (boards/${name}.json)`);
    return { ...b };
  }
  async function editBoard(fn) {
    const b = await editable(); if (!b) return;
    if (S.b?.blocks.length) b.place = { ...b.place, ...placeOf(S.b) };   // where everything is now, so a change never moves the rest
    fn(b);
    S.gen = (S.gen || 0) + 1; const saved = await putBoard(b.name, b); if (!saved) return;
    S.boards = S.boards.map(x => x.name === saved.name ? saved : x); S.key = ''; load();
  }

  const kinds = () => S.d?.kinds || {};
  const color = net => (kinds()[S.b.nets[net]?.kind] || kinds().gpio || { color: '#a9e34b' }).color;
  function render() {
    if (!S.on) return;
    renderSide(); renderSvg();
  }
  function renderSvg() {
    const b = S.b;
    const none = !b || !b.blocks.length;
    empty.style.display = none ? 'flex' : 'none';
    empty.innerHTML = none ? (S.raw ? `<div>Nothing in this project's wiring goes on a board: no part in the build has a PCB footprint in the library.</div><button class="e-ask">Ask Claude to add footprints…</button>`
      : `<div>This project has no wiring diagram yet; the board is made from it.</div>`) : '';
    if (none) { svg.innerHTML = ''; info.textContent = ''; return; }
    const sx = x => (S.solder ? b.cols - 1 - x : x) * P + P, sy = y => y * P + P;
    const W = (b.cols + 1) * P, H = (b.rows + 1) * P;
    svg.setAttribute('viewBox', `${-P} ${-P} ${W + 2 * P} ${H + 2 * P}`); svg.classList.toggle('solder', S.solder);
    let s = `<rect x="${P / 2}" y="${P / 2}" width="${b.cols * P}" height="${b.rows * P}" rx="6" class="board"/>`;
    for (let y = 0; y < b.rows; y++) for (let x = 0; x < b.cols; x++) s += `<circle cx="${sx(x)}" cy="${sy(y)}" r="4.2" class="hole"/><circle cx="${sx(x)}" cy="${sy(y)}" r="1.8" class="drill"/>`;
    const net = n => ` data-net="${n}"`;
    // the parts (outlines on the solder side: they are on the other side of the board)
    const cb = curBoard(), clash = new Set();
    b.blocks.forEach((p, i) => { if (b.size && (p.x < 0 || p.y < 0 || p.x + p.rw > b.cols || p.y + p.rh > b.rows)) clash.add(p.id);
      b.blocks.slice(i + 1).forEach(q => { if (p.x < q.x + q.rw && q.x < p.x + p.rw && p.y < q.y + q.rh && q.y < p.y + p.rh) { clash.add(p.id); clash.add(q.id); } }); });
    const bodies = b.blocks.map(bl => {
      const x0 = S.solder ? b.cols - bl.x - bl.rw : bl.x, pinned = cb?.fixed.includes(bl.id);
      return `<g data-block="${esc(bl.id)}"><rect x="${x0 * P + P / 2 + 2}" y="${bl.y * P + P / 2 + 2}" width="${bl.rw * P - 4}" height="${bl.rh * P - 4}" rx="4" class="body${bl.lead ? ' lead' : ''}${S.sel === bl.id ? ' sel' : ''}${pinned ? ' pinned' : ''}${clash.has(bl.id) ? ' clash' : ''}"><title>${esc(bl.name + (bl.lead ? ': solder pads for its leads' : '') + (bl.comp.pcb?.note ? '\n' + bl.comp.pcb.note : ''))}</title></rect>${pinned ? `<text x="${x0 * P + P / 2 + 5}" y="${bl.y * P + P / 2 + 14}" class="pinmark">📌</text>` : ''}</g>`;
    }).join('');
    const traces = b.traces.map(t => t.segs.length ? `<g class="tr"${net(t.net)}><path d="${t.segs.map(g => `M${sx(g[0])},${sy(g[1])}L${sx(g[2])},${sy(g[3])}`).join('')}" class="trace" stroke-width="9"/><path d="${t.segs.map(g => `M${sx(g[0])},${sy(g[1])}L${sx(g[2])},${sy(g[3])}`).join('')}" class="tcore" stroke="${color(t.net)}" stroke-width="3"/></g>` : '').join('');
    if (S.solder) s += bodies + traces; else s += traces + bodies;
    for (const bl of b.blocks) for (const h of bl.holes) {
      const right = S.solder ? h.x < bl.x + bl.rw / 2 : h.x >= bl.x + bl.rw / 2, horiz = bl.rh === 1 && bl.rw > 1;
      s += `<g${h.net >= 0 ? net(h.net) : ''}><circle cx="${sx(h.x)}" cy="${sy(h.y)}" r="6" class="pin" fill="${h.net >= 0 ? color(h.net) : '#3a414a'}" stroke="#14171c"><title>${esc(`${bl.name}: ${h.label}${h.net >= 0 ? '\n' + S.b.nets[h.net].label : '\n(not connected)'}`)}</title></circle>` +
        (horiz ? `<text x="${sx(h.x)}" y="${sy(h.y) - 9}" text-anchor="middle" class="pinlbl">${esc(h.label.replace(/\s*\(.*\)/, ''))}</text>`
          : `<text x="${sx(h.x) + (right ? -9 : 9)}" y="${sy(h.y) + 3.5}" text-anchor="${right ? 'end' : 'start'}" class="pinlbl">${esc(h.label.replace(/\s*\(.*\)/, ''))}</text>`) + '</g>';
    }
    for (const bl of b.blocks) {
      const x0 = S.solder ? b.cols - bl.x - bl.rw : bl.x, cx = x0 * P + P / 2 + bl.rw * P / 2;
      const at = cx < W / 3 ? ['start', x0 * P + P / 2] : cx > W * 2 / 3 ? ['end', (x0 + bl.rw) * P + P / 2] : ['middle', cx];   // names near an edge read inwards
      s += bl.lead ? `<text x="${at[1]}" y="${bl.y * P + P / 2 - (bl.rh === 1 ? 16 : 4)}" text-anchor="${at[0]}" class="bname lname">${esc(bl.name)}</text>`
        : `<text x="${cx}" y="${bl.y * P + P / 2 + bl.rh * P / 2 + 4}" text-anchor="middle" class="bname">${esc(bl.name)}</text>`;
    }
    for (const j of b.jumpers) {
      const [x1, y1, x2, y2] = [sx(j.a[0]), sy(j.a[1]), sx(j.b[0]), sy(j.b[1])], mx = (x1 + x2) / 2 - (y2 - y1) * 0.2, my = (y1 + y2) / 2 + (x2 - x1) * 0.2;
      s += `<g${net(j.net)}><path d="M${x1},${y1} Q${mx},${my} ${x2},${y2}" class="jumper" stroke="${color(j.net)}"><title>${esc('Jumper wire (insulated, on the component side): ' + S.b.nets[j.net].label)}</title></path></g>`;
    }
    for (const f of b.flies) {
      if (!f.to) continue;
      const bl = b.blocks.find(x => x.id === f.block), x1 = sx(f.from[0]), y1 = sy(f.from[1]), x2 = sx(f.to[0]), y2 = sy(f.to[1]);
      s += `<g${net(f.net)}><path d="M${x1},${y1} L${x2},${y2}" class="fly" stroke="${color(f.net)}"><title>${esc(`Soldered lead: ${bl?.name} ${f.label} (no hole for it) → this hole. ${S.b.nets[f.net].label}`)}</title></path><circle cx="${x2}" cy="${y2}" r="3" fill="${color(f.net)}"/>` +
        // the pad itself: a small square (on the underside of the part), named
        `<rect x="${x1 - 4}" y="${y1 - 4}" width="8" height="8" rx="1.5" fill="${color(f.net)}" stroke="#14171c"><title>${esc(`${bl?.name} ${f.label}: pad without a hole${bl?.comp.pcb?.pads?.[f.pin] ? ' (position approximate)' : ' (position unknown: drawn at the middle of the part)'}`)}</title></rect>` +
        `<text x="${x1}" y="${y1 - 7}" text-anchor="middle" class="pinlbl">${esc(f.label.replace(/\s*\(.*\)/, ''))}</text></g>`;
    }
    svg.innerHTML = s;
    hot();
    info.innerHTML = `<span class="mut">${S.solder ? 'Solder side (mirrored, as you see it while soldering): the light lines are solder bridges between neighbouring holes.' : 'Component side: parts on top, solder lines (faint) underneath.'} Dashed curves: jumper wires; dotted: soldered leads from pins that have no hole. Hover anything to see its net.</span>`;
  }
  function hot() {
    for (const el of svg.querySelectorAll('[data-net]')) el.classList.toggle('dim', S.hot !== null && el.dataset.net !== String(S.hot));
    for (const el of side.querySelectorAll('li[data-net]')) el.classList.toggle('sel', el.dataset.net === String(S.hot));
  }
  function renderSide() {
    const b = S.b, d = S.d; if (!d) { side.innerHTML = ''; return; }
    const mm = n => (n * PITCH).toFixed(1), opt = d.parts.filter(p => p.optional);
    const offParts = d.parts.filter(p => !p.off && !p.comp.pcb);
    const len = b ? b.traces.reduce((a, t) => a + t.segs.length, 0) : 0;
    const cb = curBoard(), pcbParts = d.parts.filter(p => !p.off && p.comp.pcb);
    const sizeVal = cb?.size ? (BOARDS.find(x => x.cols === cb.size.cols && x.rows === cb.size.rows)?.name || `${cb.size.cols}x${cb.size.rows}`) : '';
    const palette = S.lib ? S.lib.filter(c => c.pcb) : null;
    side.innerHTML =
      `<div class="ph">Boards</div><select class="bsel" title="Saved boards are files in boards/: each one its own layout, size and parts"><option value="">Automatic (from the wiring)</option>${S.boards.map(x => `<option value="${esc(x.name)}"${x.name === S.cur ? ' selected' : ''}>${esc(x.title || x.name)}${x.size ? ` · ${x.size.cols}x${x.size.rows}` : ''}</option>`).join('')}</select>` +
      `<div class="btns">${cb ? '<button class="ghost b-copy" title="Save a copy to try something else">Copy</button><button class="ghost b-ren">Rename</button><button class="ghost b-del" title="Delete this board (second click)">Delete</button>' : `<button class="ghost b-new" title="Save this layout as a board you can move parts on">Save as a board</button>`}</div>` +
      (cb ? `<div class="mut">Drag parts to move them (they snap to the holes and stay put 📌), R turns the selected one. Every change is saved.</div>` +
        `<div class="ph">Size</div><select class="b-size">${BOARDS.map(x => `<option value="${x.name}"${x.name === sizeVal ? ' selected' : ''}>${x.name} (${x.cols} x ${x.rows} holes)</option>`).join('')}<option value="custom"${BOARDS.some(x => x.name === sizeVal) ? '' : ' selected'}>${BOARDS.some(x => x.name === sizeVal) ? 'Custom…' : `Custom: ${cb.size.cols} x ${cb.size.rows} holes`}</option></select>` +
        `<div class="btns"><button class="b-auto" title="Arrange the parts that are not pinned (📌) for short solder lines">Auto arrange</button>${cb.fixed.length ? '<button class="ghost b-unpin">Unpin all</button>' : ''}<button class="ghost b-turn" title="Swap columns and rows">Turn board</button></div>` +
        `<div class="ph">Parts on this board</div><ul>${pcbParts.map(p => `<li title="${esc(p.comp.name)}"><label style="display:flex;gap:6px;align-items:center;cursor:pointer"><input type="checkbox" data-only="${esc(p.id)}"${!cb.only || cb.only.includes(p.id) ? ' checked' : ''}><span>${esc(p.name)}</span></label></li>`).join('')}</ul><div class="mut">Unticked parts are mounted elsewhere (e.g. on the head): their wires get solder pads here.</div>` +
        `<div class="ph">Add from the library</div>${palette ? (palette.length ? `<div class="pal">${palette.map(c => `<div draggable="true" data-comp="${esc(c.id)}" title="Drag onto the board (adds it to the wiring too)">${esc(c.name)}</div>`).join('')}</div>` : '<div class="mut">No library part has a perfboard footprint yet.</div>') : '<div class="mut">loading…</div>'}`
      : '') +
      (b?.blocks.length ? `<div class="ph">Board</div><div class="big">${b.cols} x ${b.rows} holes</div><div class="mut">${mm(b.cols)} x ${mm(b.rows)} mm at ${PITCH} mm pitch` +
        `<br>${b.board ? `fits a <b>${b.board.name}</b> perfboard (${b.board.cols} x ${b.board.rows} holes)` : `bigger than a ${BOARDS.at(-1).name} board`}` +
        `<br>${len} solder bridges, ${b.jumpers.length} jumper wire${b.jumpers.length === 1 ? '' : 's'}, ${b.flies.length} soldered lead${b.flies.length === 1 ? '' : 's'}</div>` +
        `<div class="btns"><button class="v-top${S.solder ? '' : ' on'}">Component side</button><button class="v-sol${S.solder ? ' on' : ''}">Solder side</button></div>` +
        `<div class="btns"><button class="ghost v-next" title="Work out another layout (layout ${d.pcb.seed}); the pick is saved in wiring.json">Another layout</button>${d.pcb.seed !== 1 ? '<button class="ghost v-first">First layout</button>' : ''}<button class="ghost v-ask">Ask Claude…</button></div>` : '') +
      (opt.length ? `<div class="ph">Optional parts</div><ul>${opt.map(p => `<li class="${p.off ? 'off' : ''}" title="${esc(p.note || p.comp.name)}"><label style="display:flex;gap:6px;align-items:center;cursor:pointer"><input type="checkbox" data-opt="${esc(p.id)}" ${p.off ? '' : 'checked'}><span>${esc(p.name)}</span></label></li>`).join('')}</ul><div class="mut">Unticked = left out of the build: off the board and out of the wiring diagram, and the wires they stood in for come back.</div>` : '') +
      (b?.blocks.length ? `<div class="ph">On the board</div><ul>${b.blocks.filter(x => !x.lead).map(x => `<li data-block="${esc(x.id)}" class="${S.sel === x.id ? 'sel' : ''}"><span>${esc(x.name)}</span>${d.parts.find(p => p.id === x.part)?.optional ? '<span class="tag">optional</span>' : ''}</li>`).join('')}</ul>` +
        `<div class="ph">Solder pads for off-board parts</div><ul>${b.blocks.filter(x => x.lead).map(x => `<li data-block="${esc(x.id)}" class="${S.sel === x.id ? 'sel' : ''}"><span>${esc(x.name)}</span><span class="mut">${x.holes.length} pad${x.holes.length === 1 ? '' : 's'}</span></li>`).join('')}</ul>` : '') +
      (S.sel ? cardHtml() : '') +
      (b?.nets.length ? `<div class="ph">Connections (hover)</div><ul>${b.nets.map(n => `<li data-net="${n.id}"><span class="sw" style="background:${color(n.id)}"></span><span class="mut" style="color:#cfd6df">${esc(n.label)}</span></li>`).join('')}</ul>` : '') +
      (b?.offWires.length ? `<div class="ph">Wired off the board</div><ul>${b.offWires.map(w => `<li><span class="mut">${esc(w.label)}</span></li>`).join('')}</ul>` : '') +
      (offParts.length ? `<div class="ph">Not board-mounted</div><div class="mut">${offParts.map(p => esc(p.name) + (p.comp.pcb === null ? ' <span class="tag" title="the library entry has no &quot;pcb&quot; yet">not marked</span>' : '')).join(', ')}</div>` : '') +
      (S.problems.length ? `<div class="warn">${esc(S.problems.join('\n'))}</div>` : '');
  }
  function cardHtml() {
    const bl = S.b?.blocks.find(x => x.id === S.sel); if (!bl) return '';
    const id = bl.comp.id, c = S.cards.get(id);
    if (!c) { S.cards.set(id, 'loading'); host.lib('/' + encodeURIComponent(id)).then(r => { S.cards.set(id, r); renderSide(); }).catch(() => S.cards.delete(id)); }
    const imgs = (c && c !== 'loading' ? c.files : []).filter(f => /\.(png|jpe?g|webp|gif|svg)$/i.test(f.name)).slice(0, 4);
    const url = f => `/library/${encodeURIComponent(id)}/${encodeURIComponent(f.name)}`;
    return `<div class="card"><b>${esc(bl.name)}</b><div class="mut">${esc(bl.lead ? `Not board-mounted: solder its leads into these pads (${bl.holes.map(h => h.label).join(', ')}).` : bl.comp.pcb?.note || '')}</div>` +
      (imgs.length ? `<div class="btns">${imgs.map(f => `<img src="${url(f)}" data-src="${url(f)}" title="${esc(f.caption || f.kind)}">`).join('')}</div>` : '') +
      (bl.flies.length ? `<div class="mut">Soldered leads (no hole): ${esc(bl.flies.map(f => f.label).join(', '))}</div>` : '') + '</div>';
  }

  side.addEventListener('change', async e => {
    const t = e.target;
    if (t.matches('.bsel')) { pick(t.value); S.sel = null; return load(); }
    if (t.matches('.b-size')) {
      let size = BOARDS.find(x => x.name === t.value);
      if (!size) { const v = prompt('Board size in holes, columns x rows (e.g. 24 x 30):', `${S.b.cols} x ${S.b.rows}`); const m = v && v.match(/(\d+)\s*[x×*, ]\s*(\d+)/); if (!m) return render(); size = { cols: +m[1], rows: +m[2] }; }
      return editBoard(b => { b.size = { cols: size.cols, rows: size.rows }; });
    }
    if (t.dataset.only) return editBoard(b => {
      const all = S.d.parts.filter(p => !p.off && p.comp.pcb).map(p => p.id), on = new Set(b.only || all);
      if (t.checked) on.add(t.dataset.only); else on.delete(t.dataset.only);
      b.only = all.every(id => on.has(id)) ? null : [...on];
      delete b.place[t.dataset.only]; delete b.place['lead:' + t.dataset.only]; b.fixed = b.fixed.filter(x => x !== t.dataset.only && x !== 'lead:' + t.dataset.only);
    });
  });
  side.addEventListener('change', e => { const id = e.target.dataset.opt; if (id) save(raw => { const p = raw.parts.find(p => p.id === id); if (p) p.off = !e.target.checked; }); });
  side.addEventListener('click', async e => {
    const t = e.target;
    if (t.closest('.v-top')) { S.solder = false; return render(); }
    if (t.closest('.v-sol')) { S.solder = true; return render(); }
    if (t.closest('.v-next')) return save(raw => { raw.pcb = { ...raw.pcb, seed: (S.d.pcb.seed || 1) + 1 }; });
    if (t.closest('.v-first')) return save(raw => { raw.pcb = { ...raw.pcb, seed: 1 }; });
    if (t.closest('.v-ask')) return host.ask('On the PCB (perfboard) layout' + (curBoard() ? ` (board projects/${S.project}/boards/${S.cur}.json, format in lib/boards.js)` : '') + ': ');
    if (t.closest('.b-new')) { await editable(); return load(); }
    if (t.closest('.b-copy')) {
      const cb = curBoard(), name = nextName(cb.name.replace(/-\d+$/, '')), title = prompt('Name of the copy:', (cb.title || cb.name) + ' copy'); if (title === null) return;
      const nb = await putBoard(name, { ...cb, place: { ...cb.place, ...placeOf(S.b) }, title }); if (nb) { S.boards.push(nb); pick(name); load(); } return;
    }
    if (t.closest('.b-ren')) { const cb = curBoard(), title = prompt('Board name:', cb.title || cb.name); if (title) editBoard(b => { b.title = title.slice(0, 80); }); return; }
    if (t.closest('.b-del')) {
      const btn = t.closest('.b-del'); if (btn.dataset.arm !== '1') { btn.dataset.arm = '1'; btn.textContent = 'Delete?'; return; }
      await host.api(`/${S.project}/boards?name=${encodeURIComponent(S.cur)}`, { method: 'DELETE' }).catch(() => {}); S.boards = S.boards.filter(b => b.name !== S.cur); pick(''); return load();
    }
    if (t.closest('.b-unpin')) return editBoard(b => { b.fixed = []; });
    if (t.closest('.b-turn')) return editBoard(b => { b.size = { cols: b.size.rows, rows: b.size.cols }; b.place = Object.fromEntries(Object.entries(b.place).map(([k, [x, y, q]]) => { const bl = S.b.blocks.find(z => z.id === k); return [k, [S.b.rows - y - (bl?.rh || 1), x, (q + 1) % 4]]; })); });
    if (t.closest('.b-auto')) {
      info.textContent = 'arranging…'; await new Promise(r => setTimeout(r, 30));
      return editBoard(b => { b.seed = (b.seed || 1) + 1; const lay = layoutBoard(S.d, b.seed, { only: b.only, size: b.size, place: b.place, fixed: b.fixed }); b.place = placeOf(lay); });
    }
    if (t.dataset.src) return host.lightbox(t.dataset.src);
    const li = t.closest('li[data-block]'); if (li) { S.sel = S.sel === li.dataset.block ? null : li.dataset.block; render(); }
  });
  side.addEventListener('pointerover', e => { const n = e.target.closest('li[data-net]')?.dataset.net; const v = n === undefined ? null : Number(n); if (v !== S.hot) { S.hot = v; hot(); } });
  side.addEventListener('pointerleave', () => { if (S.hot !== null) { S.hot = null; hot(); } });
  svg.addEventListener('pointerover', e => {
    const n = e.target.closest('[data-net]')?.dataset.net, v = n === undefined ? null : Number(n);
    if (v !== S.hot) { S.hot = v; hot(); info.innerHTML = v === null ? info.innerHTML : `<span class="sw" style="display:inline-block;width:14px;height:4px;background:${color(v)}"></span> ${esc(S.b.nets[v].label)}`; }
  });
  svg.addEventListener('pointerleave', () => { if (S.hot !== null) { S.hot = null; hot(); } });
  svg.addEventListener('click', e => { if (S.dragged) { S.dragged = false; return; } const g = e.target.closest('[data-block]'); S.sel = g && S.sel !== g.dataset.block ? g.dataset.block : null; render(); });
  // drag a part: it snaps to the holes; dropping saves where every part is (the automatic layout becomes a saved board first)
  const svgPt = e => { const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY; return pt.matrixTransform(svg.getScreenCTM().inverse()); };
  svg.addEventListener('pointerdown', e => {
    S.dragged = false; const g = e.target.closest("[data-block]"); if (!g || e.button !== 0 || !S.b) return;
    const bl = S.b.blocks.find(x => x.id === g.dataset.block); if (!bl) return;
    const p0 = svgPt(e); S.drag = { id: bl.id, g, p0, dx: 0, dy: 0 }; svg.setPointerCapture(e.pointerId);
  });
  svg.addEventListener('pointermove', e => {
    const d = S.drag; if (!d) return;
    const p = svgPt(e), dx = Math.round((p.x - d.p0.x) / P), dy = Math.round((p.y - d.p0.y) / P);
    if (dx === d.dx && dy === d.dy) return;
    d.dx = dx; d.dy = dy; svg.classList.add('dragging');
    for (const el of svg.querySelectorAll(`[data-block="${window.CSS.escape(d.id)}"]`)) el.setAttribute('transform', `translate(${dx * P},${dy * P})`);
  });
  const endDrag = e => {
    const d = S.drag; if (!d) return; S.drag = null; svg.classList.remove('dragging');
    if (!d.dx && !d.dy) return;
    S.dragged = true; S.sel = d.id;
    const gx = S.solder ? -d.dx : d.dx;
    editBoard(b => { const q = b.place[d.id] || [0, 0, 0]; b.place[d.id] = [q[0] + gx, q[1] + d.dy, q[2]]; if (!b.fixed.includes(d.id)) b.fixed.push(d.id); });
  };
  svg.addEventListener('pointerup', endDrag); svg.addEventListener('pointercancel', () => { S.drag = null; svg.classList.remove('dragging'); render(); });
  // R / Shift+R turns the selected part a quarter (about its corner, kept on the same holes); Escape drops the selection
  function pcbKey(e) {
    if (e.key === 'Escape' && S.sel) { S.sel = null; return render(); }
    if ((e.key === 'r' || e.key === 'R') && S.sel) { const id = S.sel; editBoard(b => { const q = b.place[id] || [0, 0, 0]; b.place[id] = [q[0], q[1], (q[2] + (e.shiftKey ? 3 : 1)) % 4]; if (!b.fixed.includes(id)) b.fixed.push(id); }); }
  }
  // drop a library part onto the board: it joins the wiring (unwired yet) and lands where it was dropped
  side.addEventListener('dragstart', e => { const c = e.target.closest?.('[data-comp]'); if (c) e.dataTransfer.setData('text/x-shapes-comp', c.dataset.comp); });
  const pmain = root.querySelector('.pmain');
  pmain.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('text/x-shapes-comp')) { e.preventDefault(); root.classList.add('dropping'); } });
  pmain.addEventListener('dragleave', () => root.classList.remove('dropping'));
  pmain.addEventListener('drop', async e => {
    const id = e.dataTransfer.getData('text/x-shapes-comp'); root.classList.remove('dropping'); if (!id) return; e.preventDefault();
    const p = svgPt(e), gx = Math.round((p.x - P) / P), gy = Math.round((p.y - P) / P), x = S.solder ? S.b.cols - 1 - gx : gx;
    try {
      const r = await host.api(`/${S.project}/wiring/add`, { method: 'POST', body: JSON.stringify({ component: id }) });
      const pid = r.added; S.mtime = r.mtime;
      await editBoard(b => { b.place[pid] = [Math.max(0, x), Math.max(0, gy), 0]; b.fixed.push(pid); if (b.only) b.only.push(pid); });
      host.status(` added ${pid}: wire it in the Wiring tab (or ask Claude)`);
    } catch (err) { host.status(' could not add: ' + err.message); }
  });
  empty.addEventListener('click', e => { if (e.target.closest('.e-ask')) host.ask('Give the board-mountable parts of this project a "pcb" footprint in the component library (real pin spacing from the datasheet), mark the others "pcb": false: '); });
  // keys: none of the 3D view's (fly W/A/S/D...) apply while this tab is shown
  addEventListener('keydown', e => { if (S.on && !e.target.closest?.('input, textarea, select, [contenteditable="true"]') && !e.ctrlKey && !e.metaKey && !e.altKey) { e.stopImmediatePropagation(); pcbKey(e); } }, true);

  return {
    show(on) { S.on = on; document.body.classList.toggle('pcbmode', on); if (on) { S.mtime = -1; load(); fetch('/api/library').then(r => r.json()).then(j => { S.lib = j.components; if (S.on) renderSide(); }).catch(() => {}); } },
    shown: () => S.on,
    poll(p) { if (S.on && !S.drag && (p.slug !== S.project || p.wiring !== S.mtime || p.library !== S.libM || (p.boards || 0) !== S.bM)) { S.libM = p.library; load(); } },
    context() {
      if (!S.on || !S.b) return null;
      const b = S.b;
      return `[the user is looking at the PCB tab (perfboard layout from projects/${S.project}/wiring.json, lib/pcb-core.js; "node lib/wiring.js pcb ${S.project}" prints it): ` +
        (b.blocks.length ? `${b.cols} x ${b.rows} holes${b.board ? ', fits ' + b.board.name : ''}, ${b.jumpers.length} jumpers, ${S.solder ? 'solder' : 'component'} side shown, layout ${S.d.pcb.seed}` : 'nothing on the board') +
        (S.sel ? `; selected: ${S.sel}` : '') + `; optional parts left out: ${S.d.parts.filter(p => p.off).map(p => p.id).join(', ') || 'none'}]`;
    },
  };
}
