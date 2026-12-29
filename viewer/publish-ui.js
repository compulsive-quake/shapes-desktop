// Publish to MakerWorld window (roadmap Phase 5; lib/publish.js): where the project stands against its last release and
// what is public (dot: green current, amber changed or not uploaded, red public newer, grey never), Prepare release
// (version, what changed) → the folder's files to drag onto makerworld.com and the listing text to paste, the public link,
// Mark as uploaded, Check the public page, the release log.
export function initPublish({ project, status }) {
  const st = { open: false, s: null, last: null, busy: '', msg: '' };
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const win = document.createElement('div'); win.id = 'pubwin'; document.body.appendChild(win);
  const css = document.createElement('style'); css.textContent = `
    #pubwin{position:fixed;inset:0;z-index:31;display:none;align-items:center;justify-content:center;background:#0009;padding:16px;box-sizing:border-box}#pubwin.show{display:flex}
    #pubwin .box{background:#161a20;border:1px solid #2f3640;border-radius:12px;width:min(640px,100%);max-height:100%;overflow:auto;padding:14px 16px;font-size:13px;color:#cfd6df}
    #pubwin h2{margin:0 0 8px;font-size:16px;display:flex;align-items:center;gap:8px}#pubwin h2 .x{margin-left:auto}
    #pubwin .dot{width:11px;height:11px;border-radius:50%;display:inline-block;flex:none}#pubwin .st{display:flex;gap:8px;align-items:center;padding:8px 10px;background:#1c2128;border-radius:8px;margin-bottom:10px}
    #pubwin .row{display:flex;gap:8px;align-items:center;margin:6px 0}#pubwin .row label{min-width:92px;color:#8f99a6}#pubwin input[type=text]{flex:1}#pubwin textarea{flex:1;min-height:48px;resize:vertical}
    #pubwin .files a{display:inline-block;margin:2px 8px 2px 0}#pubwin .files img{width:72px;height:72px;object-fit:cover;border-radius:6px;border:1px solid #2f3640;margin:4px 6px 0 0}
    #pubwin pre{white-space:pre-wrap;background:#0f1216;border:1px solid #262c35;border-radius:8px;padding:8px;max-height:200px;overflow:auto;font-size:12px}
    #pubwin .log div{padding:3px 0;border-top:1px solid #222830}#pubwin .dim{color:#8f99a6}#pubwin .warn{color:#e0a050}#pubwin .err{color:#e08080}#pubwin h3{font-size:13px;margin:14px 0 4px}`;
  document.head.appendChild(css);
  const DOT = { current: ['#4caf7a', 'Public matches the current design'], ready: ['#e0a050', 'Changed since the last release: ready to prepare a new one'], unpublished: ['#e0a050', 'Released here, not marked as uploaded yet'], behind: ['#e05050', 'The public page shows a newer version than this copy has'], none: ['#6b7480', 'Never released'] };
  const call = async (path, body) => { const r = await fetch(`/api/projects/${project()}/publish${path}`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}); const j = await r.json(); if (j.error) throw new Error(j.error); return j; };
  async function open() { st.open = true; st.last = null; st.msg = ''; win.classList.add('show'); render(); try { st.s = await call(''); } catch (e) { st.s = { error: e.message }; } render(); }
  function close() { st.open = false; win.classList.remove('show'); }
  const fileUrl = (folder, f) => `/projects/${project()}/${folder}/${encodeURIComponent(f)}`;
  function render() {
    const s = st.s, slug = project();
    if (!s) { win.innerHTML = '<div class="box">Loading…</div>'; return; }
    if (s.error) { win.innerHTML = `<div class="box"><h2>Publish to MakerWorld<button class="ghost x" data-p="close">×</button></h2><p class="err">${esc(s.error)}</p></div>`; return; }
    const [col, say] = DOT[s.state] || DOT.none, rel = st.last || (s.last && !s.last.published ? s.last : null);
    win.innerHTML = `<div class="box"><h2>Publish to MakerWorld<button class="ghost x" data-p="close">×</button></h2>
      <div class="st"><span class="dot" style="background:${col}"></span><div><b>${esc(say)}</b><div class="dim">${s.last ? `newest release v${esc(s.last.version)} (${esc(s.last.hash)})${s.published ? ` · public v${esc(s.published.version)}` : ''}` : 'no release yet'}${s.publicVersion ? ` · the public page says v${esc(s.publicVersion)}` : ''} · design now ${esc(s.hash || 'no plates yet')}</div></div></div>
      ${!s.hasLayout ? '<p class="warn">Lay the parts out in the Plates view first: the release is the plates with their print settings.</p>' : `
      <h3>Prepare a release</h3>
      <div class="row"><label>Version</label><input type="text" data-p="version" value="${esc(s.state === 'ready' || s.state === 'none' ? s.next : s.last?.version || s.next)}" style="flex:none;width:80px"><span class="dim">goes into the title, the file name and the 3MF</span></div>
      <div class="row"><label>What changed</label><textarea data-p="changes" placeholder="e.g. stronger hinge, 0.2 mm looser fit">${esc(st.changes || '')}</textarea></div>
      <div class="row"><label></label><button data-p="release" ${st.busy ? 'disabled' : ''}>${st.busy === 'release' ? 'Preparing…' : 'Prepare release folder'}</button>${s.state === 'current' || s.state === 'unpublished' ? '<label class="dim" style="min-width:0"><input type="checkbox" data-p="force"> again with the same design</label>' : ''}</div>`}
      ${st.msg ? `<p class="${st.msgErr ? 'err' : 'dim'}">${esc(st.msg)}</p>` : ''}
      ${rel ? `<h3>v${esc(rel.version)}: projects/${esc(slug)}/${esc(rel.folder)}</h3>
        <div class="files">${rel.files.filter(f => /\.png$/i.test(f)).map(f => `<a href="${fileUrl(rel.folder, f)}" target="_blank" title="${esc(f)}"><img src="${fileUrl(rel.folder, f)}" alt="${esc(f)}"></a>`).join('')}</div>
        <div class="files">${rel.files.map(f => `<a href="${fileUrl(rel.folder, f)}" download>${esc(f)}</a>`).join('')}</div>
        ${rel.issues?.length ? `<p class="warn">Check first: ${rel.issues.map(esc).join('; ')}</p>` : ''}
        <p class="dim">On makerworld.com: Upload, drop the .3mf (it keeps the plates and the tuned settings) and the pictures, paste the listing below; the title has the version in it.</p>
        ${st.listing ? `<pre>${esc(st.listing)}</pre>` : ''}
        <div class="row">${st.listing ? '<button class="ghost" data-p="copy">Copy listing</button>' : `<a href="${fileUrl(rel.folder, 'listing.md')}" target="_blank">listing.md</a>`}<a href="https://makerworld.com/" target="_blank" rel="noopener">Open makerworld.com</a></div>
        <div class="row"><label>Public link</label><input type="text" data-p="url" placeholder="https://makerworld.com/en/models/…" value="${esc(s.url)}"><button data-p="published">Mark v${esc(rel.version)} uploaded</button></div>` : `
      <h3>Public page</h3>
      <div class="row"><label>Public link</label><input type="text" data-p="url" placeholder="https://makerworld.com/en/models/…" value="${esc(s.url)}"><button class="ghost" data-p="seturl">Save</button>${s.url ? '<button class="ghost" data-p="check" title="Reads the public page once and looks for the version in its title">Check version</button>' : ''}</div>
      ${s.url ? `<div class="dim"><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.url)}</a>${s.checkedAt ? ` · checked ${esc(new Date(s.checkedAt).toLocaleString())}` : ''}</div>` : ''}`}
      ${s.releases?.length ? `<h3>Releases</h3><div class="log">${s.releases.map(r => `<div><b>v${esc(r.version)}</b> <span class="dim">${esc(new Date(r.date).toLocaleDateString())} · ${esc(r.hash)} · ${r.published ? 'uploaded' : 'not uploaded'}</span>${r.changes ? ` · ${esc(r.changes)}` : ''} <a href="#" data-show="${esc(r.version)}">files</a></div>`).join('')}</div>` : ''}
    </div>`;
  }
  win.addEventListener('input', e => { if (e.target.dataset.p === 'changes') st.changes = e.target.value; });
  win.addEventListener('click', async e => {
    if (e.target === win) return close();
    const sh = e.target.closest('[data-show]'); if (sh) { e.preventDefault(); st.last = st.s.releases.find(r => r.version === sh.dataset.show); st.listing = ''; fetch(fileUrl(st.last.folder, 'listing.md')).then(r => r.ok ? r.text() : '').then(t => { st.listing = t; render(); }); return render(); }
    const k = e.target.closest('[data-p]')?.dataset.p; if (!k || e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
    const val = n => win.querySelector(`[data-p=${n}]`);
    const run = async (name, fn) => { st.busy = name; st.msg = ''; st.msgErr = false; render(); try { await fn(); } catch (err) { st.msg = err.message; st.msgErr = true; } st.busy = ''; render(); };
    if (k === 'close') return close();
    if (k === 'release') return run('release', async () => { const r = await call('/release', { version: val('version').value.trim(), changes: st.changes || '', force: !!val('force')?.checked }); st.s = r.status; st.last = r.release; st.listing = r.release.listing; st.changes = ''; st.msg = `v${r.release.version} is ready to upload.`; status(` release v${r.release.version} prepared in publish/v${r.release.version}`); });
    if (k === 'copy') { await navigator.clipboard.writeText(st.listing).catch(() => {}); st.msg = 'Listing copied.'; return render(); }
    if (k === 'published') return run('pub', async () => { st.s = await call('/published', { version: st.last.version, url: val('url').value.trim() }); st.msg = `v${st.last.version} marked as uploaded.`; st.last = null; });
    if (k === 'seturl') return run('url', async () => { st.s = await call('/url', { url: val('url').value.trim() }); st.msg = 'Saved.'; });
    if (k === 'check') return run('check', async () => { const r = await call('/check', {}); st.s = r; st.msg = r.found ? `The public page shows v${r.found}.` : `No version found on the public page${r.title ? ` ("${r.title}")` : ''}.`; });
  });
  addEventListener('keydown', e => { if (st.open && e.key === 'Escape') close(); });
  return { open, close };
}
