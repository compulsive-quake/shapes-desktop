// Frame view (roadmap Phase 1k): build T-slot extrusion frames by hand. projects/<slug>/frame.json (format and maths in
// lib/tslot-core.js) is drawn as real profiles; click a member to pick it (Shift adds), drag the arrows to move the
// selection, drag an end's ball to lengthen or shorten it (snaps to the step and to other members' ends and faces),
// Delete removes, Ctrl+D copies, R turns a member 90° about its axis. The box lists the member's numbers, every joint
// with the connector it gets (pick another), clashes, the bill of materials, the cut list (bars on hand first, from
// library/inventory.json), what to buy, sag, and the assembly order. Every change PUTs the file with ?base=<mtime>, so an
// edit by Claude or a script in the meantime is never overwritten (the page reloads it instead).
import { PROFILES, CONNECTORS, SHEETS, normalizeFrame, memberFrame, lengthOf, profileOf, panelGeometry, memberGap } from '/lib/tslot-core.js';

export function initFrame({ THREE, scene, cam, ctl, renderer, TransformControls, api, project, status, ask, setModelHidden, W }) {
  const st = { on: false, raw: null, frame: null, mtime: 0, report: null, errors: [], sel: new Set(), saving: false, pollKey: '', units: 'mm', step: 10, fitted: false, last: null };
  const group = new THREE.Group(); group.visible = false; scene.add(group);
  const meshes = new Map(), handles = [];
  const box = document.createElement('div'); box.id = 'framebox'; document.body.appendChild(box);
  const css = document.createElement('style'); css.textContent = `
    #framebox{position:fixed;left:calc(var(--railw) + 12px);top:calc(var(--viewtop) + 8px);bottom:calc(var(--footh) + 10px);width:330px;overflow:auto;background:#14171cee;border:1px solid #3d434a;border-radius:8px;padding:10px 12px;font-size:12.5px;color:#cfd6df;z-index:2;display:none}
    body.leftdock #framebox{left:calc(var(--leftw) + 12px)} body.frame #framebox{display:block}
    #framebox .h{font-size:11px;color:#6b7480;text-transform:uppercase;letter-spacing:.04em;margin:10px 0 4px;display:flex;gap:6px;align-items:center}
    #framebox .row{display:flex;gap:6px;align-items:center;margin:3px 0}#framebox .row>span{color:#8f99a6;min-width:56px}#framebox input,#framebox select{flex:1;min-width:0}
    #framebox button{font-size:12px;padding:4px 9px}#framebox .j{display:flex;gap:6px;align-items:center;padding:2px 0}#framebox .j span{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}#framebox .j select{flex:none;width:150px}
    #framebox .bad{color:#ff8080}#framebox .warn{color:#e8b84a}#framebox .dim{color:#8f99a6}#framebox .ln{padding:1px 0}#framebox .bar{font-variant-numeric:tabular-nums}#framebox .bar b{color:#e6edf3}
    #framebox .mem{display:flex;gap:6px;padding:2px 4px;border-radius:4px;cursor:pointer}#framebox .mem:hover{background:#1f252c}#framebox .mem.on{background:#24364a}#framebox .mem span:last-child{margin-left:auto;color:#8f99a6;font-variant-numeric:tabular-nums}
    #framebox .pal{display:flex;flex-wrap:wrap;gap:4px;margin:6px 0}#framebox .pal span{padding:2px 6px;border:1px solid #3d434a;border-radius:4px;cursor:grab;font-size:11px;color:#c9d1d9;background:#1b2027}#framebox .pal span:hover{border-color:#4f9cf0}
    body.frame #viewtools,body.frame #piecebox,body.frame #plabels,body.frame #dimbox,body.frame #dlabels,body.frame #finlegend{display:none!important}`;
  document.head.appendChild(css);
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const unitLen = mm => st.units === 'in' ? `${(mm / 25.4).toFixed(2)} in` : `${Math.round(mm * 10) / 10} mm`;

  // ---- drawing: each member as its profile's cross-section (outline with a slot in each 20 / 30 / 40 module) extruded ----
  const shapes = new Map();
  function profileShape(id) {
    if (shapes.has(id)) return shapes.get(id);
    const p = profileOf(id), [w, h] = p.size, mod = Math.min(w, h), sw = p.slot, sd = Math.min(sw * 0.9, mod * 0.3), s = new THREE.Shape();
    const pts = [], side = (ax, ay, bx, by, n, nx, ny) => {   // walk one side from a to b with n slots, inward normal (nx, ny)
      const L = Math.hypot(bx - ax, by - ay), ux = (bx - ax) / L, uy = (by - ay) / L;
      pts.push([ax, ay]);
      for (let k = 0; k < n; k++) { const c = L * (k + 0.5) / n; for (const [t, d] of [[c - sw / 2, 0], [c - sw / 2, sd], [c + sw / 2, sd], [c + sw / 2, 0]]) pts.push([ax + ux * t + nx * d, ay + uy * t + ny * d]); }
    };
    const nw = Math.max(1, Math.round(w / mod)), nh = Math.max(1, Math.round(h / mod));
    side(-w / 2, -h / 2, w / 2, -h / 2, nw, 0, 1); side(w / 2, -h / 2, w / 2, h / 2, nh, -1, 0); side(w / 2, h / 2, -w / 2, h / 2, nw, 0, -1); side(-w / 2, h / 2, -w / 2, -h / 2, nh, 1, 0);
    s.moveTo(...pts[0]); for (const q of pts.slice(1)) s.lineTo(...q); s.closePath();
    const hole = new THREE.Path(); hole.absarc(0, 0, Math.min(w, h) * 0.12, 0, Math.PI * 2); s.holes.push(hole);
    shapes.set(id, s); return s;
  }
  const matOf = (sel, bad) => new THREE.MeshStandardMaterial({ color: bad ? 0xd05050 : sel ? 0x6fb7ff : 0xb8c0c8, metalness: 0.55, roughness: 0.38, emissive: sel ? 0x10304a : 0x000000 });
  function draw() {
    for (const m of meshes.values()) { group.remove(m); m.geometry.dispose(); m.material.dispose(); }
    meshes.clear();
    for (const h of handles.splice(0)) { group.remove(h); h.geometry.dispose(); h.material.dispose(); }
    if (!st.frame) return;
    const clash = new Set((st.report?.clashes || []).flatMap(c => [c.a, c.b]));
    for (const m of st.frame.members) {
      const f = memberFrame(m), geo = new THREE.ExtrudeGeometry(profileShape(m.profile), { depth: f.L, bevelEnabled: false, curveSegments: 12 });
      const mesh = new THREE.Mesh(geo, matOf(st.sel.has(m.id), clash.has(m.id)));
      const M = new THREE.Matrix4().makeBasis(new THREE.Vector3(...f.x), new THREE.Vector3(...f.y), new THREE.Vector3(...f.ax)).setPosition(...m.from);
      mesh.applyMatrix4(M); mesh.userData.member = m.id; group.add(mesh); meshes.set(m.id, mesh);
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo, 30), new THREE.LineBasicMaterial({ color: 0x2a3038 })); mesh.add(edges);
    }
    // panels: the sheet as a see-through slab (its four corners on the middle plane, thickness along the normal)
    for (const p of st.frame.panels || []) {
      const g = panelGeometry(st.frame, p); if (!g.corners) continue;
      const [c0, c1, , c3] = g.corners.map(v => new THREE.Vector3(...v)), u = c1.clone().sub(c0), v = c3.clone().sub(c0), n = new THREE.Vector3(...g.normal);
      const geo = new THREE.BoxGeometry(u.length(), v.length(), g.thickness), mid = c0.clone().addScaledVector(u, 0.5).addScaledVector(v, 0.5);
      const color = g.problems.length ? 0xd05050 : st.selPanel === p.id ? 0x6fb7ff : (p.material === 'acrylic' || p.material === 'polycarbonate') ? 0x9fd8ff : p.material === 'plywood' ? 0xc8a070 : p.material === 'mdf' ? 0xa88a68 : 0xc0c6cc;
      const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color, transparent: true, opacity: 0.38, depthWrite: false, side: THREE.DoubleSide, roughness: 0.3 }));
      mesh.applyMatrix4(new THREE.Matrix4().makeBasis(u.clone().normalize(), v.clone().normalize(), n).setPosition(mid));
      mesh.userData.panel = p.id; mesh.renderOrder = 2; group.add(mesh); meshes.set('panel:' + p.id, mesh);
      mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: 0x5a6a78 })));
    }
    // the ends of a single picked member get balls to drag
    if (st.sel.size === 1) {
      const m = st.frame.members.find(x => st.sel.has(x.id));
      if (m) for (const end of ['from', 'to']) { const h = new THREE.Mesh(new THREE.SphereGeometry(Math.max(...profileOf(m.profile).size) * 0.32, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffc040, depthTest: false })); h.renderOrder = 5; h.position.set(...m[end]); h.userData = { member: m.id, end }; group.add(h); handles.push(h); }
    }
    // two members picked: a yellow line between their nearest points (the Dimension tool's measurement)
    if (st.sel.size === 2) {
      const [a, b] = st.frame.members.filter(m => st.sel.has(m.id));
      if (a && b) { const g = memberGap(a, b); if (g.centre > 0.01) { const ln = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(...g.a), new THREE.Vector3(...g.b)]), new THREE.LineBasicMaterial({ color: 0xffd84a, depthTest: false })); ln.renderOrder = 6; group.add(ln); handles.push(ln); } }
    }
    // joints: a small dot in the connector's color
    for (const j of st.report?.joints || []) { const d = new THREE.Mesh(new THREE.SphereGeometry(2.2, 10, 8), new THREE.MeshBasicMaterial({ color: j.options.length ? 0x5fd18b : 0xff6060, depthTest: false })); d.renderOrder = 4; d.position.set(...j.at); group.add(d); handles.push(d); d.userData = { joint: j.key }; }
  }

  // ---- editing: gizmo on a pivot for moving the selection, or on an end ball for its length ----
  const gizmo = new TransformControls(cam, renderer.domElement); gizmo.setSize(0.8);
  const helper = gizmo.getHelper ? gizmo.getHelper() : gizmo; scene.add(helper); helper.visible = false;
  const pivot = new THREE.Object3D(); scene.add(pivot);
  let drag = null;
  gizmo.addEventListener('dragging-changed', e => { ctl.enabled = !e.value; if (e.value) startDrag(); else endDrag(); });
  gizmo.addEventListener('objectChange', () => dragMove());
  const snapV = v => Math.round(v / stepMm()) * stepMm();
  const stepMm = () => st.units === 'in' ? 25.4 * (st.step >= 1 ? st.step : 0.25) : st.step;
  function attach() {
    gizmo.detach(); helper.visible = false;
    if (!st.on || !st.sel.size) return;
    if (st.selEnd) { const h = handles.find(h => h.userData.member === st.selEnd.member && h.userData.end === st.selEnd.end); if (h) { gizmo.attach(h); helper.visible = true; return; } }
    const ms = st.frame.members.filter(m => st.sel.has(m.id)), c = [0, 1, 2].map(k => ms.reduce((s, m) => s + (m.from[k] + m.to[k]) / 2, 0) / ms.length);
    pivot.position.set(...c); gizmo.attach(pivot); helper.visible = true;
  }
  function startDrag() { drag = { start: (gizmo.object === pivot ? pivot.position : gizmo.object.position).clone(), members: JSON.parse(JSON.stringify(st.frame.members)) }; }
  function dragMove() {
    if (!drag) return;
    const o = gizmo.object;
    if (o === pivot) {
      const d = [snapV(o.position.x - drag.start.x), snapV(o.position.y - drag.start.y), snapV(o.position.z - drag.start.z)];
      for (const m of st.frame.members) if (st.sel.has(m.id)) { const was = drag.members.find(x => x.id === m.id); m.from = was.from.map((v, k) => v + d[k]); m.to = was.to.map((v, k) => v + d[k]); }
    } else {
      const { member, end } = o.userData, m = st.frame.members.find(x => x.id === member), was = drag.members.find(x => x.id === member), other = end === 'from' ? was.to : was.from;
      const f = memberFrame(was), dirOut = end === 'to' ? f.ax : f.ax.map(v => -v), p = o.position.toArray();
      // along the member only; the length snaps to the step, or the end to another member's end / face within 8 mm
      let L = Math.max(stepMm(), [0, 1, 2].reduce((s, k) => s + (p[k] - other[k]) * dirOut[k], 0));
      let best = null, bd = 8;
      for (const q of st.frame.members) { if (q.id === member) continue; const pf = profileOf(q.profile), half = Math.max(...pf.size) / 2;
        for (const e of [q.from, q.to]) for (const off of [0, -half, half]) { const t = [0, 1, 2].reduce((s, k) => s + (e[k] - other[k]) * dirOut[k], 0) + off; const d = Math.abs(t - L); if (d < bd) { bd = d; best = t; } } }
      L = best != null ? best : snapV(L);
      m[end] = other.map((v, k) => +(v + dirOut[k] * L).toFixed(2));
    }
    st.frame = { ...st.frame }; drawLight();
  }
  function endDrag() { if (!drag) return; drag = null; commit(); }
  // while dragging only the moved members are redrawn
  function drawLight() {
    for (const m of st.frame.members) {
      if (!st.sel.has(m.id)) continue; const mesh = meshes.get(m.id); if (!mesh) continue;
      const f = memberFrame(m); mesh.geometry.dispose(); mesh.geometry = new THREE.ExtrudeGeometry(profileShape(m.profile), { depth: f.L, bevelEnabled: false, curveSegments: 12 });
      mesh.matrix.identity(); mesh.position.set(0, 0, 0); mesh.quaternion.identity(); mesh.scale.set(1, 1, 1);
      mesh.applyMatrix4(new THREE.Matrix4().makeBasis(new THREE.Vector3(...f.x), new THREE.Vector3(...f.y), new THREE.Vector3(...f.ax)).setPosition(...m.from));
    }
    const m = st.frame.members.find(x => st.sel.has(x.id)); const lbl = box.querySelector('#frlen'); if (lbl && m) lbl.value = (st.units === 'in' ? lengthOf(m) / 25.4 : lengthOf(m)).toFixed(st.units === 'in' ? 2 : 1);
  }

  // ---- loading and saving ----
  async function load() {
    const slug = project(); if (!slug) return;
    const r = await api(`/${slug}/frame`); if (project() !== slug) return;
    st.raw = r.frame; st.mtime = r.mtime; st.errors = r.errors || []; st.report = r.report;
    st.frame = r.frame ? normalizeFrame(r.frame) : null; st.units = st.frame?.units || 'mm'; st.step = st.units === 'in' ? 0.5 : 10;
    for (const id of [...st.sel]) if (!st.frame?.members.some(m => m.id === id)) st.sel.delete(id);
    draw(); render(); attach();
    if (!st.fitted && st.frame?.members.length) { st.fitted = true; fit(); }
  }
  let saveTimer = null;
  function commit() { st.report = st.report && { ...st.report }; draw(); attach(); render(); clearTimeout(saveTimer); saveTimer = setTimeout(save, 250); }
  async function save() {
    const slug = project(); if (!slug || !st.frame) return;
    const raw = { ...(st.raw || {}), units: st.units, members: st.frame.members.map(m => ({ id: m.id, profile: m.profile, from: m.from.map(v => +v.toFixed(2)), to: m.to.map(v => +v.toFixed(2)), ...(m.turn ? { turn: m.turn } : {}), ...(m.name ? { name: m.name } : {}), ...(m.note ? { note: m.note } : {}) })), connectors: st.frame.connectors, extra: st.frame.extra,
      panels: (st.frame.panels || []).map(p => ({ id: p.id, ...(p.name ? { name: p.name } : {}), between: p.between, mount: p.mount, ...(p.mount === 'surface' && p.side === -1 ? { side: -1 } : {}), thickness: p.thickness, material: p.material, ...(p.note ? { note: p.note } : {}) })) };
    st.saving = true;
    try { const r = await api(`/${slug}/frame?base=${st.mtime}`, { method: 'PUT', body: JSON.stringify(raw) }); st.raw = r.frame; st.mtime = r.mtime; st.report = r.report; st.errors = r.errors || []; draw(); render(); attach(); status(' frame saved'); }
    catch (e) { status(' ' + (/409|changed on disk/.test(e.message) ? 'frame.json changed on disk: reloaded it' : 'could not save the frame: ' + e.message)); await load(); }
    finally { st.saving = false; }
  }
  function fit() {
    const b = new THREE.Box3().setFromObject(group); if (b.isEmpty()) return;
    const c = new THREE.Vector3(), s = new THREE.Vector3(); b.getCenter(c); b.getSize(s); const r = s.length() * 0.9;
    cam.position.set(c.x + r, c.y - r * 1.2, c.z + r * 0.8); ctl.target.copy(c); ctl.update();
  }
  const newId = () => { let n = st.frame.members.length + 1; while (st.frame.members.some(m => m.id === 'm' + n)) n++; return 'm' + n; };
  function addMember(profile) {
    if (!st.frame) st.frame = normalizeFrame({ units: st.units, members: [] });
    const t = ctl.target, at = [snapV(t.x), snapV(t.y), snapV(Math.max(t.z, 10))], L = st.units === 'in' ? 304.8 : 300;
    const m = { id: newId(), profile, from: at, to: [at[0] + L, at[1], at[2]], turn: 0, name: '', note: '' };
    st.frame.members.push(m); st.sel = new Set([m.id]); st.selEnd = null; commit();
  }

  // ---- the box ----
  // the profile "+ Add" offers: the last one added, else the one the frame uses most
  const addProf = () => st.addProf || Object.entries((st.frame?.members || []).reduce((c, m) => (c[m.profile] = (c[m.profile] || 0) + 1, c), {})).sort((a, b) => b[1] - a[1])[0]?.[0] || '2020';
  function render() {
    if (!st.on) return;
    const f = st.frame, r = st.report, sel = f?.members.filter(m => st.sel.has(m.id)) || [], one = sel.length === 1 ? sel[0] : null;
    const name = id => f.members.find(m => m.id === id)?.name || id;
    let h = `<div style="display:flex;gap:6px;align-items:center"><b style="flex:1">Frame</b><button class="ghost" data-a="units" title="Millimetres or inches (snapping and the numbers shown)">${st.units}</button><select id="frstep" title="Snap step">${(st.units === 'in' ? [0.25, 0.5, 1] : [1, 5, 10, 20]).map(v => `<option value="${v}"${v === st.step ? ' selected' : ''}>${v} ${st.units}</option>`).join('')}</select></div>`;
    h += `<div class="row"><select id="frprof">${Object.entries(PROFILES).map(([id, p]) => `<option value="${id}"${id === addProf() ? ' selected' : ''}>${id}: ${esc(p.name)}</option>`).join('')}</select><button data-a="add" title="Add a member of this profile at the middle of the view">+ Add</button></div>`;
    h += `<div class="pal" title="Drag a profile onto the view: on the floor it lies along x, on a member it stands out from the face you drop it on">${Object.keys(PROFILES).map(id => `<span draggable="true" data-prof="${id}">${id}</span>`).join('')}</div>`;
    for (const e of st.errors) h += `<div class="bad">! ${esc(e)}</div>`;
    if (!f?.members.length) {
      h += `<div class="dim" style="margin-top:8px">No frame yet. Add a profile, or ask Claude ("a 600 mm cube of 2020 with a shelf at 300").</div><div class="row"><button data-a="ask">Ask Claude to design it…</button></div>`;
      box.innerHTML = h; return;
    }
    if (one) {
      h += `<div class="h">Member ${esc(one.id)}</div><div class="row"><span>Name</span><input id="frname" value="${esc(one.name)}"></div>` +
        `<div class="row"><span>Profile</span><select id="frmprof">${Object.keys(PROFILES).map(id => `<option${id === one.profile ? ' selected' : ''}>${id}</option>`).join('')}</select></div>` +
        `<div class="row"><span>Length</span><input id="frlen" type="number" step="${st.units === 'in' ? 0.125 : 1}" value="${(st.units === 'in' ? lengthOf(one) / 25.4 : lengthOf(one)).toFixed(st.units === 'in' ? 2 : 1)}"><span style="min-width:0">${st.units}</span></div>` +
        `<div class="row"><span>Turn</span><button class="ghost" data-a="turn" title="Turn it 90° about its own axis (R)">${one.turn || 0}° ↻</button><button class="ghost" data-a="dup" title="Copy (Ctrl+D)">Copy</button><button class="ghost" data-a="del" title="Remove (Delete)">Remove</button></div>` +
        `<div class="dim">Drag the arrows to move it, a yellow ball to change its length (snaps to ${st.step} ${st.units} and to other members). Shift-click picks more.</div>`;
    } else if (sel.length) h += `<div class="h">${sel.length} members picked</div><div class="row"><button class="ghost" data-a="dup">Copy</button><button class="ghost" data-a="del">Remove</button>${sel.length === 2 ? `<button class="ghost" data-a="panel" title="A sheet (acrylic, plywood, Dibond…) filling the opening between these two parallel members">+ Panel between these</button>` : ''}</div><div class="dim">Drag the arrows to move them together.</div>`;
    if (sel.length === 2) {   // the Dimension tool on frames: nearest points of the two centre lines
      const g = memberGap(sel[0], sel[1]), U = v => st.units === 'in' ? (v / 25.4).toFixed(2) : Math.round(v * 10) / 10;
      h += `<div class="h">Between ${esc(sel[0].name || sel[0].id)} and ${esc(sel[1].name || sel[1].id)}</div>
        <div class="ln">centre to centre <b>${U(g.centre)} ${st.units}</b>${g.angle ? ` · ${g.angle}° apart` : ' · parallel'}</div>
        <div class="ln">${['x', 'y', 'z'].map((k, i) => `${k} ${U(Math.abs(g.vec[i]))}`).join(' · ')}</div>
        <div class="ln">clear between the faces <b>${U(g.gap)} ${st.units}</b>${g.gap === 0 ? ' (they touch)' : ''}</div>`;
    }
    h += `<div class="h">Members <span style="text-transform:none;letter-spacing:0">· ${f.members.length} · about ${r?.weight ?? '?'} kg</span></div>` + f.members.map(m => `<div class="mem${st.sel.has(m.id) ? ' on' : ''}" data-m="${esc(m.id)}"><span>${esc(m.id)}</span><span>${esc(m.profile)}</span><span class="dim">${esc(m.name)}</span><span>${unitLen(lengthOf(m))}</span></div>`).join('');
    if (r) {
      for (const c of r.clashes) h += `<div class="bad">✗ ${esc(name(c.a))} and ${esc(name(c.b))} run through each other (${c.depth} mm)</div>`;
      h += `<div class="h">Joints · ${r.joints.length}</div>` + r.joints.map(j => `<div class="j"><span title="${esc(j.key)}">${j.kind} ${esc(name(j.a))} / ${esc(name(j.b))}</span><select data-j="${esc(j.key)}">${j.options.map(o => `<option value="${o}"${o === j.options[0] ? ' selected' : ''}>${esc(CONNECTORS[o].name)}</option>`).join('') || '<option>none fits</option>'}</select></div>`).join('');
      h += `<div class="h">Parts</div>` + Object.entries(r.parts).map(([id, n]) => `<div class="ln">${n} x ${esc(CONNECTORS[id].name)}${r.ownedParts[id] ? ` <span class="dim">(have ${r.ownedParts[id]})</span>` : ''}</div>`).join('') +
        Object.entries(r.screws).map(([s, n]) => `<div class="ln">${n} x ${esc(s)} screw</div>`).join('') + Object.entries(r.tnuts).map(([s, n]) => `<div class="ln">${n} x ${esc(s)} T-nut</div>`).join('') +
        r.machining.map(m => `<div class="ln warn">machining: ${esc(m)}</div>`).join('');
      h += `<div class="h">Cut list <span style="text-transform:none;letter-spacing:0">· 3 mm saw kerf</span></div>` + r.bars.map(b => `<div class="ln bar">${b.owned ? '<span class="dim">on hand</span>' : '<b>buy</b>'} ${esc(b.profile)} ${unitLen(b.length)}: ${b.pieces.map(p => unitLen(p.length)).join(' + ')} <span class="dim">(${unitLen(b.left)} left)</span></div>`).join('');
      const missing = r.buy.parts.filter(p => p.buy), bars = Object.entries(r.buy.bars);
      if (bars.length || missing.length) h += `<div class="h">To buy</div>` + bars.map(([p, ls]) => `<div class="ln">${ls.length} x ${esc(p)} bar (${ls.map(unitLen).join(', ')})</div>`).join('') + missing.map(p => `<div class="ln">${p.buy} x ${esc(p.name)}${p.have ? ` <span class="dim">(have ${p.have})</span>` : ''}</div>`).join('') + `<div class="row"><button data-a="shop" title="Add the bars and parts to buy to this project's shopping list (store search links)">Add to the shopping list</button></div>`;
      const sag = r.deflection.filter(d => !d.ok); for (const d of sag) h += `<div class="warn">! ${esc(d.name || d.id)} sags ${d.mm} mm under its own weight (more than ${d.limit}): a deeper profile on edge, or a support</div>`;
      for (const o of r.order) h += `<div class="warn">order: ${esc(o.text)}</div>`;
    }
    if (f.panels?.length) {
      h += `<div class="h">Panels · ${f.panels.length}</div>`;
      for (const p of f.panels) {
        const g = panelGeometry(f, p), on = st.selPanel === p.id;
        h += `<div class="mem${on ? ' on' : ''}" data-pn="${esc(p.id)}"><span>${esc(p.name || p.id)}</span><span>${g.size ? `${unitLen(g.size[0])} x ${unitLen(g.size[1])} · ${g.grams} g` : ''}</span></div>`;
        if (on) h += `<div class="row"><span>Name</span><input data-pk="name" value="${esc(p.name)}" placeholder="${esc(p.id)}"></div>
          <div class="row"><span>Mount</span><select data-pk="mount"><option value="slot"${p.mount === 'slot' ? ' selected' : ''}>in the slots</option><option value="surface"${p.mount === 'surface' ? ' selected' : ''}>screwed on the face</option></select>${p.mount === 'surface' ? `<button class="ghost" data-a="pflip" title="Put it on the other face">⇅</button>` : ''}</div>
          <div class="row"><span>Sheet</span><select data-pk="material">${Object.entries(SHEETS).map(([k, v]) => `<option value="${k}"${p.material === k ? ' selected' : ''}>${esc(v.name)}</option>`).join('')}</select><select data-pk="thickness" style="flex:0 0 64px">${[...new Set([...SHEETS[p.material].thick, p.thickness])].sort((x, y) => x - y).map(t => `<option value="${t}"${t === p.thickness ? ' selected' : ''}>${t} mm</option>`).join('')}</select></div>
          ${g.mount ? `<div class="dim">${esc(g.mount)}</div>` : ''}<div class="row"><button class="ghost" data-a="pdel">Remove panel</button></div>`;
        for (const x of g.problems) h += `<div class="bad">! ${esc(p.name || p.id)}: ${esc(x)}</div>`;
      }
      const sheets = r?.panels?.sheets || [];
      if (sheets.length) h += `<div class="dim" style="margin-top:4px">Sheets: ${sheets.map(x => `${esc(x.name)} ${x.thickness} mm, ${x.pieces.length} piece${x.pieces.length > 1 ? 's' : ''} (${x.area} m²)`).join('; ')}</div>`;
    }
    h += `<div class="row" style="margin-top:8px"><button data-a="ask">Ask Claude about the frame…</button><button class="ghost" data-a="fit">Fit view</button></div>`;
    box.innerHTML = h;
  }
  box.addEventListener('click', e => {
    const b = e.target.closest('[data-a]'), mem = e.target.closest('[data-m]');
    const pn = e.target.closest('[data-pn]');
    if (pn) { st.selPanel = st.selPanel === pn.dataset.pn ? null : pn.dataset.pn; draw(); render(); return; }
    if (mem) { const id = mem.dataset.m; if (e.shiftKey) { st.sel.has(id) ? st.sel.delete(id) : st.sel.add(id); } else st.sel = new Set([id]); st.selEnd = null; draw(); attach(); render(); return; }
    if (!b) return;
    const a = b.dataset.a;
    if (a === 'add') { st.addProf = box.querySelector('#frprof').value; return addMember(st.addProf); }
    if (a === 'units') { st.units = st.units === 'mm' ? 'in' : 'mm'; st.step = st.units === 'in' ? 0.5 : 10; if (st.frame) st.frame.units = st.units; return commit(); }
    if (a === 'fit') return fit();
    if (a === 'ask') return ask(st.frame?.members.length ? 'In the frame (frame.json): ' : 'Design a T-slot frame for this project in frame.json: ');
    if (a === 'turn') return turnSel();
    if (a === 'dup') return dupSel();
    if (a === 'del') return delSel();
    if (a === 'shop') return toShopping();
    if (a === 'panel') { const ids = [...st.sel]; let n = (st.frame.panels?.length || 0) + 1; while (st.frame.panels?.some(p => p.id === 'p' + n)) n++;
      const p = { id: 'p' + n, name: '', between: ids, mount: 'slot', side: 1, thickness: 3, material: 'acrylic', note: '' };
      const g = panelGeometry(st.frame, p); if (!g.size) { status(' ' + (g.problems[0] || 'no panel fits there')); return; }
      (st.frame.panels ||= []).push(p); st.selPanel = p.id; return commit(); }
    const sp = st.frame?.panels?.find(p => p.id === st.selPanel);
    if (a === 'pdel' && sp) { st.frame.panels = st.frame.panels.filter(p => p !== sp); st.selPanel = null; return commit(); }
    if (a === 'pflip' && sp) { sp.side = sp.side === -1 ? 1 : -1; return commit(); }
  });
  box.addEventListener('change', e => {
    const t = e.target, one = st.frame?.members.find(m => st.sel.has(m.id));
    if (t.id === 'frstep') { st.step = +t.value; return; }
    if (t.dataset.j) { st.frame.connectors[t.dataset.j] = t.value; return commit(); }
    const sp = st.frame?.panels?.find(p => p.id === st.selPanel);
    if (t.dataset.pk && sp) { const k = t.dataset.pk; if (k === 'thickness') sp.thickness = +t.value; else if (k === 'material') { sp.material = t.value; if (!SHEETS[t.value].thick.includes(sp.thickness)) sp.thickness = SHEETS[t.value].thick[Math.min(1, SHEETS[t.value].thick.length - 1)]; } else sp[k] = k === 'name' ? t.value.trim() : t.value; return commit(); }
    if (!one) return;
    if (t.id === 'frname') { one.name = t.value.trim(); return commit(); }
    if (t.id === 'frmprof') { one.profile = t.value; return commit(); }
    if (t.id === 'frlen') { const L = Math.max(1, +t.value * (st.units === 'in' ? 25.4 : 1)), f = memberFrame(one); one.to = one.from.map((v, k) => +(v + f.ax[k] * L).toFixed(2)); return commit(); }
  });
  function turnSel() { for (const m of st.frame.members) if (st.sel.has(m.id)) m.turn = ((m.turn || 0) + 90) % 180; commit(); }
  function dupSel() { const add = []; for (const m of st.frame.members) if (st.sel.has(m.id)) { const d = st.units === 'in' ? 50.8 : 50; add.push({ ...JSON.parse(JSON.stringify(m)), id: '', from: m.from.map((v, k) => k === 1 ? v + d : v), to: m.to.map((v, k) => k === 1 ? v + d : v) }); } for (const m of add) { m.id = newId(); st.frame.members.push(m); } st.sel = new Set(add.map(m => m.id)); st.selEnd = null; commit(); }
  function delSel() { st.frame.members = st.frame.members.filter(m => !st.sel.has(m.id)); st.sel.clear(); st.selEnd = null; commit(); }
  async function toShopping() {
    const slug = project(), r = st.report; if (!r) return;
    let sh; try { sh = await api(`/${slug}/shopping`); } catch { sh = {}; }
    const list = sh.shopping || sh.list || { currency: 'USD', items: [] }; list.items = list.items || [];
    const q = s => `https://www.amazon.com/s?k=${encodeURIComponent(s)}`, have = new Set(list.items.map(i => i.id));
    for (const [p, ls] of Object.entries(r.buy.bars)) { const id = `extrusion-${p}`.toLowerCase(); if (!have.has(id)) list.items.push({ id, name: `${PROFILES[p]?.name || p} bars: ${ls.join(', ')} mm`, qty: ls.length, links: [{ store: 'Amazon (search)', url: q(`${p} aluminum extrusion ${ls[0]}mm`) }], note: 'From the Frame view. A store search, not a picked listing: choose one, or cut from longer bars.' }); }
    for (const p of r.buy.parts.filter(p => p.buy)) { const id = `frame-${p.id}`; if (!have.has(id)) list.items.push({ id, name: p.name, qty: p.buy, links: [{ store: 'Amazon (search)', url: q(`${p.name} ${Object.keys(r.screws)[0] || ''} extrusion`) }], note: 'From the Frame view: a store search.' }); }
    for (const [s, n] of Object.entries(r.screws)) { const id = `frame-screw-${s}`.toLowerCase().replace(/[^a-z0-9-]/g, '-'); if (!have.has(id)) list.items.push({ id, name: `${s} screws for the frame`, qty: n, links: [], note: 'Length depends on the connectors (usually 8-10 mm for 20 series brackets).' }); }
    for (const [s, n] of Object.entries(r.tnuts)) { const id = `frame-tnut-${s}`.toLowerCase().replace(/[^a-z0-9-]/g, '-'); if (!have.has(id)) list.items.push({ id, name: `${s} T-nuts for the frame`, qty: n, links: [], note: 'Drop-in ones can go in after assembly.' }); }
    try { await api(`/${slug}/shopping`, { method: 'PUT', body: JSON.stringify(list) }); status(' added to the shopping list (Details → Shopping)'); } catch (e) { status(' could not update the shopping list: ' + e.message); }
  }

  // ---- the palette: drag a profile onto the view ----
  box.addEventListener('dragstart', e => { const p = e.target.closest?.('[data-prof]'); if (p) { e.dataTransfer.setData('text/x-shapes-profile', p.dataset.prof); e.dataTransfer.effectAllowed = 'copy'; } });
  renderer.domElement.addEventListener('dragover', e => { if (st.on && [...(e.dataTransfer?.types || [])].includes('text/x-shapes-profile')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
  renderer.domElement.addEventListener('drop', e => {
    const prof = st.on && e.dataTransfer?.getData('text/x-shapes-profile'); if (!prof || !PROFILES[prof]) return;
    e.preventDefault(); e.stopPropagation(); dropMember(prof, e.clientX, e.clientY);
  });
  function dropMember(profile, cx, cy) {
    if (!st.frame) st.frame = normalizeFrame({ units: st.units, members: [] });
    const r = renderer.domElement.getBoundingClientRect(), ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1), cam);
    const L = st.units === 'in' ? 304.8 : 300, half = Math.max(...profileOf(profile).size) / 2;
    const hit = ray.intersectObjects([...meshes.values()], false).find(h => h.object.userData.member);
    let from, dir;
    if (hit) {   // stand out from the face it was dropped on, the end butting the face (a tee joint)
      const q = st.frame.members.find(m => m.id === hit.object.userData.member), f = memberFrame(q);
      const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld).toArray(), k = n.map(Math.abs).indexOf(Math.max(...n.map(Math.abs)));
      dir = [0, 0, 0]; dir[k] = Math.sign(n[k]);
      if (Math.abs(dir[0] * f.ax[0] + dir[1] * f.ax[1] + dir[2] * f.ax[2]) > 0.9) {   // on an end face: carry on in line
        from = (dir[0] * (q.to[0] - q.from[0]) + dir[1] * (q.to[1] - q.from[1]) + dir[2] * (q.to[2] - q.from[2])) > 0 ? [...q.to] : [...q.from];
      } else {
        const p = hit.point.toArray(), t = Math.max(0, Math.min(f.L, snapV([0, 1, 2].reduce((s, i) => s + (p[i] - q.from[i]) * f.ax[i], 0))));
        from = q.from.map((v, i) => v + f.ax[i] * t);
        const faceOff = [0, 1, 2].reduce((s, i) => s + (p[i] - from[i]) * dir[i], 0);   // the centre line out to the face
        from = from.map((v, i) => +(v + dir[i] * faceOff).toFixed(2));
      }
    } else {   // on the floor (z = 0): lying along x
      const pt = new THREE.Vector3(); if (!ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), pt)) return;
      from = [snapV(pt.x), snapV(pt.y), half]; dir = [1, 0, 0];
    }
    const m = { id: newId(), profile, from, to: from.map((v, i) => +(v + dir[i] * L).toFixed(2)), turn: 0, name: '', note: '' };
    st.addProf = profile; st.frame.members.push(m); st.sel = new Set([m.id]); st.selEnd = null; commit();
    status(` added a ${profile} member (${unitLen(L)}): drag its yellow ball to set the length`);
  }

  // ---- picking in the 3D view ----
  let down = null;
  renderer.domElement.addEventListener('pointerdown', e => { if (st.on && e.button === 0) down = [e.clientX, e.clientY]; });
  renderer.domElement.addEventListener('pointerup', e => {
    if (!st.on || !down || gizmo.dragging || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) { down = null; return; } down = null;
    const r = renderer.domElement.getBoundingClientRect(), ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), cam);
    const hits = ray.intersectObjects([...handles, ...meshes.values()], false), hit = hits.find(h => h.object.userData.member || h.object.userData.end);
    if (!hit && hits[0]?.object.userData.panel) { st.selPanel = hits[0].object.userData.panel; draw(); render(); return; }   // a panel only when no member is under it
    if (hit?.object.userData.end) { st.selEnd = { member: hit.object.userData.member, end: hit.object.userData.end }; attach(); return; }
    const id = hit?.object.userData.member;
    if (!id) { if (!e.shiftKey) { st.sel.clear(); st.selEnd = null; draw(); attach(); render(); } return; }
    if (e.shiftKey) { st.sel.has(id) ? st.sel.delete(id) : st.sel.add(id); } else st.sel = new Set([id]);
    st.selEnd = null; draw(); attach(); render();
  });
  addEventListener('keydown', e => {
    if (!st.on || e.target.closest?.('input,textarea,select') || !st.sel.size) return;
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); delSel(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') { e.preventDefault(); dupSel(); }
    else if (e.key.toLowerCase() === 'r' && !e.ctrlKey && !e.metaKey) turnSel();
    else if (e.key === 'Escape') { if (st.selEnd) st.selEnd = null; else st.sel.clear(); draw(); attach(); render(); }
  });

  return {
    show(on) {
      if (st.on === on) return; st.on = on; group.visible = on; document.body.classList.toggle('frame', on); setModelHidden(on);
      if (on) { st.pollKey = ''; st.fitted = false; load().catch(e => status(' frame: ' + e.message)); } else { gizmo.detach(); helper.visible = false; }
    },
    shown: () => st.on,
    poll(p) { if (!st.on || drag || st.saving) return; const key = `${p.slug}:${p.frame}`; if (key === st.pollKey) return; const first = !st.pollKey; st.pollKey = key; if (!first && p.frame === st.mtime) return; load().catch(() => {}); },
    context() {
      if (!st.on || !st.frame) return null;
      const sel = st.frame.members.filter(m => st.sel.has(m.id)).map(m => `${m.id} (${m.profile}, ${lengthOf(m)} mm${m.name ? ', ' + m.name : ''})`);
      return `the user is in the Frame view (frame.json, ${st.frame.members.length} members)${sel.length ? `; picked: ${sel.join(', ')}` : ''}.`;
    },
  };
}
