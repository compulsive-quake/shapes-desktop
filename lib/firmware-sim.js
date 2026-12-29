// Firmware emulator: runs a project's MicroPython firmware (projects/<slug>/firmware/*.py, the very files that get
// flashed) on MicroPython's WebAssembly build, against the hardware in wiring.json. No DOM: the Software tab runs it in a
// Web Worker (viewer/sim-worker.js), `node lib/firmware.js run <slug>` runs it in node.
//
// The firmware sees the real MicroPython API (machine.Pin / PWM / ADC / SPI, network.WLAN, time, asyncio, files) and
// the pins are the ESP32's GPIO numbers wired in wiring.json. Every wired part with a model below is emulated at the pin:
//   servo    PWM on its signal pin -> angle (500..2500 us over `range` deg), moves at `speed` deg/s, stops at the
//            mechanical stops in sim.json, draws current (more when moving, a lot when pushing against a stop)
//   acs712   analog current sensor in a servo's supply (the servo wired to its IP- pin): 2.5 V + 0.185 V/A on its OUT pin
//   buttons  every pin wired to a GPIO is a switch to GND (pull-up input reads 0 while pressed)
//   st7789   SPI LCD: decodes the command stream (CASET/RASET/RAMWR/MADCTL/INVON/SLPOUT/DISPON) into a 240x320 GRAM,
//            shows the top 240 rows like the 240x240 panel does, colors inverted unless INVON (IPS panels need it)
// shortcut: models are picked by library component id (MODELS); add an entry when a project uses a new kind of part.
//
// projects/<slug>/firmware/sim.json (optional, never flashed) gives the mechanics around the electronics:
//   { "servos": { "<wiring part id>": { "joint": "<assembly part id>", "sign": 1, "offset": 0, "stops": [lo, hi],
//                 "range": 270, "speed": 375 } },
//     "buttons": { "<part>.<pin>": { "joint": "<assembly part id>", "value": 0.55 } },
//     "displays": { "<wiring part id>": { "rotate": 180 } } }   (how the panel sits as you look at it: 0 / 90 / 180 / 270)
// joint value = sign * servo angle + offset (the horn's spline position); stops are in joint degrees.
import { normalizeWiring, wireActive } from './wiring-core.js';

const MODELS = { 'miuzei-ms24-servo': 'servo', 'acs712-05b': 'acs712', 'koobook-5way-joystick': 'buttons', 'nulllab-swift-lcd-13': 'st7789' };
const ADC_FULL = [0.95, 1.25, 1.75, 3.1];   // ESP32-S3 ADC full scale (V) at 0 / 2.5 / 6 / 11 dB

// The Python side: machine, network and asyncio.run, written over the JS functions in `_hw`.
const PY = String.raw`
import sys, _hw, uctypes, asyncio
def _pid(p): return p if isinstance(p, int) else p.id
class Pin:
    IN = 1; OUT = 3; OPEN_DRAIN = 7; PULL_UP = 2; PULL_DOWN = 1; IRQ_RISING = 1; IRQ_FALLING = 2
    def __init__(s, id, mode=-1, pull=-1, value=None, **k):
        s.id = id; s.init(mode, pull, value)
    def init(s, mode=-1, pull=-1, value=None, **k):
        _hw.pin_init(s.id, mode, pull)
        if value is not None: s.value(value)
    def value(s, v=None):
        if v is None: return _hw.pin_get(s.id)
        _hw.pin_set(s.id, 1 if v else 0)
    __call__ = value
    def on(s): s.value(1)
    def off(s): s.value(0)
    def irq(s, handler=None, trigger=3, **k): _hw.pin_irq(s.id, (lambda: handler(s)) if handler else None, trigger)
class PWM:
    def __init__(s, pin, freq=5000, duty=None, duty_u16=None, duty_ns=None, **k):
        s.p = _pid(pin); s.f = freq; s.ns = 0
        # like the real ESP32-S3 on MicroPython 1.29: duty_ns in the constructor raises (the method works)
        if duty_ns is not None: raise RuntimeError('PWM is inactive')
        elif duty_u16 is not None: s.duty_u16(duty_u16)
        elif duty is not None: s.duty(duty)
        else: s._set()
    def _set(s): _hw.pwm(s.p, s.f, s.ns)
    def init(s, freq=None, duty_u16=None, duty_ns=None, **k):
        if freq: s.f = freq
        if duty_ns is not None: s.ns = int(duty_ns)
        elif duty_u16 is not None: s.ns = int(duty_u16 * 1e9 / s.f / 65535)
        s._set()
    def freq(s, f=None):
        if f is None: return s.f
        s.f = f; s._set()
    def duty_ns(s, ns=None):
        if ns is None: return s.ns
        s.ns = int(ns); s._set()
    def duty_u16(s, d=None):
        if d is None: return int(s.ns * s.f * 65535 / 1e9)
        s.ns = int(d * 1e9 / s.f / 65535); s._set()
    def duty(s, d=None):
        if d is None: return s.duty_u16() >> 6
        s.duty_u16(d << 6)
    def deinit(s): s.ns = 0; s._set()
class ADC:
    ATTN_0DB = 0; ATTN_2_5DB = 1; ATTN_6DB = 2; ATTN_11DB = 3; WIDTH_12BIT = 3
    def __init__(s, pin, atten=0, **k): s.p = _pid(pin); s.a = atten
    def init(s, atten=None, **k):
        if atten is not None: s.a = atten
    def atten(s, a): s.a = a
    def width(s, w): pass
    def read_uv(s): return int(_hw.adc(s.p, s.a) * 1e6)
    def read_u16(s): return int(_hw.adc(s.p, s.a) / _hw.adc_full(s.a) * 65535)
    def read(s): return s.read_u16() >> 4
class SPI:
    MSB = 0; LSB = 1
    def __init__(s, id=1, baudrate=1000000, sck=None, mosi=None, miso=None, **k): s.init(baudrate, sck=sck, mosi=mosi)
    def init(s, baudrate=1000000, sck=None, mosi=None, **k):
        if sck is not None: s.sck = _pid(sck)
        if mosi is not None: s.mosi = _pid(mosi)
    def write(s, buf):
        if len(buf): _hw.spi(s.sck, s.mosi, uctypes.addressof(buf), len(buf))
    def deinit(s): pass
class I2C:
    def __init__(s, *a, **k): pass
    def scan(s): return []
    def _no(s, *a, **k): raise OSError(19)   # ENODEV: no I2C parts are emulated yet
    readfrom = writeto = readfrom_mem = writeto_mem = readfrom_into = readfrom_mem_into = _no
SoftI2C = I2C
def freq(f=None): return 240000000
def reset(): _hw.reset(); raise SystemExit
soft_reset = reset
def unique_id(): return b'\x10\x20\x30\x40\x50\x60'
def idle(): pass
def reset_cause(): return 1
`;
const PY_NETWORK = String.raw`
import _hw
STA_IF = 0; AP_IF = 1; AUTH_OPEN = 0; AUTH_WPA2_PSK = 3; STAT_IDLE = 1000; STAT_GOT_IP = 1010
class WLAN:
    _cfg = [{}, {'essid': 'ESP_SIM'}]; _on = [False, False]
    def __init__(s, i=0): s.i = i
    def active(s, v=None):
        if v is None: return WLAN._on[s.i]
        WLAN._on[s.i] = bool(v); _hw.wifi(s.i, WLAN._on[s.i], WLAN._cfg[s.i].get('essid', ''))
    def config(s, *a, **k):
        if a: return {'mac': b'\x10\x20\x30\x40\x50\x60'}.get(a[0], WLAN._cfg[s.i].get(a[0]))
        WLAN._cfg[s.i].update(k); _hw.wifi(s.i, WLAN._on[s.i], WLAN._cfg[s.i].get('essid', ''))
    def ifconfig(s, *a): return ('192.168.4.1', '255.255.255.0', '192.168.4.1', '192.168.4.1') if s.i else ('0.0.0.0',) * 4
    def isconnected(s): return False   # shortcut: no network is emulated (no clients join the AP, STA never connects)
    def status(s, *a): return [] if a else STAT_IDLE
    def connect(s, *a, **k): pass
    def disconnect(s): pass
    def scan(s): return []
`;

const gpioOf = pin => { const m = /GP(\d+)/.exec(pin.label) || /^gpio(\d+)$/.exec(pin.id); return m ? +m[1] : null; };

export async function createDevice({ loadMicroPython, wiring, components, sim = {}, files = {}, flash = {}, print = () => {}, onReset = () => {} }) {
  const d = normalizeWiring(wiring, components);
  const mcu = d.parts.find(p => p.comp.category === 'mcu');
  if (!mcu) throw new Error('wiring.json has no MCU part');
  const wires = d.wires.filter(w => wireActive(w, d, true));
  // what each part pin is wired to: "part.pin" -> GPIO number (direct wire to the MCU) and to other part pins
  const gpio = new Map(), links = new Map();
  const add = (k, v) => { if (!links.has(k)) links.set(k, []); links.get(k).push(v); };
  for (const w of wires) {
    const a = w.from.join('.'), b = w.to.join('.'); add(a, b); add(b, a);
    for (const [x, y] of [[w.from, w.to], [w.to, w.from]]) if (x[0] === mcu.id) { const n = gpioOf(mcu.comp.pins.find(q => q.id === x[1])); if (n != null) gpio.set(y.join('.'), n); }
  }
  const pins = new Map();   // GPIO -> { mode, pull, out, irq, trigger }
  const pin = n => { if (!pins.has(n)) pins.set(n, { mode: -1, pull: -1, out: 0, irq: null, trigger: 3 }); return pins.get(n); };
  const pwm = new Map();    // GPIO -> { freq, ns }
  const t0 = performance.now(), now = () => performance.now() - t0;

  // ---- the parts ----
  const servos = [], sensors = [], buttons = [], displays = [];
  for (const p of d.parts) {
    if (p.off) continue;
    const kind = MODELS[p.component], g = id => gpio.get(p.id + '.' + id);
    if (kind === 'servo') {
      const c = sim.servos?.[p.id] || {};
      servos.push({ id: p.id, name: p.name, sig: g('sig'), joint: c.joint || null, sign: c.sign ?? 1, offset: c.offset ?? 0, stops: c.stops || null,
        range: c.range ?? 270, speed: c.speed ?? 375, deg: 0, v: 0, amps: 0, pulse: 0, pushing: false });
    } else if (kind === 'acs712') {
      sensors.push({ id: p.id, out: g('out'), servo: (links.get(p.id + '.ipn') || []).map(k => k.split('.')[0]).find(id => d.parts.find(q => q.id === id && MODELS[q.component] === 'servo')) });
    } else if (kind === 'buttons') {
      for (const q of p.comp.pins) if (g(q.id) != null) buttons.push({ id: p.id + '.' + q.id, part: p.id, partName: p.name || p.comp.name || p.id, pin: q.id, label: q.label, gpio: g(q.id), down: false, joint: sim.buttons?.[p.id + '.' + q.id] });
    } else if (kind === 'st7789') {
      displays.push({ id: p.id, name: p.name || p.comp.name || p.id, w: 240, h: 240, rotate: sim.displays?.[p.id]?.rotate || 0, dc: g('dc'), cs: g('cs'), sck: g('scl'), mosi: g('sda'), ...st7789() });
    }
  }
  for (const s of servos) s.deg = 0;
  const servoBy = id => servos.find(s => s.id === id);
  const limits = s => {   // servo-angle limits from its own travel and the mechanical stops (joint degrees)
    let lo = -s.range / 2 - 3, hi = s.range / 2 + 3;
    if (s.stops) { const a = (s.stops[0] - s.offset) / s.sign, b = (s.stops[1] - s.offset) / s.sign; lo = Math.max(lo, Math.min(a, b)); hi = Math.min(hi, Math.max(a, b)); }
    return [lo, hi];
  };

  // ---- physics, advanced to "now" whenever the firmware reads something and on a timer ----
  let last = 0;
  function step() {
    const t = now(), dt = Math.min(0.1, (t - last) / 1000); last = t; if (dt <= 0) return;
    for (const s of servos) {
      const p = pwm.get(s.sig), us = p && p.freq ? p.ns / 1000 : 0;
      s.pulse = us >= 400 && us <= 2700 && p.freq >= 40 && p.freq <= 400 ? us : 0;   // no valid pulse: the servo goes limp
      if (!s.pulse) { s.amps = 0.01; s.pushing = false; s.v = 0; continue; }
      const target = (s.pulse - 1500) / 1000 * (s.range / 2), [lo, hi] = limits(s);
      const was = s.deg, move = Math.max(-s.speed * dt, Math.min(s.speed * dt, target - s.deg));
      s.deg = Math.max(lo, Math.min(hi, s.deg + move));
      s.v += (Math.abs(s.deg - was) / dt - s.v) * Math.min(1, dt / 0.05);   // speed seen over ~50 ms: steps can be 1 ms apart
      const v = s.v, err = Math.abs(target - s.deg);
      s.pushing = err > 0.5 && (s.deg <= lo + 1e-6 || s.deg >= hi - 1e-6);
      s.amps = 0.03 + (v > 1 ? 0.2 + 0.5 * v / s.speed : 0) + (s.pushing ? Math.min(2.6, 0.6 * err) : err > 0.3 ? 0.05 : 0);
    }
  }
  const noise = () => (Math.random() - 0.5) * 0.02;
  function adc(n, atten) {
    step();
    const s = sensors.find(s => s.out === n); let v = 0;
    if (s) v = 2.5 + 0.185 * ((servoBy(s.servo)?.amps || 0) + noise() * 2);
    return Math.max(0, Math.min(ADC_FULL[atten] ?? 0.95, v));
  }
  function pinGet(n) {
    const b = buttons.find(b => b.gpio === n), q = pin(n);
    if (b) return b.down ? 0 : q.pull === 2 ? 1 : 0;   // a switch to GND: floating (reads 0) without the pull-up
    return q.out;
  }

  // ---- ST7789 ----
  function st7789() { return { ram: new Uint16Array(240 * 320), madctl: 0, inv: false, on: false, sleep: true, x0: 0, x1: 239, y0: 0, y1: 319, cx: 0, cy: 0, cmd: 0, args: [], half: -1, dirty: true }; }
  function spi(sck, mosi, bytes) {
    for (const L of displays) {
      if (L.sck !== sck || L.mosi !== mosi) continue;
      if (L.cs != null && pin(L.cs).out) continue;   // not selected
      if (!pin(L.dc).out) { for (const b of bytes) lcdCmd(L, b); continue; }
      if (L.cmd === 0x2c || L.cmd === 0x3c) { lcdPixels(L, bytes); continue; }
      for (const b of bytes) {
        L.args.push(b); const a = L.args;
        if (L.cmd === 0x2a && a.length === 4) { L.x0 = a[0] << 8 | a[1]; L.x1 = a[2] << 8 | a[3]; }
        if (L.cmd === 0x2b && a.length === 4) { L.y0 = a[0] << 8 | a[1]; L.y1 = a[2] << 8 | a[3]; }
        if (L.cmd === 0x36 && a.length === 1) L.madctl = a[0];
      }
    }
  }
  function lcdCmd(L, c) {
    L.cmd = c; L.args = []; L.half = -1;
    if (c === 0x01) Object.assign(L, st7789(), { ram: L.ram.fill(0) });
    else if (c === 0x11) L.sleep = false; else if (c === 0x10) L.sleep = true;
    else if (c === 0x29) L.on = true; else if (c === 0x28) L.on = false;
    else if (c === 0x21) L.inv = true; else if (c === 0x20) L.inv = false;
    else if (c === 0x2c) { L.cx = L.x0; L.cy = L.y0; }
    L.dirty = true;
  }
  function lcdPixels(L, bytes) {
    const mv = L.madctl & 0x20, mx = L.madctl & 0x40, my = L.madctl & 0x80;
    let i = 0;
    if (L.half >= 0) { put(L.half << 8 | bytes[0]); i = 1; L.half = -1; }
    for (; i + 1 < bytes.length; i += 2) put(bytes[i] << 8 | bytes[i + 1]);
    if (i < bytes.length) L.half = bytes[i];
    L.dirty = true;
    function put(v) {
      let col = mv ? L.cy : L.cx, row = mv ? L.cx : L.cy;
      if (mx) col = (mv ? 319 : 239) - col;
      if (my) row = (mv ? 239 : 319) - row;
      if (mv) [col, row] = [row, col];   // shortcut: MV handled as a plain swap after mirroring, fine for the four rotations
      if (col >= 0 && col < 240 && row >= 0 && row < 320) L.ram[row * 240 + col] = v;
      if (++L.cx > L.x1) { L.cx = L.x0; if (++L.cy > L.y1) L.cy = L.y0; }
    }
  }
  function frame(L) {   // RGBA of what the panel shows (the top 240 rows of the controller's 240x320 memory)
    const out = new Uint8ClampedArray(240 * 240 * 4), lit = L.on && !L.sleep;
    for (let i = 0; i < 240 * 240; i++) {
      const x = i % 240, y = (i - x) / 240, r = L.rotate;
      let v = lit ? L.ram[r === 180 ? 57599 - i : r === 90 ? x * 240 + 239 - y : r === 270 ? (239 - x) * 240 + y : i] : 0; if (lit && !L.inv) v = ~v & 0xffff;
      out[i * 4] = (v >> 11) << 3 | v >> 13; out[i * 4 + 1] = (v >> 5 & 63) << 2 | (v >> 9 & 3); out[i * 4 + 2] = (v & 31) << 3 | (v >> 2 & 7); out[i * 4 + 3] = 255;
    }
    return out;
  }

  // ---- MicroPython ----
  let wifi = [];
  const mp = await loadMicroPython({ heapsize: 2 * 1024 * 1024, stdout: s => print(s, 'out'), stderr: s => print(s, 'err') });
  const heap = () => mp._module.HEAPU8;
  mp.registerJsModule('_hw', {
    pin_init(n, mode, pull) { const q = pin(n); if (mode !== -1) q.mode = mode; if (pull !== -1) q.pull = pull; },
    pin_get: n => pinGet(n),
    pin_set(n, v) { pin(n).out = v; },
    pin_irq(n, fn, trigger) { const q = pin(n); q.irq = fn || null; q.trigger = trigger; },
    pwm(n, freq, ns) { step(); pwm.set(n, { freq, ns }); },
    adc, adc_full: a => ADC_FULL[a] ?? 0.95,
    spi(sck, mosi, addr, len) { spi(sck, mosi, heap().subarray(addr, addr + len)); },
    wifi(i, on, essid) { wifi[i] = on ? essid : ''; },
    reset() { onReset(); },
  });
  mp.FS.mkdir('/flash');
  for (const [name, text] of Object.entries({ ...flash, ...files })) mp.FS.writeFile('/flash/' + name, text);
  mp.FS.mkdir('/lib'); mp.FS.writeFile('/lib/machine.py', PY); mp.FS.writeFile('/lib/network.py', PY_NETWORK);
  const timer = setInterval(step, 10);

  return {
    buttons: buttons.map(b => ({ id: b.id, label: b.label, part: b.part, partName: b.partName, pin: b.pin })),
    displays: displays.map(L => ({ id: L.id, name: L.name, w: L.w, h: L.h })),
    async start() {
      // like the board: boot.py, then main.py. asyncio.run returns at once here: the tasks run on the JS event loop.
      await mp.runPythonAsync(`import sys, os, asyncio\nsys.path[:0] = ['/flash', '/lib']\nos.chdir('/flash')\nasyncio.run = lambda c: asyncio.create_task(c)`);
      for (const f of ['boot.py', 'main.py']) if (f in files) {
        try { await mp.runPythonAsync(`import ${f.slice(0, -3)}`); } catch (e) { print(String(e.message || e).replace(/^PythonError: /, ''), 'err'); }
      }
    },
    press(id, down) {
      const b = buttons.find(b => b.id === id); if (!b || b.down === down) return;
      b.down = down; const q = pin(b.gpio), rising = !down;   // pressed pulls the line low
      if (q.irq && (q.trigger & (rising ? 1 : 2))) try { q.irq(); } catch (e) { print(String(e.message || e), 'err'); }
    },
    state() {
      step();
      const joints = {};
      for (const s of servos) if (s.joint) joints[s.joint] = s.sign * s.deg + s.offset;
      for (const b of buttons) if (b.joint) joints[b.joint.joint] = b.down ? b.joint.value ?? 1 : 0;
      return { t: now(), joints, wifi: wifi.filter(Boolean), buttons: buttons.filter(b => b.down).map(b => b.id),
        servos: servos.map(s => ({ id: s.id, name: s.name, gpio: s.sig, pulse: Math.round(s.pulse), deg: +s.deg.toFixed(1), amps: +s.amps.toFixed(2), pushing: s.pushing, joint: s.joint, limits: limits(s).map(v => +v.toFixed(1)) })) };
    },
    frame(i = 0, force) { const L = displays[i]; if (!L || (!L.dirty && !force)) return null; L.dirty = false; return frame(L); },
    flash() {   // files the firmware wrote (settings): kept across restarts like the real flash
      const out = {};
      for (const n of mp.FS.readdir('/flash')) if (n !== '.' && n !== '..' && !(n in files) && mp.FS.isFile(mp.FS.stat('/flash/' + n).mode)) out[n] = mp.FS.readFile('/flash/' + n);
      return out;
    },
    stop() { clearInterval(timer); },
  };
}
