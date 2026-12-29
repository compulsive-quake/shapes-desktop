// Flashing a board from the page over Web Serial (Chrome / Edge; only on http://localhost or https: the board is plugged
// into the computer the browser runs on, not the server).
//   installMicroPython(board): esptool-js writes MicroPython (GET /api/micropython/<board>.bin) at 0x0. Once per board.
//   uploadFiles(files): MicroPython's raw REPL writes every firmware file, then a soft reset runs main.py; the port stays
//   open and what the board prints comes back through log() until disconnect().
import { ESPLoader, Transport } from '/node_modules/esptool-js/bundle.js';

export const serialOk = () => !!navigator.serial;
let open = null;   // { port, reader, writer, stop } while uploading / monitoring

export async function disconnect() {
  const o = open; open = null; if (!o) return;
  o.stop = true;
  try { await o.reader.cancel(); } catch {}
  try { o.reader.releaseLock(); o.writer.releaseLock(); } catch {}
  try { await o.port.close(); } catch {}
}

export async function installMicroPython(board, log, progress) {
  await disconnect();
  const port = await navigator.serial.requestPort();
  const transport = new Transport(port, false);
  const loader = new ESPLoader({ transport, baudrate: 460800, terminal: { clean() {}, write: t => log(t), writeLine: t => log(t) } });
  try {
    log('connecting (if it hangs: hold BOOT, tap RESET, let go of BOOT)…');
    log('chip: ' + await loader.main());
    const r = await fetch(`/api/micropython/${board}.bin`);
    if (!r.ok) throw new Error('could not get MicroPython: ' + await r.text());
    const data = new Uint8Array(await r.arrayBuffer());
    log(`writing ${r.headers.get('X-Firmware') || 'MicroPython'} (${(data.length / 1024).toFixed(0)} kB), erasing the flash first…`);
    await loader.writeFlash({ fileArray: [{ data, address: 0 }], flashSize: 'keep', flashMode: 'keep', flashFreq: 'keep', eraseAll: true, compress: true,
      reportProgress: (i, done, total) => progress(done / total) });
    // An RTS reset over the S3's built-in USB (USB-Serial/JTAG) lands it back in the ROM bootloader ("waiting for download"),
    // and Upload then finds no MicroPython. Python esptool's --after watchdog-reset does this instead; esptool-js has no
    // watchdog reset for the S3, so write the RTC watchdog registers here (same values as esptool).
    if (loader.chip.CHIP_NAME === 'ESP32-S3') {
      log('restarting through the RTC watchdog…');
      const base = 0x60008000, wkey = 0x50D83AA1;
      await loader.writeReg(base + 0xB0, wkey);                                   // WDTWPROTECT: unlock
      await loader.writeReg(base + 0x9C, 2000);                                   // WDTCONFIG1: stage 0 timeout
      await loader.writeReg(base + 0x98, (1 << 31) | (5 << 28) | (1 << 8) | 2);  // WDTCONFIG0: enable, stage 0 = system reset
      await loader.writeReg(base + 0xB0, 0);                                      // lock
      await new Promise(r => setTimeout(r, 500));
    } else await loader.after('hard_reset');
    log('MicroPython is on the board. It restarts as a new USB device: pick it again for Upload.');
  } finally { try { await transport.disconnect(); } catch {} }
}

// b'...' literal for MicroPython
const pyBytes = u8 => "b'" + Array.from(u8, b => b >= 32 && b < 127 && b !== 39 && b !== 92 ? String.fromCharCode(b) : '\\x' + b.toString(16).padStart(2, '0')).join('') + "'";

export async function uploadFiles(files, log, progress) {
  await disconnect();
  const port = await navigator.serial.requestPort();
  await port.open({ baudRate: 115200 });
  const o = open = { port, reader: port.readable.getReader(), writer: port.writable.getWriter(), stop: false };
  const dec = new TextDecoder(); let buf = '', monitor = false, line = '';
  (async () => {   // read everything; while monitoring, hand it to log() line by line
    try {
      while (!o.stop) {
        const { value, done } = await o.reader.read(); if (done) break;
        const t = dec.decode(value, { stream: true });
        if (!monitor) { buf += t; continue; }
        line += t; const parts = line.split(/\r?\n/); line = parts.pop(); for (const p of parts) log(p);
      }
    } catch (e) { if (!o.stop) log('serial: ' + e.message); }
  })();
  const write = s => o.writer.write(typeof s === 'string' ? new TextEncoder().encode(s) : s);
  const until = async (s, ms = 5000) => {
    const t = Date.now();
    while (!buf.includes(s)) {
      if (buf.includes('waiting for download')) throw new Error('the board is in its bootloader (download mode), not running MicroPython: unplug it and plug it back in (without holding BOOT), then Upload again and pick the new port');
      if (Date.now() - t > ms) throw new Error(`the board did not answer (waiting for ${JSON.stringify(s)}; got ${JSON.stringify(buf.slice(-120))})`); await new Promise(r => setTimeout(r, 10)); }
    const i = buf.indexOf(s) + s.length, before = buf.slice(0, i - s.length); buf = buf.slice(i); return before;
  };
  const exec = async code => {   // raw REPL: code, Ctrl-D -> "OK" stdout \x04 stderr \x04 ">"
    await write(code); await write('\x04'); await until('OK');
    await until('\x04', 15000); const err = await until('\x04'); await until('>');
    if (err.trim()) throw new Error(err.trim());
  };
  try {
    await write('\r\x03\x03'); await new Promise(r => setTimeout(r, 300)); buf = '';
    await write('\x01'); await until('raw REPL; CTRL-B to exit\r\n>');
    const names = Object.keys(files), total = names.reduce((n, k) => n + new TextEncoder().encode(files[k]).length, 0); let done = 0;
    for (const name of names) {
      const data = new TextEncoder().encode(files[name]);
      log(`writing ${name} (${data.length} bytes)`);
      await exec(`f=open(${JSON.stringify(name)},'wb')\nw=f.write`);
      for (let i = 0; i < data.length; i += 256) { await exec(`w(${pyBytes(data.subarray(i, i + 256))})`); done += Math.min(256, data.length - i); progress(done / total); }
      await exec('f.close()');
    }
    await write('\x02');   // leave the raw REPL
    monitor = true; await new Promise(r => setTimeout(r, 100));
    log('uploaded; restarting the board (what it prints follows)');
    await write('\x04');   // soft reset: boot.py, main.py
  } catch (e) { await disconnect(); throw e; }
}
