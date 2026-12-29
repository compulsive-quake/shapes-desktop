// Whose project this is (viewer/owners.js) and copies (lib/branch.js): a chip in the status line says "Sam's · look
// only" or "copy of …"; it opens a small window to copy the project or to take what changed in the original since.
export function initOwner({ status, select, esc }) {
  const css = document.createElement('style');
  css.textContent = `
  #ownchip{display:none;align-items:center;gap:6px;background:#1d2633;color:#9fb3c8;border:1px solid #2f3640;border-radius:999px;padding:1px 10px;font-size:12px;line-height:16px;flex:none;margin-right:8px;white-space:nowrap;max-width:260px;overflow:hidden;text-overflow:ellipsis}
  #ownchip.show{display:inline-flex}#ownchip.look{background:#2a2116;color:#f0c48a;border-color:#5a4325}#ownchip.upd{background:#1f2a3a;color:#8fb8ff;border-color:#2f4a78}
  #ownchip.flash{animation:ownflash .9s}@keyframes ownflash{30%{background:#8a5a1e;color:#fff}}
  #ownwin{position:fixed;left:60px;bottom:calc(var(--footh) + 8px);width:min(440px,calc(100vw - 80px));max-height:calc(100vh - 120px);overflow:auto;background:#1e2229;border:1px solid #2c333d;border-radius:12px;box-shadow:0 18px 48px #0009;padding:14px 16px;z-index:35;display:none;font-size:13px;box-sizing:border-box}
  #ownwin.show{display:block}#ownwin h3{margin:0 0 8px;font-size:15px;display:flex}#ownwin h3 button{margin-left:auto}
  #ownwin p{color:#9aa5b2;margin:6px 0;line-height:1.45}#ownwin .go{display:flex;gap:6px;margin-top:10px}#ownwin .go input{flex:1;min-width:0}
  #ownwin .f{display:flex;gap:8px;align-items:center;padding:5px 0;border-top:1px solid #262c34}#ownwin .f label{flex:1;min-width:0;display:flex;gap:8px;align-items:center;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  #ownwin .f i{font-style:normal;color:#8f99a6;font-size:12px}#ownwin .f.both i{color:#f0c48a}#ownwin .err{color:#f0a0a0}
  body.phone #ownwin{left:8px;width:calc(100vw - 16px)}
  #chatnote{display:none;padding:12px 14px;color:#9aa5b2;font-size:13px;line-height:1.45}
  body.notadmin.chatoff #chatnote,body.notadmin.lookonly #chatnote{display:block}
  body.notadmin.chatoff #chat :is(#compose,#limits,#queue,#log),body.notadmin.lookonly #chat :is(#compose,#queue,#log),body.notadmin #limits,body.notadmin #aimodel{display:none!important}
  body.lookonly #openimport,body.lookonly #reviewbar,body.lookonly #reviewbtn,body.lookonly #edit{display:none!important}`;
  document.head.appendChild(css);
  const chip = Object.assign(document.createElement('button'), { id: 'ownchip' }); document.getElementById('info').before(chip);
  const win = Object.assign(document.createElement('div'), { id: 'ownwin' }); win.setAttribute('role', 'dialog'); document.body.appendChild(win);
  const note = Object.assign(document.createElement('div'), { id: 'chatnote' }); document.getElementById('log')?.before(note);
  const st = { p: null, key: '', upd: null, busy: false, err: '', off: new Set() };
  const call = async (path, body) => { const r = await fetch(`/api/projects/${st.p.slug}/${path}`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}); const j = await r.json().catch(() => ({})); if (!r.ok || j.error) throw new Error(j.error || r.status); return j; };

  // a refused change says why, and the chip that offers the copy lights up
  const real = window.fetch;
  window.fetch = async (...a) => {
    const r = await real(...a);
    if (r.status === 403 && r.headers.get('X-Shapes-Readonly')) {
      r.clone().json().then(j => { status(' ' + j.error); if (chip.classList.contains('show')) { chip.classList.remove('flash'); void chip.offsetWidth; chip.classList.add('flash'); } }).catch(() => {});
    }
    return r;
  };

  function drawChip() {
    const p = st.p, look = !p.owner.canEdit, n = st.upd?.files.length || 0;
    const who = p.owner.name || 'the admin', t = look ? `${who}’s · look only` : p.branch ? (n ? `${n} update${n === 1 ? '' : 's'} from the original` : `copy of ${p.branch.title}`) : !p.owner.mine ? `${who}’s` : '';
    chip.textContent = t; chip.classList.toggle('show', !!t); chip.classList.toggle('look', look); chip.classList.toggle('upd', !look && n > 0);
    chip.title = look ? 'Only its owner changes this project. Click to copy it into a project of your own' : p.branch ? 'Click to see what changed in the original since' : 'Click to copy this project';
    document.body.classList.toggle('lookonly', look);
    note.textContent = document.body.classList.contains('chatoff') ? 'The chat is not open to other people on this server.' : 'You can chat with Claude in your own projects. Copy this one (the chip at the bottom left) to change it together.';
  }
  async function loadUpdates() { const slug = st.p.slug; if (!st.p.branch || !st.p.owner.canEdit) return; try { const u = await call('updates'); if (st.p.slug === slug) { st.upd = u; drawChip(); if (win.classList.contains('show')) render(); } } catch {} }
  function poll(p) {   // the project's answer from the page's own poll
    const key = JSON.stringify([p.slug, p.title, p.owner, p.branch]); if (key === st.key) return;
    const other = p.slug !== st.p?.slug; st.key = key; st.p = p; if (other) { st.upd = null; st.err = ''; st.off.clear(); close(); }
    drawChip(); loadUpdates();
  }
  const KIND = { changed: 'changed in the original', new: 'new in the original', both: 'changed here and there', removed: 'gone from the original' };
  function render() {
    const p = st.p, u = st.upd;
    let h = `<h3>${esc(p.title)}<button class="ghost" data-a="close" title="Close (Esc)">×</button></h3>`;
    if (!p.owner.canEdit) h += `<p>This is ${esc(p.owner.name || 'the admin')}’s project. You can look at everything and download the models; to change it, copy it.</p>`;
    if (p.branch && p.owner.canEdit) {
      h += `<p>Copied from <b>${esc(u?.title || p.branch.title)}</b> on ${new Date(p.branch.at).toLocaleDateString()}. ${!u ? 'Looking for changes…' : u.gone ? 'The original is gone.' : u.files.length ? 'Since then:' : 'Nothing changed there since.'}</p>`;
      if (u?.files.length) {
        h += u.files.map(f => `<div class="f ${f.kind}"><label title="${esc(f.path)}">${f.kind === 'removed' ? '' : `<input type="checkbox" data-p="${esc(f.path)}"${st.off.has(f.path) || (f.kind === 'both' && !st.off.has('+' + f.path)) ? '' : ' checked'}>`}${esc(f.path)}</label><i>${KIND[f.kind]}${f.deletedHere ? ', deleted here' : ''}</i><button class="ghost" data-a="keep" data-p="${esc(f.path)}" title="Leave my copy as it is and stop offering this change">${f.kind === 'removed' ? 'OK' : 'Keep mine'}</button></div>`).join('');
        if (u.files.some(f => f.kind === 'both')) h += `<p>Taking a file that changed on both sides replaces yours; your version is kept in the project’s _before-update folder.</p>`;
        if (u.files.some(f => f.kind !== 'removed')) h += `<div class="go"><button data-a="take"${st.busy ? ' disabled' : ''}>Take the ticked changes</button></div>`;
      }
    }
    h += `<p style="margin-top:14px">Copy this project: models, scripts, notes, assembly, wiring and plates go along; chats, history and the print log do not. The copy remembers where it came from, so later changes can be taken over.</p>
      <div class="go"><input type="text" maxlength="80" spellcheck="false" value="${esc(st.name ?? p.title + ' copy')}" aria-label="Name of the copy"><button data-a="copy"${st.busy ? ' disabled' : ''}>${st.busy ? 'Working…' : 'Copy'}</button></div>`;
    if (st.err) h += `<p class="err">${esc(st.err)}</p>`;
    win.innerHTML = h;
  }
  const open = () => { if (!st.p) return; st.name = null; st.err = ''; win.classList.add('show'); const r = chip.getBoundingClientRect(); if (r.width && !document.body.classList.contains('phone')) win.style.left = Math.max(8, Math.min(innerWidth - 460, r.left)) + 'px'; render(); loadUpdates(); };
  const close = () => win.classList.remove('show');
  chip.onclick = () => win.classList.contains('show') ? close() : open();
  win.addEventListener('input', e => { if (e.target.type === 'text') st.name = e.target.value; });
  win.addEventListener('change', e => { const p = e.target.dataset.p; if (!p) return; st.off[e.target.checked ? 'delete' : 'add'](p); st.off[e.target.checked ? 'add' : 'delete']('+' + p); });
  win.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Escape') close(); if (e.key === 'Enter' && e.target.type === 'text') win.querySelector('[data-a=copy]').click(); });
  win.addEventListener('click', async e => {
    const b = e.target.closest('[data-a]'); if (!b || st.busy) return; const a = b.dataset.a;
    if (a === 'close') return close();
    const ticked = [...win.querySelectorAll('input[data-p]:checked')].map(i => i.dataset.p), name = win.querySelector('input[type=text]').value.trim();
    if (a === 'take' && !ticked.length) return;
    st.name = name; st.err = ''; st.busy = true; if (a === 'copy') render();
    try {
      if (a === 'copy') { const r = await call('copy', { name }); st.busy = false; close(); await select(r.slug); status(` copied: this is your own project now`); return; }
      st.upd = await call('updates', a === 'keep' ? { paths: [b.dataset.p], keep: true } : { paths: ticked });
      status(a === 'keep' ? ' kept yours' : ` took ${ticked.length} file${ticked.length === 1 ? '' : 's'} from the original`); drawChip();
    } catch (err) { st.err = err.message; }
    st.busy = false; render();
  });
  addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
  setInterval(() => { if (st.p?.branch && !document.hidden) loadUpdates(); }, 60000);
  return { poll, open };
}
