// Printer setup in the printer panel (desktop app; viewer/printer-setup.js on the server): Find my printer lists the Bambu
// printers on this network, then the access code from the printer's screen connects one. Drawn into an element of the
// panel's own; the panel leaves it alone while it is there (setupOpen).
const css = `
#ppsetup .pf{display:block;width:100%;text-align:left;margin:6px 0;padding:8px 10px;border:1px solid #3d434a;border-radius:8px;background:#1c2128;color:#e6edf3;cursor:pointer}
#ppsetup .pf.on{border-color:#6aa0e0}#ppsetup .pf small{display:block;color:#8f99a6}
#ppsetup label{display:block;margin:8px 0 3px;color:#cfd6df}
#ppsetup input{width:100%;box-sizing:border-box;padding:6px 8px;border-radius:6px;border:1px solid #3d434a;background:#0f1216;color:#e6edf3}
#ppsetup ol{margin:4px 0 0;padding-left:20px;color:#cfd6df}#ppsetup ol li{margin:4px 0}#ppsetup .note{margin:8px 0 0;color:#e0b060}#ppsetup .note:empty{display:none}
#ppsetup .btns{display:flex;gap:6px;margin-top:10px}#ppsetup .msg{margin:8px 0 0;color:#8f99a6}#ppsetup .msg.bad{color:#e07a7a}
`;
let open = false;
export const setupOpen = () => open;
export function openSetup(host, done) {
  if (!document.getElementById('ppsetupcss')) { const s = document.createElement('style'); s.id = 'ppsetupcss'; s.textContent = css; document.head.append(s); }
  open = true;
  host.innerHTML = `<h3>Printer<button class="x" data-ps="close" title="Close">×</button></h3><div id="ppsetup">
    <b>1. On the printer's screen</b>
    <ol><li>In Settings, find the network / LAN page.</li><li>Turn on <b>LAN Only Mode</b>.</li><li>Then turn on <b>Developer Mode</b>. Without it the printer shows its status but refuses prints and controls from Shapes.</li><li>Note the <b>access code</b> last: it can change when you switch modes.</li></ol>
    <p class="dim">LAN Only Mode disconnects the printer from Bambu's cloud, so the Handy app stops working with it while it is on.</p>
    <b>2. Pick your printer</b>
    <div class="list"></div><p class="note"></p>
    <div class="form"><label>Or type its address</label><input class="ip" placeholder="192.168.1.50" autocomplete="off" spellcheck="false">
    <label><b>3. Access code</b></label><input class="code" type="password" autocomplete="off" spellcheck="false">
    <p class="dim">The code stays on this computer.</p>
    <div class="btns"><button data-ps="save">Connect</button><button class="ghost" data-ps="find">Search again</button></div></div>
    <p class="msg"></p></div>`;
  const q = s => host.querySelector(s), msg = (t, bad) => { q('.msg').textContent = t; q('.msg').className = 'msg' + (bad ? ' bad' : ''); };
  let picked = null, printers = [];
  const pick = p => { picked = p; msg(''); q('.ip').value = p.host; host.querySelectorAll('.pf').forEach((b, i) => b.classList.toggle('on', printers[i] === p)); q('.code').focus();
    q('.note').textContent = p.model === 'X2D' ? '' : `Shapes prepares prints for the X2D. With ${p.model ? 'the ' + p.model : 'this printer'} it shows status and controls; to print, use Open in Bambu Studio and choose your printer there.`; };
  const finish = () => { open = false; host.removeEventListener('click', click, true); done(); };
  async function find() {
    msg('Looking for Bambu printers on this network… (a few seconds)'); q('.list').textContent = '';
    let d; try { d = await (await fetch('/printer/find')).json(); } catch (e) { return open && msg(e.message, true); }
    if (!open || !q('.list')) return;
    printers = d.printers;
    for (const p of printers) {
      const b = document.createElement('button'), s = document.createElement('small'); b.className = 'pf';
      b.textContent = p.name || (p.model ? 'Bambu Lab ' + p.model : 'Bambu printer'); s.textContent = [p.name && p.model, p.host, p.serial].filter(Boolean).join(' · ');
      b.append(s); b.onclick = () => pick(p); q('.list').append(b);
    }
    msg(printers.length ? '' : `No Bambu printer found on ${d.networks.join(', ') || 'any network'}. Is it switched on and on the same network? You can also type its address.`, !printers.length);
  }
  async function save() {
    if (!q('.ip').value.trim()) return msg('Pick your printer from the list, or type its address.', true);
    const b = q('[data-ps=save]'); b.disabled = true; msg('Connecting…');
    let r; try { r = await (await fetch('/printer/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ host: q('.ip').value, code: q('.code').value, name: picked?.host === q('.ip').value.trim() ? picked.name : '' }) })).json(); }
    catch (e) { r = { reason: e.message }; }
    if (!open) return; b.disabled = false;
    if (r.ok) finish(); else msg(r.reason || 'that did not work', true);
  }
  function click(e) {
    e.stopPropagation(); const a = e.target.closest('[data-ps]')?.dataset.ps;
    if (a === 'find') find(); else if (a === 'save') save(); else if (a === 'close') finish();
    else e.target.closest('.pf')?.onclick();
  }
  host.addEventListener('click', click, true);   // before the panel's own handler
  host.querySelectorAll('input').forEach(i => i.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') save(); });
  find();
}
