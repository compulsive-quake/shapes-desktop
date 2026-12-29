// Place a library component on the shown model (Library card → Place on the model; lib/mounts.js through
// POST /api/projects/:slug/mount): click a face, the board shows as a green ghost standing on it with its posts / clips
// (orange) and port openings (red); turn it about the face, pick the mount type and height, then Apply writes the STL
// (History keeps the old one) or, for a model made by a script, Ask Claude puts the same attach() call into the script.
export function initPlace({ THREE, getMesh, getCam, dom, project, model, api, status, ask, onStart }) {
  const st = { on: false, id: '', name: '', at: null, normal: null, spin: 0, type: '', height: '', res: null, busy: false, armed: false, group: null, seq: 0 };
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const box = document.createElement('div'); box.id = 'placebox'; document.body.appendChild(box);
  const css = document.createElement('style'); css.textContent = `
    #placebox{position:fixed;left:calc(var(--leftw) + 12px);top:calc(var(--viewtop) + 44px);width:310px;background:#14171cee;border:1px solid #3d434a;border-radius:8px;padding:10px;font-size:12.5px;z-index:1;display:none;flex-direction:column;gap:7px}
    #placebox.show{display:flex}#placebox .h{font-weight:600;display:flex;align-items:center;gap:6px}#placebox .h button{margin-left:auto}
    #placebox .row{display:flex;gap:6px;align-items:center;flex-wrap:wrap}#placebox .row label{min-width:52px;color:#8f99a6}#placebox input[type=number]{width:60px}
    #placebox .dim{color:#8f99a6;font-size:12px}#placebox .bad{color:#e06c6c}#placebox .ok{color:#8fd19e}#placebox .note{color:#cfd6df}
    #placebox button.arm{background:#7a4b17;border-color:#e0a050}`;
  document.head.appendChild(css);
  const DEG = 180 / Math.PI;

  // the mount frame: z along the face's outward normal, then turned `spin` degrees about it; as manifold's rotate([x, y, z])
  // (x first, then y, then z about fixed axes) = three's Euler order 'ZYX'
  function rot() {
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(...st.normal));
    q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), st.spin / DEG));
    const e = new THREE.Euler().setFromQuaternion(q, 'ZYX');
    return [e.x, e.y, e.z].map(v => +(v * DEG).toFixed(3));
  }
  const body = () => ({ model: model(), component: st.id, at: st.at, rot: rot(), type: st.type || undefined, height: st.height === '' ? undefined : +st.height });

  function clearDraw() { if (st.group) { st.group.parent?.remove(st.group); st.group.traverse(o => { o.geometry?.dispose(); o.material?.dispose?.(); }); st.group = null; } }
  function draw() {
    clearDraw(); const m = getMesh(), r = st.res; if (!st.on || !m || !r) return;
    const o = m.userData.origin, g = new THREE.Group();
    const add = (arr, color, opacity) => {
      if (!arr?.length) return;
      const p = new Float32Array(arr.length); for (let i = 0; i < arr.length; i += 3) { p[i] = arr[i] - o.x; p[i + 1] = arr[i + 1] - o.y; p[i + 2] = arr[i + 2] - o.z; }
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(p, 3)); geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color, transparent: opacity < 1, opacity, depthWrite: opacity >= 1, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
      mesh.raycast = () => {}; g.add(mesh);
    };
    add(r.add, 0xe0904a, 1); add(r.ghost, 0x55d08a, 0.45); add(r.cut, 0xe05555, 0.25);
    m.add(g); st.group = g;
  }
  async function preview() {
    if (!st.at) return render();
    const seq = ++st.seq; st.busy = true; render();
    try { const r = await api(`/${project()}/mount`, { method: 'POST', body: JSON.stringify(body()) }); if (seq !== st.seq) return; st.res = r; }
    catch (e) { if (seq !== st.seq) return; st.res = null; status(' ' + e.message); }
    st.busy = false; draw(); render();
  }
  function render() {
    if (!st.on) { box.classList.remove('show'); return; }
    box.classList.add('show');
    const r = st.res, rep = r?.report, types = r?.types || { screw: 'posts with pilot holes', insert: 'heat-set inserts', peg: 'press-fit pegs', clip: 'edge clips', rail: 'slide-in rails', edge: 'a pocket' };
    let h = `<div class="h">Place ${esc(st.name)}<button class="ghost" data-p="close" title="Cancel (Esc)">×</button></div>`;
    h += st.at ? `<div class="dim">on ${esc(model())} at (${st.at.map(v => v.toFixed(1)).join(', ')}); click another face to move it</div>` : `<div class="note">Click a flat face of ${esc(model())} where the board should sit.</div>`;
    h += `<div class="row"><label>Mount</label><select data-p="type"><option value="">automatic</option>${Object.entries(types).map(([k, v]) => `<option value="${k}"${st.type === k ? ' selected' : ''} title="${esc(v)}">${k}</option>`).join('')}</select>
      <label style="min-width:0">height</label><input type="number" data-p="height" min="0" step="0.5" placeholder="auto" value="${st.height}"></div>
      <div class="row"><label>Turn</label><button class="ghost" data-p="spin" data-d="-90">⟲ 90°</button><button class="ghost" data-p="spin" data-d="90">⟳ 90°</button><span class="dim">${st.spin}° (R)</span></div>`;
    if (st.busy) h += '<div class="dim">working it out…</div>';
    else if (rep) {
      h += `<div class="ok">${esc(rep.type)} mount, board ${esc(String(rep.height))} mm above the face${rep.ports?.length ? `, openings for ${rep.ports.map(esc).join(', ')}` : ''}</div>`;
      h += (rep.notes || []).map(n => `<div class="dim">${esc(n)}</div>`).join('');
      h += rep.collisions?.length ? rep.collisions.map(c => `<div class="bad">⚠ ${esc(c.text)}</div>`).join('') : '<div class="ok">nothing in the way of the board or its keep-outs</div>';
      h += `<div class="row"><button data-p="apply" class="${st.armed ? 'arm' : ''}" title="Add the mount to ${esc(model())} and cut the port openings; History keeps the old STL">${st.armed ? 'Apply: click again' : 'Apply to the STL'}</button>${r.script ? `<button class="ghost" data-p="ask" title="The model comes from a script: re-running it would drop an STL edit. Claude adds the same attach() call to the script">Ask Claude to add it to the script</button>` : ''}</div>`;
      if (r.script) h += `<div class="dim">${esc(model().replace(/\.stl$/i, '.js'))} makes this model: an Apply is lost the next time the script runs.</div>`;
    }
    box.innerHTML = h;
  }
  box.addEventListener('click', async e => {
    const b = e.target.closest('[data-p]'); if (!b || b.tagName === 'SELECT' || b.tagName === 'INPUT') return;
    const k = b.dataset.p;
    if (k === 'close') return stop();
    if (k === 'spin') { st.spin = ((st.spin + +b.dataset.d) % 360 + 360) % 360; st.armed = false; return preview(); }
    if (k === 'ask') {
      const rp = body();
      ask(`In ${model().replace(/\.stl$/i, '.js')}, mount the ${st.name} with lib/mounts.js: attach(<the shape>, '${st.id}', { at: [${rp.at.map(v => +v.toFixed(2)).join(', ')}], rot: [${rp.rot.map(v => +v.toFixed(1)).join(', ')}]${rp.type ? `, type: '${rp.type}'` : ''}${rp.height != null ? `, height: ${rp.height}` : ''} }), placed where I clicked on ${model()} (STL coordinates). Fix any collision it reports, re-run the script and check it.`);
      return stop();
    }
    if (k === 'apply') {
      if (!st.armed) { st.armed = true; return render(); }
      st.armed = false; st.busy = true; render();
      try { const r = await api(`/${project()}/mount`, { method: 'POST', body: JSON.stringify({ ...body(), apply: true }) }); status(` ${st.name} placed on ${r.written} (${r.report.type} mount); History keeps the old one`); stop(); }
      catch (err) { st.busy = false; status(' ' + err.message); render(); }
    }
  });
  box.addEventListener('change', e => {
    const t = e.target.closest('[data-p]'); if (!t) return;
    if (t.dataset.p === 'type') st.type = t.value; if (t.dataset.p === 'height') st.height = t.value;
    st.armed = false; preview();
  });

  // clicks on the 3D view while placing: the face under the cursor (a drag stays a camera move)
  let down = null; const ray = new THREE.Raycaster();
  dom.addEventListener('pointerdown', e => { if (st.on && e.button === 0) down = [e.clientX, e.clientY]; }, true);
  dom.addEventListener('pointerup', e => {
    const d = down; down = null;
    if (!st.on || !d || Math.hypot(e.clientX - d[0], e.clientY - d[1]) > 4) return;
    const m = getMesh(); if (!m) return;
    if (m.quaternion.w < 0.9999) { status(' apply or reset the turn first: the placement is in the STL\'s own frame'); return; }
    const r = dom.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1), getCam());
    const hit = ray.intersectObject(m, false)[0]; if (!hit?.face) return;
    e.stopPropagation();
    const o = m.userData.origin, p = m.worldToLocal(hit.point.clone());
    st.at = [p.x + o.x, p.y + o.y, p.z + o.z].map(v => +v.toFixed(3));
    st.normal = [hit.face.normal.x, hit.face.normal.y, hit.face.normal.z];
    st.armed = false; preview();
  }, true);
  document.addEventListener('keydown', e => {
    if (!st.on || e.target.closest?.('input,textarea,select')) return;
    if (e.key === 'Escape') stop();
    else if ((e.key === 'r' || e.key === 'R') && !e.ctrlKey && !e.metaKey && st.at) { st.spin = ((st.spin + (e.shiftKey ? -90 : 90)) % 360 + 360) % 360; st.armed = false; preview(); }
  });

  function start(id, name) {
    if (!getMesh() || !model()) { status(' show a model first, then place the component on it'); return; }
    onStart?.();
    Object.assign(st, { on: true, id, name: name || id, at: null, normal: null, spin: 0, type: '', height: '', res: null, armed: false, busy: false });
    clearDraw(); render(); status(` click a face of ${model()} to place ${name || id}`);
  }
  function stop() { st.on = false; st.seq++; clearDraw(); render(); }
  return { start, stop, active: () => st.on, reset: () => { if (st.on) stop(); } };
}
