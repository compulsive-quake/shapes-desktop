// The Software tab: the project's firmware (projects/<slug>/firmware/*.py, MicroPython) running in an emulator
// (viewer/sim-worker.js -> lib/firmware-sim.js) next to the Assembly view. The panel shows the emulated LCD, the
// buttons as clickable / keyboard keys (arrows + Enter; hold for long presses), the servos' pulse, angle and current
// and what the firmware prints. The servos turn the assembly's joints (firmware/sim.json says which). The firmware
// restarts by itself when its files or the wiring change; what it saved to its flash is kept across restarts.
// Save version copies it to firmware-versions/<n>/; Flash puts MicroPython and then a version on the real board:
// through the board bridge (viewer/bridge.js, the app on the user's PC) when one is connected, else over Web Serial.
// The bridge also streams the real board's console into the tab and runs hardware checks (lib/board-checks.js).
import { serialOk, installMicroPython, uploadFiles, disconnect } from '/viewer/flash.js';

const esc = t => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const STYLE = `
#software{position:fixed;top:var(--viewtop);right:var(--chatw);bottom:var(--footh);width:300px;display:none;flex-direction:column;gap:8px;padding:10px;box-sizing:border-box;
  background:#171a1fee;border-left:1px solid #2a2f37;z-index:3;overflow-y:auto;font-size:12.5px}
body.softwaremode #software{display:flex}
body.softwaremode #asmbox{display:none!important}
#software .row{display:flex;gap:4px;align-items:center;flex-wrap:wrap}
#software select,#software input{font-size:12px;background:#1f242b;color:#e6edf3;border:1px solid #333a44;border-radius:4px;padding:3px 5px}
#software button{font-size:12px;padding:4px 8px}
#software .ph{font-size:10.5px;color:#6b7480;text-transform:uppercase;letter-spacing:.05em;margin-top:4px}
#software .lcd{align-self:center;padding:12px;background:#0b0d10;border-radius:10px;border:1px solid #2a2f37}
#software canvas{display:block;image-rendering:pixelated;background:#000}
#software .device{display:flex;flex-direction:column;gap:10px;align-items:center}#software .device:empty{display:none}#software .dcap{font-size:11.5px;color:#8f99a6;text-align:center;margin-bottom:4px}#software .dcap b{color:#c9d1db;font-weight:600}
#software .bgroup{display:flex;flex-direction:column;align-items:center}#software .pad button small{display:block;font-size:9px;color:#9aa4b0;line-height:1}#software .devnone{font-size:12px;color:#8f99a6;text-align:center;padding:8px}
#software .pad{display:grid;grid-template-columns:repeat(3,44px);grid-template-rows:repeat(3,34px);gap:4px;align-self:center}
#software .pad button,#software .extra button{padding:0;font-size:12px;user-select:none;touch-action:none}
#software .pad button.on,#software .extra button.on{background:#3b5f8f}
#software .extra{display:flex;gap:6px;justify-content:center}
#software .extra button{width:56px;height:28px}
#software table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}
#software td{padding:2px 4px}#software td.n{text-align:right}
#software .amp{height:4px;background:#2a2f37;border-radius:2px;overflow:hidden}#software .amp i{display:block;height:100%;background:#7fcf9a}
#software .push{color:#e07a6a;font-weight:600}
#software pre{flex:1;min-height:90px;margin:0;padding:6px;background:#0b0d10;border-radius:6px;overflow:auto;font:11px ui-monospace,monospace;white-space:pre-wrap;color:#cfd6df}
#software pre .err{color:#ff8a7a}#software pre .sys{color:#7a8594}#software pre .dev{color:#9ad0ff}
#software .menu{display:none;flex-direction:column;gap:4px;background:#1f242b;border-radius:6px;padding:8px}#software .menu.show{display:flex}
#software .mut{color:#8f99a6;font-size:11.5px;line-height:1.4}
#software .bstat{font-size:11.5px;color:#8f99a6}#software .bstat b{color:#7fcf9a;font-weight:600}#software .bstat b.warn{color:#e6be5a}
#software .bapp{display:flex;gap:4px;flex-wrap:wrap}#software .bapp a{font-size:12px;padding:4px 8px;border:1px solid #333a44;border-radius:4px;color:#cfd6df;text-decoration:none}#software .bapp a:hover{background:#262c35}
#software .checks{display:flex;flex-wrap:wrap;gap:4px}#software .checks button{font-size:11px;padding:3px 6px}
#bridgeban{position:fixed;top:calc(var(--viewtop) + 8px);left:50%;transform:translateX(-50%);z-index:50;background:#2b2a1f;border:1px solid #6b5f2a;color:#f0e6c0;border-radius:8px;padding:8px 12px;font-size:13px;display:none;gap:8px;align-items:center;box-shadow:0 4px 16px #0008}
#software .brow{display:flex;flex-direction:column;gap:6px;padding:9px 10px;margin:6px 0 8px;border-radius:8px;background:#1a1f26;border:1px solid #2a3039;font-size:12.5px}#software .brow .dot{width:9px;height:9px;border-radius:50%;background:#5b6470;flex:none}#software .brow .lt{display:flex;gap:7px;align-items:baseline;flex-wrap:wrap}#software .brow .lt .dot{align-self:center}#software .brow .lt.ok .dot{background:#4cc38a;box-shadow:0 0 6px #4cc38a}#software .brow .lt.wait .dot{background:#e0b040;box-shadow:0 0 6px #e0b04088}#software .brow .bact{display:flex;gap:8px;align-items:center;margin-top:4px}#software .brow a.binst{flex:1;text-align:center;background:#2f6fdb;color:white;font-weight:600;font-size:13.5px;padding:9px 12px;border-radius:8px;text-decoration:none}#software .brow a.binst:hover{background:#3b7cf0}#software .brow .bhow{font-size:11.5px;line-height:1.4}#software .brow .mut{color:#8f99a6}#software .brow a,#software .brow button{font-size:12px;padding:3px 9px}
#software .cfg{display:flex;flex-direction:column;gap:6px;font-size:12.5px}#software .cfg .row{display:flex;gap:6px;align-items:center;flex-wrap:wrap}#software .cfg select{flex:1;min-width:0}
#software .cfg .parts{display:flex;flex-wrap:wrap;gap:4px 10px}#software .cfg .parts label{display:flex;gap:4px;align-items:center;color:#c9d1db}#software .cfg .parts label.off{color:#6b7480;text-decoration:line-through}
#software .cfg textarea{width:100%;box-sizing:border-box;min-height:84px;resize:vertical;background:#0f1216;color:#e6edf3;border:1px solid #2f3640;border-radius:6px;padding:6px 8px;font:12px ui-monospace,Consolas,monospace}
#software .cfg .mut{color:#8f99a6;font-size:11.5px}#software .cfg .ok{color:#4cc38a}#software .cfg .bad{color:#ff8f80}#software .cfg button{font-size:12px;padding:3px 9px}
#bridgeban button{font-size:12px;padding:3px 10px}#bridgeban input{width:86px;background:#0f1216;color:#fff;border:1px solid #6b5f2a;border-radius:5px;padding:3px 6px;font:600 14px ui-monospace,Consolas,monospace;letter-spacing:.12em;text-align:center}#bridgeban .err{color:#ff8f80}
#software .brow .bold{color:#f0c674;font-weight:600}#software .paired{display:flex;flex-direction:column;gap:3px}#software .paired div{display:flex;gap:6px;align-items:center}#software .paired button{font-size:11px;padding:1px 7px;margin-left:auto}
#software .bar{height:5px;background:#2a2f37;border-radius:3px;overflow:hidden;display:none}#software .bar i{display:block;height:100%;width:0;background:#6aa0e0}
`;
// joystick pins by name: [grid row, column] in the pad
const PAD = [[/^(up|u)$/i, 1, 2, '▲'], [/^(dwn|down|d)$/i, 3, 2, '▼'], [/^(lft|left|l)$/i, 2, 1, '◀'], [/^(rht|right|r)$/i, 2, 3, '▶'], [/^(mid|press|ok|sel|center|centre)$/i, 2, 2, '●']];
const KEYS = { ArrowUp: /^(up|u)$/i, ArrowDown: /^(dwn|down|d)$/i, ArrowLeft: /^(lft|left|l)$/i, ArrowRight: /^(rht|right|r)$/i, Enter: /^(mid|press|ok|sel|center|centre)$/i };

export function initSoftware(host) {
  // host: { api(path, opts), project(), status(text), setJoints({ joint: value }), ask(text) }
  const st = document.createElement('style'); st.textContent = STYLE; document.head.appendChild(st);
  const root = document.getElementById('software');
  root.innerHTML = `
    <div class="row"><b style="font-size:14px">Software</b><span style="flex:1"></span>
      <select class="ver" title="Run the working copy (firmware/) or a saved version (firmware-versions/)"></select>
      <button class="restart" title="Restart the emulated board (keeps what the firmware saved in its flash)">↻</button></div>
    <div class="brow"></div>
    <div class="device"></div>
    <div class="ph">Hardware</div><table class="hw"></table>
    <div class="ph">Config</div><div class="cfg"></div>
    <div class="row"><button class="save" title="Copy the working copy to firmware-versions/<n>/">Save version…</button>
      <button class="flashbtn" title="Put the firmware on the real board over USB">Flash…</button>
      <button class="erase" title="Forget what the emulated firmware saved in its flash (settings) and restart">Erase flash</button></div>
    <div class="row savebox" style="display:none"><input class="note" placeholder="what changed" style="flex:1"><button class="saveok">Save</button></div>
    <div class="menu flashmenu">
      <div class="bstat"></div>
      <div class="bapp">
        <button class="bstart" title="Starts the shapes bridge app on this PC (installed by running the download once), pointed at this server">Start bridge</button>
        <a class="bdl" href="/bridge/download" download title="The bridge app for Windows: run it once, it installs itself (tray icon), then type the PIN it shows into the banner; the Software tab starts it when needed">Download for Windows</a>
      </div>
      <div class="mut wsnote">The board on this computer's USB. Chrome or Edge, and the viewer opened as http://localhost:3111 (Web Serial needs it). Or run the shapes bridge app on the PC the board is on (bridge/ in the repo): then this works from anywhere.</div>
      <button class="mp">1. Install MicroPython (once per board)</button>
      <button class="up">2. Upload <span class="upv">working copy</span></button>
      <button class="disc">Disconnect</button>
      <div class="bonly" style="display:none;flex-direction:column;gap:4px">
        <div class="row"><button class="breset" title="Soft reset: runs boot.py and main.py again">Restart board</button>
          <button class="bwdt" title="An ESP32-S3 left in its ROM bootloader (waiting for download) starts MicroPython again">Out of bootloader</button></div>
        <div class="ph">Checks on the real board</div>
        <div class="checks">
          <button data-c="info" title="MicroPython, chip, memory, the files on the board vs this project's firmware">Info</button>
          <button data-c="pins" title="What each wired pin reads (finds shorts to GND / 3V3)">Pins</button>
          <button data-c="inputs" title="Watches the buttons for 10 s: press each one">Inputs</button>
          <button data-c="lcd" title="Red, green, blue, white, then four bands on the display">LCD</button>
          <button data-c="pwm" title="Servo pulses measured on their pins">PWM</button>
          <button data-c="all" title="Info, pins, PWM, analog and I2C">All</button>
          <button class="ask" title="Ask Claude to diagnose the real board">Ask Claude…</button>
        </div>
      </div>
    </div>
    <div class="bar"><i></i></div>
    <div class="ph">Console</div><pre class="out"></pre>`;
  const $ = s => root.querySelector(s), out = $('.out'); let screens = [];
  const S = { bridge: null, bseq: -1, blines: [], bpoll: false, on: false, project: '', worker: null, fw: null, version: '', mtime: -1, wiringM: -1, flash: {}, buttons: [], held: new Set(), state: null, lines: [], restarting: false };

  function print(text, kind = 'out') {
    S.lines.push({ text, kind }); if (S.lines.length > 400) S.lines.splice(0, S.lines.length - 400);
    const atEnd = out.scrollTop + out.clientHeight >= out.scrollHeight - 4;
    out.insertAdjacentHTML('beforeend', `<span class="${kind}">${esc(text)}\n</span>`);
    while (out.childElementCount > 400) out.firstElementChild.remove();
    if (atEnd) out.scrollTop = out.scrollHeight;
  }

  async function load() {
    const r = await host.api(`/${S.project}/firmware${S.version ? '?version=' + S.version : ''}`);
    S.fw = r; S.mtime = r.mtime;
    $('.ver').innerHTML = `<option value="">working copy</option>` + r.versions.map(v => `<option value="${v.n}">v${v.n}${v.note ? ' · ' + esc(v.note.slice(0, 30)) : ''}</option>`).join('');
    $('.ver').value = S.version; $('.upv').textContent = S.version ? 'v' + S.version : 'working copy';
    renderConfig();
  }
  // ---- config: one project, several builds (lib/firmware.js). A variant = firmware/configs/<name>.json; the firmware
  // gets /config.json = { variant, parts (from the wiring, ticks below), ...the variant's settings }. Save restarts the
  // emulator with it; with a bridge, Check board compares the board's config.json and Send to board writes it.
  const cfgApi = async (q, opts) => { const r = await fetch(`/api/projects/${encodeURIComponent(S.project)}/firmware/config${q}`, opts).then(r => r.json()); if (r.error) throw new Error(r.error); return r; };
  function cfgDraft() {
    const c = S.fw?.configs; if (!c) return null;
    if (!S.cfgEdit || S.cfgEdit.project !== S.project || S.cfgEdit.name !== c.active) {
      const own = c.data?.[c.active] || {}, { parts = {}, ...rest } = own;
      S.cfgEdit = { project: S.project, name: c.active, parts: { ...parts }, text: JSON.stringify(rest, null, 2), dirty: false, board: S.cfgEdit?.project === S.project ? S.cfgEdit.board : '' };
    }
    return S.cfgEdit;
  }
  function renderConfig() {
    const box = $('.cfg'), c = S.fw?.configs;
    if (!c || !S.fw.files?.['main.py']) { box.innerHTML = '<div class="mut">The config comes with the firmware (firmware/main.py).</div>'; return; }
    if (S.version) { box.innerHTML = `<div class="mut">Saved version v${S.version} runs with the config it was saved with${S.fw.files['config.json'] ? ` (${esc(JSON.parse(S.fw.files['config.json']).variant || 'config.json')})` : ''}.</div>`; return; }
    if (c.handWritten) { box.innerHTML = '<div class="mut">This firmware has its own firmware/config.json (flashed as it is). Remove it to use variants.</div>'; return; }
    const d = cfgDraft(), names = c.names.length ? c.names : ['default'];
    const partName = id => (S.fw.wiring?.parts || []).find(p => p.id === id)?.name || id;
    box.innerHTML = `<div class="row"><select class="cfgsel" title="The build this runs as (firmware/sim.json config)">${names.map(n => `<option value="${esc(n)}"${n === c.active ? ' selected' : ''}>${esc(n)}${c.names.length ? '' : ' (automatic)'}</option>`).join('')}</select>
        <button class="ghost cfgnew" title="A new variant, starting from this one">+ New</button>${c.names.includes(c.active) ? '<button class="ghost cfgdel" title="Delete this variant (second click)">Delete</button>' : ''}</div>
      <div class="mut">Parts in this build (from the wiring; untick what this variant does not have):</div>
      <div class="parts">${Object.entries(c.auto).map(([id, on]) => { const v = d.parts[id] ?? on; return `<label class="${v ? '' : 'off'}" title="${esc(id)}${on ? '' : ' (off in the wiring)'}"><input type="checkbox" data-part="${esc(id)}"${v ? ' checked' : ''}>${esc(partName(id))}</label>`; }).join('')}</div>
      <div class="mut">Settings (the firmware reads them from config.json):</div>
      <textarea class="cfgtext" spellcheck="false" placeholder='{ "name": "Tracker mini", "gps": false }'>${esc(d.text)}</textarea>
      <div class="row"><button class="cfgsave"${d.dirty ? '' : ' disabled'}>Save and restart</button>${d.dirty ? '<button class="ghost cfgundo">Undo</button>' : ''}<span class="mut cfgmsg"></span></div>
      ${viaBridge() ? `<div class="row"><button class="ghost cfgcheck" title="Read config.json on the board and compare">Check board</button><button class="ghost cfgsend" title="Write this config.json to the board and restart it">Send to board</button><span class="cfgboard">${d.board || ''}</span></div>` : '<div class="mut">Connect the bridge to check or send the config to the board.</div>'}`;
  }
  const cfgMsg = (t, cls = 'mut') => { const m = $('.cfgmsg'); if (m) { m.className = cls + ' cfgmsg'; m.textContent = t; } };
  $('.cfg').addEventListener('input', e => {
    const d = cfgDraft(); if (!d) return;
    if (e.target.matches('.cfgtext')) { d.text = e.target.value; d.dirty = true; $('.cfgsave').disabled = false; try { JSON.parse(d.text || '{}'); cfgMsg(''); } catch (err) { cfgMsg('not valid JSON yet', 'bad'); } }
  });
  $('.cfg').addEventListener('change', async e => {
    const d = cfgDraft(); if (!d) return;
    if (e.target.matches('[data-part]')) { const id = e.target.dataset.part, auto = S.fw.configs.auto[id]; if (e.target.checked === auto) delete d.parts[id]; else d.parts[id] = e.target.checked; d.dirty = true; renderConfig(); }
    if (e.target.matches('.cfgsel')) {
      if (d.dirty && !confirm('Discard the unsaved config changes?')) return renderConfig();
      try { await cfgApi('/active', { method: 'POST', body: JSON.stringify({ name: e.target.value }) }); S.cfgEdit = null; print(`── config: ${e.target.value}`, 'sys'); await restart('config ' + e.target.value); } catch (err) { print(err.message, 'err'); }
    }
  });
  $('.cfg').addEventListener('click', async e => {
    const d = cfgDraft(), b = e.target.closest('button'); if (!d || !b) return;
    const body = () => { const o = JSON.parse(d.text || '{}'); if (Object.keys(d.parts).length) o.parts = d.parts; return o; };
    try {
      if (b.matches('.cfgundo')) { S.cfgEdit = null; return renderConfig(); }
      if (b.matches('.cfgsave')) {
        const r = await cfgApi(`?name=${encodeURIComponent(d.name)}&activate=1`, { method: 'PUT', body: JSON.stringify(body()) });
        S.cfgEdit = null; print(`── config ${r.name} saved`, 'sys'); return restart('config saved');
      }
      if (b.matches('.cfgnew')) {
        const name = prompt('Name of the new variant (e.g. mini, mega, gps):'); if (!name) return;
        const r = await cfgApi(`?name=${encodeURIComponent(name)}&activate=1`, { method: 'PUT', body: JSON.stringify(body()) });
        S.cfgEdit = null; print(`── new config ${r.name}`, 'sys'); return restart('config ' + r.name);
      }
      if (b.matches('.cfgdel')) {
        if (b.dataset.arm !== '1') { b.dataset.arm = '1'; b.textContent = 'Delete?'; return; }
        await cfgApi(`?name=${encodeURIComponent(d.name)}`, { method: 'DELETE' }); S.cfgEdit = null; return restart('config deleted');
      }
      if (b.matches('.cfgcheck') || b.matches('.cfgsend')) {
        const want = S.fw.files['config.json'];
        if (d.dirty) { cfgMsg('save it first', 'bad'); return; }
        if (b.matches('.cfgsend')) { b.disabled = true; showResult(await bridgeRun('put', { files: { 'config.json': want }, restart: true }, 60)); }
        const r = await bridgeRun('cat', { path: 'config.json' }, 30).catch(err => ({ error: err.message }));
        let have = null; try { have = r?.text ? JSON.parse(r.text) : null; } catch {}
        const mine = JSON.parse(want);
        if (!have) d.board = `<span class="bad">the board has no config.json${r?.error ? '' : ''}</span>`;
        else if (JSON.stringify(have) === JSON.stringify(mine)) d.board = `<span class="ok">✓ the board runs ${esc(mine.variant)}, same config</span>`;
        else {
          const keys = [...new Set([...Object.keys(have), ...Object.keys(mine)])].filter(k => JSON.stringify(have[k]) !== JSON.stringify(mine[k]));
          d.board = `<span class="bad">✗ the board has ${esc(have.variant || 'another config')}: differs in ${esc(keys.join(', '))}</span>`;
        }
        renderConfig();
      }
    } catch (err) { print(err.message, 'err'); cfgMsg(err.message, 'bad'); }
  });
  // keep what the old board saved, then a fresh worker
  async function restart(why) {
    if (S.restarting) return; S.restarting = true;
    try {
      if (S.worker) {
        S.flash = await new Promise(res => { const w = S.worker; const t = setTimeout(() => res(S.flash), 500); w.onmessage = e => { if (e.data.type === 'flash') { clearTimeout(t); res(e.data.files); } }; w.postMessage({ type: 'flash' }); });
        S.worker.terminate(); S.worker = null;
      }
      if (!S.on) return;
      await load();
      if (!S.fw.files['main.py']) { print(`no ${S.version ? 'firmware-versions/' + S.version : 'firmware'}/main.py in this project yet: ask Claude to write the firmware`, 'sys'); ctx.clearRect(0, 0, 240, 240); return; }
      if (!S.fw.wiring) { print('the project has no wiring.json: the emulator takes the pins from it', 'sys'); return; }
      print(`── ${why || 'start'}: ${S.version ? 'v' + S.version : 'working copy'} (${Object.keys(S.fw.files).join(', ')})`, 'sys');
      const w = S.worker = new Worker('/viewer/sim-worker.js', { type: 'module' });
      w.onmessage = ({ data: m }) => {
        if (w !== S.worker) return;
        if (m.type === 'ready') { S.buttons = m.buttons; S.displays = m.displays; renderDevice(); }
        else if (m.type === 'print') print(m.text, m.kind);
        else if (m.type === 'error') print(m.text, 'err');
        else if (m.type === 'reset') restart('machine.reset()');
        else if (m.type === 'state') {
          (m.frames || []).forEach((f, i) => { const s = screens[i]; if (f && s) s.ctx.putImageData(new ImageData(new Uint8ClampedArray(f.buffer || f), s.w, s.h), 0, 0); });
          S.state = m.state; host.setJoints(m.state.joints); renderHw();
        }
      };
      w.onerror = e => print('worker: ' + (e.message || 'failed to start'), 'err');
      w.postMessage({ type: 'start', fw: S.fw, flash: S.flash });
      for (const id of S.held) w.postMessage({ type: 'press', id, down: true });
    } catch (e) { print(e.message, 'err'); }
    finally { S.restarting = false; }
  }

  // The device as it would sit in front of you: only what the wiring has. Each emulated screen at its own resolution
  // with its name, each part with buttons as its own labelled group (a 5-way pad drawn as a pad, other buttons in a row).
  function renderDevice() {
    const dev = $('.device'); dev.innerHTML = ''; screens = [];
    for (const d of S.displays || []) {
      const box = document.createElement('div'); box.className = 'lcd';
      const scale = Math.min(1, 240 / d.w);
      box.innerHTML = `<div class="dcap"><b>${esc(d.name)}</b> · ${d.w} × ${d.h}</div><canvas width="${d.w}" height="${d.h}" style="width:${d.w * scale}px;height:${d.h * scale}px"></canvas>`;
      dev.appendChild(box); const c = box.querySelector('canvas'); screens.push({ ctx: c.getContext('2d'), w: d.w, h: d.h });
    }
    const parts = [...new Set((S.buttons || []).map(b => b.part))];
    for (const part of parts) {
      const btns = S.buttons.filter(b => b.part === part), used = new Set();
      const g = document.createElement('div'); g.className = 'bgroup';
      g.innerHTML = `<div class="dcap"><b>${esc(btns[0].partName || part)}</b></div><div class="pad"></div><div class="extra"></div>`;
      const pad = g.querySelector('.pad'), extra = g.querySelector('.extra');
      for (const [re, r, c, sym] of PAD) {
        const b = btns.find(b => re.test(b.pin) && !used.has(b.id)); if (!b) continue; used.add(b.id);
        pad.insertAdjacentHTML('beforeend', `<button data-id="${esc(b.id)}" style="grid-row:${r};grid-column:${c}" title="${esc(b.label)} (${esc(b.id)})">${sym}<small>${esc(b.label)}</small></button>`);
      }
      if (!pad.children.length) pad.remove();
      for (const b of btns) if (!used.has(b.id)) extra.insertAdjacentHTML('beforeend', `<button data-id="${esc(b.id)}" title="${esc(b.id)}">${esc(b.label)}</button>`);
      if (!extra.children.length) extra.remove();
      dev.appendChild(g);
    }
    if (!dev.children.length) dev.innerHTML = '<div class="devnone">No screen or buttons in the wiring yet: add them in the Wiring tab and they show up here.</div>';
  }
  // A click is a few ms, a finger ~100: every press is held at least 100 ms and followed by a 60 ms gap, all buttons in
  // one queue in the order they were pressed, so firmware that polls its buttons sees each one, in order.
  let chain = Promise.resolve(); const since = new Map(), wait = ms => new Promise(r => setTimeout(r, ms));
  function press(id, down) {
    chain = chain.then(async () => {
      if (down === S.held.has(id)) return;
      if (!down) await wait(100 - (performance.now() - since.get(id)));
      since.set(id, performance.now());
      down ? S.held.add(id) : S.held.delete(id);
      root.querySelector(`button[data-id="${CSS.escape(id)}"]`)?.classList.toggle('on', down);
      S.worker?.postMessage({ type: 'press', id, down });
      if (!down) await wait(60);
    });
  }
  for (const box of [$('.device')]) {
    box.addEventListener('pointerdown', e => { const b = e.target.closest('button[data-id]'); if (!b) return; b.setPointerCapture(e.pointerId); press(b.dataset.id, true); });
    box.addEventListener('pointerup', e => { const b = e.target.closest('button[data-id]'); if (b) press(b.dataset.id, false); });
    box.addEventListener('pointercancel', e => { const b = e.target.closest('button[data-id]'); if (b) press(b.dataset.id, false); });
  }
  const keyBtn = e => { const re = KEYS[e.key]; return re && S.buttons.find(b => re.test(b.pin)); };
  addEventListener('keydown', e => {
    if (!S.on || e.repeat || e.ctrlKey || e.altKey || e.metaKey || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) return;
    const b = keyBtn(e); if (b) { e.preventDefault(); e.stopPropagation(); press(b.id, true); }
  }, true);
  addEventListener('keyup', e => { const b = S.on && keyBtn(e); if (b) press(b.id, false); }, true);

  function renderHw() {
    const s = S.state; if (!s) return;
    $('.hw').innerHTML = s.servos.map(v => `<tr><td>${esc(v.id)}</td><td class="n">${v.pulse || 'off'}${v.pulse ? ' µs' : ''}</td><td class="n">${v.deg.toFixed(1)}°</td>
      <td class="n${v.pushing ? ' push' : ''}" title="${v.pushing ? 'pushing against a stop' : ''}">${v.amps.toFixed(2)} A</td></tr>
      <tr><td colspan="4"><div class="amp"><i style="width:${Math.min(100, v.amps / 2.6 * 100)}%;${v.pushing ? 'background:#e07a6a' : ''}"></i></div></td></tr>`).join('') +
      (s.wifi.length ? `<tr><td colspan="4" class="mut">WiFi AP: ${esc(s.wifi.join(', '))} (no clients are emulated)</td></tr>` : '');
  }

  $('.restart').onclick = () => restart('restart');
  $('.ver').onchange = () => { S.version = $('.ver').value; restart('switched'); };
  $('.erase').onclick = () => { S.flash = {}; if (S.worker) { S.worker.terminate(); S.worker = null; } restart('flash erased'); };
  $('.save').onclick = () => { const b = $('.savebox'); b.style.display = b.style.display === 'none' ? 'flex' : 'none'; $('.note').focus(); };
  const save = async () => {
    try { const v = await host.api(`/${S.project}/firmware/save`, { method: 'POST', body: JSON.stringify({ note: $('.note').value }) }); $('.note').value = ''; $('.savebox').style.display = 'none'; print(`saved as v${v.n} (firmware-versions/${v.n}/)`, 'sys'); await load(); }
    catch (e) { print('save: ' + e.message, 'err'); }
  };
  $('.saveok').onclick = save; $('.note').onkeydown = e => { if (e.key === 'Enter') save(); };
  $('.flashbtn').onclick = () => $('.flashmenu').classList.toggle('show');
  const bar = f => { $('.bar').style.display = f == null ? 'none' : 'block'; $('.bar i').style.width = ((f || 0) * 100) + '%'; };
  const viaBridge = () => !!S.bridge?.connected;
  const bridgeRun = async (op, args, timeout) => {
    if (S.bridge?.outdated && !S.warnedOld) { S.warnedOld = true; print(`⚠ the bridge on ${S.bridge.name} is v${S.bridge.version || '?'}, v${S.bridge.latest} is out: Update the bridge in the box above`, 'err'); }
    const r = await fetch('/bridge/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op, args, timeout }) }).then(r => r.json());
    if (!r.ok) throw new Error(r.error || 'failed');
    return r.result;
  };
  const showResult = r => { if (!r) return; for (const k of ['written', 'removed']) if (r[k]?.length) print(k + ': ' + r[k].join(', '), 'sys'); for (const k of ['out', 'output', 'check']) if (r[k]) for (const l of String(r[k]).replace(/\n$/, '').split('\n')) print(l, 'dev'); if (r.err) print(r.err, 'err'); if (r.now) print('board now on ' + (r.now.port ? r.now.port + ' (' + r.now.mode + ')' : r.now), 'sys'); };
  const flashing = async (what, fn) => {
    if (viaBridge()) { print(`── ${what} (through the bridge on ${S.bridge.name})`, 'sys'); bar(0.05); try { await fn(true); } catch (e) { print(e.message || String(e), 'err'); } finally { bar(null); } return; }
    if (!serialOk()) return print('this browser cannot reach USB from here: open http://localhost:3111 in Chrome or Edge (Web Serial needs localhost or https)', 'err');
    print(`── ${what}`, 'sys'); bar(0);
    try { await fn(); } catch (e) { print(e.message || String(e), 'err'); } finally { bar(null); }
  };
  $('.mp').onclick = () => flashing('installing MicroPython', b => b ? (print('click Yes in the dialog on ' + S.bridge.name + ' to allow erasing the board', 'sys'), bridgeRun('flash_micropython', { board: 'esp32s3' }, 400).then(showResult)) : installMicroPython('esp32s3', t => print(t, 'dev'), bar));
  $('.up').onclick = () => flashing(`uploading ${S.version ? 'v' + S.version : 'the working copy'}`, async b => {
    const r = await host.api(`/${S.project}/firmware${S.version ? '?version=' + S.version : ''}`);
    if (b) return showResult(await bridgeRun('upload', { files: r.files, wait: 1 }, 180));
    await uploadFiles(r.files, t => print(t, 'dev'), bar);
  });
  $('.disc').onclick = async () => { await disconnect(); print('disconnected', 'sys'); };
  $('.breset').onclick = () => flashing('restarting the board', async () => showResult(await bridgeRun('reset', { kind: 'soft', wait: 0.5 })));
  $('.bwdt').onclick = () => flashing('starting MicroPython from the bootloader', async () => showResult(await bridgeRun('reset', { kind: 'watchdog' }, 90)));
  $('.checks').onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.classList.contains('ask')) return host.ask('The real board (through the bridge): ');
    const which = b.dataset.c; print(`── check ${which} on the real board${which === 'inputs' ? ': press each button now' : which === 'lcd' ? ': watch the screen' : ''}`, 'sys'); bar(0.05);
    try {
      const r = await fetch('/bridge/check', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ project: S.project, which }) }).then(r => r.json());
      if (!r.ok) throw new Error(r.error); showResult(r.result);
    } catch (e) { print(e.message, 'err'); } finally { bar(null); }
  };
  $('.bstart').onclick = () => {
    print('── starting the bridge app on this PC (allow the browser to open "shapes bridge")', 'sys');
    location.href = 'shapes-bridge://start?server=' + encodeURIComponent(location.origin);
    setTimeout(() => { if (!viaBridge() && !S.bridge?.pending?.length) print(S.bridge?.download ? 'No bridge yet. If nothing opened, the app is not installed on this PC: Download for Windows, run it once (Windows may warn about an unknown app: More info > Run anyway), then click Allow in the banner.' : 'No bridge yet, and this server has no copy of the app to download: run .\\bridge\\build.ps1 on the PC (or deploy after building it).', 'sys'); }, 8000);
  };
  // the bridge: the pairing banner (any tab) and, while this tab is open, the real board's console
  const ban = document.createElement('div'); ban.id = 'bridgeban'; document.body.appendChild(ban);
  // a new bridge waits until the user types the PIN its tray icon shows (pairing_pin in shapes_bridge.py)
  const pairIt = async (id, allow) => {
    const pin = ban.querySelector('input')?.value || '';
    const r = await fetch('/bridge/pair', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, allow, pin }) }).then(r => r.json()).catch(e => ({ error: e.message }));
    if (r.error) { const m = ban.querySelector('.err'); if (m) m.textContent = r.error; if (!/three times/.test(r.error)) return; }
    ban.style.display = 'none'; ban.dataset.id = '';
  };
  ban.onclick = e => { const b = e.target.closest('button'); if (b) pairIt(b.dataset.id, b.dataset.allow === '1'); };
  ban.onkeydown = e => { if (e.key === 'Enter') pairIt(ban.dataset.id, true); };
  function bridgeState(br) {
    S.bridge = br || null;
    if (br?.connected) localStorage.setItem('bridgeUsed', '1');   // this browser's PC has the bridge: the tab may start it
    const pend = br?.pending?.[0];
    ban.style.display = pend ? 'flex' : 'none';
    if (pend && ban.dataset.id !== pend.id) { ban.dataset.id = pend.id; ban.innerHTML = `<span>🔌 <b>${esc(pend.name)}</b> wants to connect its USB boards to Shapes. Type the PIN its bridge shows (a small window by the clock):</span><input inputmode="numeric" maxlength="7" placeholder="0000" autocomplete="off"><button data-id="${esc(pend.id)}" data-allow="1">Connect</button><button class="ghost" data-id="${esc(pend.id)}" data-allow="0">Deny</button><span class="err"></span>`; }
    const c = viaBridge(), ports = br?.ports || [];
    $('.bstat').innerHTML = c ? `Bridge: <b>${esc(br.name)}</b> · ${ports.length ? ports.map(p => `${esc(p.port)} <b class="${p.mode.startsWith('micropython') ? '' : 'warn'}">${esc(p.mode)}</b>`).join(', ') : 'no board plugged in'}${br.busy ? ' · busy: ' + esc(br.busy) : ''}` : 'Bridge: not connected (Web Serial from this browser instead)';
    $('.bapp').style.display = c ? 'none' : 'flex'; $('.bdl').style.display = br?.download ? '' : 'none';
    $('.bonly').style.display = c ? 'flex' : 'none'; $('.disc').style.display = c ? 'none' : ''; $('.wsnote').style.display = c ? 'none' : '';
    if (c && S.on && !S.bpoll) pollBoard();
    if (S.cfgBridge !== c) { S.cfgBridge = c; if (S.fw) renderConfig(); }
    // the box at the top of the tab: two lights (bridge app, board) and, without a bridge, a big Install button
    const row = $('.brow'), wait = !c && pend, was = (br?.paired || []).length;
    const mp = ports.find(p => p.mode.startsWith('micropython')), boot = !mp && ports[0];
    const light = (on, cls, label, detail) => `<div class="lt ${on ? cls : ''}"><span class="dot"></span><b>${label}</b><span class="mut">${detail}</span></div>`;
    row.className = 'brow';
    row.innerHTML = light(c || wait, c ? 'ok' : 'wait', c ? 'Bridge connected' : wait ? 'Bridge waiting' : 'Bridge not connected',
        c ? `${esc(br.name)}${br.version ? ' · v' + esc(br.version) : ''}${br.busy ? ' · busy' : ''}` : wait ? `${esc(pend.name)} asks to connect: click Allow in the banner at the top` : was ? `paired before (${esc(br.paired.map(x => x.name).join(', '))}): is the app running on that PC?` : 'the app that lets Shapes reach a board on your PC\'s USB')
      + light(c && ports.length, mp ? 'ok' : 'wait', !c ? 'Board: unknown' : mp ? 'Board connected' : boot ? 'Board in bootloader' : 'No board plugged in',
        !c ? 'needs the bridge' : mp ? `${esc(mp.port)} · ${esc(mp.mode)}` : boot ? `${esc(boot.port)} · ${esc(boot.mode)}: Install MicroPython, or Out of bootloader` : 'plug the ESP32 into a USB port of that PC')
      + (c ? '' : `<div class="bact">${br?.download ? `<a class="binst" href="/bridge/download" download>⬇ Install the bridge for Windows</a>` : '<span class="mut">The bridge download is not on this server (deploy builds it).</span>'}<button class="ghost brs" title="Already installed: start it, pointed at this server">Start bridge</button></div>
        <div class="mut bhow">Run the download once: it installs itself (tray icon; the Software tab starts it when it is needed). Windows may warn about an unknown app: More info › Run anyway. Its tray icon then shows a 6-digit <b>PIN</b>: type it into the banner that appears at the top here.</div>`)
      + (c && br.outdated ? `<div class="bact bold"><span>⚠ This bridge is v${esc(br.version || '?')}, v${esc(br.latest)} is out.</span><a class="binst" href="/bridge/download" download>⬇ Update the bridge</a></div><div class="mut">Run the download: it replaces the running copy and keeps its pairing.</div>` : '')
      + ((br?.paired || []).length ? `<div class="paired"><span class="mut">Paired PCs:</span>${br.paired.map(x => `<div><span>${esc(x.name)}</span><span class="mut">${x.online ? 'online' : ''}</span><button class="ghost" data-forget="${esc(x.id)}" title="It has to be paired again with its PIN">Forget</button></div>`).join('')}</div>` : '');
    row.querySelector('.brs')?.addEventListener('click', () => $('.bstart').click());
    row.querySelectorAll('[data-forget]').forEach(b => b.addEventListener('click', async () => {
      if (b.dataset.arm !== '1') { b.dataset.arm = '1'; b.textContent = 'Forget?'; return; }
      await fetch('/bridge/forget', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: b.dataset.forget }) }).catch(() => {});
    }));
  }
  async function pollBoard() {
    S.bpoll = true;
    try {
      while (S.on && viaBridge()) {
        const since = S.bseq < 0 ? 0 : S.bseq;
        const r = await fetch(`/bridge/log?since=${since}&wait=1`).then(r => r.json()).catch(() => null);
        if (!r) { await new Promise(r => setTimeout(r, 2000)); continue; }
        const fresh = S.bseq < 0 ? r.lines.slice(-15) : r.lines; S.bseq = r.seq;
        for (const l of fresh) { print(`[${l.port}] ${l.text}`, 'dev'); S.blines.push(l.text); }
        if (S.blines.length > 200) S.blines.splice(0, S.blines.length - 200);
      }
    } finally { S.bpoll = false; }
  }

  return {
    shown: () => S.on,
    show(on) {
      if (on === S.on) return; S.on = on;
      document.body.classList.toggle('softwaremode', on);
      if (on) { if (S.project !== host.project()) { S.project = host.project(); S.flash = {}; S.version = ''; out.innerHTML = ''; } restart();
        // the bridge starts when it is needed instead of with Windows: once per page, still inside the tab click (browsers
        // only open a shapes-bridge:// link right after a click), and only where a bridge has connected before
        if (!S.autoStarted && localStorage.getItem('bridgeUsed') && S.bridge && !S.bridge.connected && !S.bridge.pending?.length && !host.phone?.()) { S.autoStarted = true; $('.bstart').click(); setTimeout(() => { if (!S.bridge?.connected) localStorage.removeItem('bridgeUsed'); }, 15000); } /* nothing came: probably uninstalled, so stop asking Windows to open the link */ }
      else { for (const id of [...S.held]) press(id, false); restart(); }   // stops the worker, keeps its flash
    },
    // the project poll (1 s): restart when the firmware or the wiring changed on disk
    poll(p) {
      bridgeState(p.bridge);
      if (!S.on || p.slug !== S.project) return;
      if ((p.firmware !== S.mtime && !S.version) || (S.wiringM >= 0 && p.wiring !== S.wiringM)) { S.wiringM = p.wiring; restart('files changed'); }
      S.wiringM = p.wiring;
    },
    context() {
      if (!S.on) return null;
      const s = S.state, last = S.lines.slice(-12).map(l => (l.kind === 'err' ? '! ' : '') + l.text).join(' | ');
      return `[the user is on the Software tab: projects/${S.project}/firmware (${S.version ? 'saved version v' + S.version : 'the working copy'}) runs in the emulator next to the Assembly view.` +
        (s ? ` Servos now: ${s.servos.map(v => `${v.id} ${v.pulse || 'off'}us ${v.deg}° ${v.amps}A${v.pushing ? ' pushing on a stop' : ''}`).join(', ')}.` : '') +
        (S.held.size ? ` Buttons held: ${[...S.held].join(', ')}.` : '') + (last ? ` Last console lines: ${last}` : '') +
        ` To see its screen yourself: node lib/firmware.js run ${S.project} "<steps>" (shot <png>).` +
        (viaBridge() ? ` The real board is reachable through the bridge (node lib/board.js status / log / check ${S.project} ...).` + (S.blines.length ? ` Its last console lines: ${S.blines.slice(-8).join(' | ')}` : '') : '') + ']';
    },
  };
}
