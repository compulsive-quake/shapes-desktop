// G-code layer preview window (Bambu Studio parity): one plate sliced by Bambu Studio's engine, drawn layer by layer from
// above on a canvas: extrusion paths colored by feature (or by nozzle), the layers below faint, a slider with marks at
// pauses (P) and filament changes, play, wheel zoom and drag to pan. 3D (2.36.0): every layer up to the slider as lines in
// a three.js view of its own (orbit, wheel zoom, right-drag pans), the current layer bright. Data: GET /api/projects/:slug/gcode?plate=n.
const FEAT_COL = {
  'Outer wall': '#ff8c2a', 'Inner wall': '#ffd166', 'Overhang wall': '#3a7bff', 'Sparse infill': '#b0413e', 'Internal solid infill': '#a259ff',
  'Top surface': '#ff5c5c', 'Bottom surface': '#6bd3a0', 'Bridge': '#4fb3d9', 'Gap infill': '#ffffff', 'Support': '#3fbf7f', 'Support interface': '#1f8f5a',
  'Support transition': '#2b6f4a', 'Floating vertical shell': '#c9a227', 'Brim': '#5fa8d3', 'Skirt': '#5fa8d3', 'Prime tower': '#8f99a6', 'Ironing': '#f5a3c7', 'Custom': '#555c66', 'Other': '#555c66',
};
const TOOL_COL = ['#4f9cf0', '#ff8c2a', '#6bd3a0', '#f5a3c7'];
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
export function initGcode({ api, project, status, onPrint }) {
  const st = { open: false, d: null, layer: 0, plate: 1, below: true, mode: 'feature', hidden: new Set(['Custom']), view: null, play: null, three: localStorage.getItem('gc3d') === '1', g3: null };
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const win = document.createElement('div'); win.id = 'gcwin'; document.body.appendChild(win);
  const css = document.createElement('style'); css.textContent = `
    #gcwin{position:fixed;inset:0;z-index:60;display:none;align-items:center;justify-content:center;background:#0009;padding:20px;box-sizing:border-box}#gcwin.show{display:flex}
    #gcwin .box{background:#161a20;border:1px solid #2f3640;border-radius:12px;width:min(1100px,100%);height:min(780px,100%);display:flex;flex-direction:column;overflow:hidden;font-size:13px}
    #gcwin header{display:flex;gap:10px;align-items:center;padding:10px 14px;border-bottom:1px solid #262c35;flex-wrap:wrap}#gcwin header h2{margin:0;font-size:15px}#gcwin header .x{margin-left:auto}
    #gcwin .body{flex:1;display:grid;grid-template-columns:1fr 210px;min-height:0}#gcwin .stage{position:relative;min-width:0;min-height:0}#gcwin .stage>*{position:absolute;inset:0}#gcwin .stage [hidden]{display:none}#gcwin canvas{width:100%;height:100%;display:block;background:#0f1216;cursor:grab}#gcwin .c3 canvas{cursor:default}
    #gcwin .seg{display:inline-flex;border:1px solid #2f3640;border-radius:6px;overflow:hidden}#gcwin .seg button{border:0;border-radius:0;padding:3px 9px}#gcwin .seg button.on{background:#2a4a7a;color:#fff}
    #gcwin .side{border-left:1px solid #262c35;padding:10px;overflow:auto}#gcwin .lg{display:flex;gap:6px;align-items:center;margin:3px 0;cursor:pointer;user-select:none}#gcwin .lg i{width:12px;height:12px;border-radius:3px;flex:none}#gcwin .lg.off{opacity:.35}
    #gcwin .foot{display:flex;gap:10px;align-items:center;padding:8px 14px;border-top:1px solid #262c35}#gcwin .foot input[type=range]{flex:1}#gcwin .marks{position:relative;height:8px;margin:0 14px}#gcwin .marks b{position:absolute;top:0;width:2px;height:8px}
    #gcwin .dim{color:#8f99a6}#gcwin .lnum{min-width:150px;text-align:right;font-variant-numeric:tabular-nums}`;
  document.head.appendChild(css);

  async function open(plate = 1) {
    st.open = true; st.plate = plate; st.d = null; st.view = null; win.classList.add('show'); shell(); draw();
    try { const d = await api(`/${project()}/gcode?plate=${plate}`); if (d.error) throw new Error(d.error); st.d = d; st.layer = d.layers.length - 1; }
    catch (e) { st.d = { error: e.message }; }
    shell(); draw();
  }
  function close() { st.open = false; win.classList.remove('show'); stopPlay(); if (st.g3) { st.g3.dispose(); st.g3 = null; } }
  function stopPlay() { clearInterval(st.play); st.play = null; }
  addEventListener('keydown', e => {
    if (!st.open) return;
    if (e.key === 'Escape') close();
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') { setLayer(st.layer + 1); e.preventDefault(); }
    if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') { setLayer(st.layer - 1); e.preventDefault(); }
  });
  function setLayer(i) { const n = st.d?.layers?.length || 0; if (!n) return; st.layer = Math.max(0, Math.min(n - 1, i)); const r = win.querySelector('#gcrange'); if (r) r.value = st.layer; label(); draw(); }
  function label() {
    const L = st.d?.layers?.[st.layer], el = win.querySelector('.lnum'); if (!L || !el) return;
    el.textContent = `layer ${st.layer + 1} / ${st.d.layers.length} · z ${L.z} mm${st.d.pauses.includes(st.layer) ? ' · pause' : ''}${st.d.changes.includes(st.layer) ? ' · filament change' : ''}`;
  }
  function shell() {
    const d = st.d, n = d?.layers?.length || 0;
    const info = d?.info ? `${Math.floor(d.info.seconds / 3600)} h ${Math.round(d.info.seconds % 3600 / 60)} min · ${d.info.grams} g · ${d.info.changes} filament changes` : '';
    win.innerHTML = `<div class="box"><header><h2>Layer preview</h2><span class="dim">${esc(project())} · plate ${st.plate}${info ? ' · ' + info : ''}</span>
      <label class="dim"><input type="checkbox" data-g="below" ${st.below ? 'checked' : ''}> layers below</label>
      <label class="dim">Color <select data-g="mode"><option value="feature"${st.mode === 'feature' ? ' selected' : ''}>by feature</option><option value="tool"${st.mode === 'tool' ? ' selected' : ''}>by nozzle</option></select></label>
      <span class="seg"><button class="ghost${st.three ? '' : ' on'}" data-g="2d">2D</button><button class="ghost${st.three ? ' on' : ''}" data-g="3d">3D</button></span>
      <button class="ghost" data-g="fit">Fit</button>${onPrint ? `<button data-g="print" ${d && !d.error ? '' : 'disabled'} title="Send this plate to the printer: AMS trays and options first">🖨 Print plate ${st.plate}</button>` : ''}<button class="ghost x" data-g="close">×</button></header>
      <div class="body"><div class="stage"><canvas class="c2"${st.three ? ' hidden' : ''}></canvas><div class="c3"${st.three ? '' : ' hidden'}></div></div><div class="side">${d?.error ? `<p style="color:#e08080">${esc(d.error)}</p>` : !d ? '<p class="dim">Slicing with Bambu Studio…</p>' :
        `<div class="dim" style="margin-bottom:6px">Click a feature to hide it</div>` + (st.mode === 'feature' ? d.features.map(f => `<div class="lg${st.hidden.has(f) ? ' off' : ''}" data-f="${esc(f)}"><i style="background:${FEAT_COL[f] || '#888'}"></i>${esc(f)}</div>`).join('') : [0, 1].map(t => `<div class="lg"><i style="background:${TOOL_COL[t]}"></i>${t ? 'Left' : 'Right'} nozzle (T${t})</div>`).join('')) +
        `<p class="dim" style="margin-top:12px">↑ ↓ step through layers, wheel zooms, drag pans.</p>${d.pauses.length ? `<p>⏸ Pauses before layer ${d.pauses.map(p => p + 1).join(', ')}</p>` : ''}${d.changes.length ? `<p>Filament changes on ${d.changes.length} layer${d.changes.length === 1 ? '' : 's'}</p>` : ''}`}</div></div>
      <div class="marks">${n ? [...(d.pauses || []).map(p => `<b style="left:${p / Math.max(1, n - 1) * 100}%;background:#ff5c5c" title="pause"></b>`), ...(d.changes || []).map(p => `<b style="left:${p / Math.max(1, n - 1) * 100}%;background:#ffd166;opacity:.6" title="filament change"></b>`)].join('') : ''}</div>
      <div class="foot"><button class="ghost" data-g="play">${st.play ? '❚❚' : '▶'}</button><input type="range" id="gcrange" min="0" max="${Math.max(0, n - 1)}" value="${st.layer}"><span class="lnum dim"></span></div></div>`;
    label();
    if (st.g3) { st.g3.dispose(); st.g3 = null; }
    const cv = win.querySelector('canvas.c2');
    let drag = null;
    cv.onpointerdown = e => { drag = { x: e.clientX, y: e.clientY, v: { ...st.view } }; cv.setPointerCapture(e.pointerId); cv.style.cursor = 'grabbing'; };
    cv.onpointermove = e => { if (!drag || !st.view) return; st.view.ox = drag.v.ox + (e.clientX - drag.x); st.view.oy = drag.v.oy + (e.clientY - drag.y); draw(); };
    cv.onpointerup = () => { drag = null; cv.style.cursor = 'grab'; };
    cv.onwheel = e => { e.preventDefault(); if (!st.view) return; const r = cv.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top, k = Math.exp(-e.deltaY * 0.0015); st.view.ox = mx - (mx - st.view.ox) * k; st.view.oy = my - (my - st.view.oy) * k; st.view.s *= k; draw(); };
    new ResizeObserver(() => draw()).observe(win.querySelector('.stage'));
  }
  // ---- 3D: one LineSegments per layer (built once per slice), shown up to the current layer ----
  function make3d() {
    const host = win.querySelector('.c3'), d = st.d; if (!host || !d?.layers?.length) return null;
    const ren = new THREE.WebGLRenderer({ antialias: true }); ren.setPixelRatio(devicePixelRatio || 1); host.appendChild(ren.domElement);
    const scene = new THREE.Scene(); scene.background = new THREE.Color('#0f1216');
    const cam = new THREE.PerspectiveCamera(40, 1, 0.5, 4000); cam.up.set(0, 0, 1);
    const ctl = new OrbitControls(cam, ren.domElement);
    const bed = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(256, 256, 0)), new THREE.LineBasicMaterial({ color: '#2a3038' })); bed.position.set(128, 128, 0); scene.add(bed);
    const grid = new THREE.GridHelper(256, 16, '#1e242c', '#1e242c'); grid.rotation.x = Math.PI / 2; grid.position.set(128, 128, -0.01); scene.add(grid);
    const groups = [], c = new THREE.Color(), box = new THREE.Box3();
    const build = () => {
      for (const g of groups) { scene.remove(g); g.geometry.dispose(); } groups.length = 0; box.makeEmpty();
      for (const L of d.layers) {
        const pos = [], col = [];
        for (const p of L.paths) {
          const fn = d.features[p[0]]; if (st.hidden.has(fn)) continue;
          c.set(st.mode === 'tool' ? TOOL_COL[p[1]] || '#ccc' : FEAT_COL[fn] || '#888');
          for (let i = 4; i < p.length; i += 2) { pos.push(p[i - 2] / 100, p[i - 1] / 100, L.z, p[i] / 100, p[i + 1] / 100, L.z); col.push(c.r, c.g, c.b, c.r, c.g, c.b); }
          if (fn !== 'Custom') for (let i = 2; i < p.length; i += 2) box.expandByPoint(new THREE.Vector3(p[i] / 100, p[i + 1] / 100, L.z));
        }
        const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
        const ln = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true })); groups.push(ln); scene.add(ln);
      }
      if (box.isEmpty()) box.set(new THREE.Vector3(0, 0, 0), new THREE.Vector3(256, 256, 10));
    };
    const fit = () => {
      const ctr = box.getCenter(new THREE.Vector3()), r = Math.max(20, box.getSize(new THREE.Vector3()).length() / 2);
      ctl.target.copy(ctr); cam.position.set(ctr.x + r * 1.4, ctr.y - r * 1.9, ctr.z + r * 1.5); ctl.update();
    };
    const show = () => {
      groups.forEach((g, i) => { g.visible = i <= st.layer; g.material.opacity = i === st.layer ? 1 : st.below ? 0.55 : 0; g.visible = i === st.layer || (st.below && i < st.layer); });
      render();
    };
    const size = () => { const r = host.getBoundingClientRect(); if (!r.width) return; ren.setSize(r.width, r.height); cam.aspect = r.width / r.height; cam.updateProjectionMatrix(); render(); };
    const render = () => ren.render(scene, cam);
    ctl.addEventListener('change', render);
    const ro = new ResizeObserver(size); ro.observe(host);
    build(); fit(); size(); show();
    return { show, fit, rebuild: () => { build(); show(); }, dispose: () => { ro.disconnect(); ctl.dispose(); for (const g of groups) g.geometry.dispose(); ren.dispose(); ren.domElement.remove(); } };
  }
  win.addEventListener('input', e => { if (e.target.id === 'gcrange') { stopPlay(); setLayer(+e.target.value); } });
  win.addEventListener('change', e => { const g = e.target.dataset.g; if (g === 'below') { st.below = e.target.checked; draw(); } if (g === 'mode') { st.mode = e.target.value; shell(); draw(); } });
  win.addEventListener('click', e => {
    if (e.target === win) return close();
    const f = e.target.closest('[data-f]'); if (f) { const k = f.dataset.f; if (st.hidden.has(k)) st.hidden.delete(k); else st.hidden.add(k); f.classList.toggle('off'); st.g3?.rebuild(); return draw(); }
    const g = e.target.closest('[data-g]')?.dataset.g;
    if (g === 'close') close();
    if (g === 'print') { const n = st.plate; close(); onPrint(n); }
    if (g === 'fit') { st.view = null; st.g3?.fit(); draw(); }
    if (g === '2d' || g === '3d') { st.three = g === '3d'; localStorage.setItem('gc3d', st.three ? '1' : '0'); shell(); draw(); }
    if (g === 'play') {
      if (st.play) { stopPlay(); } else { if (st.layer >= (st.d?.layers?.length || 1) - 1) setLayer(0); st.play = setInterval(() => { if (st.layer >= st.d.layers.length - 1) { stopPlay(); e.target.textContent = '▶'; return; } setLayer(st.layer + 1); }, Math.max(40, 4000 / (st.d?.layers?.length || 1))); }
      e.target.textContent = st.play ? '❚❚' : '▶';
    }
  });
  function draw() {
    if (st.three) { if (!st.open) return; if (!st.g3 && st.d?.layers?.length) st.g3 = make3d(); st.g3?.show(); return; }
    const cv = win.querySelector('canvas.c2'); if (!cv || !st.open) return;
    const r = cv.getBoundingClientRect(), dpr = devicePixelRatio || 1; cv.width = r.width * dpr; cv.height = r.height * dpr;
    const ctx = cv.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, r.width, r.height);
    const d = st.d; if (!d?.layers?.length) return;
    // fit on the printed parts (bounds of everything but the purge line and start moves = features other than Custom)
    if (!st.view) {
      let b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
      for (const L of d.layers) for (const p of L.paths) { if (d.features[p[0]] === 'Custom') continue; for (let i = 2; i < p.length; i += 2) { const x = p[i] / 100, y = p[i + 1] / 100; if (x < b.minX) b.minX = x; if (x > b.maxX) b.maxX = x; if (y < b.minY) b.minY = y; if (y > b.maxY) b.maxY = y; } }
      if (!isFinite(b.minX)) b = d.bounds;
      const w = b.maxX - b.minX || 10, h = b.maxY - b.minY || 10, s = Math.min(r.width / w, r.height / h) * 0.9;
      st.view = { s, ox: r.width / 2 - (b.minX + w / 2) * s, oy: r.height / 2 + (b.minY + h / 2) * s };
    }
    const { s, ox, oy } = st.view, X = v => ox + v / 100 * s, Y = v => oy - v / 100 * s;
    // the bed outline (256 mm)
    ctx.strokeStyle = '#2a3038'; ctx.lineWidth = 1; ctx.strokeRect(X(0), Y(25600), 256 * s, 256 * s);
    const lw = Math.max(0.6, Math.min(6, 0.42 * s));
    const paint = (L, faint) => {
      for (const p of L.paths) {
        const fn = d.features[p[0]]; if (st.hidden.has(fn)) continue;
        ctx.strokeStyle = faint ? '#3a4350' : st.mode === 'tool' ? TOOL_COL[p[1]] || '#ccc' : FEAT_COL[fn] || '#888';
        ctx.beginPath(); ctx.moveTo(X(p[2]), Y(p[3])); for (let i = 4; i < p.length; i += 2) ctx.lineTo(X(p[i]), Y(p[i + 1])); ctx.stroke();
      }
    };
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (st.below) { ctx.globalAlpha = 0.5; ctx.lineWidth = Math.max(0.5, lw * 0.6); for (let i = Math.max(0, st.layer - 40); i < st.layer; i++) paint(d.layers[i], true); ctx.globalAlpha = 1; }
    ctx.lineWidth = lw; paint(d.layers[st.layer], false);
  }
  return { open, close };
}
