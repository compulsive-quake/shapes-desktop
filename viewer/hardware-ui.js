// The Hardware window: screws, nuts, washers, inserts, bearings and magnets in their real sizes (lib/hardware-core.js),
// apart from the component library (boards, motors, connectors). Pick a kind and size, then a length: a drawing, the
// numbers, the id an assembly.json part uses ("hardware": "<id>") and the call that cuts its hole. The top of the list
// shows what the open project's assembly uses.
import { HW_KINDS, HW_GROUP, SCREW_KINDS, SCREWS, BEARINGS, MAGNETS, INSERTS, WASHERS, NUTS, hardware, hardwareId, hardwareTris, hasKind, lengthsFor, findHardware } from '/lib/hardware-core.js';

export function initHardware({ project, status, ask }) {
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const st = { open: false, q: '', system: 'metric', kind: 'cap', id: 'm3x10-cap', used: [] };
  try { const k = JSON.parse(localStorage.getItem('hardware') || '{}'); if (k.system === 'inch') st.system = 'inch'; if (HW_KINDS[k.kind]) st.kind = k.kind; if (hardware(k.id)) st.id = k.id; } catch {}
  const win = document.createElement('div'); win.id = 'hwwin'; document.body.appendChild(win);
  const css = document.createElement('style'); css.textContent = `
    #hwwin{position:fixed;inset:0;z-index:30;display:none;align-items:center;justify-content:center;background:#0009;padding:24px;box-sizing:border-box}#hwwin.show{display:flex}
    #hwwin .box{background:#161a20;border:1px solid #2f3640;border-radius:12px;width:min(960px,100%);height:min(700px,100%);display:flex;flex-direction:column;overflow:hidden;font-size:13px;color:#cfd6df}
    #hwwin header{display:flex;gap:10px;align-items:center;padding:12px 16px;border-bottom:1px solid #262c35}#hwwin header h2{margin:0;font-size:15px;color:#e6edf3}#hwwin header input{flex:1;min-width:0;max-width:340px}#hwwin header .x{margin-left:auto}
    #hwwin .cols{display:grid;grid-template-columns:270px 1fr;min-height:0;flex:1}#hwwin .side{border-right:1px solid #262c35;overflow:auto;padding:10px}
    #hwwin h4{margin:12px 0 5px;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:#8f99a6;font-weight:600}#hwwin .side h4:first-child{margin-top:0}
    #hwwin .it{display:flex;gap:8px;width:100%;text-align:left;background:none;border:0;color:inherit;font:inherit;padding:5px 8px;border-radius:6px;cursor:pointer}#hwwin .it span{flex:1}#hwwin .it:hover{background:#1c2128}#hwwin .it.on{background:#24364a;color:#e6edf3}#hwwin .it b{color:#8f99a6;font-weight:500}
    #hwwin .main{overflow:auto;padding:14px 18px}#hwwin .chips{display:flex;flex-wrap:wrap;gap:5px}#hwwin .chips button{padding:3px 10px;font-size:12.5px;background:#232830;border:1px solid #2f3640;color:#cfd6df;border-radius:999px}#hwwin .chips button.on{background:#3b5f8f;border-color:#6aa0e0;color:#fff}
    #hwwin .card{display:flex;gap:20px;flex-wrap:wrap;align-items:flex-start;margin-top:16px}#hwwin .card svg{width:230px;max-width:100%;aspect-ratio:1;height:auto;flex:none;background:#0f1216;border-radius:10px}#hwwin .card h3{margin:0 0 8px;font-size:16px;color:#e6edf3}
    #hwwin table{border-collapse:collapse}#hwwin td{padding:3px 16px 3px 0;vertical-align:top}#hwwin td:first-child{color:#8f99a6}
    #hwwin .code{display:flex;gap:8px;align-items:center;margin:6px 0}#hwwin code{background:#0f1216;border-radius:6px;padding:5px 9px;font:12px ui-monospace,monospace;overflow-wrap:anywhere}#hwwin .code button{flex:none;padding:3px 9px;font-size:12px}
    #hwwin .dim{color:#8f99a6}#hwwin.dnarrow .cols{grid-template-columns:200px 1fr}`;
  document.head.appendChild(css);

  const sizesOf = kind => kind === 'bearing' ? Object.keys(BEARINGS) : kind === 'magnet' ? Object.keys(MAGNETS) : Object.keys(SCREWS).filter(s => (s[0] === 'M') === (st.system === 'metric') && hasKind(s, kind));
  const label = (size, kind) => kind === 'magnet' ? size.replace('x', ' × ') : size;
  function pick(id) { const h = hardware(id); if (!h) return; st.id = h.id; st.kind = h.kind; if (h.kind !== 'bearing' && h.kind !== 'magnet') st.system = h.system; keep(); }
  function keep() { try { localStorage.setItem('hardware', JSON.stringify({ system: st.system, kind: st.kind, id: st.id })); } catch {} }
  // the same kind (or system) in another size: keep the size and length when they exist
  function move({ kind = st.kind, system = st.system, size }) {
    const was = hardware(st.id); st.kind = kind; st.system = system;
    const sizes = sizesOf(kind); if (!sizes.length) { st.system = 'metric'; return move({ kind, system: 'metric', size }); }
    const s = size || (sizes.includes(was.size) ? was.size : sizes.includes('M3') ? 'M3' : sizes[0]);
    if (!SCREW_KINDS.includes(kind)) return pick(hardwareId(kind, s));
    const ls = lengthsFor(s), near = ls.map(l => hardware(hardwareId(kind, s, l))).filter(Boolean).sort((a, b) => Math.abs(a.length - (was.length || 10)) - Math.abs(b.length - (was.length || 10)))[0];
    pick(near.id);
  }

  // the item seen from above and the side, drawn from the same triangles as the Assembly view
  function drawing(h) {
    const P = hardwareTris(h), ca = Math.cos(-0.6), sa = Math.sin(-0.6), ce = Math.cos(0.62), se = Math.sin(0.62), F = [];
    const view = (x, y, z) => { const a = x * ca - y * sa, b = x * sa + y * ca; return [a, -(z * ce + b * se), z * se - b * ce]; };   // right, down, towards the eye
    let lo = [1e9, 1e9], hi = [-1e9, -1e9];
    for (let i = 0; i < P.length; i += 9) {
      const p = [0, 3, 6].map(o => view(P[i + o], P[i + o + 1], P[i + o + 2])), u = p[1].map((v, k) => v - p[0][k]), v = p[2].map((w, k) => w - p[0][k]);
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...n);
      for (const q of p) for (let k = 0; k < 2; k++) { lo[k] = Math.min(lo[k], q[k]); hi[k] = Math.max(hi[k], q[k]); }
      if (l < 1e-9 || n[2] >= 0) continue;   // y runs down here, so faces towards the eye have n.z < 0
      const s = Math.max(0, (0.35 * n[0] + 0.65 * n[1] - 0.67 * n[2]) / l), g = Math.round(62 + 165 * s);
      F.push([p[0][2] + p[1][2] + p[2][2], p.map(q => q[0].toFixed(3) + ',' + q[1].toFixed(3)).join(' '), `rgb(${g},${g + 4},${Math.min(255, g + 12)})`]);
    }
    F.sort((a, b) => a[0] - b[0]);
    const w = Math.max(hi[0] - lo[0], hi[1] - lo[1]) * 1.2, cx = (lo[0] + hi[0]) / 2, cy = (lo[1] + hi[1]) / 2;
    return `<svg role="img" aria-label="${esc(h.name)}" viewBox="${cx - w / 2} ${cy - w / 2} ${w} ${w}">${F.map(f => `<polygon points="${f[1]}" fill="${f[2]}" stroke="${f[2]}" stroke-width="${w / 900}"/>`).join('')}</svg>`;
  }
  function facts(h) {
    const mm = v => `${+(+v).toFixed(2)} mm`, o = [], s = SCREWS[h.size];
    if (h.length) o.push(['Length', mm(h.length) + (h.kind === 'flat' ? ', head included' : h.kind === 'set' ? '' : ', under the head')], ['Thread Ø', mm(h.d)]);
    if (h.headH) o.push([h.af ? 'Head' : 'Head Ø × height', h.af ? `${mm(h.af)} across flats, ${mm(h.headH)} high` : `${+h.head.toFixed(2)} × ${mm(h.headH)}`]);
    if (h.key) o.push(['Hex key', h.key]);
    if (h.length) o.push(['Hole it passes through', `Ø${mm(s.d + 0.5)}`], ['Hole it cuts its thread in', `Ø${mm(s.tap)} (plastic)`]);
    if (h.kind === 'nut' || h.kind === 'nylock') o.push(['Across flats', mm(h.af)], ['Height', mm(h.total)]);
    if (h.kind === 'washer' || h.kind === 'bearing') o.push(['Bore', mm(h.bore)], ['Outside Ø', mm(h.od)], ['Thickness', mm(h.total)]);
    if (h.kind === 'insert') o.push(['Hole to print', `Ø${mm(h.hole)}, ${mm(h.total)} deep`], ['Outside Ø', mm(h.od)]);
    if (h.kind === 'magnet') o.push(['Ø × height', `${h.od} × ${mm(h.total)}`]);
    o.push(['Weight', `about ${h.grams} g`]);
    return o;
  }
  const cutCall = h => h.length && h.kind !== 'hex' && h.kind !== 'set' ? `screwHole('${h.size}', ${Math.ceil(h.length)}, { head: '${h.kind === 'flat' ? 'csk' : h.kind}' })` : h.length ? `screwHole('${h.size}', ${Math.ceil(h.length)})`
    : h.kind === 'nut' ? `nutTrap('${h.size}')` : h.kind === 'nylock' ? `nutTrap('${h.size}', { nylock: true })` : h.kind === 'insert' ? `insertHole('${h.size}'${/short/.test(h.id) ? ', { short: true }' : ''})` : h.kind === 'bearing' ? `bearingSeat('${h.size}')` : h.kind === 'magnet' ? `magnetPocket(${h.od}, ${h.total})` : '';

  function side() {
    const it = (h, n) => `<button class="it${h.id === st.id ? ' on' : ''}" data-id="${esc(h.id)}"><span>${esc(h.name)}</span>${n ? `<b>${n}</b>` : ''}</button>`;
    if (st.q.trim()) { const r = findHardware(st.q); return `<h4>${r.length} found</h4>` + r.slice(0, 100).map(h => it(h)).join('') + (r.length > 100 ? '<div class="dim">Add a word to see the rest.</div>' : ''); }
    return (st.used.length ? `<h4>In this project</h4>` + st.used.map(([h, n]) => it(h, n + '×')).join('') : '') +
      '<h4>Catalogue</h4>' + Object.entries(HW_KINDS).map(([k, n]) => `<button class="it${k === st.kind ? ' on' : ''}" data-kind="${k}"><span>${n}</span></button>`).join('');
  }
  function main() {
    const h = hardware(st.id), sized = h.kind !== 'bearing' && h.kind !== 'magnet', call = cutCall(h), line = `"hardware": "${h.id}"`;
    const chip = (on, data, t) => `<button class="${on ? 'on' : ''}" ${data}>${esc(t)}</button>`;
    return (sized ? `<div class="chips">${chip(h.system === 'metric', 'data-system="metric"', 'Metric')}${h.kind === 'insert' ? '' : chip(h.system === 'inch', 'data-system="inch"', 'Inch')}</div>` : '') +
      `<h4>Size</h4><div class="chips">${sizesOf(h.kind).map(s => chip(s === h.size, `data-size="${esc(s)}"`, label(s, h.kind))).join('')}</div>` +
      (h.length ? `<h4>Length</h4><div class="chips">${lengthsFor(h.size).map(l => { const x = hardware(hardwareId(h.kind, h.size, l)); return x ? chip(x.id === h.id, `data-id="${x.id}"`, h.system === 'inch' ? l.replace('-', ' ') + '"' : l) : ''; }).join('')}</div>` : '') +
      `<div class="card">${drawing(h)}<div><h3>${esc(h.name)}</h3><table>${facts(h).map(([a, b]) => `<tr><td>${a}</td><td>${esc(b)}</td></tr>`).join('')}</table></div></div>` +
      `<h4>In an assembly part</h4><div class="code"><code>${esc(line)}</code><button data-copy="${esc(line)}">Copy</button></div>` +
      (call ? `<h4>Its hole, in a shape script</h4><div class="code"><code>${esc(call)}</code><button data-copy="${esc(call)}">Copy</button></div>` : '') +
      `<div class="code" style="margin-top:14px"><button data-ask>Ask Claude to use it…</button></div>`;
  }
  function render(all = true) {
    if (!win.querySelector('.box')) win.innerHTML = `<div class="box" role="dialog" aria-label="Hardware"><header><h2>Hardware</h2><input type="search" placeholder="m3 button 10, 1/4 nut, 608…" aria-label="Search the hardware"><button class="x ghost" title="Close" aria-label="Close">✕</button></header><div class="cols"><div class="side"></div><div class="main"></div></div></div>`;
    win.querySelector('.side').innerHTML = side(); if (all) win.querySelector('.main').innerHTML = main();
  }
  async function loadUsed() {
    st.used = []; const slug = project(); if (!slug) return;
    try {
      const r = await (await fetch(`/api/projects/${encodeURIComponent(slug)}/assembly`)).json(), n = new Map();
      for (const p of r.assembly?.parts || []) { const h = p.hardware && hardware(p.hardware); if (h) n.set(h, (n.get(h) || 0) + 1); }
      if (slug === project()) st.used = [...n];
    } catch {}
    render(false);
  }
  function open() { st.open = true; render(); win.classList.add('show'); loadUsed(); }
  function close() { st.open = false; win.classList.remove('show'); }
  addEventListener('keydown', e => { if (e.key === 'Escape' && st.open) close(); });
  win.addEventListener('input', e => { if (e.target.type === 'search') { st.q = e.target.value; render(false); } });
  win.addEventListener('click', e => {
    if (e.target === win && !win.classList.contains('dockable')) return close();
    const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
    if (b.classList.contains('x')) return close();
    if (d.copy) { navigator.clipboard?.writeText(d.copy).then(() => status(` copied ${d.copy}`), () => status(' could not copy')); return; }
    if ('ask' in d) { const h = hardware(st.id); return ask(`Use ${h.name} ("hardware": "${h.id}") in this project: `); }
    if (d.id) pick(d.id); else if (d.kind) move({ kind: d.kind }); else if (d.system) move({ system: d.system }); else if (d.size) move({ size: d.size }); else return;
    render();
  });
  return { open, close, refresh: () => st.open && loadUsed() };
}
