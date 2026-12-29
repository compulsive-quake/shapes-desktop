// Cut tool box (Model toolbar ✂ Cut): pick an axis, slide the plane through the shown model (drawn in 3D), tilt it, and a
// connector (dowel holes, printed pegs, a dovetail rail), and Cut writes two new models laid cut face down (POST /api/projects/:slug/cut, lib/cut.js). The original stays.
export function initCut({ THREE, getMesh, project, model, api, status, select, onToggle }) {
  const st = { on: false, axis: 'z', at: 0, t1: 0, t2: 0, conn: 'dowels', dowels: 2, d: 4, len: 12, busy: false, plane: null, last: null };
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const box = document.createElement('div'); box.id = 'cutbox'; document.body.appendChild(box);
  const css = document.createElement('style'); css.textContent = `
    #cutbox{position:fixed;left:calc(var(--leftw) + 12px);top:calc(var(--viewtop) + 44px);width:300px;background:#14171cee;border:1px solid #3d434a;border-radius:8px;padding:10px;font-size:12.5px;z-index:1;display:none;flex-direction:column;gap:8px;color:#cfd6df}
    #cutbox.show{display:flex}#cutbox .h{font-weight:600;display:flex;align-items:center}#cutbox .h button{margin-left:auto}
    #cutbox .row{display:flex;gap:6px;align-items:center}#cutbox .row label{min-width:62px;color:#8f99a6}#cutbox input[type=range]{flex:1}
    #cutbox input[type=number]{width:62px}#cutbox .ax button{padding:3px 12px}#cutbox .ax button.on{background:#2b4f7d;border-color:#4f9cf0;color:#fff}
    #cutbox .dim{color:#8f99a6;font-size:12px}#cutbox .res div{margin:2px 0}#cutbox .warn{color:#e0a050}`;
  document.head.appendChild(css);

  // the shown model's box in the STL's own frame (the mesh's geometry is centred on userData.origin)
  function stlBox() {
    const m = getMesh(); if (!m) return null;
    m.geometry.computeBoundingBox(); const b = m.geometry.boundingBox, o = m.userData.origin;
    return { min: [b.min.x + o.x, b.min.y + o.y, b.min.z + o.z], max: [b.max.x + o.x, b.max.y + o.y, b.max.z + o.z] };
  }
  const K = { x: 0, y: 1, z: 2 };
  // the plane: the axis tilted by t1 about the first other axis, then t2 about the second; through the box's middle at `at`
  const others = () => [0, 1, 2].filter(i => i !== K[st.axis]);
  const tilted = () => !!(st.t1 || st.t2);
  function planeNormal() {
    const e = i => new THREE.Vector3(...[0, 1, 2].map(k => k === i ? 1 : 0)), [i, j] = others();
    return e(K[st.axis]).applyAxisAngle(e(i), st.t1 * Math.PI / 180).applyAxisAngle(e(j), st.t2 * Math.PI / 180).normalize();
  }
  function planePoint() { const b = stlBox(), p = [0, 1, 2].map(i => (b.min[i] + b.max[i]) / 2); p[K[st.axis]] = st.at; return p; }
  function drawPlane() {
    const m = getMesh();
    if (st.plane) { st.plane.parent?.remove(st.plane); st.plane.geometry.dispose(); st.plane = null; }
    if (!st.on || !m) return;
    const b = stlBox(), k = K[st.axis], o = m.userData.origin, size = b.max.map((v, i) => v - b.min[i]), pad = 1.15;
    const dims = tilted() ? [1, 1].map(() => Math.max(...size) * 1.5 + 6) : [0, 1, 2].filter(i => i !== k).map(i => size[i] * pad + 6);
    const g = new THREE.PlaneGeometry(dims[0], dims[1]);
    const mat = new THREE.MeshBasicMaterial({ color: 0xff8c2a, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false });
    const p = new THREE.Mesh(g, mat);
    // PlaneGeometry lies in x/y facing z: turn it to face the axis
    if (tilted()) p.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), planeNormal());
    else { if (st.axis === 'x') p.rotation.y = Math.PI / 2; if (st.axis === 'y') p.rotation.x = Math.PI / 2; }
    const c = [0, 1, 2].map(i => (b.min[i] + b.max[i]) / 2 - [o.x, o.y, o.z][i]); c[k] = st.at - [o.x, o.y, o.z][k];
    p.position.set(...c);
    const edge = new THREE.LineSegments(new THREE.EdgesGeometry(g), new THREE.LineBasicMaterial({ color: 0xff8c2a })); p.add(edge);
    m.add(p); st.plane = p;
  }
  function render() {
    const m = getMesh(), b = stlBox();
    if (!st.on) { box.classList.remove('show'); return; }
    box.classList.add('show');
    if (!m || !b) { box.innerHTML = '<div class="dim">Show a model first.</div>'; return; }
    const k = K[st.axis], lo = b.min[k], hi = b.max[k];
    if (!(st.at > lo && st.at < hi)) st.at = +((lo + hi) / 2).toFixed(1);
    const turned = m.quaternion.w < 0.9999;
    const base = (model() || '').replace(/\.stl$/i, '');
    box.innerHTML = `<div class="h">✂ Cut ${esc(model())}<button class="ghost" data-c="close">×</button></div>
      <div class="row ax"><label>Across</label>${['x', 'y', 'z'].map(a => `<button class="ghost${st.axis === a ? ' on' : ''}" data-ax="${a}">${a.toUpperCase()}</button>`).join('')}</div>
      <div class="row"><label>At</label><input type="range" data-c="at" min="${lo.toFixed(1)}" max="${hi.toFixed(1)}" step="0.1" value="${st.at}"><input type="number" data-c="atn" step="0.1" value="${st.at}"></div>
      <div class="dim">${st.axis} from ${lo.toFixed(1)} to ${hi.toFixed(1)} mm in the STL; the halves are ${(st.at - lo).toFixed(1)} and ${(hi - st.at).toFixed(1)} mm</div>
      <div class="row"><label>Tilt</label><span class="dim">${'xyz'[others()[0]]}</span><input type="number" data-c="t1" min="-80" max="80" step="5" value="${st.t1}"><span class="dim">°  ${'xyz'[others()[1]]}</span><input type="number" data-c="t2" min="-80" max="80" step="5" value="${st.t2}"><span class="dim">°</span></div>
      <div class="row"><label>Join with</label><select data-c="conn">${[['dowels', 'Dowel holes (separate pins)'], ['pegs', 'Pegs printed on one half'], ['snap', 'Snap pegs (click together)'], ['dovetail', 'Dovetail rail (slides in)'], ['none', 'Nothing (glue flat)']].map(([v, t]) => `<option value="${v}"${st.conn === v ? ' selected' : ''}>${t}</option>`).join('')}</select></div>
      ${st.conn === 'dowels' || st.conn === 'pegs' || st.conn === 'snap' ? `<div class="row"><label>${st.conn === 'dowels' ? 'Dowels' : 'Pegs'}</label><input type="number" data-c="dowels" min="1" max="6" value="${st.dowels}"><span class="dim">Ø</span><input type="number" data-c="d" min="1" max="12" step="0.5" value="${st.d}"><span class="dim">x</span><input type="number" data-c="len" min="4" max="40" value="${st.len}"></div>` : ''}
      <div class="dim">${{ dowels: 'Holes go where the cut face has room, Ø + 0.15 mm. Use the printed dowels, bought pins or pieces of 1.75 mm filament (Ø 1.75).', pegs: 'The pegs stand on half a (it lies cut face up so they print upright, with a small chamfer at the tip); half b gets the holes.', snap: 'Split pegs with a barb stand on half a; half b’s holes widen into a seat at the bottom, so the halves click together and hold without glue (Ø 3 mm and 8 mm long at least; Ø 5 x 12 holds well in PLA).', dovetail: 'A rail on half a, 15° flared, runs the long way through the cut face; half b gets the slot (0.15 mm clearance). Slide them together.', none: 'Flat faces, for glue.' }[st.conn]}</div>
      ${turned ? '<div class="warn">The shape has an unapplied turn: Apply or Reset it first, the cut works on the file.</div>' : ''}
      <div class="row"><button data-c="go" ${st.busy || turned ? 'disabled' : ''}>${st.busy ? 'Cutting…' : `Cut into ${esc(base)}-cut-a / -b`}</button></div>
      ${st.last ? `<div class="res">${st.last.error ? `<div class="warn">${esc(st.last.error)}</div>` : st.last.files.map(f => `<div><a href="#" data-open="${esc(f.model)}">${esc(f.model)}</a> <span class="dim">${f.size.join(' x ')} mm · ${f.volume} cm³${f.count > 1 ? ` · print ${f.count}` : ''}</span>${f.fits ? '' : ' <span class="warn">too big for the bed</span>'}<div class="dim">${esc(f.side)}</div></div>`).join('') + '<div class="dim">The original model is unchanged; the README lists the cut.</div>'}</div>` : ''}`;
    drawPlane();
  }
  box.addEventListener('click', async e => {
    const ax = e.target.closest('[data-ax]'); if (ax) { st.axis = ax.dataset.ax; st.at = NaN; st.t1 = st.t2 = 0; st.last = null; return render(); }
    const op = e.target.closest('[data-open]'); if (op) { e.preventDefault(); return select(op.dataset.open); }
    const c = e.target.closest('[data-c]')?.dataset.c;
    if (c === 'close') return toggle(false);
    if (c === 'go') {
      st.busy = true; render();
      try {
        const r = await api(`/${project()}/cut`, { method: 'POST', body: JSON.stringify({ model: model(), ...(tilted() ? { normal: planeNormal().toArray(), point: planePoint() } : { axis: st.axis, at: st.at }), connector: st.conn, dowels: st.conn === 'none' || st.conn === 'dovetail' ? 0 : st.dowels, dowelD: st.d, dowelLen: st.len }) });
        st.last = r; status(` cut ${model()} into ${r.files.length} new model${r.files.length === 1 ? '' : 's'}`);
      } catch (err) { let m = err.message; try { m = JSON.parse(m).error || m; } catch {} st.last = { error: m }; }
      st.busy = false; render();
    }
  });
  box.addEventListener('input', e => {
    const c = e.target.dataset.c, v = +e.target.value;
    if (c === 'at' || c === 'atn') {
      st.at = v; const o = box.querySelector(c === 'at' ? '[data-c=atn]' : '[data-c=at]'); if (o) o.value = v;
      const b = stlBox(), k = K[st.axis], d = box.querySelectorAll('.dim')[0]; if (d && b) d.textContent = `${st.axis} from ${b.min[k].toFixed(1)} to ${b.max[k].toFixed(1)} mm in the STL; the halves are ${(v - b.min[k]).toFixed(1)} and ${(b.max[k] - v).toFixed(1)} mm`;
      drawPlane();
    }
    if (c === 't1' || c === 't2') { st[c] = Math.max(-80, Math.min(80, v || 0)); drawPlane(); }
    if (c === 'conn') { st.conn = e.target.value; return render(); }
    if (c === 'dowels') st.dowels = Math.max(1, Math.min(6, v | 0));
    if (c === 'd') st.d = v; if (c === 'len') st.len = v;
  });
  function toggle(on = !st.on) { st.on = on; st.last = null; render(); if (!on) drawPlane(); onToggle?.(on); }
  // a new model loaded: redraw against it (the plane was a child of the old mesh)
  function modelChanged() { st.plane = null; st.last = st.last?.error ? null : st.last; if (st.on) { st.at = NaN; render(); } }
  return { toggle, modelChanged, on: () => st.on };
}
