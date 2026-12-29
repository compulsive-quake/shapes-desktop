// Notifications in the page (server side: viewer/notify.js): a bell in the top bar with the unread count, the
// notification centre (activity feed + settings), Chrome pop-ups through the service worker (viewer/sw.js) and a sound per
// kind of event; urgent ones (paused for an insert, failed, errors, filament) play once and keep the bell ringing until seen. Settings are
// kept in localStorage 'notify': { kinds: { <kind>: { popup, sound, volume } }, quiet: { on, from, to }, custom: { <kind>: dataURL } }.
const KINDS = {
  started: 'Print started', finished: 'Print finished', failed: 'Print failed', paused: 'Print paused (error)',
  insert: 'Paused for an insert', error: 'Printer error', notice: 'Printer notice (reminders)', filament: 'Filament problem', cooled: 'Plate cool: take the print out', calibrated: 'Calibration plate done', failure: 'Print may be failing', signin: 'New device signed in', request: 'Printer request from Claude (confirm it)',
};
const URGENT = new Set(['failed', 'paused', 'insert', 'error', 'filament', 'failure', 'request']);
const SOUNDS = { yay: 'Yay! (finished)', uhoh: 'Uh-oh (errors)', chime: 'Chime', ding: 'Ding', done: 'Done (rising)', alert: 'Alert', alarm: 'Alarm (urgent)', insert: 'Knock knock', none: 'No sound', custom: 'My own sound…' };
// errors of every kind: one falling "uh-oh" (the user, 2026-12-17: once, not beep beep beep)
const DEFAULT_SOUND = { started: 'ding', finished: 'yay', failed: 'uhoh', paused: 'uhoh', insert: 'insert', error: 'uhoh', notice: 'ding', filament: 'uhoh', cooled: 'ding', calibrated: 'yay', failure: 'uhoh', signin: 'ding', request: 'insert' };
// once: settings saved before 2.24.0 still carry the old alarm / alert beeps for errors
try { const c = JSON.parse(localStorage.getItem('notify') || 'null'); if (c?.kinds && !localStorage.getItem('notifyUhoh')) { for (const k of ['failed', 'paused', 'error', 'filament', 'failure']) if (c.kinds[k] && ['alarm', 'alert'].includes(c.kinds[k].sound)) c.kinds[k].sound = 'uhoh'; if (c.kinds.finished?.sound === 'done') c.kinds.finished.sound = 'yay'; localStorage.setItem('notify', JSON.stringify(c)); } localStorage.setItem('notifyUhoh', '1'); } catch {}

export function initNotifyUi({ openPrinter, status }) {
  const st = { events: [], unread: 0, seen: localStorage.getItem('notifyLast') || '', open: false, tab: 'feed', repeat: null, first: true };
  const cfg = () => { let c = {}; try { c = JSON.parse(localStorage.getItem('notify')) || {}; } catch {} c.kinds ||= {}; for (const k in KINDS) c.kinds[k] = { popup: true, sound: DEFAULT_SOUND[k], volume: 0.7, ...c.kinds[k] }; c.quiet ||= { on: false, from: '22:00', to: '07:00' }; c.custom ||= {}; return c; };
  const saveCfg = c => localStorage.setItem('notify', JSON.stringify(c));
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // ---- the bell and the window ----
  const bell = document.createElement('button');
  bell.id = 'bellbtn'; bell.className = 'ghost'; bell.title = 'Notifications: what the printer did, and how Shapes tells you';
  bell.innerHTML = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20a2 2 0 0 0 4 0"/></svg><b></b>';
  const where = document.querySelector('#bar .br'); where?.insertBefore(bell, where.firstChild);
  const win = document.createElement('div'); win.id = 'notifwin'; document.body.appendChild(win);
  const css = document.createElement('style'); css.textContent = `
    #bellbtn{position:relative;display:flex;align-items:center;padding:5px 8px}#bellbtn b{position:absolute;top:0;right:0;min-width:15px;height:15px;border-radius:8px;background:#e05555;color:white;font-size:10px;line-height:15px;text-align:center;display:none}#bellbtn.has b{display:block}#bellbtn.ring svg{animation:ring .6s ease-in-out 3}
    @keyframes ring{0%,100%{transform:rotate(0)}25%{transform:rotate(14deg)}75%{transform:rotate(-14deg)}}
    #notifwin{position:fixed;top:48px;right:calc(var(--chatw) + 14px);width:400px;max-height:calc(100vh - 80px);overflow:auto;z-index:26;display:none;background:#161a20;border:1px solid #2f3640;border-radius:10px;padding:12px 14px;font-size:13px;box-shadow:0 10px 30px #0008}#notifwin.show{display:block}
    #notifwin h3{margin:0 0 8px;display:flex;gap:8px;align-items:center;font-size:14px}#notifwin h3 .tabs{display:flex;gap:4px;margin-left:8px}#notifwin h3 .tabs button{font-size:12px;padding:3px 9px}#notifwin h3 .tabs .on{background:#24364a;border-color:#3d6a9a}#notifwin h3 .x{margin-left:auto}
    #notifwin .ev{display:flex;gap:9px;padding:7px 4px;border-bottom:1px solid #232830;cursor:pointer}#notifwin .ev:hover{background:#1c2128}#notifwin .ev i{flex:none;width:9px;height:9px;border-radius:50%;margin-top:5px;background:#3a414b}#notifwin .ev.unread i{background:#4f9cf0}#notifwin .ev.urgent.unread i{background:#e05555}
    #notifwin .hms{display:flex;align-items:center;gap:6px;margin-top:4px}#notifwin .hms a{color:#8fb8ff;text-decoration:none;flex:1}#notifwin .hms a:hover{text-decoration:underline}#notifwin .hms .ic{width:26px;height:24px;padding:0;display:grid;place-items:center}#notifwin .hms .ic svg{width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round}#notifwin .hms.muted a{color:#6b7480}#notifwin .ev b{display:block;color:#e6edf3;font-weight:600}#notifwin .ev span{color:#aab3bf}#notifwin .ev em{display:block;color:#6b7480;font-style:normal;font-size:11.5px;margin-top:2px}
    #notifwin .set{display:grid;grid-template-columns:1fr auto auto auto;gap:6px 8px;align-items:center}#notifwin .set select{width:130px}#notifwin .set input[type=range]{width:70px}#notifwin .h{font-size:11px;color:#6b7480;text-transform:uppercase;letter-spacing:.04em;margin:12px 0 6px}
    #notifwin .row{display:flex;gap:8px;align-items:center;margin:6px 0;flex-wrap:wrap}#notifwin .dim{color:#8f99a6}`;
  document.head.appendChild(css);
  bell.onclick = () => toggle();
  function toggle(on = !st.open) { st.open = on; win.classList.toggle('show', on); if (on) { render(); stopRepeat(); } }

  const ago = t => { const s = (Date.now() - Date.parse(t)) / 1000; return s < 60 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : new Date(t).toLocaleDateString(); };
  function render() {
    if (!st.open) return;
    const c = cfg();
    let h = `<h3>Notifications<span class="tabs"><button class="ghost ${st.tab === 'feed' ? 'on' : ''}" data-n="tab" data-v="feed">Activity</button><button class="ghost ${st.tab === 'set' ? 'on' : ''}" data-n="tab" data-v="set">Settings</button></span><button class="ghost x" data-n="close">×</button></h3>`;
    if (st.tab === 'feed') {
      h += st.events.length ? `<div class="row"><span class="dim" style="flex:1">${st.unread} unread</span>${st.unread ? '<button class="ghost" data-n="readall">Mark all read</button>' : ''}</div>` +
        st.events.map(e => `<div class="ev ${e.read ? '' : 'unread'} ${e.urgent ? 'urgent' : ''}" data-id="${esc(e.id)}"><i></i><div><b>${esc(e.title)}${e.test ? ' (test)' : ''}</b><span>${esc(e.body)}</span>${hmsHtml(e)}${e.frame ? `<img src="${esc(e.frame)}" style="display:block;width:100%;border-radius:6px;margin-top:5px">` : ''}<em>${ago(e.at)}${e.slug ? ' · ' + esc(e.slug) : ''}</em></div></div>`).join('')
        : '<p class="dim">Nothing yet. Prints starting, finishing, pausing and printer errors show up here.</p>';
    } else {
      const perm = typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
      h += `<div class="row">${perm === 'granted' ? '<span class="dim">Chrome pop-ups are on for Shapes.</span>' : perm === 'denied' ? '<span class="dim">Chrome pop-ups are blocked for this site: allow them in the address bar\'s site settings.</span>' : perm === 'unsupported' ? '<span class="dim">This browser has no pop-ups (Shapes plays the sounds anyway).</span>' : '<button data-n="perm">Turn on Chrome pop-ups</button>'}</div>
        
        <div class="h">Per event: pop-up, sound, volume</div><div class="set">` +
        Object.entries(KINDS).map(([k, name]) => `<span>${esc(name)}${URGENT.has(k) ? ' <span class="dim">· urgent</span>' : ''}</span><input type="checkbox" data-n="popup" data-k="${k}" ${c.kinds[k].popup ? 'checked' : ''} title="Pop-up"><select data-n="sound" data-k="${k}">${Object.entries(SOUNDS).map(([s, l]) => `<option value="${s}"${c.kinds[k].sound === s ? ' selected' : ''}>${l}${s === 'custom' && c.custom[k] ? ' ✓' : ''}</option>`).join('')}</select><span style="display:flex;gap:4px;align-items:center"><input type="range" min="0" max="1" step="0.05" data-n="vol" data-k="${k}" value="${c.kinds[k].volume}"><button class="ghost" data-n="test" data-k="${k}" title="Try it: a test event">▶</button></span>`).join('') +
        `</div><div class="h">Quiet hours (no sounds, pop-ups still come)</div><div class="row"><label><input type="checkbox" data-n="quiet" ${c.quiet.on ? 'checked' : ''}> from</label><input type="time" data-n="qfrom" value="${c.quiet.from}"><span>to</span><input type="time" data-n="qto" value="${c.quiet.to}"></div>
        <div class="h">Camera</div><div class="row"><span>Parts of the camera picture that are never shown or saved (a mirror, a window):</span><button class="ghost" data-n="cammask">Blocked zones…</button></div>
        <div class="h">Watching prints (Phase 4)</div>${st.mon ? `<div class="row"><label><input type="checkbox" data-n="mframes" ${st.mon.frames ? 'checked' : ''}> keep a camera frame per layer of Shapes prints (scrub through them in the print log)</label></div>
        <div class="row"><label><input type="checkbox" data-n="mai" ${st.mon.ai ? 'checked' : ''}> Claude checks a frame every</label><input type="number" min="2" max="100" style="width:54px" data-n="mevery" value="${st.mon.every}"><span>layers for spaghetti, a loose part, a layer shift (uses your Claude plan, a little each time)</span></div>
        <div class="row"><label><input type="checkbox" data-n="mpause" ${st.mon.pauseOnFailure ? 'checked' : ''} ${st.mon.ai ? '' : 'disabled'}> pause the print when Claude is very sure it is failing (it never stops a print)</label></div>` : '<p class="dim">loading…</p>'}
        <p class="dim">Sounds and repeating alerts need a Shapes tab open (it can be in the background); desktop notifications above come without one while the browser runs. For the phone, set NTFY_URL in the server's .env to an ntfy topic.</p>`;
    }
    win.innerHTML = h;
  }
  // a printer message: Bambu's article for it (by code, e.bambulab.com sends it to this printer's wiki page), snooze (a day), dismiss (until it clears)
  function hmsHtml(e) {
    return (e.hms || []).map(h => `<div class="hms ${h.muted ? 'muted' : ''}"><a href="${esc(h.url)}" target="_blank" rel="noopener" title="Bambu's article for ${esc(h.code)}">How to fix it ↗</a>${h.muted ? `<span class="dim">${h.muted === 'dismiss' ? 'dismissed' : 'snoozed for a day'}</span><button class="ghost ic" data-n="mute" data-code="${esc(h.code)}" data-v="clear" title="Alert me again">↺</button>` : `<button class="ghost ic" data-n="mute" data-code="${esc(h.code)}" data-v="snooze" title="Snooze: no alerts for this for a day"><svg viewBox="0 0 24 24"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M5 3 2 6M19 3l3 3"/></svg></button><button class="ghost ic" data-n="mute" data-code="${esc(h.code)}" data-v="dismiss" title="Dismiss: no alerts for this until the printer clears it"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button>`}</div>`).join('');
  }
  win.addEventListener('click', async e => {
    if (e.target.closest('.hms a')) { e.stopPropagation(); return; }   // the article opens in a new tab, the panel stays
    const b = e.target.closest('[data-n]'), ev = e.target.closest('.ev');
    if (b?.dataset.n === 'mute') { e.stopPropagation(); await fetch('/api/events/mute', { method: 'POST', body: JSON.stringify({ code: b.dataset.code, kind: b.dataset.v }) }); if (ev) await read([ev.dataset.id]); return poll(); }
    if (ev) { await read([ev.dataset.id]); toggle(false); openPrinter(); return; }
    if (!b) return;
    const n = b.dataset.n;
    if (n === 'close') return toggle(false);
    if (n === 'tab') { st.tab = b.dataset.v; if (st.tab === 'set') loadMon(); return render(); }
    if (n === 'readall') return read(null);
    if (n === 'perm') { await Notification.requestPermission(); await registerSw(); return render(); }
    if (n === 'test') { await fetch('/api/events/test', { method: 'POST', body: JSON.stringify({ kind: b.dataset.k }) }); poll(); }
  });
  async function loadMon() { try { st.mon = await (await fetch('/api/monitor')).json(); } catch {} render(); }
  async function saveMon(patch) { try { st.mon = await (await fetch('/api/monitor', { method: 'PUT', body: JSON.stringify(patch) })).json(); } catch {} render(); }
  win.addEventListener('change', e => {
    const t = e.target, n = t.dataset.n, k = t.dataset.k, c = cfg();
    if (n === 'mframes') return saveMon({ frames: t.checked }); if (n === 'mai') return saveMon({ ai: t.checked }); if (n === 'mevery') return saveMon({ every: +t.value }); if (n === 'mpause') return saveMon({ pauseOnFailure: t.checked });
    if (n === 'popup') c.kinds[k].popup = t.checked;
    if (n === 'vol') { c.kinds[k].volume = +t.value; }
    if (n === 'quiet') c.quiet.on = t.checked; if (n === 'qfrom') c.quiet.from = t.value; if (n === 'qto') c.quiet.to = t.value;
    if (n === 'sound') {
      if (t.value === 'custom') {
        const f = Object.assign(document.createElement('input'), { type: 'file', accept: 'audio/*' });
        f.onchange = () => { const file = f.files[0]; if (!file) return; if (file.size > 600e3) { status(' that sound is too big (600 KB at most)'); return; } const r = new FileReader(); r.onload = () => { const c2 = cfg(); c2.custom[k] = r.result; c2.kinds[k].sound = 'custom'; saveCfg(c2); render(); play(k, true); }; r.readAsDataURL(file); };
        f.click(); return;
      }
      c.kinds[k].sound = t.value;
    }
    saveCfg(c); if (n === 'sound' || n === 'vol') play(k, true);
  });
  addEventListener('keydown', e => { if (e.key === 'Escape' && st.open) toggle(false); });

  // ---- sounds: synthesised with WebAudio (no files to ship), or the user's own ----
  let ac = null;
  const quietNow = c => { if (!c.quiet.on) return false; const m = t => { const [h, mi] = t.split(':').map(Number); return h * 60 + mi; }, now = new Date(), n = now.getHours() * 60 + now.getMinutes(), a = m(c.quiet.from), b = m(c.quiet.to); return a <= b ? n >= a && n < b : n >= a || n < b; };
  function play(kind, force = false) {
    const c = cfg(), k = c.kinds[kind]; if (!k || k.sound === 'none' || (!force && quietNow(c))) return;
    if (k.sound === 'custom' && c.custom[kind]) { const a = new Audio(c.custom[kind]); a.volume = k.volume; a.play().catch(() => {}); return; }
    try { ac ||= new AudioContext(); ac.resume(); } catch { return; }
    if (k.sound === 'yay') {   // a quick bright rising "ta-da": two pickup notes, then a chord that rings out
      const t = ac.currentTime, out = ac.createGain(); out.gain.value = k.volume * .4; out.connect(ac.destination);
      for (const [f, at, d, v] of [[784, 0, .12, .7], [988, .1, .12, .7], [1175, .22, .7, .8], [1568, .22, .7, .5], [1976, .22, .55, .25]]) {
        const o = ac.createOscillator(), g = ac.createGain(); o.type = 'triangle'; o.frequency.setValueAtTime(f * .97, t + at); o.frequency.linearRampToValueAtTime(f, t + at + .04);
        g.gain.setValueAtTime(0, t + at); g.gain.linearRampToValueAtTime(v, t + at + .015); g.gain.exponentialRampToValueAtTime(.001, t + at + d);
        o.connect(g).connect(out); o.start(t + at); o.stop(t + at + d + .05);
      }
      return;
    }
    if (k.sound === 'uhoh') {   // two falling vowel-like notes: a soft "uh-oh"
      const t = ac.currentTime, out = ac.createGain(); out.gain.value = k.volume * .5; out.connect(ac.destination);
      for (const [f0, f1, at, d] of [[620, 600, 0, .2], [470, 400, .26, .42]]) {
        const o = ac.createOscillator(), o2 = ac.createOscillator(), g = ac.createGain(), lp = ac.createBiquadFilter();
        o.type = 'triangle'; o2.type = 'sine'; lp.type = 'lowpass'; lp.frequency.value = 1400;
        for (const x of [o, o2]) { x.frequency.setValueAtTime(x === o2 ? f0 * 2 : f0, t + at); x.frequency.exponentialRampToValueAtTime(x === o2 ? f1 * 2 : f1, t + at + d); }
        const g2 = ac.createGain(); g2.gain.value = .25; o2.connect(g2).connect(g);
        g.gain.setValueAtTime(0, t + at); g.gain.linearRampToValueAtTime(.9, t + at + .03); g.gain.setValueAtTime(.9, t + at + d * .6); g.gain.exponentialRampToValueAtTime(.001, t + at + d);
        o.connect(g); g.connect(lp).connect(out); o.start(t + at); o2.start(t + at); o.stop(t + at + d + .05); o2.stop(t + at + d + .05);
      }
      return;
    }
    const notes = { chime: [[784, 0, .35], [1047, .18, .5]], ding: [[1319, 0, .5]], done: [[523, 0, .18], [659, .15, .18], [784, .3, .18], [1047, .45, .5]], alert: [[880, 0, .15], [880, .25, .15], [880, .5, .15]], alarm: [[988, 0, .2], [740, .22, .2], [988, .44, .2], [740, .66, .2], [988, .88, .3]], insert: [[300, 0, .12], [300, .18, .12], [600, .5, .35]] }[k.sound] || [[880, 0, .3]];
    const t0 = ac.currentTime;
    for (const [f, at, d] of notes) {
      const o = ac.createOscillator(), g = ac.createGain(); o.type = k.sound === 'alarm' || k.sound === 'alert' ? 'square' : 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0, t0 + at); g.gain.linearRampToValueAtTime(k.volume * (o.type === 'square' ? .12 : .35), t0 + at + .01); g.gain.exponentialRampToValueAtTime(.0001, t0 + at + d);
      o.connect(g).connect(ac.destination); o.start(t0 + at); o.stop(t0 + at + d + .05);
    }
  }
  function stopRepeat() { clearInterval(st.repeat); st.repeat = null; bell.classList.remove('ring'); }
  // urgent events: the sound plays once (the user: no beep beep beep); the bell keeps ringing until they are read
  function startRepeat(kind) { stopRepeat(); bell.classList.add('ring'); st.repeat = setInterval(() => { if (!st.events.some(e => e.urgent && !e.read)) stopRepeat(); }, 5000); }

  // ---- pop-ups through the service worker ----
  let reg = null;
  async function registerSw() { try { if ('serviceWorker' in navigator) reg = await navigator.serviceWorker.register('/viewer/sw.js'); } catch (e) { console.warn('sw:', e.message); } }
  registerSw().catch(e => console.warn('push:', e.message));   // an existing subscription learns kinds added since (cooled)
  navigator.serviceWorker?.addEventListener('message', e => { const d = e.data?.shapesNotification; if (d) { read([d.id]); openPrinter(); } });
  async function popup(e) {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    const opts = { body: e.body, tag: e.id, ...(e.frame ? { image: e.frame } : {}), data: { id: e.id, slug: e.slug }, icon: '/viewer/icon-192.png', requireInteraction: !!e.urgent, renotify: false };
    try { if (reg) await reg.showNotification(`Shapes: ${e.title}`, opts); else new Notification(`Shapes: ${e.title}`, opts); } catch {}
  }

  // ---- the feed ----
  async function read(ids) { try { const r = await (await fetch('/api/events/read', { method: 'POST', body: JSON.stringify(ids ? { ids } : { all: true }) })).json(); apply(r, false); } catch {} }
  function apply(r, fresh = true) {
    const newest = r.events[0]?.id || '';
    const news = fresh && !st.first ? r.events.filter(e => e.id > st.seen && !e.read) : [];
    st.events = r.events; st.unread = r.unread; st.first = false;
    if (newest > st.seen) { st.seen = newest; localStorage.setItem('notifyLast', newest); }
    bell.classList.toggle('has', r.unread > 0); bell.querySelector('b').textContent = r.unread > 99 ? '99+' : r.unread || '';
    const c = cfg();
    for (const e of news.slice().reverse()) { if (c.kinds[e.kind]?.popup) popup(e); play(e.kind); status(` ${e.title}: ${e.body}`); }
    const urgent = news.find(e => e.urgent); if (urgent) { startRepeat(urgent.kind); if (!st.open) toggle(true); }   // errors open the window by themselves
    render();
  }
  async function poll() { try { apply(await (await fetch('/api/events')).json()); } catch {} }
  poll(); setInterval(poll, 15000);
  const q = new URLSearchParams(location.search).get('event'); if (q) { read([q]); setTimeout(openPrinter, 1500); }
  return { poll, toggle };
}
