// The component library (library/<id>/, shared by every project): the Library button's overlay. A list of every
// component (search, category), and one component's card: its pictures (pinout first; click for the lightbox), its pins
// as the wiring diagram draws them, specs, pins with what each can do, mounting notes (how the user likes it mounted:
// holes, screws, posts, clips), notes, buy links, its files and the projects that use it. Edit turns the card into a
// form; files (pinout images, photos, drawings, textures, STL, PDF) are added by dropping them on the card or with
// Add files…, each with a kind and a caption. "Add to <project>" puts it into the shown project's wiring diagram.
import { componentSvg } from '/viewer/wiring.js';
import { normalizeComponent, CATEGORIES, FILE_KINDS, guessKind, textureOf } from '/lib/wiring-core.js';

const esc = t => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const IMG = /\.(png|jpe?g|webp|gif|svg)$/i;
const CSS = `
#library{position:fixed;top:46px;left:var(--railw);right:var(--chatw);bottom:var(--footh);background:#171a1f;z-index:3;display:none}
#library.show{display:flex}
#library.dnarrow{flex-direction:column}#library.dnarrow .lside{width:auto;flex:0 0 42%;border-right:0;border-bottom:1px solid #2a2f37}#library.dnarrow .lmain{padding:12px}
#library .lside{width:290px;flex:none;border-right:1px solid #2a2f37;display:flex;flex-direction:column;min-height:0}
#library .lhead{display:flex;gap:6px;align-items:center;padding:10px;border-bottom:1px solid #2a2f37}
#library .lhead b{flex:1}
#library .lfilter{display:flex;gap:6px;padding:8px 10px}#library .lfilter input{flex:1;min-width:0}
#library .llist{flex:1;overflow-y:auto;padding:4px 6px}
#library .lit{display:flex;gap:8px;align-items:center;padding:5px 6px;border-radius:6px;cursor:pointer}
#library .lit:hover{background:#22324a}#library .lit.sel{background:#2a4a7a}
#library .lit img,#library .lit .ph{width:46px;height:34px;object-fit:contain;background:#fff;border-radius:4px;flex:none}#library .lit .ph{background:#2c323a}
#library .lit .n{font-size:12.5px;line-height:1.3}#library .lit .d{font-size:11px;color:#8f99a6}
#library .lnew{display:flex;gap:6px;padding:8px 10px;border-top:1px solid #2a2f37}#library .lnew input{flex:1;min-width:0}
#library .lmain{flex:1;overflow-y:auto;padding:16px 20px;min-width:0;font-size:13px;line-height:1.45}
#library .lmain h2{margin:0 0 2px;font-size:18px}#library .lmain .sub{color:#8f99a6;font-size:12px;margin-bottom:10px}
#library .lmain h3{font-size:11px;color:#6b7480;text-transform:uppercase;letter-spacing:.05em;margin:16px 0 6px}
#library .lbtns{display:flex;gap:6px;flex-wrap:wrap;margin:8px 0}
#library button{font-size:12.5px;padding:5px 10px}
#library .gal{display:flex;gap:8px;flex-wrap:wrap}
#library .gal .f{width:150px;background:#1f242b;border-radius:8px;padding:6px;display:flex;flex-direction:column;gap:4px;font-size:11.5px}
#library .gal .f img{width:100%;height:100px;object-fit:contain;background:#fff;border-radius:4px;cursor:zoom-in}
#library .gal .f .ic{height:100px;display:flex;align-items:center;justify-content:center;background:#2c323a;border-radius:4px;color:#9aa4b1;font-size:22px;text-decoration:none}
#library .gal .f .k{color:#6aa0e0}#library .gal .f .cap{color:#9aa4b1;word-break:break-word}
#library .gal .f .row{display:flex;gap:4px;align-items:center}#library .gal .f .row span{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#library .gal .f button{font-size:11px;padding:2px 6px;background:#2c323a}#library .gal .f button.armed{background:#7a2a2a}
#library .drop{border:1.5px dashed #3d434a;border-radius:8px;padding:10px;color:#8f99a6;font-size:12px;display:flex;gap:8px;align-items:center;flex-wrap:wrap}
#library .drop.over{border-color:#6aa0e0;background:#22324a55}
#library table{border-collapse:collapse;font-size:12.5px}#library td,#library th{padding:3px 10px 3px 0;vertical-align:top;text-align:left}
#library th{color:#8f99a6;font-weight:normal;white-space:nowrap}
#library .md{white-space:pre-wrap;background:#1f242b;border-radius:6px;padding:8px 10px}
#library .warn{color:#e0a040}#library .err{color:#e0a86a;white-space:pre-wrap;font-size:12px}
#library .pv{background:#14171c;border-radius:8px;padding:6px;display:inline-block;max-width:100%;overflow-x:auto}
#library form label{display:block;margin:8px 0 2px;color:#8f99a6;font-size:12px}
#library .bodysvg{max-width:100%;height:auto;background:#12161b;border:1px solid #262c34;border-radius:8px;display:block;margin:6px 0}
#library form input[type=text],#library form textarea,#library form select{width:100%;box-sizing:border-box;font:12.5px ui-monospace,monospace;background:#1f242b;color:#ddd;border:1px solid #3d434a;border-radius:4px;padding:6px}
#library form textarea{min-height:70px;resize:vertical}#library form .hint{color:#6b7480;font-size:11.5px}
#library .empty{color:#8f99a6;margin-top:40px;text-align:center}
`;

export function initLibrary(host) {
  // host: { lib(path, opts), project(), projectTitle(), status(text), ask(text), lightbox(src), addToProject(id) }
  const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
  const root = document.getElementById('library');
  root.innerHTML = `<div class="lside"><div class="lhead"><b>Component library</b><button class="ghost l-x" title="Close (Esc)">×</button></div>
    <div class="lfilter"><input type="text" class="l-q" placeholder="search"><select class="l-cat"><option value="">all</option>${CATEGORIES.map(c => `<option>${c}</option>`).join('')}</select></div>
    <div class="llist"></div>
    <div class="lnew"><input type="text" class="l-name" placeholder="new component name"><button class="l-new">+ New</button></div></div>
    <div class="lmain"></div><input type="file" class="l-files" multiple hidden>`;
  const list = root.querySelector('.llist'), main = root.querySelector('.lmain'), q = root.querySelector('.l-q'), cat = root.querySelector('.l-cat');
  const L = { open: false, all: [], mtime: -1, sel: '', one: null, editing: false, armed: null, kind: '' };

  const url = (id, f) => `/library/${encodeURIComponent(id)}/${encodeURIComponent(f)}`;
  async function loadList() {
    try { const r = await host.lib(''); L.all = r.components; L.mtime = r.mtime; renderList(); } catch (e) { list.innerHTML = `<div class="err">${esc(e.message)}</div>`; }
  }
  async function loadOne(id) {
    if (!id) { L.one = null; return renderMain(); }
    try { const r = await host.lib('/' + encodeURIComponent(id)); if (L.sel === id) { L.one = r; if (!L.editing) renderMain(); } } catch (e) { main.innerHTML = `<div class="err">${esc(e.message)}</div>`; }
  }
  function renderList() {
    const s = q.value.toLowerCase(), c = cat.value;
    const shown = L.all.filter(x => (!c || x.category === c) && (!s || (x.name + ' ' + x.id + ' ' + x.description + ' ' + x.category).toLowerCase().includes(s)));
    list.innerHTML = shown.map(x => `<div class="lit${x.id === L.sel ? ' sel' : ''}" data-id="${esc(x.id)}">${x.thumb ? `<img src="${url(x.id, x.thumb)}" alt="">` : '<div class="ph"></div>'}<div><div class="n">${esc(x.name)}</div><div class="d">${esc(x.category)} · ${x.pins} pins · ${x.files} files${x.usedIn.length ? ' · ' + x.usedIn.length + ' project' + (x.usedIn.length > 1 ? 's' : '') : ''}</div></div></div>`).join('') ||
      `<div class="empty">${L.all.length ? 'nothing matches' : 'The library is empty.<br>Add one with + New, or ask Claude.'}</div>`;
  }
  function renderMain() {
    const r = L.one;
    if (!r) { main.innerHTML = `<div class="empty">Pick a component on the left.<br><br>Components are shared by every project: their pins drive the wiring diagrams,<br>their pictures, specs and mounting notes come along wherever they are used.</div>`; return; }
    if (L.editing) return renderForm();
    const c = r.component || { name: L.sel, pins: [], specs: {}, links: [] }, id = L.sel, project = host.project();
    const inProject = r.usedIn.includes(project);
    const imgs = r.files.filter(f => IMG.test(f.name)), other = r.files.filter(f => !IMG.test(f.name));
    const fileCard = f => `<div class="f">${IMG.test(f.name) ? `<img src="${url(id, f.name)}?t=${f.mtime | 0}" data-src="${url(id, f.name)}" alt="">` : `<a class="ic" href="${url(id, f.name)}" target="_blank" title="open">${/\.stl$/i.test(f.name) ? '⬡' : /\.pdf$/i.test(f.name) ? 'PDF' : '📄'}</a>`}` +
      `<div class="row"><span class="k">${esc(f.kind)}</span><button class="f-del${L.armed === f.name ? ' armed' : ''}" data-name="${esc(f.name)}" title="Delete (click twice); it goes to the component's _trash folder">${L.armed === f.name ? 'sure?' : '×'}</button></div>` +
      `<div class="row"><span title="${esc(f.name)}">${esc(f.name)}</span></div>${f.caption ? `<div class="cap">${esc(f.caption)}</div>` : ''}</div>`;
    main.innerHTML = `<h2>${esc(c.name)}</h2><div class="sub">${esc(c.category)} · library/${esc(id)}${r.usedIn.length ? ' · used in ' + r.usedIn.map(esc).join(', ') : ' · not used in a project yet'}</div>` +
      (c.description ? `<div>${esc(c.description)}</div>` : '') +
      `<div class="lbtns">${project ? `<button class="l-add"${inProject ? ' title="It is in this project already: adds another one"' : ''}>${inProject ? 'Add another' : 'Add'} to ${esc(host.projectTitle())}</button>` : ''}${r.raw?.body && host.placeOn && host.model?.() ? `<button class="l-place" title="Click a face of ${esc(host.model())} to stand this board on it with posts or clips and port openings (lib/mounts.js)">Place on ${esc(host.model().replace(/\.stl$/i, ''))}</button>` : ''}<button class="ghost l-edit">Edit</button><button class="ghost l-files-btn">Add files…</button><button class="ghost l-ask" title="Type a request about this component in the chat">Ask Claude…</button></div>` +
      (r.errors?.length ? `<div class="err">${esc(r.errors.join('\n'))}</div>` : '') +
      (imgs.length ? `<h3>Pictures</h3><div class="gal">${imgs.map(fileCard).join('')}</div>` : '') +
      `<h3>Files</h3><div class="drop">${other.length ? `<div class="gal">${other.map(fileCard).join('')}</div>` : ''}<span>Drop pinout pictures, photos, drawings, textures, an STL or a datasheet here, kind:</span><select class="l-kind"><option value="">guess from the name</option>${FILE_KINDS.map(k => `<option${L.kind === k ? ' selected' : ''}>${k}</option>`).join('')}</select></div>` +
      (c.pins.length ? `<h3>Pins · as the wiring diagram draws them</h3><div class="pv">${componentSvg(c)}</div>
        <table style="margin-top:8px"><tr><th>pin</th><th>side</th><th>can do</th><th>notes</th></tr>${c.pins.map(p => `<tr><td>${esc(p.label)} <span style="color:#6b7480">${esc(p.id)}</span></td><td>${p.side}</td><td>${esc(p.func.join(', '))}</td><td>${esc(p.note)}${p.warn ? ` <span class="warn">⚠ ${esc(p.warn)}</span>` : ''}${p.nc ? ` <span class="warn">never connect: ${esc(p.nc)}</span>` : ''}</td></tr>`).join('')}</table>` : '<h3>Pins</h3><div class="sub">none yet: Edit, or ask Claude to fill them in from the datasheet</div>') +
      ((r.raw || {}).actuator ? (a => `<h3>As an actuator</h3><table>${[['Kind', a.kind], ['Torque', a.torque != null ? `${a.torque} kg.cm rated${a.stall != null ? `, ${a.stall} ${a.kind === 'stepper' ? 'holding' : 'stalled'}` : ''}${a.at ? ` at ${a.at} V` : ''}` : null], ['Force', a.force != null ? `${a.force} N` : null], ['Speed', a.speed != null ? `${a.speed} s / 60°` : a.rpm != null ? `${a.rpm} rpm` : null], ['Range', a.range != null ? (a.range === 'continuous' ? 'turns all the way' : `${a.range}°`) : null], ['Weight', a.weight != null ? `${a.weight} g` : null], ['Current', a.current != null ? `${a.current} A` : null], ['Play', a.backlash != null ? `${a.backlash}°` : null]].filter(([, v]) => v != null).map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(String(v))}</td></tr>`).join('')}</table>${a.note ? `<p class="hint">${esc(a.note)}</p>` : ''}<p class="hint">Use it on a joint with "actuator": "${esc(id)}" in assembly.json: the Assembly view's Loads checks it can move what it carries.</p>`)((r.raw || {}).actuator) : '') +
      (Object.keys(c.specs).length ? `<h3>Specs</h3><table>${Object.entries(c.specs).map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}</table>` : '') +
      `<h3>PCB</h3><div class="sub">${c.pcb ? `board-mountable: ${c.pcb.size[0]} x ${c.pcb.size[1]} holes, ${Object.keys(c.pcb.holes).length} pins in holes${c.pcb.edge ? `, ${c.pcb.edge} side on the board edge` : ''}${c.pcb.note ? '. ' + esc(c.pcb.note) : ''}` : c.pcb === false ? 'not board-mounted: on a board its leads get solder pads' : 'not marked yet (Edit: PCB mount)'}</div>` +
      bodyHtml(r.raw?.body, (t => t?.face === '+z' ? `${url(id, t.file)}?t=${t.mtime | 0}` : '')(textureOf(r.raw, r.files))) +
      `<h3>Mounting · how you like it mounted</h3>${c.mounting ? `<div class="md">${esc(c.mounting)}</div>` : '<div class="sub">nothing yet</div>'}` +
      (c.notes ? `<h3>Notes</h3><div class="md">${esc(c.notes)}</div>` : '') +
      (c.links.length ? `<h3>Where to buy</h3>${c.links.map(l => `<div><a href="${esc(l.url)}" target="_blank" rel="noopener" style="color:#6aa0e0">${esc(l.store || l.url)}</a>${l.price != null ? ' · ' + l.price : ''}${l.note ? ' · ' + esc(l.note) : ''}</div>`).join('')}` : '') +
      (c.model || c.shape ? `<h3>For assemblies</h3><div class="sub">${c.model ? `model: ${esc(c.model)} (copied to the project's components/ when it is added)` : 'shape: ' + esc(JSON.stringify(c.shape))}${c.color ? ' · color ' + esc(c.color) : ''}</div>` : '');
  }
  // ---- edit form: the fields the user writes by hand; pins as one line each ----
  const pinLine = p => [p.id, p.label, p.side, (p.func || []).join(' '), p.note || '', p.warn ? '!' + p.warn : ''].join(' | ').replace(/( \| )+$/, '');
  function renderForm() {
    const raw = L.one.raw || {}, c = normalizeComponent(raw, L.sel).component;
    main.innerHTML = `<form><h2>Edit ${esc(c.name)}</h2>
      <label>Name</label><input type="text" name="name" value="${esc(raw.name || '')}">
      <label>Category</label><select name="category">${CATEGORIES.map(k => `<option${c.category === k ? ' selected' : ''}>${k}</option>`).join('')}</select>
      <label>Description</label><textarea name="description">${esc(raw.description || '')}</textarea>
      <label>Specs <span class="hint">one per line: name: value</span></label><textarea name="specs">${esc(Object.entries(c.specs).map(([k, v]) => `${k}: ${v}`).join('\n'))}</textarea>
      <label>Pins <span class="hint">one per line, in order down each side: id | label | left or right | what it can do (gpio adc pwm spi i2c uart…; empty = fixed pin) | note | !warning</span></label><textarea name="pins" style="min-height:160px">${esc(c.pins.map(pinLine).join('\n'))}</textarea>
      <label>Mounting <span class="hint">how you like it mounted: holes, screws, posts, clips, clearances, what worked and what did not</span></label><textarea name="mounting" style="min-height:120px">${esc(raw.mounting || '')}</textarea>
      <label>PCB mount</label><select name="pcb"><option value="">not marked</option><option value="no"${c.pcb === false ? ' selected' : ''}>no: wired to pads on the board</option><option value="yes"${c.pcb ? ' selected' : ''}>yes: sits on the board (footprint below)</option></select>
      <label>Footprint <span class="hint">holes at 2.54 mm, top view: "size 7 x 9", optional "edge top" (that side on the board edge, e.g. USB), "note …", then one pin per line: id column row (from 0)</span></label><textarea name="footprint">${esc(c.pcb ? [`size ${c.pcb.size[0]} x ${c.pcb.size[1]}`, c.pcb.edge ? 'edge ' + c.pcb.edge : '', c.pcb.note ? 'note ' + c.pcb.note : '', ...Object.entries(c.pcb.holes).map(([k, v]) => `${k} ${v[0]} ${v[1]}`)].filter(Boolean).join('\n') : '')}</textarea>
      <label>Actuator <span class="hint">JSON, for joints that it drives (format at the top of lib/loads-core.js): kind servo | stepper | dc | bldc | linear, torque, stall (kg.cm), at (V), speed (s / 60°) or rpm, force (N), range, weight (g), current (A), backlash (°)</span></label><textarea name="actuator" style="min-height:60px;font-family:monospace;font-size:12px">${esc(raw.actuator ? JSON.stringify(raw.actuator, null, 1) : '')}</textarea>
      <label>Body for mounts <span class="hint">JSON, board frame from the centre (format at the top of lib/mounts.js): board [l, w, t], above, below, holes [{x, y, d}], ports [{name, side, at, size, plug}], keepout [{name, box, height, why}], parts</span></label><textarea name="body" style="min-height:110px">${esc(raw.body ? JSON.stringify(raw.body, null, 1) : '')}</textarea>
      <label>Notes</label><textarea name="notes">${esc(raw.notes || '')}</textarea>
      <label>Where to buy <span class="hint">one per line: store | url | price | note</span></label><textarea name="links">${esc(c.links.map(l => [l.store, l.url, l.price ?? '', l.note].join(' | ').replace(/( \| )+$/, '')).join('\n'))}</textarea>
      <div class="lbtns"><button type="submit">Save</button><button type="button" class="ghost l-cancel">Cancel</button></div></form>`;
    main.querySelector('form').onsubmit = async e => {
      e.preventDefault();
      const f = new FormData(e.target), lines = n => String(f.get(n) || '').split('\n').map(s => s.trim()).filter(Boolean);
      const out = { ...raw, name: String(f.get('name')).trim(), category: f.get('category'), description: String(f.get('description')).trim(),
        specs: Object.fromEntries(lines('specs').map(l => { const i = l.indexOf(':'); return i < 0 ? [l, ''] : [l.slice(0, i).trim(), l.slice(i + 1).trim()]; })),
        mounting: String(f.get('mounting')).trim(), notes: String(f.get('notes')).trim() };
      const at = String(f.get('actuator') || '').trim();
      if (!at) delete out.actuator; else { try { out.actuator = JSON.parse(at); } catch (err) { alert('Actuator is not valid JSON: ' + err.message); return; } }
      const bt = String(f.get('body') || '').trim();
      if (!bt) delete out.body; else { try { out.body = JSON.parse(bt); } catch (err) { alert('Body is not valid JSON: ' + err.message); return; } }
      const pcb = f.get('pcb');
      if (pcb === 'no') out.pcb = false;
      else if (pcb !== 'yes') delete out.pcb;
      else {
        const fp = { holes: {} };
        for (const l of lines('footprint')) {
          let m;
          if ((m = /^size\s+(\d+)\s*x\s*(\d+)$/i.exec(l))) fp.size = [+m[1], +m[2]];
          else if ((m = /^edge\s+(top|right|bottom|left)$/i.exec(l))) fp.edge = m[1].toLowerCase();
          else if ((m = /^note\s+(.*)$/i.exec(l))) fp.note = m[1];
          else if ((m = /^(\S+)\s+(\d+)\s+(\d+)$/.exec(l))) fp.holes[m[1].toLowerCase()] = [+m[2], +m[3]];
        }
        out.pcb = fp;   // normalizeComponent reports a missing size or a hole outside it
      }
      const old = new Map((raw.pins || []).map(p => [p.id, p]));
      out.pins = lines('pins').map(l => {
        const [id, label, side, func, note, warn] = l.split('|').map(s => s.trim());
        const p = { ...old.get(id), id: id.toLowerCase(), label: label || id, side: side === 'right' ? 'right' : 'left' };
        const fn = (func || '').split(/[\s,]+/).filter(Boolean); if (fn.length) p.func = fn; else delete p.func;
        if (note) p.note = note; else delete p.note;
        if (warn) p.warn = warn.replace(/^!/, ''); else delete p.warn;
        return p;
      });
      out.links = lines('links').map(l => { const [store, u, price, note] = l.split('|').map(s => s.trim()); return { store, url: u, price: price === '' || price == null ? null : +price, note: note || '' }; }).filter(l => /^https?:\/\//.test(l.url));
      try {
        L.one = await host.lib('/' + encodeURIComponent(L.sel), { method: 'PUT', body: JSON.stringify(out) });
        L.editing = false; renderMain(); loadList(); host.status(` saved ${L.sel} in the library`);
      } catch (err) { host.status(' not saved: ' + err.message); }
    };
  }
  // ---- files ----
  async function upload(files) {
    const id = L.sel; if (!id) return;
    for (const f of files) {
      try { L.one = await host.lib(`/${encodeURIComponent(id)}/files?name=${encodeURIComponent(f.name)}&kind=${encodeURIComponent(L.kind || guessKind(f.name))}`, { method: 'POST', body: f }); host.status(` ${f.name} added to ${id}`); }
      catch (e) { host.status(` ${f.name}: ${e.message}`); }
    }
    if (!L.editing) renderMain(); loadList();
  }
  root.querySelector('.l-files').onchange = e => { upload([...e.target.files]); e.target.value = ''; };
  main.addEventListener('dragover', e => { if (!L.sel || L.editing || !e.dataTransfer.types.includes('Files')) return; e.preventDefault(); e.stopPropagation(); main.querySelector('.drop')?.classList.add('over'); });
  main.addEventListener('dragleave', () => main.querySelector('.drop')?.classList.remove('over'));
  main.addEventListener('drop', e => { if (!L.sel || L.editing || !e.dataTransfer.files.length) return; e.preventDefault(); e.stopPropagation(); main.querySelector('.drop')?.classList.remove('over'); upload([...e.dataTransfer.files]); });
  main.addEventListener('change', e => { if (e.target.classList.contains('l-kind')) L.kind = e.target.value; });
  main.addEventListener('click', async e => {
    const t = e.target;
    if (t.dataset.src) return host.lightbox(t.dataset.src);
    if (t.closest('.l-edit')) { L.editing = true; return renderMain(); }
    if (t.closest('.l-cancel')) { L.editing = false; return renderMain(); }
    if (t.closest('.l-files-btn')) return root.querySelector('.l-files').click();
    if (t.closest('.l-ask')) return host.ask(`About the library component ${L.sel} (library/${L.sel}/component.json): `);
    if (t.closest('.l-add')) { await host.addToProject(L.sel); return loadOne(L.sel); }
    if (t.closest('.l-place')) return host.placeOn(L.sel, L.one?.component?.name || L.sel);
    const del = t.closest('.f-del');
    if (del) {
      if (L.armed !== del.dataset.name) { L.armed = del.dataset.name; return renderMain(); }
      L.armed = null;
      try { L.one = await host.lib(`/${encodeURIComponent(L.sel)}/files?name=${encodeURIComponent(del.dataset.name)}`, { method: 'DELETE' }); } catch (err) { host.status(' ' + err.message); }
      renderMain(); loadList();
    }
  });
  list.addEventListener('click', e => { const it = e.target.closest('.lit'); if (it) pick(it.dataset.id); });
  q.oninput = renderList; cat.onchange = renderList;
  q.onkeydown = e => { if (e.key === 'Escape') { q.value = ''; renderList(); } };
  root.querySelector('.l-x').onclick = () => show(false);
  const nm = root.querySelector('.l-name');
  const create = async () => {
    const name = nm.value.trim(); if (!name) return nm.focus();
    try { const r = await host.lib('', { method: 'POST', body: JSON.stringify({ name }) }); nm.value = ''; await loadList(); L.editing = true; pick(r.id, true); }
    catch (e) { host.status(' ' + e.message); }
  };
  root.querySelector('.l-new').onclick = create; nm.onkeydown = e => { if (e.key === 'Enter') create(); };
  async function pick(id, edit) { L.sel = id; L.editing = !!edit; L.armed = null; renderList(); main.innerHTML = '<div class="sub">loading…</div>'; await loadOne(id); if (edit) renderMain(); }
  addEventListener('keydown', e => {
    if (!L.open || e.key !== 'Escape' || document.getElementById('lightbox')?.classList.contains('show')) return;
    if (e.target.closest?.('#chat')) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (L.editing) { L.editing = false; renderMain(); } else show(false);
  }, true);
  // Typing in the overlay must not reach the 3D view's keys (fly, undo of the model).
  root.addEventListener('keydown', e => e.stopPropagation());
  function show(on, id, edit) {
    L.open = on; root.classList.toggle('show', on); document.getElementById('libbtn')?.classList.toggle('on', on);
    if (!on) return;
    loadList();
    if (edit) { nm.focus(); return; }
    if (id) pick(id); else if (L.sel) loadOne(L.sel); else renderMain();
  }
  return {
    show, shown: () => L.open,
    poll(p) { if (L.open && p.library !== L.mtime && !L.editing) { L.mtime = p.library; loadList(); if (L.sel) loadOne(L.sel); } },
    context: () => L.open && L.sel ? `[the user has the component library open at library/${L.sel}/ (${L.one?.component?.name || L.sel})]` : null,
  };
}

// top view of a component's body (component.json "body", lib/mounts.js): board, holes, ports, keep-outs, parts
function bodyHtml(b, pic) {
  if (!b?.board) return `<h3>Body for mounts</h3><div class="sub">none yet (Edit: Body for mounts): with one, a shape script places its mount with <code>attach(shape, id, …)</code> from lib/mounts.js</div>`;
  const [L, W, T] = b.board, k = Math.min(9, 260 / L, 160 / W), pad = 48, w = L * k + 2 * pad, h = W * k + 2 * pad;
  const X = x => pad + (x + L / 2) * k, Y = y => pad + (W / 2 - y) * k, e = v => String(v).replace(/[<&"]/g, c => ({ '<': '&lt;', '&': '&amp;', '"': '&quot;' })[c]);
  let g = `<rect x="${X(-L / 2)}" y="${Y(W / 2)}" width="${L * k}" height="${W * k}" rx="3" fill="#1f5134" stroke="#3a8a5a"/>`;
  if (pic) g += `<image href="${e(pic)}" x="${X(-L / 2)}" y="${Y(W / 2)}" width="${L * k}" height="${W * k}" preserveAspectRatio="none"/>`;
  for (const z of b.keepout || []) g += `<rect x="${X(z.box[0])}" y="${Y(z.box[3])}" width="${(z.box[2] - z.box[0]) * k}" height="${(z.box[3] - z.box[1]) * k}" fill="#e0545433" stroke="#e05454" stroke-dasharray="4 3"><title>${e(z.name)}: ${e(z.why || '')}</title></rect><text x="${X((z.box[0] + z.box[2]) / 2)}" y="${Y((z.box[1] + z.box[3]) / 2) + 4}" fill="#f19a9a" font-size="11" text-anchor="middle">${e(z.name)}</text>`;
  for (const q of b.holes || []) g += `<circle cx="${X(q.x)}" cy="${Y(q.y)}" r="${q.d / 2 * k}" fill="${pic ? 'none' : '#12161b'}" pointer-events="all" stroke="#c9d1d9"><title>Ø${q.d}</title></circle>`;
  for (const q of b.parts || []) g += `<circle cx="${X(q.at[0])}" cy="${Y(q.at[1])}" r="${(q.d || 3) / 2 * k}" fill="#3a5a8c" stroke="#7aa2e0"><title>${e(q.name)}</title></circle><text x="${X(q.at[0])}" y="${Y(q.at[1]) - (q.d || 3) / 2 * k - 3}" fill="#9fb8e0" font-size="10" text-anchor="middle">${e(q.name)}</text>`;
  for (const p of b.ports || []) {
    const [pw] = p.size, u = p.at?.[0] || 0, ax = p.side?.endsWith('x'), sg = p.side?.startsWith('-') ? -1 : 1;
    if (p.side === 'top') { g += `<rect x="${X(u - pw / 2)}" y="${Y((p.at?.[1] || 0) + p.size[1] / 2)}" width="${pw * k}" height="${p.size[1] * k}" fill="#d9a03a55" stroke="#d9a03a"/>`; continue; }
    const cx = ax ? X(sg * L / 2) : X(u), cy = ax ? Y(u) : Y(sg * W / 2), rw = ax ? 10 : pw * k, rh = ax ? pw * k : 10;
    g += `<rect x="${cx - rw / 2}" y="${cy - rh / 2}" width="${rw}" height="${rh}" fill="#d9a03a" rx="2"><title>${e(p.name)}</title></rect><text x="${ax ? cx + sg * 14 : cx}" y="${ax ? cy + 4 : cy + sg * -16 + 4}" fill="#e8c27a" font-size="11" text-anchor="${ax ? (sg > 0 ? 'start' : 'end') : 'middle'}">${e(p.name)}</text>`;
  }
  return `<h3>Body for mounts</h3><svg class="bodysvg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${g}</svg>
    <div class="sub">${L} × ${W} × ${T} mm board, ${b.above ?? 3} mm above, ${b.below ?? 0} mm below · ${(b.holes || []).length ? `${b.holes.length} holes Ø${b.holes[0].d}` : 'no holes: clip, rail or edge mount'}${(b.ports || []).length ? ' · ports ' + b.ports.map(p => e(p.name)).join(', ') : ''}${b.note ? '<br>' + e(b.note) : ''}</div>`;
}
