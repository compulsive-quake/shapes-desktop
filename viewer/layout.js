// Phase 8: tool windows docked like WebStorm.
// Six zones: left top / left bottom (icons in the left strip #rail, top group and bottom group), right top / right
// bottom (the right strip #rrail) and bottom left / bottom right (along the bottom edge between the two sides; their
// icons sit at the ends of the status line). Each zone shows at most one of its windows; the others are its tabs: their
// icons sit in the strip and on the window's title bar, and opening one closes the one showing (a MutationObserver sees
// a window open, however it was opened, and closes the zone's other one). The top and bottom zones of a side share the
// height, the two bottom zones share the width (drag the line between them); the edge between a side and the 3D view
// drags to any width, the top edge of the bottom zones to any height (double-click: default).
// Moving: drag a window's icon (from a strip) or its title bar to a side's top or bottom half, to the bottom band in the
// middle, or into the middle of the view to float it there (a blue box shows where it lands); ⇆ moves it to the other
// side, ⛶ maximises it over the whole view (double-click the title bar too; Esc or ❐ restores). A floating window is a box over the view: drag its title bar to move it (to an edge to dock it again), its
// corner to resize it, ⇤ docks it back in its zone. ⧉ opens a window in a browser window of its own (`/?solo=<id>`, the
// whole page with only that window, live from the same server; it says it is alive over a BroadcastChannel and the main
// page leaves it out until it closes). Alt+1..9 opens / closes the windows in strip order. Named layouts (Print ▾ →
// Layouts) keep zones, sizes, floats and which windows are open: two built in (Design, Printing) plus your own.
// 📌 pins a docked window: opening another window of its zone leaves it there and puts the new one in the nearest zone without
// a pinned window (`spill`: for as long as it is open; its icon stays where it is). Esc does not close it, a reload opens it again.
// Project has three icons (Project, Files, Shopping: tabs of one window) that each have a place of their own: L.icons lists the
// icons per strip ('project:files', else the window's id) and L.zones, the windows per zone, follows from it (`derive`): the
// Project window stands where the icon of the tab it shows is.
// Saved in localStorage `layout` (v3; v1 / v2 read) and `layouts`. The right side's width (strip + windows) is the old
// --chatw: the 3D view gets what is left; the left side and the bottom zones lie over the view like the Details panel
// always did and set --leftw / --bottomh (+ body.leftdock / body.bottomdock) for the toolbars. Phone (body.phone) keeps
// its own fixed layout: nothing here applies there.

const TITLE_H = 24, MIN_W = 260, STRIP = 52, MIN_H = 90;
const ZONES = ['lt', 'lb', 'rt', 'rb', 'bl', 'br'];
const SIDE_ZONES = { left: ['lt', 'lb'], right: ['rt', 'rb'], bottom: ['bl', 'br'] };
const sideOfZone = z => z === 'bl' || z === 'br' ? 'bottom' : z[0] === 'l' ? 'left' : 'right';
const PIN_SVG = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 3h6l-1 7 4 4H6l4-4zM12 14v7"/></svg>';
const CHAT_SVG = '<svg viewBox="0 0 24 24"><path d="M4 5h16v11H9l-5 4z"/></svg>';
const DEFAULT = () => ({ v: 3, zones: { lt: ['project', 'printer', 'printlog', 'inventory', 'calibration', 'cricut', 'hardware', 'library'], lb: ['assembly', 'frame'], rt: ['chat'], rb: ['inspector'], bl: ['history'], br: [] },
  w: { left: 340, right: 380 }, h: 170, f: { left: 0.5, right: 0.5, bottom: 0.5 }, closed: {}, float: {}, pin: {} });
// built-in named layouts: the zones and which windows open
const BUILTIN = {
  Design: () => ({ L: DEFAULT(), open: ['project', 'chat', 'assembly'] }),
  Printing: () => {
    const L = DEFAULT();
    L.zones = { lt: ['printer', 'project', 'inventory', 'calibration', 'cricut', 'hardware', 'library'], lb: ['printlog', 'assembly', 'frame'], rt: ['chat'], rb: ['inspector'], bl: ['history'], br: [] };
    L.f.left = 0.55;
    return { L, open: ['printer', 'printlog', 'chat'] };
  },
};

export function initLayout({ setRightWidth, onSolo, open: openWin, close: closeWin, projectClick }) {
  const $ = id => document.getElementById(id);
  const inAsm = () => document.body.classList.contains('assembly');
  // kind: (none) = opened / closed through open / close below (`.show`); dialog = a former centre dialog (its .box fills
  // the window, the icon opens it, `.show` off closes it); toggle = its icon opens and closes it (`.show`); closable =
  // shown unless `.dclosed` (and only while avail()).
  const WINDOWS = {
    project: { sel: '#panel', title: 'Project', icons: () => [...document.querySelectorAll('button[data-panel]')] },
    printer: { sel: '#printpanel', title: 'Printer', icons: () => [$('railpp')] },
    chat: { sel: '#chat', title: 'Chat', icons: () => [$('railchat')], kind: 'closable' },
    printlog: { sel: '#plogwin', title: 'Print log', icons: () => [$('plogbtn')], kind: 'dialog', minW: 480 },
    inventory: { sel: '#invwin', title: 'Inventory', icons: () => [$('invbtn')], kind: 'dialog', minW: 560 },
    calibration: { sel: '#calwin', title: 'Calibration', icons: () => [$('calbtn')], kind: 'dialog', minW: 620 },
    cricut: { sel: '#cricwin', title: 'Cricut', icons: () => [$('cricbtn')], kind: 'dialog', minW: 620 },
    hardware: { sel: '#hwwin', title: 'Hardware', icons: () => [$('hwbtn')], kind: 'dialog', minW: 560 },
    library: { sel: '#library', title: 'Library', icons: () => [$('libbtn')], kind: 'toggle', minW: 640 },
    history: { sel: '#history', title: 'History', icons: () => [$('histbtn')], kind: 'toggle' },
    // the Assembly view's box: only there while the Assembly tab shows
    assembly: { sel: '#asmbox', title: 'Assembly', icons: () => [$('railasm')], kind: 'closable', avail: inAsm, nopop: true },
    // the Plates view's Print settings box (beside the Chat) and the Frame view's box
    inspector: { sel: '#printinsp', title: 'Print settings', icons: () => [$('railinsp')], kind: 'closable', avail: () => document.body.classList.contains('plates'), nopop: true },
    frame: { sel: '#framebox', title: 'Frame', icons: () => [$('railframe')], kind: 'closable', avail: () => document.body.classList.contains('frame'), nopop: true },
  };
  for (const id of Object.keys(WINDOWS)) if (!document.querySelector(WINDOWS[id].sel) || (id !== 'chat' && !WINDOWS[id].icons()[0])) { console.warn('layout: no', id); delete WINDOWS[id]; }   // not on this page
  const ids = () => Object.keys(WINDOWS);
  const el = id => document.querySelector(WINDOWS[id].sel);
  const avail = id => !WINDOWS[id].avail || WINDOWS[id].avail();
  const solo = new URLSearchParams(location.search).get('solo');
  const chan = 'BroadcastChannel' in window ? new BroadcastChannel('shapes-layout') : null;
  const css = document.createElement('style');
  css.textContent = `
    .dtitle{position:fixed;height:${TITLE_H}px;box-sizing:border-box;display:none;align-items:center;gap:2px;padding:0 4px 0 6px;background:#191d23;border-bottom:1px solid #2a2f37;font-size:10.5px;letter-spacing:.05em;text-transform:uppercase;color:#7d8794;z-index:26;cursor:grab;user-select:none;touch-action:none}
    .dtitle.fl{z-index:42;border:1px solid #3d434a;border-bottom-color:#2a2f37;border-radius:7px 7px 0 0}
    .dtitle .tabs{flex:1;display:flex;gap:2px;overflow:hidden;align-items:center}
    .dtitle .tab{background:none;border:0;color:#7d8794;font:inherit;letter-spacing:inherit;text-transform:inherit;padding:3px 7px;border-radius:4px;cursor:pointer;white-space:nowrap}
    .dtitle .tab.on{color:#dfe5ec;background:#232830;cursor:grab}
    .dtitle button.b{background:none;border:0;color:#7d8794;font-size:12px;padding:1px 5px;border-radius:4px;cursor:pointer;line-height:1}
    .dtitle button.b svg{display:block}.dtitle button.b.pin.on{color:#8fb8ff;background:#1f2a3a}
    .dtitle button.b:hover{background:#2a2f37;color:#dfe5ec}.dtitle.drag{cursor:grabbing;opacity:.6}
    .dgrip{position:fixed;width:8px;cursor:ew-resize;z-index:27;display:none;touch-action:none}
    .dsplit{position:fixed;height:8px;cursor:ns-resize;z-index:27;display:none;touch-action:none}
    .dgrip:hover,.dgrip.on{background:linear-gradient(90deg,transparent 3px,#6aa0e0 3px,#6aa0e0 5px,transparent 5px)}
    .dsplit:hover,.dsplit.on{background:linear-gradient(0deg,transparent 3px,#6aa0e0 3px,#6aa0e0 5px,transparent 5px)}
    .dfgrip{position:fixed;width:14px;height:14px;cursor:nwse-resize;z-index:43;display:none;touch-action:none;background:linear-gradient(135deg,transparent 55%,#6b7480 55%,#6b7480 62%,transparent 62%,transparent 75%,#6b7480 75%,#6b7480 82%,transparent 82%)}
    #dropzone{position:fixed;display:none;z-index:60;border:2px solid #6aa0e0;background:#6aa0e022;border-radius:6px;pointer-events:none}
    #dropzone.fl{border-style:dashed}
    .dz{display:flex;flex-direction:column;align-items:center;gap:4px;border-radius:9px;min-height:6px;width:46px}
    .dz.hot{outline:2px solid #6aa0e0;background:#6aa0e022}
    .dz.lt:not(:empty),.dz.rt:not(:empty){padding-bottom:6px;border-bottom:1px solid #262c34;border-radius:0}
    .dz button.dragging{display:none!important}
    .dzph{flex:none;box-sizing:border-box;border:2px dashed #6aa0e0;background:#6aa0e022;border-radius:8px;pointer-events:none}
    #dzghost{position:fixed;z-index:70;pointer-events:none;display:flex;flex-direction:column;gap:4px;opacity:.9;filter:drop-shadow(0 4px 10px #000a);transform:translate(-50%,-50%) scale(1.06)}
    #dzghost.hz{flex-direction:row;gap:2px}#dzghost button{background:#1f2a3a!important;color:#cfe0ff!important;border-radius:8px}
    .dz.hz{flex-direction:row;width:auto;min-width:12px;min-height:0;height:22px;gap:2px;border-radius:5px;flex:none}
    .dz.hz button{width:26px;height:22px;padding:0;display:grid;place-items:center;background:none;border:0;border-radius:5px;color:#8f99a6;position:relative}
    .dz.hz button:hover{background:#1f242b;color:#e6edf3}.dz.hz button.on{background:#1f2a3a;color:#8fb8ff}
    .dz.hz svg{width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
    #statusline .dz.bl{margin-left:-6px}#statusline .dz.br{margin-left:auto}
    body.phone #statusline .dz{display:none}
    #rrail{position:fixed;top:0;right:0;bottom:0;width:${STRIP}px;box-sizing:border-box;padding:52px 0 8px;display:flex;flex-direction:column;align-items:center;gap:4px;background:#13171c;border-left:1px solid #262c34;z-index:4}
    #rrail .grow{flex:1}
    #rrail button{width:40px;height:40px;padding:0;display:grid;place-items:center;background:none;border-radius:8px;color:#8f99a6;position:relative}
    #rrail button:hover{background:#1f242b;color:#e6edf3}#rrail button.on{background:#1f2a3a;color:#8fb8ff}
    #rrail svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
    #railchat.on,#railasm.on,#railinsp.on,#railframe.on{background:#1f2a3a;color:#8fb8ff}
    body:not(.assembly) #railasm,body:not(.plates) #railinsp,body:not(.frame) #railframe{display:none!important}
    body:not(.phone) #framebox.docked,body:not(.phone) #printinsp.docked{border-top:0;border-bottom:0;box-sizing:border-box}
    body.phone #rrail,body.solo #rrail{display:none}
    body:not(.phone) #chatgrip{display:none}
    body:not(.phone) .dpopped,body:not(.phone) .dclosed{display:none!important}
    body:not(.phone) .docked{border-radius:0!important;box-shadow:none!important}
    body:not(.phone) #asmbox.docked{border-top:0;border-bottom:0}
    body:not(.phone) #library.docked{z-index:3}
    body:not(.phone) #history.docked:not(.dbottom){flex-wrap:wrap;align-content:flex-start;overflow-x:hidden;overflow-y:auto}
    body:not(.phone) .dockable.dfloat,body:not(.phone) .dfloat{z-index:41!important;border:1px solid #3d434a!important;border-top:0!important;border-radius:0 0 7px 7px!important;box-shadow:0 12px 32px #000a!important}
    body.solo>*:not(.soloed){display:none!important}
    body.solo>.soloed{display:flex!important;flex-direction:column;position:fixed!important;inset:0!important;width:auto!important;height:auto!important;max-height:none!important;border:0!important;border-radius:0!important;overflow:auto}
    body.solo>#printpanel.soloed{display:block!important}
    body.solo>#history.soloed{flex-direction:row;flex-wrap:wrap;align-content:flex-start}
    body:not(.phone) .dockable{padding:0!important;background:#14171c!important;align-items:stretch!important;justify-content:stretch!important;z-index:3!important;box-sizing:border-box}
    body:not(.phone) .dockable>.box{max-width:none!important;width:100%!important;height:100%!important;max-height:none!important;border-radius:0!important;border:0!important;box-shadow:none!important}
    body.solo>.dockable.soloed>.box{flex:1}
    #layoutsbox{border-top:1px solid #2c323a;margin-top:4px;padding:6px 4px 2px}
    #layoutsbox .lh{font-size:11px;color:#6b7480;text-transform:uppercase;letter-spacing:.04em;padding:0 6px 4px}
    #layoutsbox .lrow{display:flex;align-items:center;gap:2px}
    #layoutsbox .lrow button.lapply{flex:1}
    #layoutsbox .lrow button.ldel{width:auto!important;padding:4px 8px!important;color:#8f99a6!important}#layoutsbox .lrow button.ldel.armed{color:#ff8080!important}
    #layoutsbox .lsave{display:flex;gap:4px;padding:4px 6px}#layoutsbox .lsave input{flex:1;min-width:0;font-size:12.5px;padding:4px 6px}`;
  document.head.appendChild(css);

  // ---- a window of its own: only that tool window, full size ----
  if (solo && WINDOWS[solo]) {
    document.body.classList.add('solo');
    el(solo).classList.add('soloed');
    const name = WINDOWS[solo].title + ' · Shapes';   // the page renames itself after the project: keep the window's own name
    const keepTitle = () => { const t = document.title.replace(/ – Shape Viewer$/, ''); const own = `${WINDOWS[solo].title} · `, want = !t || t === name ? name : t.startsWith(own) ? t : own + t; if (document.title !== want) document.title = want; };
    keepTitle(); new MutationObserver(keepTitle).observe(document.querySelector('title') || document.head, { childList: true, subtree: true, characterData: true });
    const k = WINDOWS[solo].kind;
    if (k === 'dialog') el(solo).classList.add('dockable');
    if (k === 'dialog' || k === 'toggle') setTimeout(() => WINDOWS[solo].icons()[0].click(), 0); else onSolo?.(solo);
    const alive = () => chan?.postMessage({ alive: solo });
    alive(); setInterval(alive, 2000);
    addEventListener('pagehide', () => chan?.postMessage({ gone: solo }));
    if (k !== 'closable') setTimeout(() => new MutationObserver(() => { if (!el(solo).classList.contains('show')) window.close(); }).observe(el(solo), { attributes: true, attributeFilter: ['class'] }), 1500);
    return { sameDock: () => false, solo };
  }

  // ---- state ----
  const PKEYS = ['project:overview', 'project:files', 'project:shop'];
  const winOf = key => key.split(':')[0];
  const activeKey = () => 'project:' + (document.querySelector('#ptabs button.on')?.dataset.tab || 'overview');
  const iconOf = key => winOf(key) === 'project' ? document.querySelector(`button[data-panel="${key.split(':')[1]}"]`) : WINDOWS[key].icons()[0];
  const expand = list => (list || []).flatMap(id => id === 'project' ? PKEYS : [id]);
  const zonesFrom = icons => { const a = activeKey(); return Object.fromEntries(ZONES.map(z => [z, icons[z].filter(k => winOf(k) !== 'project' || k === a).map(winOf)])); };
  function normalize(s) {
    const d = DEFAULT();
    for (const z of ZONES) d.zones[z] = d.zones[z].filter(id => WINDOWS[id]);
    if (!s || typeof s !== 'object') s = d;
    let zones = s.zones;
    if (s.v === 1) zones = { lt: s.docks?.left || [], rt: s.docks?.right || [] };   // v1: one dock a side
    else if (s.v !== 2 && s.v !== 3) { s = d; zones = d.zones; }
    const seen = new Set(), icons = Object.fromEntries(ZONES.map(z => [z, []]));
    const known = k => winOf(k) === 'project' ? PKEYS.includes(k) : !!WINDOWS[k];
    for (const z of ZONES) for (const k of Array.isArray(s.icons?.[z]) ? s.icons[z] : s.icons ? [] : expand(zones?.[z])) if (typeof k === 'string' && known(k) && !seen.has(k)) { seen.add(k); icons[z].push(k); }
    for (const z of ZONES) for (const k of expand(d.zones[z])) if (!seen.has(k)) icons[z].push(k);   // windows new since it was saved
    const float = {};
    for (const [id, r] of Object.entries(s.float || {})) if (WINDOWS[id] && !WINDOWS[id].nopop && [r?.x, r?.y, r?.w, r?.h].every(Number.isFinite)) float[id] = { x: r.x, y: r.y, w: r.w, h: r.h };
    return { v: 3, zones: zonesFrom(icons), icons, w: { left: +s.w?.left || d.w.left, right: +s.w?.right || d.w.right }, h: +s.h || d.h,
      f: { left: +s.f?.left || 0.5, right: +s.f?.right || 0.5, bottom: +s.f?.bottom || 0.5 }, closed: { ...(s.closed || {}) }, float, pin: Object.fromEntries(Object.entries(s.pin || {}).filter(([id]) => WINDOWS[id]).map(([id, v]) => [id, !!v])),
      spill: Object.fromEntries(Object.entries(s.spill || {}).filter(([id, z]) => WINDOWS[id] && ZONES.includes(z))) };
  }
  let L; try { L = normalize(JSON.parse(localStorage.getItem('layout'))); } catch { L = normalize(null); }
  const popped = {};
  const save = () => { try { localStorage.setItem('layout', JSON.stringify(L)); } catch {} };
  const phone = () => document.body.classList.contains('phone');
  const zoneOf = id => ZONES.find(z => (id.includes(':') ? L.icons : L.zones)[z].includes(id));   // a window, or one icon of Project
  const derive = () => { L.zones = zonesFrom(L.icons); };
  // the Project window showing another of its tabs goes to where that tab's icon is
  function syncTab() {
    const from = zoneOf('project'); derive(); if (zoneOf('project') === from) return;
    delete spill.project; wasShown.delete('project');   // to the tabs of that zone it just opened
  }
  const floating = id => !!L.float[id];
  const pinned = id => id in L.pin;   // L.pin[id] = it was open (so a reload opens it again)
  const spill = {};   // window → the zone it stands in while a pinned one holds its own
  const zoneNow = id => spill[id] || zoneOf(id);
  const isOpen = id => WINDOWS[id].kind === 'closable' ? avail(id) && !el(id).classList.contains('dclosed') : el(id).classList.contains('show');
  const shown = id => !popped[id] && isOpen(id);
  let maxId = null;   // the maximised window: it covers the whole view until restored (not saved)
  const maxed = id => maxId === id && shown(id);
  const docked = id => shown(id) && !floating(id) && !maxed(id);
  const px = name => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name)) || 0;
  for (const id of ids()) if (WINDOWS[id].kind === 'closable' && L.closed[id]) el(id).classList.add('dclosed');
  // dialogs dock like the panels: the window fills its zone, and its icon closes it again when it is showing
  for (const id of ids()) if (WINDOWS[id].kind === 'dialog') {
    el(id).classList.add('dockable');
    WINDOWS[id].icons()[0].addEventListener('click', e => { if (!phone() && shown(id)) { e.stopImmediatePropagation(); e.preventDefault(); close(id); } }, true);
  }
  function open(id) {
    const k = WINDOWS[id].kind;
    if (k === 'dialog' || k === 'toggle') { if (!isOpen(id)) WINDOWS[id].icons()[0].click(); return; }
    if (k === 'closable') { el(id).classList.remove('dclosed'); L.closed[id] = false; save(); layout(); return; }
    if (!isOpen(id)) openWin(id);
  }
  function close(id) {
    const k = WINDOWS[id].kind;
    if (k === 'dialog') { el(id).classList.remove('show'); return; }
    if (k === 'toggle') { if (isOpen(id)) WINDOWS[id].icons()[0].click(); return; }
    if (k === 'closable') { el(id).classList.add('dclosed'); L.closed[id] = true; save(); layout(); return; }
    if (isOpen(id)) closeWin(id);
  }
  const toggle = id => shown(id) ? close(id) : open(id);

  // ---- the strips: zone groups in #rail (left), a new #rrail (right) and the status line (bottom) ----
  const rail = $('rail');
  const rrail = document.createElement('div'); rrail.id = 'rrail'; rrail.setAttribute('aria-label', 'Right side windows');
  rrail.innerHTML = '<div class="dz rt" data-zone="rt"></div><span class="grow"></span><div class="dz rb" data-zone="rb"></div>';
  document.body.appendChild(rrail);
  const chatBtn = document.createElement('button'); chatBtn.id = 'railchat'; chatBtn.title = 'Chat with Claude'; chatBtn.innerHTML = CHAT_SVG;
  const mk = (z, cls) => Object.assign(document.createElement('div'), { className: `dz ${z}${cls ? ' ' + cls : ''}` });
  const groups = { lt: mk('lt'), lb: mk('lb'), rt: rrail.querySelector('.rt'), rb: rrail.querySelector('.rb'), bl: mk('bl', 'hz'), br: mk('br', 'hz') };
  for (const z of ZONES) groups[z].dataset.zone = z;
  rail.prepend(groups.lt);
  rail.querySelector('.grow').after(groups.lb);
  const statusline = $('statusline');
  statusline.prepend(groups.bl); statusline.appendChild(groups.br);
  document.body.appendChild(chatBtn);
  // icons of closable windows (Chat, Assembly) open and close them
  for (const id of ids()) if (WINDOWS[id].kind === 'closable') WINDOWS[id].icons()[0].onclick = () => isOpen(id) && !popped[id] ? close(id) : open(id);
  // a project tab icon outside the left strip still works (the left strip's own click handler only covers #rail)
  const outsideRail = e => { const b = e.target.closest('[data-panel]'); if (b) projectClick(b.dataset.panel); };
  rrail.addEventListener('click', outsideRail); groups.bl.addEventListener('click', outsideRail); groups.br.addEventListener('click', outsideRail);
  // Alt+1..9: the windows in strip order (Project counts once)
  const order = () => ZONES.flatMap(z => L.zones[z]).filter(avail);
  function placeIcons() {
    if (icDrag?.on) return;   // a drag is rearranging the strips: leave them to it
    for (const z of ZONES) for (const k of L.icons[z]) { const b = iconOf(k); if (b) groups[z].appendChild(b); }   // keep the zone's order
    const o = order();
    for (const id of ids()) for (const b of WINDOWS[id].icons()) {
      if (!b) continue;
      if (b.dataset.t0 === undefined) b.dataset.t0 = b.title;
      const n = o.indexOf(id), want = n >= 0 && n < 9 ? `${b.dataset.t0} (Alt+${n + 1})` : b.dataset.t0;
      if (b.title !== want) b.title = want;
    }
    for (const id of ids()) if (WINDOWS[id].kind === 'closable') WINDOWS[id].icons()[0]?.classList.toggle('on', shown(id));
  }
  addEventListener('keydown', e => {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || phone() || !/^Digit[1-9]$/.test(e.code)) return;
    const id = order()[+e.code.slice(5) - 1]; if (!id) return;
    e.preventDefault(); e.stopPropagation();
    if (id === 'project') { shown(id) ? close(id) : projectClick(activeKey().split(':')[1]); }
    else toggle(id);
  }, true);

  // ---- title bars, grips, splitters ----
  const titles = {}, fgrips = {};
  for (const id of ids()) {
    const t = document.createElement('div'); t.className = 'dtitle'; t.dataset.win = id;
    document.body.appendChild(t); titles[id] = t;
    const g = document.createElement('div'); g.className = 'dfgrip'; g.title = 'Drag to resize'; document.body.appendChild(g); fgrips[id] = g;
  }
  // a title bar names its own window only: the icon strips are the one place to switch to another
  const titleOf = id => id === 'project' ? { files: 'Files', shop: 'Shopping' }[activeKey().split(':')[1]] || 'Project' : WINDOWS[id].title;
  function titleKey(id) { return JSON.stringify([pinned(id), spill[id], floating(id), maxId === id, zoneNow(id), titleOf(id)]); }
  function titleHtml(id) {
    const fl = floating(id) || maxId === id, mx = maxId === id, z = zoneNow(id), side = sideOfZone(z);
    const tabs = `<button class="tab on" data-tab="${id}" title="${fl ? 'Drag to move this window; drop it on an edge to dock it' : 'Drag to move this window (into the middle of the view to float it)'}">${titleOf(id)}</button>`;
    const swap = fl ? '' : side === 'bottom' ? `<button class="b" data-d="swap" title="Move to the other half of the bottom">⇆</button>` : `<button class="b" data-d="swap" title="Move to the other side">⇆</button>`;
    const max = `<button class="b" data-d="max" title="${mx ? 'Restore (double-click the title bar)' : 'Maximise over the whole view (double-click the title bar)'}">${mx ? '❐' : '⛶'}</button>`;
    if (mx) return `<span class="tabs"><button class="tab on" data-tab="${id}">${titleOf(id)}</button></span>${max}<button class="b" data-d="hide" title="Hide (its icon in the strip brings it back)">–</button>`;
    const flb = WINDOWS[id].nopop ? '' : fl ? `<button class="b" data-d="dock" title="Dock it again (${{ left: 'left side', right: 'right side', bottom: 'along the bottom' }[side]})">⇤</button>` : `<button class="b" data-d="float" title="Float it over the view as a box you can move and resize">▭</button>`;
    const pop = WINDOWS[id].nopop ? '' : `<button class="b" data-d="pop" title="Open in a window of its own (move it to another screen; closing it puts it back here)">⧉</button>`;
    const pin = fl ? '' : `<button class="b pin${pinned(id) ? ' on' : ''}" data-d="pin" title="${pinned(id) ? 'Pinned: other windows open beside it. Click to unpin' : 'Pin: it stays when another window of this side opens'}">${PIN_SVG}</button>`;
    return `<span class="tabs">${tabs}</span>${pin}${swap}${flb}${max}${pop}<button class="b" data-d="hide" title="Hide (its icon in the strip brings it back)">–</button>`;
  }
  const grips = {}, splits = {};
  for (const side of ['left', 'right', 'bottom']) {
    const g = document.createElement('div'); g.className = 'dgrip'; g.title = side === 'bottom' ? 'Drag to share the width' : 'Drag to resize; double-click for the default width'; document.body.appendChild(g); grips[side] = g;
    const s = document.createElement('div'); s.className = 'dsplit'; s.title = side === 'bottom' ? 'Drag to resize; double-click for the default height' : 'Drag to share the height'; document.body.appendChild(s); splits[side] = s;
  }
  const zone = document.createElement('div'); zone.id = 'dropzone'; document.body.appendChild(zone);

  // one window per zone: the one that just opened wins (floating windows are on their own)
  let wasShown = new Set(ids().filter(shown)), ready = false;
  function enforceTabs() {
    const now = new Set(ids().filter(shown));
    for (const id of Object.keys(spill)) if (!now.has(id) || floating(id)) delete spill[id];
    const inZone = (z, not) => [...now].filter(o => o !== not && !floating(o) && zoneNow(o) === z);
    // the nearest zone without a pinned window: the other half of that side first
    const freeZone = (z, id) => {
      const flip = { lt: ['lb', 'rt', 'rb', 'bl', 'br'], lb: ['lt', 'rb', 'rt', 'bl', 'br'], rt: ['rb', 'lt', 'lb', 'br', 'bl'], rb: ['rt', 'lb', 'lt', 'br', 'bl'], bl: ['br', 'lb', 'rb', 'lt', 'rt'], br: ['bl', 'rb', 'lb', 'rt', 'lt'] }[z];
      return flip.find(k => !inZone(k, id).some(pinned)) || z;
    };
    for (const id of now) if (!wasShown.has(id) && !floating(id)) {
      if (inZone(zoneNow(id), id).some(pinned)) spill[id] = freeZone(zoneNow(id), id);
      for (const other of inZone(zoneNow(id), id)) if (!pinned(other)) { close(other); now.delete(other); }
    }
    // windows that came together without opening (a move, a saved layout): the one not pinned gives way
    for (const id of [...now].sort((a, b) => pinned(b) - pinned(a))) if (!floating(id) && inZone(zoneNow(id), id).some(o => pinned(o) && !(pinned(id) && o > id))) {
      spill[id] = freeZone(zoneNow(id), id);
      for (const other of inZone(zoneNow(id), id)) if (!pinned(other)) { close(other); now.delete(other); }
    }
    // two left in one zone without either opening (Reset window layout, a saved layout): the first in strip order stays
    for (const z of ZONES) { const two = inZone(z).sort((a, b) => order().indexOf(a) - order().indexOf(b)); if (!two.some(pinned)) for (const o of two.slice(1)) { close(o); now.delete(o); } }
    if (ready) { let ch = false; for (const id of Object.keys(L.pin)) if (L.pin[id] !== now.has(id)) { L.pin[id] = now.has(id); ch = true; }
      const sp = Object.fromEntries(Object.entries(spill).filter(([id]) => pinned(id))); if (JSON.stringify(sp) !== JSON.stringify(L.spill || {})) { L.spill = sp; ch = true; }   // where a pinned one stands, for the next reload
      if (ch) save(); }
    wasShown = now;
  }

  // the geometry of the docked sides as they are now (layout() and the drop targets share it)
  let geo = null;
  const clampFloat = r => {
    const w = Math.max(MIN_W, Math.min(innerWidth - 20, r.w)), h = Math.max(140, Math.min(innerHeight - 40, r.h));
    return { x: Math.round(Math.max(0, Math.min(innerWidth - 80, r.x))), y: Math.round(Math.max(0, Math.min(innerHeight - TITLE_H - 10, r.y))), w: Math.round(w), h: Math.round(h) };
  };
  let lastRight = -1, laying = false;
  const reset = id => { for (const k of ['left', 'top', 'width', 'height', 'right', 'bottom', 'borderLeft', 'borderRight', 'maxHeight']) el(id).style[k] = ''; };
  function layout() {
    if (laying) return; laying = true;
    try {
      syncTab(); enforceTabs();
      const ph = phone();
      for (const id of ids()) el(id).classList.toggle('dpopped', !!popped[id]);
      if (ph) {
        for (const id of ids()) { titles[id].style.display = fgrips[id].style.display = 'none'; reset(id); for (const c of ['docked', 'dfloat', 'dbottom', 'dnarrow']) el(id).classList.toggle(c, false); }
        for (const side of ['left', 'right', 'bottom']) grips[side].style.display = splits[side].style.display = 'none';
        document.body.classList.remove('leftdock', 'bottomdock'); document.body.style.removeProperty('--leftw'); document.body.style.removeProperty('--bottomh'); lastRight = -1;
        return;
      }
      placeIcons();
      const railW = px('--railw'), foot = px('--footh'), H = innerHeight;
      const maxW = Math.max(MIN_W, innerWidth - 420);
      for (const side of ['left', 'right']) L.w[side] = Math.round(Math.max(MIN_W, Math.min(maxW, L.w[side])));
      const vis = Object.fromEntries(Object.entries(SIDE_ZONES).map(([side, zs]) => [side, zs.map(z => [...L.zones[z], ...ids()].find(id => docked(id) && zoneNow(id) === z)).filter(Boolean)]));
      // a dialog that needs room (calibration, cricut, library...) widens its side while it shows, up to what the screen allows
      const need = list => Math.min(maxW, Math.max(0, ...list.map(id => WINDOWS[id].minW || 0)));
      const rw = vis.right.length ? Math.max(L.w.right, need(vis.right)) : 0;
      const room = Math.max(MIN_W, innerWidth - railW - STRIP - rw - 160);   // the left side never covers the right one
      const lw = vis.left.length ? Math.min(room, Math.max(L.w.left, need(vis.left))) : 0;
      // the bottom zones: between the two sides, above the status line
      const bx0 = railW + lw, bx1 = innerWidth - STRIP - rw, bw = Math.max(0, bx1 - bx0);
      L.h = Math.round(Math.max(MIN_H, Math.min(H * 0.6, L.h)));
      const bh = vis.bottom.length ? L.h : 0;
      geo = { railW, foot, lw, rw, bx0, bx1, bh };
      document.body.classList.toggle('leftdock', lw > 0);
      document.body.classList.toggle('bottomdock', bh > 0);
      document.body.style.setProperty('--leftw', `${railW + lw}px`);
      document.body.style.setProperty('--bottomh', `${bh}px`);
      if (STRIP + rw !== lastRight) { lastRight = STRIP + rw; setRightWidth(STRIP + rw); }
      const place = (id, x, y, w, h, side) => {
        const e = el(id), t = titles[id], key = titleKey(id);
        if (t.dataset.html !== key) { t.innerHTML = titleHtml(id); t.dataset.html = key; }
        t.classList.toggle('fl', side === 'float');
        Object.assign(t.style, { display: 'flex', left: x + 'px', top: y + 'px', width: w + 'px', zIndex: '' });
        e.classList.toggle('docked', true); e.classList.toggle('dnarrow', w < 560); e.classList.toggle('dfloat', side === 'float'); e.classList.toggle('dbottom', side === 'bottom');
        Object.assign(e.style, { left: x + 'px', top: (y + TITLE_H) + 'px', width: w + 'px', height: (h - TITLE_H) + 'px', right: 'auto', bottom: 'auto', maxHeight: 'none',
          borderLeft: side === 'right' || side === 'bottom' ? '1px solid var(--t-2a2f37, #2a2f37)' : side === 'left' ? '0' : '', borderRight: side === 'left' ? '1px solid var(--t-2a2f37, #2a2f37)' : side === 'right' || side === 'bottom' ? '0' : '' });
      };
      const placed = new Set();
      for (const side of ['left', 'right']) {
        const list = vis[side], x = side === 'left' ? railW : innerWidth - STRIP - rw, w = side === 'left' ? lw : rw;
        const top = side === 'left' ? px('--viewtop') : 0, bottom = side === 'left' ? H - foot : H, avl = bottom - top;
        const hs = list.length === 2 ? [avl * L.f[side], avl * (1 - L.f[side])] : list.map(() => avl);
        let y = top;
        list.forEach((id, i) => { const h = Math.round(hs[i]); place(id, x, y, w, h, side); placed.add(id); y += h; });
        const g = grips[side];
        if (w) Object.assign(g.style, { display: 'block', left: (side === 'left' ? x + w - 4 : x - 4) + 'px', top: top + 'px', height: avl + 'px' }); else g.style.display = 'none';
        const s = splits[side];
        if (list.length === 2) Object.assign(s.style, { display: 'block', left: x + 'px', width: w + 'px', top: (top + Math.round(hs[0]) - 4) + 'px' }); else s.style.display = 'none';
      }
      {
        const list = vis.bottom, y = H - foot - bh;
        const ws = list.length === 2 ? [bw * L.f.bottom, bw * (1 - L.f.bottom)] : list.map(() => bw);
        let x = bx0;
        list.forEach((id, i) => { const w = Math.round(ws[i]); place(id, x, y, w, bh, 'bottom'); placed.add(id); x += w; });
        if (bh) Object.assign(splits.bottom.style, { display: 'block', left: bx0 + 'px', width: bw + 'px', top: (y - 4) + 'px' }); else splits.bottom.style.display = 'none';
        if (list.length === 2) Object.assign(grips.bottom.style, { display: 'block', left: (bx0 + Math.round(ws[0]) - 4) + 'px', top: y + 'px', height: bh + 'px' }); else grips.bottom.style.display = 'none';
      }
      // floating windows: boxes over the view, the last one moved on top
      let zi = 0;
      for (const id of Object.keys(L.float).sort((a, b) => (L.float[a].z || 0) - (L.float[b].z || 0))) {
        if (!shown(id) || maxId === id) continue;
        const r = clampFloat(L.float[id]);
        place(id, r.x, r.y, r.w, r.h, 'float'); placed.add(id);
        titles[id].style.zIndex = 42 + zi * 2; el(id).style.setProperty('z-index', 41 + zi * 2, 'important'); zi++;
        Object.assign(fgrips[id].style, { display: 'block', left: (r.x + r.w - 14) + 'px', top: (r.y + r.h - 14) + 'px', zIndex: 42 + zi * 2 });
      }
      if (maxId && !shown(maxId)) maxId = null;
      if (maxId) {
        const top = 46;
        place(maxId, railW, top, innerWidth - railW - STRIP, H - foot - top, 'float'); placed.add(maxId);
        titles[maxId].style.zIndex = 61; el(maxId).style.setProperty('z-index', 59, 'important');
      }
      for (const id of ids()) {
        if (!placed.has(id)) { titles[id].style.display = 'none'; if (el(id).classList.contains('docked') && !shown(id)) el(id).classList.toggle('dfloat', false); }
        if (!placed.has(id) || !floating(id) || maxId === id) { fgrips[id].style.display = 'none'; if (!floating(id) && maxId !== id) el(id).style.removeProperty('z-index'); }
      }
    } finally { laying = false; }
  }

  // ---- resizing ----
  function dragger(node, move) {
    node.addEventListener('pointerdown', e => { if (e.button) return; e.preventDefault(); node.setPointerCapture(e.pointerId); node.classList.add('on'); });
    node.addEventListener('pointermove', e => { if (node.hasPointerCapture(e.pointerId)) { move(e); layout(); } });
    const end = () => { if (!node.classList.contains('on')) return; node.classList.remove('on'); save(); };
    node.addEventListener('pointerup', end); node.addEventListener('pointercancel', end);
  }
  for (const side of ['left', 'right']) {
    dragger(grips[side], e => { L.w[side] = side === 'left' ? e.clientX - px('--railw') : innerWidth - STRIP - e.clientX; });
    grips[side].addEventListener('dblclick', () => { L.w[side] = DEFAULT().w[side]; save(); layout(); });
    dragger(splits[side], e => {
      const top = side === 'left' ? px('--viewtop') : 0, bottom = side === 'left' ? innerHeight - px('--footh') : innerHeight;
      L.f[side] = Math.max(0.15, Math.min(0.85, (e.clientY - top) / (bottom - top)));
    });
    splits[side].addEventListener('dblclick', () => { L.f[side] = 0.5; save(); layout(); });
  }
  dragger(splits.bottom, e => { L.h = innerHeight - px('--footh') - e.clientY; });
  splits.bottom.addEventListener('dblclick', () => { L.h = DEFAULT().h; save(); layout(); });
  dragger(grips.bottom, e => { if (geo && geo.bx1 > geo.bx0) L.f.bottom = Math.max(0.15, Math.min(0.85, (e.clientX - geo.bx0) / (geo.bx1 - geo.bx0))); });
  grips.bottom.addEventListener('dblclick', () => { L.f.bottom = 0.5; save(); layout(); });
  let zTop = Math.max(0, ...Object.values(L.float).map(r => r.z || 0));
  for (const id of ids()) {
    let start = null;
    const g = fgrips[id];
    g.addEventListener('pointerdown', e => { if (e.button || !floating(id)) return; e.preventDefault(); g.setPointerCapture(e.pointerId); start = { x: e.clientX, y: e.clientY, ...L.float[id] }; L.float[id].z = ++zTop; });
    g.addEventListener('pointermove', e => { if (!start || !g.hasPointerCapture(e.pointerId)) return; L.float[id].w = start.w + e.clientX - start.x; L.float[id].h = start.h + e.clientY - start.y; Object.assign(L.float[id], clampFloat(L.float[id])); layout(); });
    const end = () => { if (start) { start = null; save(); } };
    g.addEventListener('pointerup', end); g.addEventListener('pointercancel', end);
    // a click in a floating window brings it to the front
    el(id).addEventListener('pointerdown', () => { if (floating(id) && (L.float[id].z || 0) < zTop) { L.float[id].z = ++zTop; save(); layout(); } }, true);
  }

  // ---- moving: a window's icon or title bar dragged to a zone, or into the middle to float ----
  const floatSize = id => { const r = el(id).getBoundingClientRect(); return { w: Math.max(320, Math.min(520, r.width || 420)), h: Math.max(300, Math.min(innerHeight * 0.7, (r.height || 420) + TITLE_H)) }; };
  // key: the one icon that was dragged; without it (a title bar) the Project window takes its icons of that strip along
  function moveTo(id, z, at, key) {
    const tab = key && winOf(key) === 'project' && !(shown(id) && key === activeKey()) ? key.split(':')[1] : null;
    if (tab) projectClick(tab);   // shows that tab
    const wasOpen = shown(id); delete spill[id];
    if (z === 'float') {
      const s = L.float[id] || floatSize(id);
      L.float[id] = { ...clampFloat({ x: at.x - Math.min(s.w / 2, 120), y: at.y - TITLE_H / 2, w: s.w, h: s.h }), z: ++zTop };
    } else {
      delete L.float[id];
      if (maxId === id) maxId = null;
      const home = zoneOf(id), move = key ? [key] : id === 'project' ? L.icons[home].filter(k => winOf(k) === id) : [id];
      if (home !== z || key) { for (const k of ZONES) L.icons[k] = L.icons[k].filter(x => !move.includes(x)); L.icons[z].push(...move); }
      derive();
    }
    save();
    if (wasOpen) { if (z !== 'float') for (const o of ids()) if (o !== id && docked(o) && zoneNow(o) === z && !pinned(o)) close(o); }
    else open(id);
    wasShown = new Set(ids().filter(shown));
    for (const t of Object.values(titles)) t.dataset.html = '';
    layout();
  }
  function target(e, id) {
    const W = innerWidth, H = innerHeight, foot = px('--footh'), x = e.clientX, y = e.clientY;
    const edge = floating(id) ? 40 : W * 0.3;   // a floating window docks only when dropped close to an edge
    const band = floating(id) ? 40 : Math.max(110, H * 0.22);
    if (y > H - foot - band && x > W * 0.25 && x < W * 0.75) return { z: x < W / 2 ? 'bl' : 'br', side: 'bottom' };
    if (x < edge || x > W - edge) {
      const side = x < W / 2 ? 'left' : 'right';
      const top = side === 'left' ? px('--viewtop') : 0, bottom = side === 'left' ? H - foot : H;
      const upper = y < (top + bottom) / 2;
      return { z: (side === 'left' ? 'l' : 'r') + (upper ? 't' : 'b'), side, upper, top, bottom };
    }
    return WINDOWS[id].nopop ? null : { z: 'float', side: 'float' };
  }
  function showTarget(e, id) {
    const g = target(e, id);
    zone.classList.toggle('fl', g?.side === 'float');
    if (!g) { endTarget(); return null; }
    let x, y0, w, h;
    if (g.side === 'float') { const s = L.float[id] || floatSize(id); w = s.w; h = s.h; x = e.clientX - Math.min(w / 2, 120); y0 = e.clientY - TITLE_H / 2; }
    else if (g.side === 'bottom') {
      const gx = geo || { bx0: px('--railw'), bx1: innerWidth - STRIP, bh: 0 };
      const other = L.zones[g.z === 'bl' ? 'br' : 'bl'].some(o => o !== id && docked(o)), mid = Math.round((gx.bx0 + gx.bx1) / 2);
      x = !other ? gx.bx0 : g.z === 'bl' ? gx.bx0 : mid; w = (!other ? gx.bx1 : g.z === 'bl' ? mid : gx.bx1) - x;
      h = gx.bh || L.h; y0 = innerHeight - px('--footh') - h;
    } else {
      const other = L.zones[g.z.replace(/[tb]$/, g.upper ? 'b' : 't')].some(o => o !== id && docked(o));
      w = Math.min(g.side === 'left' ? L.w.left : L.w.right, innerWidth / 2); x = g.side === 'left' ? px('--railw') : innerWidth - STRIP - w;
      const mid = Math.round((g.top + g.bottom) / 2); y0 = !other ? g.top : g.upper ? g.top : mid; h = (!other ? g.bottom : g.upper ? mid : g.bottom) - y0;
    }
    Object.assign(zone.style, { display: 'block', left: x + 'px', width: w + 'px', top: y0 + 'px', height: h + 'px' });
    for (const [k, gr] of Object.entries(groups)) gr.classList.toggle('hot', k === g.z);
    return g;
  }
  const endTarget = () => { zone.style.display = 'none'; for (const gr of Object.values(groups)) gr.classList.remove('hot'); };

  // dragging an icon (a click stays a click: only a move past 6 px is a drag). Over a strip it shows a dashed slot where
  // the icon will go and the other icons slide out of the way; dropped there it takes that place (in another strip it moves
  // the window there too). Anywhere else it shows where the window would dock, or float.
  const iconOwner = b => b.dataset.panel ? 'project:' + b.dataset.panel : ids().find(id => WINDOWS[id].icons().includes(b));
  let icDrag = null;
  const vis = b => b && b.offsetParent !== null && !b.classList.contains('dragging');
  // FLIP: icons that moved because the slot moved glide from where they were
  function flip(change) {
    const all = Object.values(groups).flatMap(g => [...g.querySelectorAll(':scope > button')]).filter(vis), before = new Map(all.map(b => [b, b.getBoundingClientRect()]));
    change();
    for (const b of all) {
      const a = before.get(b), n = b.getBoundingClientRect(); if (!a || !vis(b)) continue;
      const dx = a.left - n.left, dy = a.top - n.top; if (!dx && !dy) continue;
      b.style.transition = 'none'; b.style.transform = `translate(${dx}px,${dy}px)`;
      requestAnimationFrame(() => { b.style.transition = 'transform .16s ease'; b.style.transform = ''; });
    }
  }
  // which strip and where in it: the nearest strip within reach of the pointer, and the icon the slot goes in front of
  function slotAt(e) {
    let best = null;
    for (const [z, g] of Object.entries(groups)) {
      if (!g || g.offsetParent === null) continue;
      const r = g.getBoundingClientRect(), hz = g.classList.contains('hz'), x = e.clientX, y = e.clientY;
      const inX = hz ? x >= r.left - 24 && x <= r.right + 24 : x >= r.left - 6 && x <= r.right + 6, inY = hz ? y >= r.top - 10 && y <= r.bottom + 10 : y >= r.top - 22 && y <= r.bottom + 22;
      if (!inX || !inY) continue;
      const d = hz ? Math.abs(y - (r.top + r.bottom) / 2) : Math.abs(x - (r.left + r.right) / 2) + Math.max(0, r.top - y, y - r.bottom);
      if (!best || d < best.d) best = { z, g, hz, d };
    }
    if (!best) return null;
    // the icons in this strip, in order; the slot goes before the first whose middle is past the pointer
    const owners = L.icons[best.z].filter(o => o !== icDrag.key).map(o => ({ o, b: iconOf(o) })).filter(w => vis(w.b));
    let before = null;
    for (const w of owners) { const r = w.b.getBoundingClientRect(), mid = best.hz ? (r.left + r.right) / 2 : (r.top + r.bottom) / 2;
      if ((best.hz ? e.clientX : e.clientY) < mid) { before = w; break; } }
    return { z: best.z, g: best.g, hz: best.hz, beforeId: before?.o || null, beforeEl: before?.b || null };
  }
  function placeSlot(sl) {
    const d = icDrag, key = sl ? sl.z + ':' + (sl.beforeId || '') : '';
    if (d.slotKey === key) return; d.slotKey = key;
    flip(() => {
      if (!sl) { d.ph.remove(); return; }
      Object.assign(d.ph.style, sl.hz ? { width: '26px', height: '22px' } : { width: '40px', height: '40px' });
      if (sl.beforeEl) sl.g.insertBefore(d.ph, sl.beforeEl); else sl.g.appendChild(d.ph);
    });
  }
  function endIconDrag() {
    const d = icDrag; icDrag = null; if (!d) return;
    d.ghost?.remove(); d.ph?.remove(); d.b.classList.remove('dragging');
    document.body.style.cursor = ''; endTarget(); for (const gr of Object.values(groups)) gr.classList.remove('hot');
  }
  // put an icon at a place in a strip; a move to another strip takes its window along under moveTo's rules (one docked per
  // zone), except an icon of Project whose tab is not the one showing: only the icon moves then
  function reorder(key, z, beforeKey) {
    const id = winOf(key), from = zoneOf(id);
    for (const k of ZONES) L.icons[k] = L.icons[k].filter(x => x !== key);
    const list = L.icons[z], i = beforeKey ? list.indexOf(beforeKey) : -1;
    if (i >= 0) list.splice(i, 0, key); else list.push(key);
    derive();
    if (zoneOf(id) !== from) {
      delete L.float[id]; delete spill[id]; if (maxId === id) maxId = null;
      if (shown(id)) for (const o of ids()) if (o !== id && docked(o) && zoneNow(o) === z && !pinned(o)) close(o);
      wasShown = new Set(ids().filter(shown));
    }
    save();
    for (const t of Object.values(titles)) t.dataset.html = '';
    placeIcons(); layout();
  }
  document.addEventListener('pointerdown', e => {
    if (e.button || phone()) return;
    const b = e.target.closest('.dz button'); if (!b) return;
    const key = iconOwner(b); if (!key) return;
    icDrag = { key, id: winOf(key), b, x: e.clientX, y: e.clientY, on: false };
  }, true);
  document.addEventListener('pointermove', e => {
    const d = icDrag; if (!d) return;
    if (!d.on) {
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) return;
      d.on = true; document.body.style.cursor = 'grabbing';
      const hz = !!d.b.closest('.dz.hz');
      d.ghost = document.createElement('div'); d.ghost.id = 'dzghost'; d.ghost.classList.toggle('hz', hz);
      { const c = d.b.cloneNode(true); c.removeAttribute('id'); c.querySelectorAll('[id]').forEach(x => x.removeAttribute('id')); d.ghost.appendChild(c); }
      document.body.appendChild(d.ghost);
      d.ph = document.createElement('div'); d.ph.className = 'dzph';
      // the icon leaves its place and a slot opens there at once, so nothing jumps
      flip(() => d.b.classList.add('dragging'));
      d.slotKey = null;
    }
    Object.assign(d.ghost.style, { left: e.clientX + 'px', top: e.clientY + 'px' });
    const sl = slotAt(e);
    placeSlot(sl);
    if (sl) { endTarget(); for (const [k, gr] of Object.entries(groups)) gr.classList.toggle('hot', false); }
    else showTarget(e, d.id);
  }, true);
  document.addEventListener('pointerup', e => {
    const d = icDrag; if (!d) return;
    if (!d.on) { icDrag = null; return; }
    // swallow the click that follows this drag (not the clicks moveTo makes itself to open the window)
    const stop = ev => { if (!ev.isTrusted) return; ev.stopPropagation(); ev.preventDefault(); }; addEventListener('click', stop, true); setTimeout(() => removeEventListener('click', stop, true), 50);
    const sl = slotAt(e), g = sl ? null : target(e, d.id);
    // the icons appear where the slot was, then everything settles in place
    flip(() => { endIconDrag(); if (sl) reorder(d.key, sl.z, sl.beforeId); });
    if (!sl && g) moveTo(d.id, g.z, { x: e.clientX, y: e.clientY }, d.key);
  }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && icDrag?.on) { e.stopPropagation(); flip(endIconDrag); } }, true);
  addEventListener('blur', () => { if (icDrag?.on) flip(endIconDrag); });

  for (const [id, t] of Object.entries(titles)) {
    let start = null;
    t.addEventListener('pointerdown', e => {
      if (e.button || maxId === id || e.target.closest('button.b')) return;
      start = { x: e.clientX, y: e.clientY, r: floating(id) ? { ...L.float[id] } : null }; t.setPointerCapture(e.pointerId);
      if (floating(id)) { L.float[id].z = ++zTop; layout(); }
    });
    t.addEventListener('pointermove', e => {
      if (!start || !t.hasPointerCapture(e.pointerId)) return;
      if (!t.classList.contains('drag') && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 6) return;
      t.classList.add('drag');
      if (start.r) {   // a floating window moves with the pointer; near an edge it shows where it would dock
        const g = target(e, id);
        L.float[id].x = start.r.x + e.clientX - start.x; L.float[id].y = start.r.y + e.clientY - start.y; layout();
        if (g && g.z !== 'float') showTarget(e, id); else endTarget();
      } else showTarget(e, id);
    });
    const end = e => {
      const dragged = t.classList.contains('drag'); t.classList.remove('drag'); endTarget();
      if (dragged && start) {
        const g = target(e, id);
        if (start.r && (!g || g.z === 'float')) { Object.assign(L.float[id], clampFloat(L.float[id])); save(); layout(); }
        else if (g) moveTo(id, g.z, { x: e.clientX, y: e.clientY });
      }
      start = null;
    };
    t.addEventListener('pointerup', end); t.addEventListener('pointercancel', () => { start = null; t.classList.remove('drag'); endTarget(); });
    t.addEventListener('click', e => {
      const b = e.target.closest('[data-d]'); if (!b) return;
      const z = zoneNow(id), d = b.dataset.d;
      if (d === 'pin') { if (pinned(id)) delete L.pin[id]; else L.pin[id] = true; save(); layout(); }
      if (d === 'swap') moveTo(id, z === 'bl' ? 'br' : z === 'br' ? 'bl' : (z[0] === 'l' ? 'r' : 'l') + z[1]);
      if (d === 'float') { const r = el(id).getBoundingClientRect(); moveTo(id, 'float', { x: Math.min(r.left + 60, innerWidth / 2) + 120, y: r.top + 40 }); }
      if (d === 'dock') moveTo(id, z);
      if (d === 'pop') popOut(id);
      if (d === 'max') toggleMax(id);
      if (d === 'hide') close(id);
    });
  }

  function toggleMax(id) { maxId = maxId === id ? null : id; for (const t of Object.values(titles)) t.dataset.html = ''; layout(); }
  for (const [id, t] of Object.entries(titles)) t.addEventListener('dblclick', e => { if (!e.target.closest('button.b')) toggleMax(id); });
  addEventListener('keydown', e => { if (e.key === 'Escape' && maxId && !e.defaultPrevented && !e.target.closest?.('input, textarea, select')) { maxId = null; for (const t of Object.values(titles)) t.dataset.html = ''; layout(); } });

  // ---- popping out ----
  function popOut(id) {
    const r = el(id).getBoundingClientRect();
    const w = window.open(`/?solo=${id}`, 'shapes-' + id, `popup,width=${Math.max(380, Math.round(r.width))},height=${Math.max(500, Math.round(r.height + TITLE_H))}`);
    if (!w) return;
    popped[id] = Date.now(); layout();
  }
  chan?.addEventListener('message', ({ data }) => {
    if (data?.alive && WINDOWS[data.alive]) { const was = popped[data.alive]; popped[data.alive] = Date.now(); if (!was) layout(); }
    if (data?.gone && popped[data.gone]) { delete popped[data.gone]; layout(); }
  });
  setInterval(() => { let ch = false; for (const id in popped) if (Date.now() - popped[id] > 6000) { delete popped[id]; ch = true; } if (ch) layout(); }, 2000);

  // ---- named layouts ----
  const readSaved = () => { try { const s = JSON.parse(localStorage.getItem('layouts')); return s && typeof s === 'object' ? s : {}; } catch { return {}; } };
  const openNow = () => ids().filter(id => WINDOWS[id].kind === 'closable' ? !el(id).classList.contains('dclosed') : isOpen(id) && !popped[id]);
  function applyLayout(name) {
    const snap = BUILTIN[name]?.() || readSaved()[name]; if (!snap) return false;
    L = normalize(snap.L);
    const want = new Set((snap.open || []).filter(id => WINDOWS[id]));
    for (const id of ids()) if (!want.has(id) && (WINDOWS[id].kind === 'closable' ? !el(id).classList.contains('dclosed') : shown(id))) close(id);
    for (const id of want) if (!shown(id)) open(id);
    for (const id of ids()) if (WINDOWS[id].kind === 'closable') { el(id).classList.toggle('dclosed', !want.has(id)); L.closed[id] = !want.has(id); }
    save(); wasShown = new Set(ids().filter(shown)); for (const t of Object.values(titles)) t.dataset.html = '';
    try { localStorage.setItem('layoutname', name); } catch {}
    layout(); return true;
  }
  function saveLayout(name) {
    name = String(name || '').trim().slice(0, 40); if (!name || BUILTIN[name]) return false;
    const all = readSaved(); all[name] = { L: JSON.parse(JSON.stringify(L)), open: openNow() };
    try { localStorage.setItem('layouts', JSON.stringify(all)); localStorage.setItem('layoutname', name); } catch { return false; }
    return true;
  }
  function deleteLayout(name) { const all = readSaved(); delete all[name]; try { localStorage.setItem('layouts', JSON.stringify(all)); } catch {} }
  const layoutNames = () => [...Object.keys(BUILTIN), ...Object.keys(readSaved()).filter(n => !BUILTIN[n])];
  // the Layouts section of the Print ▾ menu, under Reset window layout
  const resetBtn = $('layoutreset');
  if (resetBtn) {
    const box = document.createElement('div'); box.id = 'layoutsbox';
    resetBtn.after(box);
    const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
    let armed = null;
    const render = () => {
      const cur = localStorage.getItem('layoutname');
      box.innerHTML = `<div class="lh">Window layouts</div>` + layoutNames().map(n => `<div class="lrow"><button class="lapply" data-l="${esc(n)}" title="${BUILTIN[n] ? 'Built in: ' + (n === 'Design' ? 'Project on the left, Chat on the right, History along the bottom' : 'Printer and Print log on the left, Chat on the right') : 'Your layout'}">${cur === n ? '● ' : ''}${esc(n)}</button>${BUILTIN[n] ? '' : `<button class="ldel${armed === n ? ' armed' : ''}" data-del="${esc(n)}" title="${armed === n ? 'Click again to delete it' : 'Delete this layout'}">${armed === n ? 'Delete?' : '×'}</button>`}</div>`).join('') +
        `<div class="lsave"><input placeholder="Save this layout as…" maxlength="40"><button class="lsv" style="width:auto">Save</button></div>`;
    };
    render();
    new MutationObserver(() => { if ($('moremenu')?.classList.contains('show')) { armed = null; render(); } }).observe($('moremenu'), { attributes: true, attributeFilter: ['class'] });
    box.addEventListener('click', e => {
      e.stopPropagation();
      const a = e.target.closest('[data-l]'), d = e.target.closest('[data-del]'), s = e.target.closest('.lsv');
      if (a) { applyLayout(a.dataset.l); $('moremenu').classList.remove('show'); }
      if (d) { if (armed === d.dataset.del) { deleteLayout(armed); armed = null; } else armed = d.dataset.del; render(); }
      if (s) { const inp = box.querySelector('input'); if (saveLayout(inp.value)) render(); else inp.focus(); }
    });
    box.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter' && e.target.matches('input')) box.querySelector('.lsv').click(); });
  }

  const mo = new MutationObserver(layout);
  for (const id of ids()) mo.observe(el(id), { attributes: true, attributeFilter: ['class'] });
  if ($('ptabs')) new MutationObserver(layout).observe($('ptabs'), { attributes: true, attributeFilter: ['class'], subtree: true });
  // windows that come and go with a view (the Assembly box): lay out again when that changes
  let availKey = ids().filter(avail).join();
  new MutationObserver(() => { const k = ids().filter(avail).join(); if (k !== availKey) { availKey = k; for (const t of Object.values(titles)) t.dataset.html = ''; layout(); } }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  addEventListener('resize', () => requestAnimationFrame(layout));
  layout();
  // pinned windows that were open come back after a reload; Esc (which closes a dialog) leaves them
  const stood = { ...(L.spill || {}) }, back = Object.keys(L.pin).filter(id => L.pin[id] && !shown(id)).sort((a, b) => !!stood[a] - !!stood[b]);
  setTimeout(() => { if (!phone()) for (const id of back) if (avail(id) && !popped[id] && !shown(id)) { if (stood[id]) spill[id] = stood[id]; open(id); } ready = true; }, 600);
  addEventListener('keydown', e => {
    if (e.key !== 'Escape' || phone()) return;
    const keep = Object.keys(L.pin).filter(id => WINDOWS[id].kind === 'dialog' && docked(id)); if (keep.length) setTimeout(() => { for (const id of keep) if (!shown(id)) open(id); }, 0);
  }, true);

  return {
    layout, solo: null,
    sameDock: (a, b) => ![a, b].map(winOf).some(w => floating(w) || pinned(w)) && zoneOf(a) === zoneOf(b),   // windows, or "project:files" for one icon
    popped: id => !!popped[id],
    open, close, toggle, applyLayout, saveLayout, deleteLayout, layoutNames,
    state: () => JSON.parse(JSON.stringify(L)),
    reset() { L = normalize(null); for (const id of ids()) if (WINDOWS[id].kind === 'closable') { el(id).classList.remove('dclosed'); } save(); try { localStorage.removeItem('layoutname'); } catch {} for (const t of Object.values(titles)) t.dataset.html = ''; layout(); },
  };
}
