// Blocked zones of the printer camera (2.30.0; outlines 2.31.0): shapes over the camera picture that the server paints
// black (printer.js cameraArgs) before the live view, snapshots, layer frames or timelapses are shown or saved, e.g. a
// mirror behind the printer. Opened from Notifications → Settings → Camera (not from the picture, so it is not changed
// by accident). The picture shown is the server's own blocked snapshot: a part already blocked never shows here either.
// Drawing: click points around the area, then click the first point again (or double-click / Enter) to close the
// shape; Esc drops the shape being drawn; a drag on empty picture makes a box. A click on a finished shape selects it:
// drag it to move it, drag its points to change it, × or Delete removes it. Save PUTs { zones } to /printer/mask (the server draws
// the mask picture from them) and closes; ticking "black out
// saved videos and frames too" also runs every kept timelapse and frame through them (POST /printer/mask/apply).

const PW = 1440, PH = 1080;
const css = `
#maskwin{position:fixed;inset:0;z-index:80;background:#000a;display:none;align-items:center;justify-content:center}
#maskwin.show{display:flex}
#maskwin .card{background:#161a20;border:1px solid #2f3640;border-radius:12px;padding:14px 16px;width:min(920px,94vw);max-height:94vh;overflow:auto;box-shadow:0 12px 40px #000a;color:#cfd6df;font-size:13px}
#maskwin h3{margin:0 0 6px;font-size:15px;display:flex;align-items:center;gap:8px}#maskwin h3 .x{margin-left:auto}
#maskwin .pic{position:relative;width:min(100%,calc(66vh * 4 / 3));aspect-ratio:4/3;margin:10px auto;background:#0d1014;border-radius:8px;overflow:hidden;cursor:crosshair;user-select:none;touch-action:none}
#maskwin .pic img{position:absolute;inset:0;width:100%;height:100%;object-fit:fill;pointer-events:none}
#maskwin svg{position:absolute;inset:0;width:100%;height:100%}
#maskwin svg .zone{fill:#e05a5a66;stroke:#e05a5a;stroke-width:3;cursor:move}
#maskwin svg .zone.sel{fill:#ffb34755;stroke:#ffb347}
#maskwin svg .draft{fill:#6aa0e033;stroke:#6aa0e0;stroke-width:3;stroke-dasharray:10 6;pointer-events:none}
#maskwin svg .pt{fill:#ffb347;stroke:#161a20;stroke-width:2;cursor:grab}
#maskwin svg .pt.first{fill:#6aa0e0;cursor:pointer}
#maskwin .row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}#maskwin .row .sp{flex:1}
#maskwin .msg{margin:6px 0 0;color:#8f99a6}#maskwin .msg.bad{color:#e07a7a}
#maskwin label.apply{display:flex;gap:6px;align-items:center;font-size:12px;color:#cfd6df}
`;

export function initCamMask({ status } = {}) {
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  const win = document.createElement('div'); win.id = 'maskwin'; document.body.appendChild(win);
  let zones = [], draft = null, sel = -1, saved = '', drag = null, imgUrl = '';

  const K = x => (x * PW).toFixed(1), Kv = y => (y * PH).toFixed(1);
  const path = pts => pts.map(p => `${K(p[0])},${Kv(p[1])}`).join(' ');
  function svg() {
    let h = zones.map((z, i) => `<polygon class="zone${i === sel ? ' sel' : ''}" data-z="${i}" points="${path(z.pts)}"/>`).join('');
    if (sel >= 0 && zones[sel]) h += zones[sel].pts.map((p, j) => `<circle class="pt" data-p="${j}" cx="${K(p[0])}" cy="${Kv(p[1])}" r="12"/>`).join('');
    if (draft) {
      h += `<polyline class="draft" points="${path(draft.hover ? [...draft.pts, draft.hover] : draft.pts)}"/>`;
      h += draft.pts.map((p, j) => `<circle class="pt${j === 0 ? ' first' : ''}" ${j === 0 ? 'data-close="1"' : ''} cx="${K(p[0])}" cy="${Kv(p[1])}" r="${j === 0 ? 15 : 9}"/>`).join('');
    }
    return h;
  }
  function render() {
    win.innerHTML = `<div class="card" role="dialog" aria-label="Blocked camera zones">
      <h3>Blocked camera zones<button class="ghost x" data-m="close" title="Close without saving">×</button></h3>
      <div class="dim">Click points around what should never be seen (a mirror, a window) and click the first point again to close the shape; or drag a box. Blocked zones are painted black on the server before anything is shown or saved: the live view, pictures, layer frames and timelapses. Parts already blocked stay black here too.</div>
      <div class="pic"><img alt="" src="${imgUrl}"><svg viewBox="0 0 ${PW} ${PH}" preserveAspectRatio="none">${svg()}</svg></div>
      <div class="row"><span class="cnt"></span><span class="sp"></span>
        <button class="ghost" data-m="del" title="Remove the selected shape (Delete)">Remove shape</button>
        <button class="ghost" data-m="clear">Remove all</button></div>
      <div class="row" style="margin-top:8px"><label class="apply"><input type="checkbox" data-m="applyck"> also black out the timelapses and layer frames already saved (rewrites them; cannot be undone)</label><span class="sp"></span>
        <button class="ghost" data-m="close">Cancel</button><button data-m="save">Save</button></div>
      <p class="msg"></p></div>`;
    const img = win.querySelector('.pic img');
    img.onerror = () => { img.style.display = 'none'; win.querySelector('.pic').insertAdjacentHTML('afterbegin', '<div class="dim" style="position:absolute;inset:0;display:grid;place-items:center">No camera picture right now: you can still draw zones.</div>'); };
    update();
  }
  function update() {
    const s = win.querySelector('svg'); if (s) s.innerHTML = svg();
    const n = zones.length, c = win.querySelector('.cnt');
    if (c) c.textContent = draft ? `Drawing: ${draft.pts.length} point${draft.pts.length === 1 ? '' : 's'} (click the first point, double-click or Enter to finish; Esc drops it)` : n ? `${n} blocked zone${n > 1 ? 's' : ''}${sel >= 0 ? ' · one selected: drag it or its points' : ''}` : 'No zones yet';
    const d = win.querySelector('[data-m=del]'); if (d) d.disabled = sel < 0;
    const cl = win.querySelector('[data-m=clear]'); if (cl) cl.disabled = !n;
  }
  const say = (t, bad) => { const m = win.querySelector('.msg'); if (m) { m.textContent = t; m.className = 'msg' + (bad ? ' bad' : ''); } };

  async function open() {
    win.classList.add('show'); sel = -1; draft = null; imgUrl = `/printer/snapshot?t=${Date.now()}`;
    try { zones = (await (await fetch('/printer/mask')).json()).zones || []; } catch { zones = []; }
    saved = JSON.stringify(zones); render();
  }
  function close(force) {
    if (!force && (draft || JSON.stringify(zones) !== saved) && !confirm('Close without saving the blocked zones?')) return;
    win.classList.remove('show'); win.innerHTML = ''; draft = null;
  }
  const finish = () => { if (draft && draft.pts.length >= 3) { zones.push({ pts: draft.pts }); sel = zones.length - 1; } draft = null; update(); };

  async function save() {
    if (draft) finish();
    const apply = win.querySelector('[data-m=applyck]')?.checked;
    try {
      const r = await fetch('/printer/mask', { method: 'PUT', body: JSON.stringify({ zones }) });
      const j = await r.json(); if (!r.ok || j.error) throw new Error(j.error || r.statusText);
      saved = JSON.stringify(zones);
      if (apply) {
        const a = await (await fetch('/printer/mask/apply', { method: 'POST' })).json();
        status?.(a.total ? `Blocked zones saved; blacking out ${a.total} saved timelapses and frames in the background.` : 'Blocked zones saved.');
      } else status?.(`Blocked zones saved (${zones.length}). The live view restarts with them.`);
      close(true);
    } catch (e) { say('Not saved: ' + e.message, true); }
  }

  const at = e => { const r = win.querySelector('.pic').getBoundingClientRect(); return [Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), Math.max(0, Math.min(1, (e.clientY - r.top) / r.height))]; };
  win.addEventListener('pointerdown', e => {
    const pic = e.target.closest('.pic'); if (!pic || e.button) return;
    e.preventDefault(); pic.setPointerCapture?.(e.pointerId);
    const p = at(e), pt = e.target.closest('[data-p]'), zn = e.target.closest('[data-z]');
    if (draft) { drag = { kind: 'click', p0: p }; return; }
    if (pt && sel >= 0) { drag = { kind: 'point', j: +pt.dataset.p }; return; }
    if (zn) { sel = +zn.dataset.z; drag = { kind: 'move', last: p }; update(); return; }
    sel = -1; drag = { kind: 'empty', p0: p }; update();
  });
  win.addEventListener('pointermove', e => {
    if (!win.classList.contains('show') || !win.querySelector('.pic')) return;
    const p = at(e);
    if (draft && !drag) { draft.hover = p; update(); return; }
    if (!drag) return;
    if (drag.kind === 'point') { zones[sel].pts[drag.j] = p; update(); }
    if (drag.kind === 'move') {
      const dx = p[0] - drag.last[0], dy = p[1] - drag.last[1]; drag.last = p;
      zones[sel].pts = zones[sel].pts.map(q => [Math.max(0, Math.min(1, q[0] + dx)), Math.max(0, Math.min(1, q[1] + dy))]); update();
    }
    if (drag.kind === 'empty' && (drag.box || Math.hypot(p[0] - drag.p0[0], p[1] - drag.p0[1]) > 0.015)) {
      const [x0, y0] = drag.p0; drag.box = [[x0, y0], [p[0], y0], p, [x0, p[1]]];
      draft = { pts: drag.box, box: true }; update();
    }
  });
  win.addEventListener('pointerup', e => {
    if (!drag) return;
    const d = drag; drag = null;
    if (d.kind === 'empty') {
      if (d.box) { draft = null; if (Math.abs(d.box[2][0] - d.box[0][0]) > 0.01 && Math.abs(d.box[2][1] - d.box[0][1]) > 0.01) { zones.push({ pts: d.box }); sel = zones.length - 1; } }
      else draft = { pts: [d.p0] };   // a click on empty picture starts a new outline
      return update();
    }
    if (d.kind === 'click' && draft) {
      if (e.target.closest('[data-close]') && draft.pts.length >= 3) return finish();
      draft.pts.push(d.p0); update();
    }
  });
  win.addEventListener('dblclick', e => { if (draft && e.target.closest('.pic')) { draft.pts.pop(); finish(); } });
  win.addEventListener('click', e => {
    if (e.target === win) return close();
    const b = e.target.closest('button[data-m]'); if (!b) return;
    const m = b.dataset.m;
    if (m === 'close') close();
    if (m === 'save') save();
    if (m === 'del' && sel >= 0) { zones.splice(sel, 1); sel = -1; update(); }
    if (m === 'clear') { zones = []; sel = -1; draft = null; update(); }
  });
  addEventListener('keydown', e => {
    if (!win.classList.contains('show')) return;
    if (e.key === 'Escape') { if (draft) { draft = null; update(); } else close(); }
    if (e.key === 'Enter' && draft) finish();
    if ((e.key === 'Delete' || e.key === 'Backspace') && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName)) {
      if (draft) { draft.pts.pop(); if (!draft.pts.length) draft = null; update(); }
      else if (sel >= 0) { zones.splice(sel, 1); sel = -1; update(); }
    }
  });
  return { open };
}
