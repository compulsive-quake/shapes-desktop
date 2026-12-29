// The Cricut window (roadmap Phase 1l): the project's cut designs (projects/<slug>/cricut/) drawn on the machine's mat,
// a label sheet maker, face cut-outs sent from the Pieces box, download for Design Space. Server: lib/cricut.js via
// GET/POST/DELETE /api/projects/:slug/cricut[/labels|/face|/image|/picture], GET/PUT /api/cricut-settings, GET/POST /api/fonts.
// A label sheet and a cut-out can be changed after they are made (the design keeps what it was made from). A sticker from a
// picture (Print Then Cut) is drawn here: the background taken off, a white border round it, one transparent PNG.
export function initCricut({ api, project, status, ask }) {
  const st = { open: false, data: null, sel: null, busy: false, form: { text: '', size: 6, material: '', name: 'labels', font: 'shapes', weed: true }, editing: null, fonts: null,
    pic: { name: 'sticker', width: 50, border: 2, mode: 'shape', tolerance: 30, material: 'sticker' }, img: null, face: null };
  try { const k = JSON.parse(localStorage.getItem('cricform') || '{}'); for (const f of ['size', 'material', 'font', 'weed']) if (f in k) st.form[f] = k[f]; } catch {}
  const remember = () => { try { const { size, material, font, weed } = st.form; localStorage.setItem('cricform', JSON.stringify({ size, material, font, weed })); } catch {} };
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const win = document.createElement('div'); win.id = 'cricwin'; document.body.appendChild(win);
  const css = document.createElement('style'); css.textContent = `
    #cricwin{position:fixed;inset:0;z-index:30;display:none;align-items:center;justify-content:center;background:#0009;padding:24px;box-sizing:border-box}#cricwin.show{display:flex}
    #cricwin .box{background:#161a20;border:1px solid #2f3640;border-radius:12px;width:min(1100px,100%);max-height:100%;display:flex;flex-direction:column;overflow:hidden;font-size:13px}
    #cricwin header{display:flex;gap:10px;align-items:center;padding:12px 16px;border-bottom:1px solid #262c35}#cricwin header h2{margin:0;font-size:15px}#cricwin header .x{margin-left:auto}
    #cricwin .cols{display:grid;grid-template-columns:300px 1fr;min-height:0;flex:1}#cricwin .list{border-right:1px solid #262c35;overflow:auto;padding:8px}
    #cricwin .it{padding:8px;border-radius:8px;cursor:pointer;display:flex;gap:8px;align-items:center}#cricwin .it:hover{background:#1c2128}#cricwin .it.on{background:#24364a}
    #cricwin .it img{width:64px;height:44px;object-fit:contain;background:#f4f1ea;border-radius:4px;flex:none}#cricwin .it b{display:block;color:#e6edf3}#cricwin .it span{color:#8f99a6;font-size:12px}
    #cricwin .main{overflow:auto;padding:14px 16px}#cricwin .mat{background:#9fd0c7;border-radius:8px;padding:10px;position:relative}#cricwin .mat .sheet{background:#f4f1ea;position:relative;margin:0 auto;box-shadow:0 1px 4px #0004}
    #cricwin .mat .sheet img{position:absolute;left:0;top:0}#cricwin .mat .grid{position:absolute;inset:0;background-image:linear-gradient(#0000000d 1px,transparent 1px),linear-gradient(90deg,#0000000d 1px,transparent 1px)}
    #cricwin .row{display:flex;gap:8px;align-items:center;margin:8px 0;flex-wrap:wrap}#cricwin textarea{width:100%;min-height:110px;box-sizing:border-box;font:13px ui-monospace,monospace}
    #cricwin ol{margin:6px 0 0 18px;padding:0;color:#c9d1d9}#cricwin .note{color:#f0c48a}#cricwin .dim{color:#8f99a6}#cricwin h4{margin:14px 0 6px;font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:#8f99a6}
    #cricwin .row label,#cricwin .row select{max-width:100%;min-width:0;box-sizing:border-box}#cricwin.dnarrow .cols{grid-template-columns:200px 1fr}#cricwin .mat{max-width:100%;overflow:auto;box-sizing:border-box}
    #cricwin .sample{font-size:26px;line-height:1.3;color:#e6edf3;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;margin:4px 0}
    #cricwin .picview{display:inline-block;background:repeating-conic-gradient(#c9ced6 0 25%,#eef0f3 0 50%) 0 0/16px 16px;border-radius:6px;overflow:hidden;margin:6px 0}`;
  document.head.appendChild(css);

  async function load() { try { st.data = await api(`/${project()}/cricut`); } catch (e) { st.data = { error: e.message, designs: [] }; } render(); }
  function open(sel) { st.open = true; win.classList.add('show'); if (sel !== undefined) st.sel = sel; load(); }
  function close() { st.open = false; win.classList.remove('show'); }
  addEventListener('keydown', e => { if (e.key === 'Escape' && st.open) close(); });

  // ---- fonts ----
  async function loadFonts() { if (st.fonts) return; st.fonts = []; try { st.fonts = (await (await fetch('/api/fonts')).json()).fonts; } catch {} render(); }
  const faces = new Map();   // font id → css family, loaded for the sample line
  function sample() {
    const el = win.querySelector('.sample'); if (!el) return; const id = st.form.font;
    el.textContent = st.form.text.split('\n').find(t => t.trim())?.replace(/\\n/g, ' ') || 'Battery bay 0.4 mm';
    if (id === 'shapes') { el.style.display = 'none'; return; }
    el.style.display = '';
    if (!faces.has(id)) { const fam = 'cricfont' + faces.size; faces.set(id, fam); new FontFace(fam, `url("/api/fonts/file?id=${encodeURIComponent(id)}")`).load().then(f => document.fonts.add(f)).catch(() => {}); }
    el.style.fontFamily = `"${faces.get(id)}", sans-serif`;
  }

  // ---- stickers from a picture ----
  const PICMAX = 2000, MASKMAX = 360;
  const loadImg = src => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('that picture cannot be read')); i.src = src; });
  const canvasOf = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  async function takePicture(file) {
    const u = URL.createObjectURL(file);
    try { st.img = await loadImg(u); st.pic.name = file.name.replace(/\.[^.]+$/, '').slice(0, 40) || 'sticker'; st.editing = null; st.sel = 'newpic'; render(); } catch (e) { status(' ' + e.message); } finally { URL.revokeObjectURL(u); }
  }
  // the picture at working size with what will not be printed made transparent: its background (flood from the edges, when
  // the picture has no transparency of its own), or everything outside the ellipse
  function cutPicture() {
    const i = st.img, k = Math.min(1, PICMAX / Math.max(i.naturalWidth, i.naturalHeight)), w = Math.max(1, Math.round(i.naturalWidth * k)), h = Math.max(1, Math.round(i.naturalHeight * k));
    const c = canvasOf(w, h), g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; g.drawImage(i, 0, 0, w, h);
    if (st.pic.mode === 'rect') return { c, clear: false };
    if (st.pic.mode === 'round') { g.globalCompositeOperation = 'destination-in'; g.beginPath(); g.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, 7); g.fill(); return { c, clear: false }; }
    const d = g.getImageData(0, 0, w, h), p = d.data, n = w * h; let clear = false;
    for (let j = 3; j < p.length; j += 4) if (p[j] < 128) { clear = true; break; }
    if (!clear) {
      const corner = [0, w - 1, (h - 1) * w, n - 1], bg = [0, 1, 2].map(a => corner.reduce((s, q) => s + p[q * 4 + a], 0) / 4), t2 = st.pic.tolerance ** 2 * 3, seen = new Uint8Array(n), stack = [];
      const near = q => (p[q * 4] - bg[0]) ** 2 + (p[q * 4 + 1] - bg[1]) ** 2 + (p[q * 4 + 2] - bg[2]) ** 2 <= t2, push = q => { if (!seen[q] && near(q)) { seen[q] = 1; stack.push(q); } };
      for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); } for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
      while (stack.length) { const q = stack.pop(), x = q % w; if (x) push(q - 1); if (x < w - 1) push(q + 1); if (q >= w) push(q - w); if (q < n - w) push(q + w); }
      for (let q = 0; q < n; q++) if (seen[q]) p[q * 4 + 3] = 0;
      g.putImageData(d, 0, 0);
    }
    return { c, clear };
  }
  function maskOf(c) {
    const k = Math.min(1, MASKMAX / Math.max(c.width, c.height)), w = Math.max(1, Math.round(c.width * k)), h = Math.max(1, Math.round(c.height * k)), m = canvasOf(w, h), g = m.getContext('2d'); g.drawImage(c, 0, 0, w, h);
    const p = g.getImageData(0, 0, w, h).data, b = new Uint8Array(Math.ceil(w * h / 8)); for (let q = 0; q < w * h; q++) if (p[q * 4 + 3] > 100) b[q >> 3] |= 1 << (q & 7);
    let s = ''; for (const v of b) s += String.fromCharCode(v); return { w, h, bits: btoa(s) };
  }
  let picTimer = 0;
  function showPicture() { const el = win.querySelector('.picview'); if (!el || !st.img) return; const { c, clear } = cutPicture(); c.style.cssText = 'max-width:100%;max-height:360px;display:block'; el.replaceChildren(c); const t = win.querySelector('.tolrow'); if (t) t.style.display = st.pic.mode === 'shape' && !clear ? '' : 'none'; }
  const pngOf = c => new Promise((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error('the picture is too big for this browser')), 'image/png'));
  async function send(path, body) { const r = await fetch(`/api/projects/${encodeURIComponent(project())}/cricut/${path}`, { method: 'POST', body }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'the server said ' + r.status); return j; }
  async function makeSticker() {
    const { c } = cutPicture(), P = st.pic, r = await send('image', JSON.stringify({ mask: maskOf(c), ...P, width: +P.width, file: st.editing || undefined }));
    const dpm = Math.min(300 / 25.4, 4000 / Math.max(r.cut.flat().reduce((m, p) => Math.max(m, p[0], p[1]), 1))), H = Math.max(...r.cut.flat().map(p => p[1])), W = Math.max(...r.cut.flat().map(p => p[0]));   // 300 dpi
    const out = canvasOf(Math.ceil(W * dpm), Math.ceil(H * dpm)), g = out.getContext('2d'), q = r.picture; g.fillStyle = '#ffffff';
    for (const l of r.cut) { g.beginPath(); l.forEach(([x, y], i) => g[i ? 'lineTo' : 'moveTo'](x * dpm, (H - y) * dpm)); g.closePath(); g.fill(); }
    g.globalCompositeOperation = 'source-atop'; g.imageSmoothingQuality = 'high'; g.drawImage(c, q.x * dpm, (H - q.y - q.h) * dpm, q.w * dpm, q.h * dpm);
    await send(`picture?file=${r.file}`, await pngOf(out));
    const i = st.img, k = Math.min(1, PICMAX / Math.max(i.naturalWidth, i.naturalHeight)), o = canvasOf(Math.round(i.naturalWidth * k), Math.round(i.naturalHeight * k)); o.getContext('2d').drawImage(i, 0, 0, o.width, o.height);
    await send(`picture?file=${r.file}&original=1`, await pngOf(o));
    return r;
  }

  function matHtml(d, m) {
    const mat = m.mat, scale = Math.min(620 / mat[0], 420 / mat[1]);
    const W = mat[0] * scale, H = mat[1] * scale, off = 6.35 * scale;   // the cut area starts ~1/4 in from the mat's corner
    return `<div class="mat" style="width:${W + 20}px"><div class="sheet" style="width:${W}px;height:${H}px"><div class="grid" style="background-size:${25.4 * scale}px ${25.4 * scale}px"></div>
      <img src="/projects/${encodeURIComponent(project())}/${d.image || d.svg}?${Math.round(d.mtime)}" style="left:${off}px;top:${off}px;width:${d.w ? d.w * scale + 'px' : 'auto'};height:${d.h ? d.h * scale + 'px' : 'auto'}"></div></div>
      <div class="dim" style="margin-top:4px">${esc(m.name)} mat ${mat[0]} x ${mat[1]} mm, 1 inch grid${d.w ? ` · design ${d.w} x ${d.h} mm` : ''}</div>`;
  }
  const selected = () => (st.data?.designs || []).find(d => d.file === st.sel) || (st.sel === 'new' || st.sel === 'newpic' ? null : st.data?.designs[0]);
  function render() {
    if (!st.open) return;
    const D = st.data || { designs: [] }, set = D.settings || {}, M = D.machines || {}, MT = D.materials || {}, m = M[set.machine] || Object.values(M)[0];
    const sel = selected(), P = st.pic, opts = (o, v) => o.map(([id, t]) => `<option value="${esc(id)}"${id === v ? ' selected' : ''}>${esc(t)}</option>`).join('');
    const f = st.form; if (!f.material) f.material = set.defaultMaterial || 'vinyl';
    let main;
    if (!sel && st.sel === 'newpic') main = `<h3 style="margin:0 0 6px">${st.editing ? `Change ${esc(P.name)}` : 'Sticker from a picture'}</h3><p class="dim" style="margin:0">Print Then Cut: your printer prints the picture, the Cricut cuts round it. A logo, a photo of a part, a QR code.</p>
      <div class="row"><button class="${st.img ? 'ghost' : ''}" data-a="pickpic">${st.img ? 'Another picture…' : 'Choose a picture…'}</button><input type="file" class="picfile" accept="image/*" hidden><span class="dim">or drop one here</span></div>
      ${st.img ? `<div class="picview"></div>
      <div class="row"><label>Cut round <select data-p="mode">${opts([['shape', 'its shape'], ['rect', 'the whole picture'], ['round', 'a circle / ellipse']], P.mode)}</select></label>
        <label>Picture width <input type="number" data-p="width" min="10" max="600" step="1" value="${P.width}" style="width:64px"> mm</label><label>White border <input type="number" data-p="border" min="0" max="15" step="0.5" value="${P.border}" style="width:56px"> mm</label></div>
      <div class="row tolrow"><label>Background to remove <input type="range" data-p="tolerance" min="0" max="120" value="${P.tolerance}"></label><span class="dim">until only the picture is left</span></div>
      <div class="row"><label>Material <select data-p="material">${opts(Object.entries(MT).filter(([, x]) => x.ptc).map(([id, x]) => [id, x.name]), P.material)}</select></label>${st.editing ? '' : `<label>Name <input data-p="name" value="${esc(P.name)}" style="width:140px"></label>`}
        <button data-a="makepic"${st.busy ? ' disabled' : ''}>${st.busy ? 'Making…' : st.editing ? 'Save the changes' : 'Make the sticker'}</button>${st.editing ? '<button class="ghost" data-a="canceledit">Cancel</button>' : ''}</div>` : ''}`;
    else if (!sel) main = `<h3 style="margin:0 0 6px">${st.editing ? `Change ${esc(f.name)}` : 'Label sheet'}</h3><p class="dim" style="margin:0">One label per line; \\n inside a line starts a second row.${f.font === 'shapes' ? ` The line font has capitals, digits and - + = . , : / ( ) % # ° Ø ? ! ' " * &amp; &lt; &gt;` : ''}</p>
      <textarea data-k="text" placeholder="M3 SCREWS&#10;M4 NUTS&#10;PLA 0.4&#10;BATTERY\\nBAY">${esc(f.text)}</textarea>
      <div class="row"><label>Font <select data-k="font" style="max-width:220px"><option value="shapes">Shapes line font (pens, thin cuts)</option>${opts((st.fonts || []).map(x => [x.id, x.name + (x.own ? ' · yours' : '')]), f.font)}</select></label><button class="ghost" data-a="addfont" title="A .ttf file from this computer, kept in the library for every project">Add a font…</button><input type="file" class="fontfile" accept=".ttf,.ttc,.otf" hidden></div>
      <div class="sample"></div>
      <div class="row"><label>Letter height <input type="number" data-k="size" min="2" max="60" step="0.5" value="${f.size}" style="width:60px"> mm</label>
        <label>Material <select data-k="material">${Object.entries(MT).map(([id, x]) => `<option value="${id}"${id === f.material ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
        ${MT[f.material]?.style === 'vinyl' ? `<label title="Extra cuts through the waste between words and rows: it peels off in strips instead of one sheet that catches on the letters"><input type="checkbox" data-k="weed"${f.weed ? ' checked' : ''}> Weeding lines</label>` : ''}
        ${st.editing ? '' : `<label>Name <input data-k="name" value="${esc(f.name)}" style="width:120px"></label>`}<button data-a="make"${st.busy ? ' disabled' : ''}>${st.busy ? 'Making…' : st.editing ? 'Save the changes' : 'Make the sheet'}</button>${st.editing ? '<button class="ghost" data-a="canceledit">Cancel</button>' : ''}</div>
      <p class="dim">${esc(MT[f.material]?.note || '')}</p>
      <h4>From the model</h4><p class="dim" style="margin:0">Decals, gaskets, paint masks and pads that fit a face: turn on Pieces in the Model toolbar, click a face, then <b>✂ Cricut</b> in the Pieces box.</p>`;
    else main = `<div class="row" style="margin-top:0"><h3 style="margin:0;flex:1">${esc(sel.name)}</h3><a href="/projects/${encodeURIComponent(project())}/${sel.image || sel.svg}" download="${esc(sel.file)}.${sel.image ? 'png' : 'svg'}"><button>Download ${sel.image ? 'PNG' : 'SVG'}</button></a>${sel.kind === 'labels' || sel.image ? '<button class="ghost" data-a="edit">Edit…</button>' : ''}<button class="ghost" data-a="ask">Ask Claude…</button><button class="ghost danger" data-a="del">${st.armDel === sel.file ? 'Click again to delete' : 'Delete'}</button></div>
      <div class="dim">${esc(sel.kind === 'face' ? `cut-out of ${sel.source?.piece || 'a face'} on ${sel.source?.model || ''}` : sel.kind === 'labels' ? `${sel.source?.labels?.length || ''} labels${sel.source?.fontName ? ' in ' + sel.source.fontName : ''}` : sel.kind === 'image' ? 'sticker, Print Then Cut' : 'SVG')} ${sel.material ? '· ' + esc(MT[sel.material]?.name || sel.material) : ''}${sel.mirror ? ' · mirrored' : ''}</div>
      ${sel.notes.map(n => `<div class="note">⚠ ${esc(n)}</div>`).join('')}
      ${sel.source?.outline ? `<div class="row"><label>Material <select data-f="material">${opts(Object.entries(MT).map(([id, x]) => [id, x.name]), sel.material)}</select></label><label title="How far inside the face's edges it is cut">Inset <input type="number" data-f="inset" min="0" max="5" step="0.1" value="${sel.source.inset}" style="width:60px"> mm</label></div>` : sel.kind === 'face' ? '<div class="dim">Made before Shapes kept the outline: to change its material or inset, cut it again from the Pieces box.</div>' : ''}
      <div style="margin-top:10px">${m ? matHtml(sel, m) : ''}</div>
      <h4>In Design Space</h4><ol>${sel.howTo.map(h => `<li>${esc(h)}</li>`).join('')}</ol>`;
    win.innerHTML = `<div class="box"><header><h2>✂ Cricut</h2><span class="dim">${esc(project())}</span>
      <label class="dim">Machine <select data-k="machine">${Object.entries(M).map(([id, x]) => `<option value="${id}"${id === set.machine ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label><button class="ghost x" data-a="close">×</button></header>
      <div class="cols"><div class="list"><div class="it ${!sel && st.sel !== 'newpic' ? 'on' : ''}" data-sel="new"><b>+ New label sheet</b></div><div class="it ${!sel && st.sel === 'newpic' ? 'on' : ''}" data-sel="newpic"><b>+ Sticker from a picture</b></div>
        ${D.designs.map(d => `<div class="it ${sel?.file === d.file ? 'on' : ''}" data-sel="${esc(d.file)}"><img src="/projects/${encodeURIComponent(project())}/${d.image || d.svg}?${Math.round(d.mtime)}"><div><b>${esc(d.name)}</b><span>${d.w ? `${d.w} x ${d.h} mm · ` : ''}${esc(d.material || d.kind)}</span></div></div>`).join('')}
        ${D.error ? `<p class="note">${esc(D.error)}</p>` : ''}</div><div class="main">${main}</div></div></div>`;
    sample(); showPicture(); if (!sel && st.sel !== 'newpic') loadFonts();
  }
  win.addEventListener('input', e => { const k = e.target.dataset.k; if (k && k in st.form) { st.form[k] = e.target.type === 'checkbox' ? e.target.checked : e.target.type === 'number' ? +e.target.value : e.target.value; remember(); if (k === 'text') sample(); } if (k === 'material' || k === 'font') render();
    const p = e.target.dataset.p; if (p) { st.pic[p] = ['number', 'range'].includes(e.target.type) ? +e.target.value : e.target.value; if (p === 'mode' || p === 'tolerance') { clearTimeout(picTimer); picTimer = setTimeout(showPicture, 120); } } });
  win.addEventListener('dragover', e => { if (st.sel === 'newpic') { e.preventDefault(); e.stopPropagation(); } });
  win.addEventListener('drop', e => { const f = e.dataTransfer?.files?.[0]; if (st.sel === 'newpic' && f) { e.preventDefault(); e.stopPropagation(); takePicture(f); } });
  win.addEventListener('change', async e => {
    if (e.target.classList.contains('picfile') && e.target.files[0]) return takePicture(e.target.files[0]);
    if (e.target.classList.contains('fontfile') && e.target.files[0]) {
      const f = e.target.files[0];
      try { const r = await fetch('/api/fonts?name=' + encodeURIComponent(f.name), { method: 'POST', body: f }), j = await r.json(); if (!r.ok) throw new Error(j.error); st.form.font = j.id; remember(); st.fonts = null; status(` added ${j.name}`); loadFonts(); } catch (err) { status(' ' + err.message); }
      return;
    }
    if (e.target.dataset.f) {   // another material or inset for a cut-out: made again from its outline, under the same name
      const sel = selected(), get = k => win.querySelector(`[data-f=${k}]`).value;
      try { const r = await send('face', JSON.stringify({ file: sel.file, material: get('material'), inset: +get('inset') })); st.sel = r.file; status(` cricut/${r.file}.svg: ${r.w} x ${r.h} mm`); } catch (err) { status(' ' + err.message); }
      return load();
    }
    if (e.target.dataset.k === 'machine') { await fetch('/api/cricut-settings', { method: 'PUT', body: JSON.stringify({ machine: e.target.value }) }); load(); } });
  win.addEventListener('click', async e => {
    if (e.target === win) return close();
    const s = e.target.closest('[data-sel]'); if (s) { if (st.editing) { st.editing = null; st.form.name = 'labels'; st.img = null; } st.sel = s.dataset.sel; st.armDel = null; return render(); }
    const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
    const sel = selected();
    if (a === 'close') return close();
    if (a === 'pickpic') return win.querySelector('.picfile').click();
    if (a === 'addfont') return win.querySelector('.fontfile').click();
    if (a === 'canceledit') { st.sel = st.editing; st.editing = null; st.form.name = 'labels'; st.img = null; return render(); }
    if (a === 'edit' && sel) {
      const S = sel.source || {};
      if (sel.kind === 'labels') { Object.assign(st.form, { text: (S.labels || []).map(l => l.text.replace(/\n/g, '\\n')).join('\n'), size: S.size || 6, material: sel.material, name: sel.name, font: S.font || 'shapes', weed: !!S.weed }); st.editing = sel.file; st.sel = 'new'; return render(); }
      try { st.img = await loadImg(`/projects/${encodeURIComponent(project())}/cricut/${sel.file}-original.png?${Math.round(sel.mtime)}`); } catch { return status(' the picture this sticker was made from is gone: make a new one'); }
      st.pic = { name: sel.name, width: S.width, border: S.border, mode: S.mode || 'shape', tolerance: S.tolerance ?? 30, material: sel.material }; st.editing = sel.file; st.sel = 'newpic'; return render();
    }
    if (a === 'makepic' && st.img) {
      st.busy = true; render();
      try { const r = await makeSticker(); st.sel = r.file; st.editing = null; st.img = null; status(` cricut/${r.file}.png: ${r.w} x ${r.h} mm`); } catch (err) { status(' ' + err.message); }
      st.busy = false; return load();
    }
    if (a === 'make') {
      const labels = st.form.text.split('\n').map(t => t.trim()).filter(Boolean).map(t => ({ text: t.replace(/\\n/g, '\n') }));
      if (!labels.length) return status(' type the labels first, one per line');
      st.busy = true; render();
      try { const r = await api(`/${project()}/cricut/labels`, { method: 'POST', body: JSON.stringify({ labels, size: st.form.size, material: st.form.material, name: st.form.name, font: st.form.font, weed: st.form.weed, file: st.editing || undefined }) }); st.sel = r.file; if (st.editing) { st.editing = null; st.form.name = 'labels'; } status(` cricut/${r.file}.svg: ${r.w} x ${r.h} mm`); }
      catch (err) { status(' ' + err.message); }
      st.busy = false; return load();
    }
    if (a === 'del' && sel) { if (st.armDel !== sel.file) { st.armDel = sel.file; return render(); } await api(`/${project()}/cricut?file=${encodeURIComponent(sel.file)}`, { method: 'DELETE' }); st.sel = null; st.armDel = null; return load(); }
    if (a === 'ask' && sel) { close(); ask(`About the Cricut design projects/${project()}/${sel.image || sel.svg} (${sel.kind}, ${sel.w} x ${sel.h} mm): `); }
  });
  // from the Pieces box: the picked faces of a model
  async function fromFace(model, tris, piece) {
    status(' outlining the face for the Cricut…');
    try { const r = await api(`/${project()}/cricut/face`, { method: 'POST', body: JSON.stringify({ model, tris, piece, material: 'vinyl' }) }); status(` cricut/${r.file}.svg: ${r.w} x ${r.h} mm${r.notes.length ? ' · ' + r.notes.join('; ') : ''}`); open(r.file); }
    catch (e) { status(' ' + e.message); }
  }
  return { open, close, fromFace };
}
