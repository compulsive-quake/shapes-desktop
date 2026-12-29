// Hardware checks for a real board, made from the project's wiring.json: MicroPython code that the board bridge
// (viewer/bridge.js -> bridge/shapes_bridge.py) runs on the board through its raw REPL. Each check prints plain lines
// meant for a person (and the chat agent) to read. The firmware is stopped while a check runs and restarted after.
//
//   checkCode(slug, which, { seconds }) -> { name, about, code, timeout }
//   which: info    MicroPython, chip, reset cause, temperature, memory, the files on the board vs the project's firmware/
//          pins    every MCU pin the wiring uses: wire, what the pin reads now, pull-up level (finds shorts to GND / 3V3)
//          inputs  watches the input pins (joystick, buttons) for <seconds> (default 10): press each one while it runs
//          lcd     ST7789 displays: full-screen red, green, blue, white, then four bands, top to bottom in that order
//          pwm     the PWM pins (servos): pulse width and rate measured on the pin itself, without changing anything
//          adc     analog inputs (current sensors): average voltage
//          i2c     scans every I2C bus in the wiring
//          all     info, pins, pwm, adc and i2c (the ones that need no one at the board)
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { loadWiring } from './wiring.js';
import { wireActive } from './wiring-core.js';
import { firmwareFiles } from './firmware.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const CHECKS = ['info', 'pins', 'inputs', 'lcd', 'pwm', 'adc', 'i2c', 'all'];
const gpioOf = pin => { const m = /GP(?:IO)?(\d+)/.exec(pin?.label || '') || /^gpio(\d+)$/.exec(pin?.id || ''); return m ? +m[1] : null; };
const py = v => JSON.stringify(JSON.stringify(v));   // a Python string literal holding JSON (json.loads on the board)

// What the MCU's pins are wired to: [{ gpio, pin, other: "part.pin", part, comp, wire }]
export function boardPins(slug) {
  const dir = join(root, 'projects', slug);
  if (!slug || !existsSync(dir)) throw new Error(`no project "${slug}"`);
  const w = loadWiring(dir), d = w.diagram;
  const mcu = d.parts.find(p => p.comp.category === 'mcu');
  if (!mcu) throw new Error('wiring.json has no MCU part');
  const out = [];
  for (const wire of d.wires.filter(x => wireActive(x, d, true))) {
    for (const [a, b] of [[wire.from, wire.to], [wire.to, wire.from]]) {
      if (a[0] !== mcu.id || b[0] === mcu.id) continue;
      const pin = mcu.comp.pins.find(q => q.id === a[1]), part = d.parts.find(p => p.id === b[0]);
      out.push({ gpio: gpioOf(pin), mcuPin: pin?.label || a[1], other: b.join('.'), part, otherPin: b[1], wire, warn: pin?.warn || '' });
    }
  }
  return { dir, mcu, pins: out, diagram: d };
}

const PRELUDE = `
import time, json, machine, gc
from machine import Pin
def _t(): return time.ticks_ms()
`;

function info(slug, dir) {
  const files = firmwareFiles(dir), want = {};
  for (const [n, text] of Object.entries(files)) want[n] = createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');
  return `
import os, sys
try:
    import esp32; _temp = '%.0f C' % esp32.mcu_temperature()
except Exception: _temp = '?'
print('MicroPython', '.'.join(str(x) for x in sys.implementation.version[:3]), 'on', sys.implementation._machine)
print('CPU %d MHz, chip temperature %s, reset cause %s' % (machine.freq() // 1000000, _temp, {1: 'power on', 2: 'hard reset', 3: 'watchdog', 4: 'deep sleep', 5: 'soft reset'}.get(machine.reset_cause(), machine.reset_cause())))
gc.collect(); _s = os.statvfs('/')
print('RAM free %d kB, flash filesystem %d kB free of %d kB' % (gc.mem_free() // 1024, _s[0] * _s[3] // 1024, _s[0] * _s[2] // 1024))
want = json.loads(${py(want)})
import hashlib, binascii
have = {}
for e in os.ilistdir('/'):
    if e[1] & 0x4000: have[e[0]] = None; continue
    h = hashlib.sha256()
    with open(e[0], 'rb') as f:
        while True:
            b = f.read(1024)
            if not b: break
            h.update(b)
    have[e[0]] = binascii.hexlify(h.digest()).decode()
print('files on the board:', ', '.join(sorted(k + ('/' if v is None else '') for k, v in have.items())) or 'none')
if not want: print('the project has no firmware/ files to compare with')
else:
    same = [n for n in want if have.get(n) == want[n]]
    diff = [n for n in want if n in have and have[n] != want[n]]
    miss = [n for n in want if n not in have]
    print('firmware vs the project working copy: %d same%s%s' % (len(same), ', DIFFERENT: ' + ', '.join(diff) if diff else '', ', MISSING on the board: ' + ', '.join(miss) if miss else ''))
    if 'main.py' in miss: print('!! no main.py on the board: nothing runs at start-up (upload the firmware)')
`;
}

function pins(list) {
  const rows = list.filter(p => p.gpio != null && p.wire.kind !== 'pwm').map(p => ({ g: p.gpio, name: `${p.mcuPin} -> ${p.other}`, kind: p.wire.kind }));
  return `
rows = json.loads(${py(rows)})
print('pin levels (floating = no pull: what the wire holds it at; pull-up / pull-down: 1 then 0 is normal for an open input):')
for r in rows:
    if r['kind'] in ('spi',):
        print('  %-34s GP%-2d SPI line, skipped' % (r['name'], r['g'])); continue
    p = Pin(r['g'], Pin.IN); f = p.value()
    p.init(Pin.IN, Pin.PULL_UP); time.sleep_ms(2); u = p.value()
    p.init(Pin.IN, Pin.PULL_DOWN); time.sleep_ms(2); d = p.value()
    p.init(Pin.IN, Pin.PULL_UP)
    note = 'ok (open, nothing driving it)' if (u, d) == (1, 0) else 'held LOW (pressed, or shorted to GND)' if (u, d) == (0, 0) else 'held HIGH (driven, or shorted to 3V3)' if (u, d) == (1, 1) else 'odd'
    print('  %-34s GP%-2d float %d, pull-up %d, pull-down %d: %s' % (r['name'], r['g'], f, u, d, note))
`;
}

function inputs(list, seconds) {
  const rows = list.filter(p => p.gpio != null && (p.part?.comp.category === 'input' || p.wire.kind === 'gpio') && !['pwm', 'spi', 'analog'].includes(p.wire.kind)).map(p => ({ g: p.gpio, name: p.other, warn: p.warn }));
  return `
rows = json.loads(${py(rows)})
if not rows: print('no input pins in the wiring')
else:
    ps = [(r, Pin(r['g'], Pin.IN, Pin.PULL_UP)) for r in rows]
    print('watching %d inputs for ${seconds} s (pull-ups on; a press reads 0). Press each one now.' % len(ps))
    last = {r['name']: p.value() for r, p in ps}; seen = {r['name']: 0 for r in rows}
    for r, p in ps:
        if last[r['name']] == 0: print('  %s (GP%d) is LOW from the start: held down, or shorted to GND' % (r['name'], r['g']))
    t0 = _t()
    while time.ticks_diff(_t(), t0) < ${Math.round(seconds * 1000)}:
        for r, p in ps:
            v = p.value()
            if v != last[r['name']]:
                last[r['name']] = v
                if v == 0: seen[r['name']] += 1
                print('  %5.2f s  %-12s %s' % (time.ticks_diff(_t(), t0) / 1000, r['name'], 'pressed' if v == 0 else 'released'))
        time.sleep_ms(5)
    print('presses:', ', '.join('%s %d' % (k, v) for k, v in seen.items()))
    never = [k for k, v in seen.items() if v == 0]
    if never: print('never pressed (or not wired / wrong pin):', ', '.join(never))
`;
}

function lcd(list) {
  const by = new Map();
  for (const p of list) if (p.part?.comp.category === 'display' && p.gpio != null) { if (!by.has(p.part.id)) by.set(p.part.id, { name: p.part.name }); by.get(p.part.id)[p.otherPin] = p.gpio; }
  const shows = [...by.values()].filter(x => x.scl != null && x.sda != null && x.dc != null);
  return `
from machine import SPI
shows = json.loads(${py(shows)})
if not shows: print('no SPI display (scl, sda, dc wired to GPIOs) in the wiring')
for s in shows:
    print('%s: SCK GP%d, MOSI GP%d, DC GP%d, CS %s, RES %s' % (s['name'], s['scl'], s['sda'], s['dc'], 'GP%d' % s['cs'] if 'cs' in s else 'not wired (tied low?)', 'GP%d' % s['res'] if 'res' in s else 'not wired (pulled up on the board?)'))
    spi = SPI(1, baudrate=10000000, polarity=1, phase=1, sck=Pin(s['scl']), mosi=Pin(s['sda']))
    dc = Pin(s['dc'], Pin.OUT, value=1); cs = Pin(s['cs'], Pin.OUT, value=1) if 'cs' in s else None
    if 'res' in s:
        r = Pin(s['res'], Pin.OUT, value=1); time.sleep_ms(5); r(0); time.sleep_ms(20); r(1); time.sleep_ms(120)
    def cmd(c, d=None):
        if cs: cs(0)
        dc(0); spi.write(bytes([c]))
        if d: dc(1); spi.write(d)
        if cs: cs(1)
    cmd(0x01); time.sleep_ms(150); cmd(0x11); time.sleep_ms(120)
    cmd(0x3A, b'\\x55'); cmd(0x36, b'\\x00'); cmd(0x21); cmd(0x13); cmd(0x29); time.sleep_ms(50)
    # the whole 240 x 320 controller memory, so a 240 x 240 panel shows it whatever its row offset
    def fill(rows):   # rows: [(n, color)] top to bottom, 320 rows in all
        cmd(0x2A, b'\\x00\\x00\\x00\\xef'); cmd(0x2B, b'\\x00\\x00\\x01\\x3f')
        if cs: cs(0)
        dc(0); spi.write(b'\\x2c'); dc(1)
        for n, c in rows:
            line = bytes([c >> 8, c & 255]) * 240
            for _ in range(n): spi.write(line)
        if cs: cs(1)
    for name, c in (('red', 0xF800), ('green', 0x07E0), ('blue', 0x001F), ('white', 0xFFFF)):
        fill([(320, c)]); print('  showing', name); time.sleep_ms(1200)
    fill([(80, 0)] + [(60, c) for c in (0xF800, 0x07E0, 0x001F, 0xFFFF)])
    print('  now four bands: red, green, blue, white from the top (upside down if the panel is turned; nothing at all = no data reaches it: check SCK/MOSI/DC, CS, the common GND)')
`;
}

function pwm(list) {
  const rows = list.filter(p => p.gpio != null && (p.wire.needs === 'pwm' || p.wire.kind === 'pwm')).map(p => ({ g: p.gpio, name: p.other }));
  return `
rows = json.loads(${py(rows)})
if not rows: print('no PWM pins in the wiring')
for r in rows:
    p = Pin(r['g'])   # no mode: leaves the PWM output as the firmware set it
    try:
        hi = machine.time_pulse_us(p, 1, 60000); lo = machine.time_pulse_us(p, 0, 60000)
    except Exception as e:
        hi = lo = -3
    if hi > 0 and lo > 0: print('  %-12s GP%-2d %d us pulse every %.1f ms (%.0f Hz)%s' % (r['name'], r['g'], hi, (hi + lo) / 1000, 1e6 / (hi + lo), '' if 400 <= hi <= 2700 else ': not a servo pulse'))
    elif hi == -2 or lo == -2 or hi == -1: print('  %-12s GP%-2d no pulses (stays %s): the servo is limp / not driven' % (r['name'], r['g'], 'high' if p.value() else 'low'))
    else: print('  %-12s GP%-2d could not measure' % (r['name'], r['g']))
`;
}

function adc(list) {
  const rows = list.filter(p => p.gpio != null && (p.wire.needs === 'adc' || p.wire.kind === 'analog')).map(p => ({ g: p.gpio, name: p.other, label: p.wire.label }));
  return `
from machine import ADC
rows = json.loads(${py(rows)})
if not rows: print('no analog inputs in the wiring')
for r in rows:
    a = ADC(Pin(r['g']), atten=ADC.ATTN_11DB); v = sum(a.read_uv() for _ in range(32)) / 32 / 1e6
    print('  %-12s GP%-2d %.3f V  (%s)' % (r['name'], r['g'], v, r['label']))
`;
}

function i2c(list) {
  const buses = new Map();
  for (const p of list) if (p.gpio != null && (p.wire.needs === 'i2c' || /^(sda|scl)$/i.test(p.otherPin) && p.wire.kind !== 'spi')) {
    if (!buses.has(p.part.id)) buses.set(p.part.id, { name: p.part.name }); buses.get(p.part.id)[p.otherPin.toLowerCase()] = p.gpio;
  }
  const rows = [...buses.values()].filter(b => b.sda != null && b.scl != null);
  return `
from machine import SoftI2C
rows = json.loads(${py(rows)})
if not rows: print('no I2C devices in the wiring')
for r in rows:
    found = SoftI2C(scl=Pin(r['scl']), sda=Pin(r['sda']), freq=100000).scan()
    print('  %s (SDA GP%d, SCL GP%d): %s' % (r['name'], r['sda'], r['scl'], ', '.join(hex(a) for a in found) or 'nothing answers (wiring, power, pull-ups?)'))
`;
}

export function checkCode(slug, which = 'all', { seconds } = {}) {
  if (!CHECKS.includes(which)) throw new Error(`unknown check "${which}" (${CHECKS.join(', ')})`);
  const { dir, pins: list } = boardPins(slug);
  const secs = Math.min(Math.max(Number(seconds) || 10, 2), 120);
  const parts = { info: () => info(slug, dir), pins: () => pins(list), inputs: () => inputs(list, secs), lcd: () => lcd(list), pwm: () => pwm(list), adc: () => adc(list), i2c: () => i2c(list) };
  const names = which === 'all' ? ['info', 'pins', 'pwm', 'adc', 'i2c'] : [which];
  const code = PRELUDE + names.map(n => `print('== ${n}')\n` + parts[n]()).join('\n');
  const timeout = which === 'inputs' ? secs + 15 : which === 'lcd' ? 30 : 30;
  const about = {
    info: 'MicroPython, chip, memory, the files on the board compared with the project firmware',
    pins: 'what each wired MCU pin reads with no pull, pull-up and pull-down',
    inputs: `watches the input pins for ${secs} s: press each button / direction while it runs`,
    lcd: 'color test on the display: red, green, blue, white, then four bands',
    pwm: 'the servo pulses measured on their pins', adc: 'analog input voltages', i2c: 'I2C bus scan',
    all: 'info, pins, pwm, adc and i2c',
  }[which];
  return { name: which, about, code, timeout };
}
