// Disk space (2.31.0): the projects folder's size in the status line (#diskbtn, beside the version); a click opens
// #storewin: what kinds of files take the room, the projects by size (a bar each, split by kind), and buttons that
// clear timelapses, layer frames, model history or deleted files, everywhere or in one project. Every clear first
// shows what goes and says it cannot be brought back (a second button confirms). Server: lib/storage.js.

const COLORS = { timelapses: '#e0a050', frames: '#d07070', revisions: '#7aa0e0', trash: '#8a8f98', sliced: '#a080d0', models: '#5fb88a', reference: '#60b8c0', chat: '#c0a0c0', other: '#5a6270' };
const css = `
#diskbtn{background:none;border:0;color:#8f99a6;font-size:11.5px;cursor:pointer;padding:2px 6px;border-radius:5px;margin-left:auto}
#diskbtn:hover{background:#232830;color:#dfe5ec}#diskbtn+#buildbtn{margin-left:0}
#storewin{position:fixed;inset:0;z-index:80;background:#000a;display:none;align-items:center;justify-content:center}
#storewin.show{display:flex}
#storewin .card{background:#161a20;border:1px solid #2f3640;border-radius:12px;padding:14px 16px;width:min(760px,94vw);max-height:90vh;overflow:auto;color:#cfd6df;font-size:13px;box-shadow:0 12px 40px #000a}
#storewin h3{margin:0 0 4px;font-size:15px;display:flex;gap:8px;align-items:center}#storewin h3 .x{margin-left:auto}
#storewin .bar{display:flex;height:12px;border-radius:6px;overflow:hidden;background:#0d1014;margin:6px 0}
#storewin .bar i{display:block;height:100%}
#storewin .legend{display:flex;flex-wrap:wrap;gap:4px 14px;font-size:12px;margin:4px 0 10px}
#storewin .legend span{display:inline-flex;gap:6px;align-items:center}#storewin .legend b{font-weight:500;color:#dfe5ec}
#storewin .dot{width:9px;height:9px;border-radius:3px;display:inline-block}
#storewin .clr{display:flex;flex-wrap:wrap;gap:6px;margin:6px 0 12px}
#storewin table{width:100%;border-collapse:collapse;font-size:12.5px}#storewin td{padding:5px 4px;border-top:1px solid #232830;vertical-align:middle}
#storewin td.n{text-align:right;white-space:nowrap;color:#dfe5ec;width:70px}#storewin td.b{width:42%}#storewin td.b .bar{margin:0;height:9px}
#storewin td.a{text-align:right;white-space:nowrap}#storewin td.a button{font-size:11px;padding:2px 7px}
#storewin .warn{background:#2a1c1c;border:1px solid #6a3434;border-radius:8px;padding:10px 12px;margin:8px 0}
#storewin .warn p{margin:0 0 8px}#storewin .warn .row{display:flex;gap:8px;justify-content:flex-end}
#storewin .warn .go{background:#b04040;color:white;border-color:#b04040}
#storewin .msg{color:#6cc28a;margin:6px 0}
body.notadmin #diskbtn{display:none}
#storewin .bk{background:#11161c;border:1px solid #2a323c;border-radius:8px;padding:9px 11px;margin:8px 0 12px}
#storewin .bk h4{margin:0 0 6px;font-size:13px;display:flex;gap:8px;align-items:center}#storewin .bk .row{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:5px 0}
#storewin .bk .chg{color:#e8b84a;font-size:11px}#storewin .bk .ok{color:#6cc28a;font-size:11px}#storewin .bk .err{color:#ff8080}
#storewin .bk details{margin-top:6px}#storewin .bk summary{cursor:pointer;color:#8f99a6;font-size:12px}
#storewin .bk table td{padding:3px 4px}#storewin .bk input[type=number]{width:52px}#storewin .bk input.as{width:190px}
`;

const size = n => n >= 1024 ** 3 ? (n / 1024 ** 3).toFixed(n >= 10 * 1024 ** 3 ? 1 : 2) + ' GB' : n >= 1024 ** 2 ? Math.round(n / 1024 ** 2) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export function initStorage({ onCleared } = {}) {
  const titles = {}; const titleOf = s => titles[s] || s;
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  const btn = document.createElement('button'); btn.id = 'diskbtn'; btn.title = 'Size of the projects folder: click to see where the space goes and to free some';
  const build = document.getElementById('buildbtn'); build?.parentNode.insertBefore(btn, build);
  const win = document.createElement('div'); win.id = 'storewin'; document.body.appendChild(win);
  let d = null, ask = null, msg = '';
  // Google Drive backups (viewer/drive.js): connect, daily on / off, how many to keep, Back up now, a project's backups
  // with Restore as a new project
  let bk = null, bkMsg = '', bkList = null, bkArm = '', bkTimer = null;
  async function bkLoad() {
    try { const r = await fetch('/api/backup'); if (!r.ok) { bk = null; return; } bk = await r.json(); } catch { bk = null; }
    clearTimeout(bkTimer); if (bk?.running) bkTimer = setTimeout(() => bkLoad().then(() => win.classList.contains('show') && render()), 2000);
  }
  const when = iso => iso ? new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'never';
  function backupHtml() {
    if (!bk) return '';
    const head = '<h4>Backup to Google Drive</h4>';
    if (!bk.google) return `<div class="bk">${head}<div class="dim">Needs Google sign-in set up on this server (GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env).</div></div>`;
    if (!bk.connected) return `<div class="bk">${head}<div class="dim">Every project, its model history, print logs and the shared library (filaments, calibration, components) go into a folder "Shapes backups" in your Google Drive once a day. Shapes asks only for its own files there (Google's drive.file access), never the rest of your Drive.</div>${bkMsg ? `<div class="row ${/^Google Drive connected/.test(bkMsg) ? 'ok' : 'err'}">${esc(bkMsg)}</div>` : ''}<div class="row"><button data-bk="connect">Connect Google Drive…</button></div></div>`;
    const lr = bk.lastRun, run = bk.running, changed = bk.projects.filter(p => p.changed).length;
    const list = bkList ? `<div style="margin-top:6px"><b>${esc(titleOf(bkList.slug))}</b>: ${bkList.items == null ? 'reading…' : bkList.error ? `<span class="err">${esc(bkList.error)}</span>` : bkList.items.length ? '' : 'no backups yet'}
      ${bkList.items?.length ? `<table>${bkList.items.map(b => `<tr><td>${esc(when(b.at))}</td><td class="n">${size(b.size)}</td><td class="a"><input class="as" data-as="${esc(b.id)}" value="${esc(bkList.slug === 'library' ? 'library-restored' : bkList.slug + '-restored')}" title="The new project's folder name: a restore never writes over a project"><button class="${bkArm === b.id ? 'go' : 'ghost'}" data-restore="${esc(b.id)}">${bkArm === b.id ? 'Click again to restore' : 'Restore as'}</button></td></tr>`).join('')}</table>` : ''}</div>` : '';
    return `<div class="bk">${head}
      <div>To ${esc(bk.email || 'Google Drive')}, folder "Shapes backups"${bk.since ? ` · connected ${esc(when(bk.since))}` : ''}</div>
      ${bk.broken ? `<div class="row err">${esc(bk.broken)} <button data-bk="connect">Connect again…</button></div>` : ''}
      <div class="row dim">${run ? `Backing up ${run.done + 1} of ${run.total}: ${esc(titleOf(run.now))}…` : lr ? `Last run ${esc(when(lr.at))}: ${lr.sent} sent${lr.sent ? ` (${size(lr.bytes)})` : ''}, ${lr.skipped} unchanged${lr.errors.length ? `, <span class="err">${lr.errors.length} failed: ${esc(lr.errors.slice(0, 2).join('; '))}</span>` : ''}` : 'No backup yet.'} ${changed ? `· <span class="chg">${changed} changed since their last backup</span>` : '· everything backed up'}</div>
      <div class="row"><label><input type="checkbox" data-bk="auto"${bk.auto ? ' checked' : ''}> once a day</label><label>keep the newest <input type="number" min="1" max="100" data-bk="keep" value="${bk.keep}"> per project</label>
        <button data-bk="run"${run ? ' disabled' : ''}>Back up now</button><button class="ghost" data-bk="force"${run ? ' disabled' : ''} title="Send every project again, changed or not">Back up everything</button><button class="${bkArm === 'disc' ? 'go' : 'ghost'}" data-bk="disc">${bkArm === 'disc' ? 'Click again to disconnect' : 'Disconnect'}</button></div>
      ${bkMsg ? `<div class="row ${/fail|could|not |refused/i.test(bkMsg) ? 'err' : 'ok'}">${esc(bkMsg)}</div>` : ''}
      <details${bkList ? ' open' : ''}><summary>Projects and their backups</summary><table>${bk.projects.map(p => `<tr><td>${p.slug === 'library' ? 'Library (shared)' : esc(titleOf(p.slug))}</td><td>${p.at ? esc(when(p.at)) : '<span class="dim">never</span>'} ${p.changed ? '<span class="chg">changed</span>' : '<span class="ok">✓</span>'}</td><td class="a"><button class="ghost" data-bklist="${esc(p.slug)}">Backups…</button></td></tr>`).join('')}</table>${list}</details>
    </div>`;
  }

  async function load(fresh) {
    try { const r = await fetch('/api/storage' + (fresh ? '?fresh=1' : '')); if (!r.ok) { btn.hidden = true; return; } d = await r.json(); } catch { return; }
    btn.hidden = false; btn.textContent = '💾 ' + size(d.total);
    if (win.classList.contains('show')) render();
  }
  const bar = kinds => { const t = Object.values(kinds).reduce((a, b) => a + b, 0) || 1; return `<div class="bar">${Object.entries(kinds).filter(([, n]) => n).map(([k, n]) => `<i style="width:${(n / t * 100).toFixed(2)}%;background:${COLORS[k] || '#5a6270'}" title="${esc(d.kinds[k]?.name || k)}: ${size(n)}"></i>`).join('')}</div>`; };

  function render() {
    if (!d) { win.innerHTML = '<div class="card">Reading…</div>'; return; }
    const clearable = Object.entries(d.kinds).filter(([, v]) => v.clear).map(([k]) => k);
    const kinds = Object.keys(d.kinds), max = d.projects[0]?.bytes || 1;
    const clr = kinds.filter(k => d.kinds[k].clear && d.byKind[k]).map(k => `<button class="ghost" data-ask="${k}" title="${esc(d.kinds[k].warn)}">Clear all ${esc(d.kinds[k].name.toLowerCase())} (${size(d.byKind[k])})</button>`).join('');
    const warnBox = ask ? (() => {
      const k = ask.kind, n = ask.slug ? d.projects.find(p => p.slug === ask.slug)?.kinds[k] || 0 : d.byKind[k];
      return `<div class="warn"><p><b>Delete ${esc(d.kinds[k].name.toLowerCase())}${ask.slug ? ` of ${esc(titleOf(ask.slug))}` : ' in every project'} (${size(n)})?</b></p><p>${esc(d.kinds[k].warn)} They will be deleted for good and no longer be accessible: this cannot be undone.</p><div class="row"><button class="ghost" data-no>Keep them</button><button class="go" data-go>Delete ${size(n)}</button></div></div>`;
    })() : '';
    win.innerHTML = `<div class="card" role="dialog" aria-label="Disk space">
      <h3>Disk space: ${size(d.total)}<button class="ghost" data-fresh title="Count again">↻</button><button class="ghost x" data-close>×</button></h3>
      ${backupHtml()}
      <div class="dim">The projects folder${d.projects.length ? `, ${d.projects.filter(p => !p.app).length} projects` : ''}. Counted ${new Date(d.at).toLocaleTimeString()}.</div>
      ${bar(d.byKind)}
      <div class="legend">${kinds.filter(k => d.byKind[k]).map(k => `<span><i class="dot" style="background:${COLORS[k]}"></i>${esc(d.kinds[k].name)} <b>${size(d.byKind[k])}</b></span>`).join('')}</div>
      ${clr ? `<div class="clr">${clr}</div>` : '<div class="dim" style="margin:6px 0 12px">Nothing to clear: no timelapses, layer frames, model history or deleted files.</div>'}
      ${msg ? `<div class="msg">${esc(msg)}</div>` : ''}${warnBox}
      <table>${d.projects.map(p => `<tr><td>${p.app ? '<span class="dim">Shapes itself (settings, logs)</span>' : esc(titleOf(p.slug))}${p.hidden ? ' <span class="dim">(hidden)</span>' : ''}</td><td class="b"><div style="width:${Math.max(2, p.bytes / max * 100).toFixed(1)}%">${bar(p.kinds)}</div></td><td class="n">${size(p.bytes)}</td><td class="a">${p.app || p.hidden ? '' : clearable.filter(k => p.kinds[k]).map(k => `<button class="ghost" data-ask="${k}" data-slug="${esc(p.slug)}" title="${esc(d.kinds[k].warn)}">${esc(d.kinds[k].name)} ${size(p.kinds[k])}</button>`).join(' ')}</td></tr>`).join('')}</table></div>`;
  }

  btn.onclick = async () => {
    win.classList.add('show'); ask = null; msg = ''; render();
    bkLoad().then(render);
    try { const r = await (await fetch('/api/projects')).json(); for (const p of Array.isArray(r) ? r : r.projects || []) titles[p.slug] = p.title || p.slug; } catch {}
    load(true);
  };
  win.addEventListener('click', async e => {
    if (e.target === win || e.target.closest('[data-close]')) { win.classList.remove('show'); return; }
    if (e.target.closest('[data-fresh]')) return load(true);
    const bb = e.target.closest('[data-bk]');
    if (bb && bb.tagName === 'BUTTON') {
      const k = bb.dataset.bk;
      if (k === 'connect') { location.href = '/auth/drive'; return; }
      if (k === 'disc' && bkArm !== 'disc') { bkArm = 'disc'; return render(); }
      bkArm = '';
      const post = (path, body) => fetch('/api/backup' + path, { method: 'POST', body: JSON.stringify(body || {}) }).then(r => r.json().catch(() => ({ error: 'HTTP ' + r.status })));
      if (k === 'disc') { const r = await post('/disconnect').catch(er => ({ error: er.message })); bkMsg = r.error ? `Not disconnected: ${r.error}${/inside the server/.test(r.error) ? ' (this page reaches Shapes as the server itself: open it signed in with Google, or from another computer)' : ''}` : 'Disconnected: Shapes no longer has access to your Drive. The backups stay in the "Shapes backups" folder.'; }
      if (k === 'run' || k === 'force') { await post('/run', { force: k === 'force' }); bkMsg = ''; }
      await bkLoad(); return render();
    }
    const bl = e.target.closest('[data-bklist]');
    if (bl) { const slug = bl.dataset.bklist; bkList = { slug, items: null }; render(); try { const r = await (await fetch('/api/backup/list?slug=' + encodeURIComponent(slug))).json(); bkList = { slug, items: r.backups || [], error: r.error }; } catch (er) { bkList = { slug, items: [], error: er.message }; } return render(); }
    const rs = e.target.closest('[data-restore]');
    if (rs) {
      const id = rs.dataset.restore; if (bkArm !== id) { bkArm = id; return render(); }
      bkArm = ''; const as = win.querySelector(`[data-as="${CSS.escape(id)}"]`)?.value.trim().toLowerCase();
      rs.disabled = true; rs.textContent = 'Restoring…';
      try { const r = await (await fetch('/api/backup/restore', { method: 'POST', body: JSON.stringify({ id, as }) })).json(); bkMsg = r.error ? 'Not restored: ' + r.error : `Restored ${r.files} files into the new project "${r.slug}" (from ${when(r.manifest.at)}). Open it from the project list.`; }
      catch (er) { bkMsg = 'Not restored: ' + er.message; }
      return render();
    }
    const a = e.target.closest('[data-ask]'); if (a) { ask = { kind: a.dataset.ask, slug: a.dataset.slug || null }; msg = ''; render(); win.querySelector('.warn')?.scrollIntoView({ block: 'nearest' }); return; }
    if (e.target.closest('[data-no]')) { ask = null; return render(); }
    if (e.target.closest('[data-go]') && ask) {
      const b = e.target.closest('[data-go]'); b.disabled = true; b.textContent = 'Deleting…';
      try {
        const r = await (await fetch('/api/storage/clear', { method: 'POST', body: JSON.stringify(ask) })).json();
        msg = r.error ? 'Not cleared: ' + r.error : `Deleted ${r.files} file${r.files === 1 ? '' : 's'}, ${size(r.bytes)} freed.`;
        onCleared?.(ask);
      } catch (er) { msg = 'Not cleared: ' + er.message; }
      ask = null; await load(true); render();
    }
  });
  win.addEventListener('change', async e => {
    const k = e.target.dataset?.bk; if (k !== 'auto' && k !== 'keep') return;
    await fetch('/api/backup/settings', { method: 'POST', body: JSON.stringify(k === 'auto' ? { auto: e.target.checked } : { keep: +e.target.value }) });
    await bkLoad(); render();
  });
  // back from Google's consent page: /?drive=connected (or what went wrong) opens this window and says so
  { const u = new URL(location.href), dr = u.searchParams.get('drive');
    if (dr) { bkMsg = dr === 'connected' ? 'Google Drive connected: the first backup runs within the hour, or click Back up now.' : 'Drive not connected: ' + dr; u.searchParams.delete('drive'); history.replaceState(null, '', u.pathname + u.search + u.hash); setTimeout(() => btn.onclick(), 1500); } }
  addEventListener('keydown', e => { if (e.key === 'Escape' && win.classList.contains('show')) win.classList.remove('show'); });
  load(); setInterval(load, 10 * 60e3);
  return { load };
}
