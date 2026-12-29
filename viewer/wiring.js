// The Wiring tab: the project's electronics as a diagram (projects/<slug>/wiring.json, parts from the component library).
// The an earlier project wiring panel, without React: drag parts (wires re-route round them), double-click or F flips a part's
// pins to the other side, R / Shift+R turn it, drag a wire's end on an MCU to another pin (only pins that can do the job
// light up; a signal already there swaps over), Auto pins re-picks the MCU pins of a dropped part's wires (closest pins,
// fewest crossings), optional links on and off, hover a wire to see what it carries, wheel zooms, empty space pans,
// Ctrl+Z / Ctrl+Y undo. Every change is written back to wiring.json (lib/wiring-core.js toRaw keeps everything else).
import { normalizeWiring, diagramParts, canvasSize, routeDiagram, roundedPath, longestSegment, pinPos, partHeight, partSize, partWidth,
  rotTransform, pinSide, dropTargets, moveSignal, autoPins, toRaw, linkOn, GRID, HEADER_H, PIN_PITCH } from '/lib/wiring-core.js';

const esc = t => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const snap = v => Math.round(v / GRID) * GRID;
const MAX_ZOOM = 6;

const CSS = `
#wiring{position:fixed;top:var(--viewtop);left:var(--railw);right:var(--chatw);bottom:var(--footh);display:none;background:#171a1f;z-index:1}
body.wiringmode #wiring{display:flex}
body.wiringmode #viewtools,body.wiringmode #piecebox,body.wiringmode #plabels,body.wiringmode #mlabels,body.wiringmode #history{display:none!important}
body.leftdock #wiring{left:var(--leftw)}
body.phone #wiring{flex-direction:column-reverse}body.phone #wiring .wside{width:auto;height:42%;border-right:0;border-top:1px solid #2a2f37}body.phone #wiring .wside .wcard .imgs{display:none}
body.phone #wiring .wpins{font-size:12.5px}body.phone #wiring .wpins td{padding:6px 4px}
#wiring .wside{width:250px;flex:none;overflow-y:auto;border-right:1px solid #2a2f37;padding:10px;font-size:12.5px;display:flex;flex-direction:column;gap:6px;box-sizing:border-box}
#wiring .wh{font-size:10.5px;color:#6b7480;text-transform:uppercase;letter-spacing:.05em;margin-top:6px;display:flex;align-items:center;gap:6px}
#wiring .wh span{flex:1}
#wiring ul{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:1px}
#wiring li{display:flex;align-items:center;gap:6px;padding:3px 4px;border-radius:4px;cursor:pointer}
#wiring li:hover{background:#22324a}
#wiring .wpins{width:100%;border-collapse:collapse;font-size:11.5px;margin:6px 0}#wiring .wpins th{text-align:left;color:#8b95a5;font-weight:500;padding:2px 4px;border-bottom:1px solid #2a3140}#wiring .wpins td{padding:3px 4px;border-bottom:1px solid #1e2430;vertical-align:top}#wiring .wpins tr[data-wire]{cursor:pointer}#wiring .wpins tr[data-wire]:hover,#wiring .wpins tr.on{background:#22324a}#wiring .wpins .sw{display:inline-block;width:10px;height:4px;border-radius:2px;margin-right:5px;vertical-align:middle}#wiring .wwarn{color:#f0a030;font-weight:700}#wiring li.sel{background:#2a4a7a}
#wiring li .c{flex:none;font-size:10.5px;color:#6b7480}
#wiring li label{display:flex;gap:6px;align-items:center;flex:1;min-width:0;cursor:pointer}
#wiring li label span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#wiring li.off label span{text-decoration:line-through;color:#6b7480}
#wiring li button.opt{font-size:10px;padding:1px 5px;flex:none;color:#e0c06a;border:1px solid #6a5a30}#wiring li button.opt.on{background:none}
#wiring .sw{width:12px;height:4px;border-radius:2px;flex:none}
#wiring button{font-size:12px;padding:4px 9px}
#wiring .wbtns{display:flex;gap:4px;flex-wrap:wrap}
#wiring .werr{color:#e0a86a;font-size:12px;white-space:pre-wrap}
#wiring .wcard{background:#1f242b;border-radius:8px;padding:8px;display:flex;flex-direction:column;gap:5px;line-height:1.4}
#wiring .wcard .t{font-weight:600}#wiring .wcard .m{color:#8f99a6;font-size:11.5px;white-space:pre-wrap;max-height:160px;overflow-y:auto}
#wiring .wcard .imgs{display:flex;gap:4px;flex-wrap:wrap}#wiring .wcard img{height:56px;max-width:110px;object-fit:contain;background:#fff;border-radius:4px;cursor:zoom-in}
#wiring .whelptext{color:#9aa4b1;font-size:12px;line-height:1.45}#wiring .whelptext p{margin:0 0 5px}
#wiring .wmain{flex:1;position:relative;min-width:0;display:flex;flex-direction:column}
#wiring svg{flex:1;width:100%;min-height:0;display:block;user-select:none;touch-action:none;cursor:default}
#wiring svg.zoomed{cursor:grab}
#wiring .winfo{flex:none;padding:6px 12px;border-top:1px solid #2a2f37;font-size:12.5px;color:#cfd6df;display:flex;gap:8px;align-items:center;min-height:18px}
#wiring .winfo .mut{color:#6b7480}
#wiring .wzoom{position:absolute;bottom:40px;left:8px;display:flex;gap:4px;align-items:center;background:#14171cdd;padding:4px;border-radius:8px;z-index:1;font-size:12px}
#wiring .wfloat{position:absolute;top:8px;right:8px;display:none;gap:4px;align-items:center;background:#14171cdd;padding:4px;border-radius:8px;z-index:1;font-size:12px}
#wiring .wfloat.show{display:flex}
#wiring button.on{background:#3b5f8f}#wiring button.danger{background:#5a2a2a}
#wiring .wpick{position:absolute;bottom:80px;left:8px;width:340px;max-height:70%;overflow-y:auto;background:#1a1e24;border:1px solid #3d434a;border-radius:8px;box-shadow:0 8px 24px #0009;padding:6px;z-index:2;display:none;flex-direction:column;gap:4px}
#wiring .wpick.show{display:flex}#wiring .wpick input{width:100%;box-sizing:border-box}
#wiring .wpick .it{display:flex;gap:8px;align-items:center;padding:4px 6px;border-radius:6px;cursor:pointer}#wiring .wpick .it:hover{background:#22324a}
#wiring .wpick .it img,#wiring .wpick .it .ph{width:40px;height:30px;object-fit:contain;background:#2c323a;border-radius:4px;flex:none}
#wiring .wpick .it .n{font-size:12.5px}#wiring .wpick .it .d{font-size:11px;color:#8f99a6}
#wiring .wempty{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:10px;color:#8f99a6;pointer-events:none}
#wiring .wempty button{pointer-events:auto}
.wsvg .wdot{fill:#3a414a}
.wsvg .part-body{fill:#232830;stroke:#4a525c;stroke-width:1.2}
.wsvg .part.mcu .part-body{fill:#1d3a2a;stroke:#3f7a55}
.wsvg .part.sel .part-body{stroke:#6aa0e0;stroke-width:2}
.wsvg .part{cursor:move}
.wsvg .part-title{fill:#e6edf3;font:600 13px system-ui}.wsvg .part-sub{fill:#8f99a6;font:11px system-ui}
.wsvg .pin-label{fill:#cfd6df;font:11px system-ui}.wsvg .pin-label.nc{fill:#e07a6a}
.wsvg .pin{fill:#14171c;stroke:#8f99a6;stroke-width:1.2}.wsvg .pin.used{fill:#cfd6df}.wsvg .pin.warn{stroke:#e0a040}
.wsvg .pin-nc{stroke:#e07a6a;stroke-width:1.5}
.wsvg .wire{cursor:pointer}.wsvg .wire-line{fill:none;stroke-linecap:round;stroke-linejoin:round}
.wsvg .wire-hit{fill:none;stroke:transparent;stroke-width:10}
.wsvg .wire.dim{opacity:.18}.wsvg .wire.hot .wire-line{stroke-width:4}
.wsvg .resistor{fill:#232830;stroke-width:1.5}.wsvg .resistor-label{fill:#cfd6df;font:10px system-ui}
.wsvg .pin-handle{fill:#14171c;stroke-width:2.5;cursor:grab}.wsvg .pin-handle:hover{fill:#2c323a}
.wsvg .pin-target{fill:#6aa0e033;stroke:#6aa0e0;stroke-width:1.5}.wsvg .pin-target.swap{fill:#e0986a33;stroke:#e0986a}.wsvg .pin-target.hot{fill:#6aa0e0}
.wsvg .pin-drag-line{stroke-width:2;stroke-dasharray:4 3}
`;

// One part drawn as SVG (the earlier PartBox): a box, its title, pins down the sides with labels. Origin = its top-left.
export function partBody(p, { used = new Set(), sel = false } = {}) {
  const h = partHeight(p), turn = p.rot === 90 || p.rot === 180;
  const up = (x, y) => turn ? ` transform="rotate(180 ${x} ${y})"` : '';
  const anchor = a => turn ? (a === 'start' ? 'end' : 'start') : a;
  let s = `<rect width="${p.w}" height="${h}" rx="6" class="part-body"/>` +
    `<text x="10" y="20" text-anchor="${anchor('start')}"${up(10, 16)} class="part-title">${esc(p.name)}</text>` +
    `<text x="10" y="35" text-anchor="${anchor('start')}"${up(10, 31)} class="part-sub">${esc(p.sub || '')}</text>`;
  for (const pin of p.pins) {
    const left = pinSide(pin, p.flip) === 'left', same = p.pins.filter(q => q.side === pin.side);
    const x = left ? 0 : p.w, y = HEADER_H + same.indexOf(pin) * PIN_PITCH, tx = left ? 10 : p.w - 10;
    const tip = [pin.label, pin.func.length ? 'can do: ' + pin.func.join(', ') : '', pin.note, pin.warn ? '⚠ ' + pin.warn : '', pin.nc ? 'never connect: ' + pin.nc : ''].filter(Boolean).join('\n');
    s += `<g data-pin="${esc(pin.id)}"><title>${esc(tip)}</title><text x="${tx}" y="${y + 4}" text-anchor="${anchor(left ? 'start' : 'end')}"${up(tx, y)} class="pin-label${pin.nc ? ' nc' : ''}">${esc(pin.label)}</text>` +
      (pin.nc ? `<path d="M${x - 4},${y - 4} l8,8 m0,-8 l-8,8" class="pin-nc"/>` : `<circle cx="${x}" cy="${y}" r="3.5" class="pin${used.has(pin.id) ? ' used' : ''}${pin.warn ? ' warn' : ''}"/>`) + '</g>';
  }
  return `<g class="part ${p.comp.category}${sel ? ' sel' : ''}" data-part="${esc(p.id)}" transform="translate(${p.x},${p.y}) ${rotTransform(p, p.rot)}">${s}</g>`;
}
// A library component on its own, for the Library's pinout preview.
export function componentSvg(comp) {
  const p = { id: comp.id, comp, name: comp.name, sub: comp.category, x: 10, y: 10, rot: 0, flip: false, pins: comp.pins };
  p.w = partWidth(p);
  return `<svg class="wsvg" viewBox="0 0 ${p.w + 20} ${partHeight(p) + 20}" width="${p.w + 20}" style="max-width:100%">${partBody(p)}</svg>`;
}

export function initWiring(host) {
  // host: { api(path, opts) (/api/projects…), lib(path) (/api/library…), project(), status(text), ask(text), lightbox(src), openLibrary(id), onAdded() }
  const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
  const root = document.getElementById('wiring');
  root.innerHTML = `<aside class="wside"></aside><div class="wmain">
    <div class="wzoom"><button class="zo" title="Zoom out">−</button><span class="zl">100%</span><button class="zi" title="Zoom in">+</button><button class="zf">Fit</button>
      <button class="ap" title="Auto pins: dropping a part moves its wires to the MCU pins closest to it, in the order with the fewest crossings">Auto pins</button>
      <button class="add" title="Put a component from the library into this project">+ Add component</button></div>
    <div class="wfloat"></div><div class="wpick"></div>
    <svg class="wsvg"><defs><pattern id="wgrid" width="${GRID * 2}" height="${GRID * 2}" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r=".8" class="wdot"/></pattern></defs><rect class="bg" fill="url(#wgrid)"/><g class="content"></g></svg>
    <div class="winfo"></div><div class="wempty"></div></div>`;
  const side = root.querySelector('.wside'), svg = root.querySelector('svg'), content = root.querySelector('.content'), info = root.querySelector('.winfo');
  const float = root.querySelector('.wfloat'), pick = root.querySelector('.wpick'), empty = root.querySelector('.wempty');
  const W = { on: false, project: '', mtime: -1, libM: -1, raw: null, d: null, parts: [], routes: new Map(), active: [], size: { w: 1320, h: 880 },
    comps: {}, errors: [], sel: null, hoverWire: null, hoverPart: null, view: null, aspect: 0.66, drag: null, pinDrag: null, pan: null,
    undo: [], redo: [], saving: 0, saveTimer: null, help: false, cards: new Map(), armed: null, loading: false };

  // ---- loading and saving ----
  async function load() {
    const project = host.project(); if (!project || W.loading) return;
    W.loading = true;
    try {
      const r = await host.api(`/${project}/wiring`);
      if (host.project() !== project) return;
      if (W.project !== project) { W.project = project; W.sel = null; W.undo = []; W.redo = []; W.view = null; }
      W.mtime = r.mtime; W.raw = r.wiring; W.comps = r.components; W.cards.clear();
      rebuild(); if (!W.view) fit();
      W.errors = r.errors;
      render();
    } catch (e) { host.status(' wiring: ' + e.message); } finally { W.loading = false; }
  }
  function rebuild() {
    W.d = normalizeWiring(W.raw, W.comps);
    W.parts = diagramParts(W.d); W.size = canvasSize(W.parts);
    const r = routeDiagram(W.d, W.parts, W.size); W.routes = r.routes; W.active = r.active;
    if (W.sel && !W.d.parts.some(p => p.id === W.sel)) W.sel = null;
  }
  const snapshot = () => JSON.stringify(toRaw(W.d, W.raw || { parts: [], wires: [], links: [] }));
  // Every edit: remember the state before it (undo), apply, re-route, save (debounced).
  function change(fn) {
    W.undo.push(snapshot()); if (W.undo.length > 100) W.undo.shift(); W.redo = [];
    fn(); commit();
  }
  function commit() {
    W.raw = toRaw(W.d, W.raw || { parts: [], wires: [], links: [] }); rebuild(); render();
    clearTimeout(W.saveTimer); W.saving++;
    W.saveTimer = setTimeout(async () => {
      const project = W.project;
      try { const r = await host.api(`/${project}/wiring?base=${W.mtime}`, { method: 'PUT', body: JSON.stringify(W.raw) }); if (W.project === project) { W.mtime = r.mtime; W.errors = r.errors; renderSide(); } }
      catch (e) {
        host.status(' wiring not saved: ' + e.message);
        // changed on disk since it was loaded: take the file's version, the undo steps were for the old one
        if (/changed on disk/.test(e.message)) { W.saving = 0; W.undo = []; W.redo = []; return load(); }
      }
      finally { W.saving = 0; }
    }, 250);
  }
  function undoRedo(redo) {
    const from = redo ? W.redo : W.undo, to = redo ? W.undo : W.redo; if (!from.length) return;
    to.push(snapshot()); W.raw = JSON.parse(from.pop()); rebuild(); commit();
  }

  // ---- view: zoom and pan (an SVG viewBox shaped like the canvas area, zoom 1 fits the diagram) ----
  const fitWidth = () => Math.max(W.size.w, W.size.h / W.aspect);
  function clampView(v) {
    const fw = fitWidth(), w = Math.min(fw, Math.max(fw / MAX_ZOOM, v.w)), h = w * W.aspect;
    return { w, x: w >= W.size.w ? (W.size.w - w) / 2 : Math.min(W.size.w - w, Math.max(0, v.x)), y: h >= W.size.h ? (W.size.h - h) / 2 : Math.min(W.size.h - h, Math.max(0, v.y)) };
  }
  const fit = () => { W.view = clampView({ x: 0, y: 0, w: Infinity }); };
  function zoomAt(f, px, py) { const v = W.view, fw = fitWidth(), w = Math.min(fw, Math.max(fw / MAX_ZOOM, v.w / f)), k = w / v.w; W.view = clampView({ w, x: px - (px - v.x) * k, y: py - (py - v.y) * k }); setView(); }
  function setView() {
    if (!W.view) fit();
    const v = W.view; svg.setAttribute('viewBox', `${v.x} ${v.y} ${v.w} ${v.w * W.aspect}`);
    const z = fitWidth() / v.w; root.querySelector('.zl').textContent = Math.round(z * 100) + '%';
    svg.classList.toggle('zoomed', z > 1.001);
    svg.querySelector('.bg').setAttribute('width', W.size.w); svg.querySelector('.bg').setAttribute('height', W.size.h);
  }
  new ResizeObserver(() => {
    const r = svg.getBoundingClientRect(); if (!r.width || !r.height) return;
    const a = r.height / r.width; if (Math.abs(a - W.aspect) < 1e-4 && W.view) return;
    if (W.view) { const z = fitWidth() / W.view.w, cx = W.view.x + W.view.w / 2, cy = W.view.y + W.view.w * W.aspect / 2; W.aspect = a; const w = fitWidth() / z; W.view = clampView({ w, x: cx - w / 2, y: cy - w * a / 2 }); }
    else W.aspect = a;
    setView();
  }).observe(svg);
  svg.addEventListener('wheel', e => {
    e.preventDefault(); const p = toSvg(e);
    zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), p.x, p.y);
  }, { passive: false });
  const zoomBtn = f => zoomAt(f, W.view.x + W.view.w / 2, W.view.y + W.view.w * W.aspect / 2);
  root.querySelector('.zo').onclick = () => zoomBtn(1 / 1.4); root.querySelector('.zi').onclick = () => zoomBtn(1.4);
  root.querySelector('.zf').onclick = () => { fit(); setView(); };
  root.querySelector('.ap').onclick = () => { if (W.d) change(() => { W.d.autoPins = !W.d.autoPins; }); };
  function toSvg(e) { const m = svg.getScreenCTM(); if (!m) return { x: 0, y: 0 }; const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse()); return { x: p.x, y: p.y }; }

  // ---- drawing ----
  const kinds = () => W.d?.kinds || {};
  const partOf = id => W.parts.find(p => p.id === id);
  const shownParts = () => W.parts.filter(p => !p.hidden);
  function render() {
    if (!W.on) return;
    renderSvg(); renderSide(); renderFloat(); setView();
    root.querySelector('.ap').classList.toggle('on', !!W.d?.autoPins);
    const none = !W.d?.parts.length;
    empty.style.display = none ? 'flex' : 'none';
    empty.innerHTML = none ? `<div>${W.raw ? 'No parts in this diagram yet.' : 'This project has no wiring diagram yet.'}</div><div class="wbtns"><button class="e-add">+ Add component</button><button class="e-ask">Ask Claude to wire it up…</button></div>` : '';
  }
  function renderSvg() {
    const focus = W.hoverPart || W.sel, k = kinds();
    let s = '';
    for (const w of W.active) {
      const pts = W.routes.get(w.id); if (!pts) continue;
      const kk = k[w.kind] || k.gpio, d = roundedPath(pts);
      const lit = W.hoverWire ? W.hoverWire === w.id : focus ? w.from[0] === focus || w.to[0] === focus : true;
      let r = '';
      if (w.resistor) { const m = longestSegment(pts); r = `<g transform="translate(${m.x},${m.y}) rotate(${m.horiz ? 0 : 90})"><rect x="-12" y="-5" width="24" height="10" rx="2" class="resistor" stroke="${kk.color}"/><text y="-8" text-anchor="middle" class="resistor-label"${m.horiz ? '' : ' transform="rotate(-90)"'}>${esc(w.resistor)}</text></g>`; }
      s += `<g class="wire${lit ? '' : ' dim'}${W.hoverWire === w.id ? ' hot' : ''}" data-wire="${esc(w.id)}"><path d="${d}" class="wire-hit"/><path d="${d}" stroke="${kk.color}" stroke-width="${kk.width}" class="wire-line"/>${r}</g>`;
    }
    for (const p of shownParts()) {
      const used = new Set(W.active.flatMap(w => [w.from, w.to]).filter(r => r[0] === p.id).map(r => r[1]));
      s += partBody(p, { used, sel: W.sel === p.id });
    }
    // wire ends on pins that can move (an MCU's GPIOs): drag one onto another pin
    const seen = new Set();
    for (const w of W.active) for (const r of [w.from, w.to]) {
      const p = partOf(r[0]), pin = p?.pins.find(q => q.id === r[1]), key = r.join('.');
      if (!pin?.func.length || seen.has(key)) continue; seen.add(key);
      const at = pinPos(p, r[1]), dragging = W.pinDrag?.part === r[0] && W.pinDrag.pin === r[1];
      s += `<circle cx="${at.x}" cy="${at.y}" r="7" class="pin-handle${dragging ? ' dragging' : ''}" stroke="${(k[w.kind] || k.gpio).color}" data-handle="${esc(key)}"><title>${esc(`${pin.label}: ${w.label}. Drag to another pin to move it.`)}</title></circle>`;
    }
    if (W.pinDrag) {
      const p = partOf(W.pinDrag.part), from = pinPos(p, W.pinDrag.pin), drop = dropPin();
      for (const [pin, how] of W.pinDrag.targets) { const at = pinPos(p, pin); if (at) s += `<circle cx="${at.x}" cy="${at.y}" r="${pin === drop ? 9 : 7}" class="pin-target${how === 'swap' ? ' swap' : ''}${pin === drop ? ' hot' : ''}" pointer-events="none"/>`; }
      s += `<line x1="${from.x}" y1="${from.y}" x2="${W.pinDrag.at.x}" y2="${W.pinDrag.at.y}" stroke="${W.pinDrag.color}" class="pin-drag-line" pointer-events="none"/>`;
    }
    content.innerHTML = s;
    const hw = W.hoverWire && W.d.wires.find(w => w.id === W.hoverWire);
    info.innerHTML = hw ? `<span class="sw" style="background:${(k[hw.kind] || k.gpio).color};width:14px;height:4px;border-radius:2px"></span>${esc(hw.label)}`
      : W.pinDrag ? `<span class="mut">Drop on a lit pin (orange: swaps with what is there). ${W.pinDrag.targets.size} pins can do it.</span>`
      : `<span class="mut">${W.active.length} connections${W.d?.parts.length ? '' : ''}. Drag parts, drag a wire end on an MCU to another pin, double-click a part to flip it.</span>`;
  }
  function renderSide() {
    if (!W.on || !W.d) return;
    const d = W.d, k = kinds(), inUse = [...new Set(W.active.map(w => w.kind))];
    const links = d.links.filter(l => l.parts.every(id => d.parts.some(p => p.id === id && !p.hidden && !p.off)));
    side.innerHTML =
      `<div class="wh"><span>Parts · ${d.parts.length}</span><button class="ghost s-help" title="How the wiring diagram works">?</button></div>` +
      (W.help ? `<div class="whelptext"><p>Drag parts to move them; the wires re-route around them by themselves.</p><p>Double-click a part (or F) to swap its pins to the other side, R / Shift+R turns it.</p><p>Click a part to light up its wires and see its library card (pinout pictures, mounting notes). Hover a wire to see what it carries.</p><p>Drag a wire's end on an MCU to another pin: only pins that can do the job light up (orange ones swap with the signal on them).</p><p>Auto pins: dropping a part moves its wires to the MCU pins closest to it, with the fewest crossings.</p><p>Parts tagged "optional" can be left out of the build with a click on the tag: they go from the diagram and the PCB, and the wires they stand in for come back.</p><p>Untick a part to hide it here (its wires go too), untick an optional link to leave that wire out (or use its stand-in, like CS tied to GND).</p><p>Ctrl+Z / Ctrl+Y undo. Everything is saved in wiring.json; the parts come from the component library, shared by every project.</p></div>` : '') +
      `<ul class="s-parts">${d.parts.map(p => `<li class="${W.sel === p.id ? 'sel' : ''}${p.off ? ' off' : ''}" data-id="${esc(p.id)}" title="${esc(p.comp.name + (p.note ? '\n' + p.note : ''))}"><label><input type="checkbox" ${p.hidden ? '' : 'checked'} ${p.off ? 'disabled' : ''} data-show="${esc(p.id)}"><span>${esc(p.name)}</span></label>` +
        (p.optional ? `<button class="ghost opt${p.off ? '' : ' on'}" data-opt="${esc(p.id)}" title="Optional part: click to ${p.off ? 'put it back into' : 'leave it out of'} the build (here and on the PCB; the wires it stands in for come back)">${p.off ? 'left out' : 'optional'}</button>` : `<span class="c">${esc(p.comp.category)}</span>`) + `</li>`).join('')}</ul>` +
      `<div class="wbtns"><button class="s-add">+ Add component</button><button class="ghost s-lib">Library…</button></div>` +
      (links.length ? `<div class="wh"><span>Optional links</span></div><ul>${links.map(l => `<li title="${esc(l.hint)}"><label><input type="checkbox" ${l.on ? 'checked' : ''} data-link="${esc(l.id)}"><span>${esc(l.label)}</span></label></li>`).join('')}</ul>` : '') +
      (inUse.length ? `<div class="wh"><span>Legend</span></div><ul>${inUse.map(kn => `<li style="cursor:default"><span class="sw" style="background:${(k[kn] || k.gpio).color}"></span>${esc((k[kn] || k.gpio).label)}</li>`).join('')}</ul>` : '') +
      `<div class="wbtns" style="margin-top:6px"><button class="ghost s-ask" title="Type a request about the wiring in the chat">Ask Claude…</button></div>` +
      (W.sel ? cardHtml(W.sel) : '') +
      (W.errors?.length ? `<div class="werr">${esc(W.errors.join('\n'))}</div>` : '');
  }
  // The selected part's pins in use: pin, what it carries, where the other end goes (a tap on a row lights that wire)
  function pinTable(p) {
    const k = kinds(), rows = [];
    for (const w of W.active) for (const [me, other] of [[w.from, w.to], [w.to, w.from]]) {
      if (me[0] !== p.id) continue;
      const pin = p.pins?.find(q => q.id === me[1]) || partOf(p.id)?.pins?.find(q => q.id === me[1]);
      const op = W.d.parts.find(q => q.id === other[0]), opin = op?.pins?.find(q => q.id === other[1]) || partOf(other[0])?.pins?.find(q => q.id === other[1]);
      rows.push({ w, pin: pin?.label || me[1], to: `${op?.name || other[0]} · ${opin?.label || other[1]}`, warn: pin?.warn });
    }
    if (!rows.length) return '';
    rows.sort((a, b) => String(a.pin).localeCompare(String(b.pin), undefined, { numeric: true }));
    return `<table class="wpins"><tr><th>Pin</th><th>Carries</th><th>Goes to</th></tr>${rows.map(r => `<tr data-wire="${esc(r.w.id)}" class="${W.hoverWire === r.w.id ? 'on' : ''}"><td><span class="sw" style="background:${(k[r.w.kind] || k.gpio).color}"></span>${esc(r.pin)}${r.warn ? ' <span class="wwarn" title="' + esc(r.warn) + '">!</span>' : ''}</td><td>${esc(r.w.label || r.w.kind || '')}</td><td>${esc(r.to)}</td></tr>`).join('')}</table>`;
  }
  // The selected part's library card: pictures, mounting notes, project note.
  function cardHtml(id) {
    const p = W.d.parts.find(p => p.id === id); if (!p) return '';
    const c = W.cards.get(p.component);
    if (!c) { W.cards.set(p.component, 'loading'); host.lib('/' + encodeURIComponent(p.component)).then(r => { W.cards.set(p.component, r); renderSide(); }).catch(() => W.cards.delete(p.component)); }
    const files = c && c !== 'loading' ? c.files : [];
    const imgs = files.filter(f => /\.(png|jpe?g|webp|gif|svg)$/i.test(f.name)).slice(0, 6);
    const url = f => `/library/${encodeURIComponent(p.component)}/${encodeURIComponent(f.name)}`;
    return `<div class="wcard"><div class="t">${esc(p.name)}</div><div class="m">${esc(p.comp.name)} · ${esc(p.comp.category)}${p.comp.description ? '\n' + esc(p.comp.description) : ''}</div>` +
      (imgs.length ? `<div class="imgs">${imgs.map(f => `<img src="${url(f)}" title="${esc(f.kind + (f.caption ? ': ' + f.caption : ''))}" data-src="${url(f)}">`).join('')}</div>` : '') +
      (p.comp.mounting ? `<div class="m"><b>Mounting:</b> ${esc(p.comp.mounting)}</div>` : '') +
      (p.note ? `<div class="m"><b>In this project:</b> ${esc(p.note)}</div>` : '') +
      pinTable(p) +
      `<div class="wbtns"><button class="ghost c-lib" data-id="${esc(p.component)}">Open in library</button></div></div>`;
  }
  function renderFloat() {
    const p = W.sel && W.d?.parts.find(p => p.id === W.sel);
    float.classList.toggle('show', !!p); if (!p) return;
    float.innerHTML = `<b style="padding:0 6px">${esc(p.name)}</b><button class="f-flip" title="Swap the pins to the other side (F, or double-click)">Flip</button>` +
      `<button class="f-ccw" title="Turn 90° counter-clockwise (Shift+R)">⟲</button><span>${p.rot}°</span><button class="f-cw" title="Turn 90° clockwise (R)">⟳</button>` +
      `<button class="f-hide" title="Leave it out of the diagram (tick it in the list to bring it back)">Hide</button>` +
      `<button class="f-del${W.armed === p.id ? ' danger' : ''}" title="Take it out of this project's diagram, with its wires (Ctrl+Z brings it back); it stays in the library">${W.armed === p.id ? 'Click again to remove' : 'Remove'}</button>`;
  }

  // ---- editing ----
  const dpart = id => W.d.parts.find(p => p.id === id);
  function rotate(id, by) {
    const p = partOf(id); if (!p) return;
    change(() => {
      const q = dpart(id), to = (q.rot + by) % 360, a = partSize(p, q.rot), b = partSize(p, to);
      q.x = Math.max(GRID, snap(q.x + (a.w - b.w) / 2)); q.y = Math.max(GRID, snap(q.y + (a.h - b.h) / 2)); q.rot = to;
      if (W.d.autoPins) { const pts = diagramParts(W.d), nw = autoPins(W.d, pts, [id]); if (nw) W.d.wires = nw; }
    });
  }
  const flip = id => change(() => { const q = dpart(id); q.flip = !q.flip; });
  const setHidden = (id, hidden) => change(() => { dpart(id).hidden = hidden; if (hidden && W.sel === id) W.sel = null; });
  function removePart(id) {
    W.undo.push(snapshot()); W.redo = []; W.armed = null; W.sel = null;
    const raw = toRaw(W.d, W.raw), ref = s => typeof s === 'string' && s.split('.')[0] === id;
    raw.parts = raw.parts.filter(p => p?.id !== id); raw.wires = raw.wires.filter(w => !ref(w?.from) && !ref(w?.to));
    raw.links = (raw.links || []).filter(l => l?.part !== id).map(l => Array.isArray(l?.part) ? { ...l, part: l.part.filter(x => x !== id) } : l);
    W.raw = raw; rebuild(); commit();
  }
  side.addEventListener('change', e => {
    const t = e.target;
    if (t.dataset.show) setHidden(t.dataset.show, !t.checked);
    if (t.dataset.link) change(() => { W.d.links.find(l => l.id === t.dataset.link).on = t.checked; });
  });
  side.addEventListener('click', e => {
    const t = e.target;
    if (t.closest('.s-help')) { W.help = !W.help; return renderSide(); }
    if (t.dataset.opt) return change(() => { const q = dpart(t.dataset.opt); q.off = !q.off; if (q.off && W.sel === q.id) W.sel = null; });
    if (t.closest('.s-add')) return showPick(true);
    if (t.closest('.s-lib')) return host.openLibrary();
    if (t.closest('.c-lib')) return host.openLibrary(t.closest('.c-lib').dataset.id);
    if (t.closest('.s-ask')) return host.ask('In the wiring diagram: ');
    if (t.dataset.src) return host.lightbox(t.dataset.src);
    const li = t.closest('.s-parts li');
    if (li && t.tagName !== 'INPUT') { W.sel = W.sel === li.dataset.id ? null : li.dataset.id; W.armed = null; render(); }
  });
  side.addEventListener('pointerover', e => { const li = e.target.closest('.s-parts li'); const id = li && !dpart(li.dataset.id)?.hidden ? li.dataset.id : null; if (id !== W.hoverPart) { W.hoverPart = id; renderSvg(); } });
  side.addEventListener('pointerleave', () => { if (W.hoverPart) { W.hoverPart = null; renderSvg(); } });
  float.addEventListener('click', e => {
    const id = W.sel; if (!id) return;
    if (e.target.closest('.f-flip')) flip(id);
    else if (e.target.closest('.f-ccw')) rotate(id, 270);
    else if (e.target.closest('.f-cw')) rotate(id, 90);
    else if (e.target.closest('.f-hide')) setHidden(id, true);
    else if (e.target.closest('.f-del')) { if (W.armed === id) removePart(id); else { W.armed = id; renderFloat(); } }
  });
  empty.addEventListener('click', e => {
    if (e.target.closest('.e-add')) showPick(true);
    if (e.target.closest('.e-ask')) host.ask('Make the wiring diagram for this project: take the electronics from the README and the assembly, reuse what is in the component library (add what is missing, with its real pinout), and wire them up in wiring.json.');
  });

  // ---- adding a library component ----
  let lib = [];
  async function showPick(on) {
    pick.classList.toggle('show', on); if (!on) return;
    pick.innerHTML = '<div class="mut" style="padding:6px">loading the library…</div>';
    try { lib = (await host.lib('')).components; } catch (e) { pick.innerHTML = esc(e.message); return; }
    pick.innerHTML = `<input type="text" placeholder="search the library" class="q"><div class="list"></div><div class="wbtns"><button class="ghost p-new">New in the library…</button><button class="ghost p-ask">Ask Claude to add one…</button><button class="ghost p-x">Close</button></div>`;
    const list = pick.querySelector('.list'), q = pick.querySelector('.q');
    const fill = () => {
      const s = q.value.toLowerCase();
      list.innerHTML = lib.filter(c => !s || (c.name + ' ' + c.id + ' ' + c.category + ' ' + c.description).toLowerCase().includes(s)).map(c =>
        `<div class="it" data-id="${esc(c.id)}">${c.thumb ? `<img src="/library/${encodeURIComponent(c.id)}/${encodeURIComponent(c.thumb)}">` : '<div class="ph"></div>'}<div><div class="n">${esc(c.name)}</div><div class="d">${esc(c.category)} · ${c.pins} pins${c.usedIn.length ? ' · in ' + esc(c.usedIn.join(', ')) : ''}</div></div></div>`).join('') || '<div class="mut" style="padding:6px">nothing matches</div>';
    };
    q.oninput = fill; q.onkeydown = e => { e.stopPropagation(); if (e.key === 'Escape') showPick(false); if (e.key === 'Enter') list.querySelector('.it')?.click(); };
    fill(); q.focus();
  }
  pick.addEventListener('click', async e => {
    if (e.target.closest('.p-x')) return showPick(false);
    if (e.target.closest('.p-new')) { showPick(false); return host.openLibrary('', true); }
    if (e.target.closest('.p-ask')) { showPick(false); return host.ask('Add to the component library and to this project\'s wiring: '); }
    const it = e.target.closest('.it'); if (!it) return;
    showPick(false); add(it.dataset.id);
  });
  async function add(id) {
    const project = W.project || host.project();
    try {
      W.undo.push(snapshot()); W.redo = [];
      const r = await host.api(`/${project}/wiring/add`, { method: 'POST', body: JSON.stringify({ component: id }) });
      W.mtime = r.mtime; W.raw = r.wiring; W.comps = r.components; W.errors = r.errors; W.sel = r.added; rebuild(); render();
      host.status(` added ${r.added} to the wiring`); host.onAdded?.(id);
    } catch (e) { W.undo.pop(); host.status(' could not add: ' + e.message); }
  }
  root.querySelector('.add').onclick = () => showPick(!pick.classList.contains('show'));

  // ---- pointer: parts drag, wire ends drag to another pin, empty space pans ----
  const dropPin = () => {
    const g = W.pinDrag; if (!g) return null;
    const p = partOf(g.part); let best = null, bd = 16;
    for (const pin of g.targets.keys()) { const at = pinPos(p, pin); const d = at && Math.hypot(at.x - g.at.x, at.y - g.at.y); if (d < bd) { bd = d; best = pin; } }
    return best;
  };
  let raf = 0; const soon = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; renderSvg(); }); };
  svg.addEventListener('pointerdown', e => {
    if (e.button !== 0 || !W.d) return;
    showPick(false);
    if (document.activeElement?.matches?.('input, textarea')) document.activeElement.blur();   // so the diagram's keys (Ctrl+Z, R, F) work after a click
    const at = toSvg(e), h = e.target.closest('[data-handle]'), part = e.target.closest('[data-part]');
    svg.setPointerCapture(e.pointerId);
    if (h) {
      const [pid, ...rest] = h.dataset.handle.split('.'), pin = rest.join('.');
      const w = W.active.find(w => (w.from[0] === pid && w.from[1] === pin) || (w.to[0] === pid && w.to[1] === pin));
      W.pinDrag = { part: pid, pin, at, targets: dropTargets(W.d, pid, pin), color: (kinds()[w?.kind] || kinds().gpio).color };
      return renderSvg();
    }
    if (part) {
      const id = part.dataset.part, q = dpart(id);
      // double click = flip (a dblclick event never comes: the first click re-renders the part it was on)
      if (W.lastDown?.id === id && e.timeStamp - W.lastDown.t < 400) { W.lastDown = null; svg.releasePointerCapture(e.pointerId); return flip(id); }
      W.lastDown = { id, t: e.timeStamp };
      W.drag = { id, dx: at.x - q.x, dy: at.y - q.y, moved: false, before: snapshot() };
      if (W.sel !== id) { W.sel = id; W.armed = null; render(); if (document.body.classList.contains('phone')) side.querySelector('.wcard')?.scrollIntoView({ block: 'start', behavior: 'smooth' }); }
      return;
    }
    W.pan = { cx: e.clientX, cy: e.clientY, start: { ...W.view }, moved: false };
  });
  svg.addEventListener('pointermove', e => {
    if (W.pinDrag) { W.pinDrag.at = toSvg(e); return soon(); }
    if (W.drag) {
      const g = W.drag, p = partOf(g.id), at = toSvg(e), s = partSize(p, p.rot), q = dpart(g.id);
      const x = Math.max(GRID, snap(at.x - g.dx)), y = Math.max(GRID, snap(at.y - g.dy));
      if (x === q.x && y === q.y) return;
      g.moved = true; q.x = x; q.y = y; p.x = x; p.y = y;
      W.size = canvasSize(W.parts); const r = routeDiagram(W.d, W.parts, W.size); W.routes = r.routes; W.active = r.active;
      return soon();
    }
    if (W.pan) {
      const dx = e.clientX - W.pan.cx, dy = e.clientY - W.pan.cy;
      if (!W.pan.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
      W.pan.moved = true; const scale = svg.getScreenCTM()?.a || 1;
      W.view = clampView({ w: W.pan.start.w, x: W.pan.start.x - dx / scale, y: W.pan.start.y - dy / scale }); setView();
      return;
    }
    const wire = e.target.closest('[data-wire]')?.dataset.wire || null, part = e.target.closest('[data-part]')?.dataset.part || null;
    const hw = wire || W.tapWire || null;
    if (hw !== W.hoverWire || part !== W.hoverPart) { W.hoverWire = hw; W.hoverPart = part; soon(); }
  });
  const up = e => {
    if (W.pinDrag) {
      const g = W.pinDrag, to = e.type === 'pointerup' ? dropPin() : null; W.pinDrag = null;
      if (to) { const nw = moveSignal(W.d, g.part, g.pin, to); if (nw) return change(() => { W.d.wires = nw; }); }
      return renderSvg();
    }
    if (W.drag) {
      const g = W.drag; W.drag = null;
      if (!g.moved) return;
      W.undo.push(g.before); W.redo = [];
      if (W.d.autoPins) { const nw = autoPins(W.d, diagramParts(W.d), [g.id]); if (nw) W.d.wires = nw; }
      return commit();
    }
    if (W.pan) {
      const moved = W.pan.moved; W.pan = null;
      const wire = !moved && e.type === 'pointerup' ? e.target.closest?.('[data-wire]')?.dataset.wire : null;
      if (wire) { W.tapWire = wire; W.hoverWire = wire; return renderSvg(); }
      if (!moved && (W.sel || W.tapWire)) { W.sel = null; W.armed = null; W.tapWire = null; W.hoverWire = null; render(); }
    }
  };
  svg.addEventListener('pointerup', up); svg.addEventListener('pointercancel', up);
  svg.addEventListener('pointerleave', e => { if (e.pointerType === 'touch') return; if (!W.drag && !W.pinDrag && (W.hoverWire || W.hoverPart)) { W.hoverWire = W.tapWire || null; W.hoverPart = null; soon(); } });
  // the pin table: a row lights its wire in the diagram (a second tap lets go)
  side.addEventListener('click', e => { const tr = e.target.closest('.wpins tr[data-wire]'); if (!tr) return; const id = tr.dataset.wire; W.tapWire = W.tapWire === id ? null : id; W.hoverWire = W.tapWire; renderSvg(); renderSide(); });

  // Keys while the tab is shown (capture phase, so the 3D view's fly keys and model undo never see them).
  addEventListener('keydown', e => {
    if (!W.on || e.target.closest?.('input, textarea, select, [contenteditable="true"]') || document.getElementById('library')?.classList.contains('show')) return;
    const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
    if (mod && (k === 'z' || k === 'y')) { e.preventDefault(); e.stopImmediatePropagation(); return undoRedo(k === 'y' || e.shiftKey); }
    if (mod || e.altKey || (e.target.closest?.('button') && (k === 'enter' || k === ' '))) return;
    if (k === 'r' && W.sel) rotate(W.sel, e.shiftKey ? 270 : 90);
    else if (k === 'f' && W.sel) flip(W.sel);
    else if (k === 'escape') { W.sel = null; W.armed = null; showPick(false); render(); }
    else return e.stopImmediatePropagation();   // nothing else of the page's keys (fly W/A/S/D...) applies here
    e.preventDefault(); e.stopImmediatePropagation();
  }, true);

  return {
    show(on) { W.on = on; document.body.classList.toggle('wiringmode', on); if (on) { W.mtime = -1; load(); render(); } else showPick(false); },
    shown: () => W.on,
    // the project poll (1 s): reload when wiring.json or the library changed on disk (Claude, another tab)
    poll(p) {
      if (!W.on) return;
      if (p.slug !== W.project || ((p.wiring !== W.mtime || p.library !== W.libM) && !W.saving && !W.drag && !W.pinDrag)) { W.libM = p.library; load(); }
    },
    // what the chat agent is told while this tab is open
    context() {
      if (!W.on || !W.d) return null;
      const hidden = W.d.parts.filter(p => p.hidden || p.off).map(p => p.id + (p.off ? ' (optional, left out of the build)' : '')), sel = W.sel && W.d.parts.find(p => p.id === W.sel);
      return `[the user is looking at the Wiring tab (projects/${W.project}/wiring.json) while writing this: ${W.d.parts.length} parts, ${W.active.length} wires drawn` +
        (sel ? `; selected: ${sel.id} (${sel.name}, library/${sel.component})` : '') + (hidden.length ? `; hidden parts: ${hidden.join(', ')}` : '') +
        (W.d.links.length ? `; links: ${W.d.links.map(l => `${l.id} ${linkOn(W.d, l.id) ? 'on' : 'off'}`).join(', ')}` : '') + ']';
    },
  };
}
