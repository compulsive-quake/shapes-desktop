// Web Worker for the Software tab: one emulated device (lib/firmware-sim.js) running the firmware. The page restarts it
// by terminating the worker, so a firmware that never yields cannot hang the page.
//   in:  { type: 'start', fw: GET …/firmware answer, flash: { name: bytes } } | { type: 'press', id, down } | { type: 'flash' }
//   out: { type: 'ready', buttons, displays } | { type: 'print', text, kind } | { type: 'state', state, frames: [per display: RGBA or null] }
//        | { type: 'flash', files } | { type: 'reset' } | { type: 'error', text }
import { loadMicroPython } from '/node_modules/@micropython/micropython-webassembly-pyscript/micropython.mjs';
import { createDevice } from '/lib/firmware-sim.js';

let dev = null;
onmessage = async ({ data: m }) => {
  if (m.type === 'start') {
    try {
      dev = await createDevice({ loadMicroPython, wiring: m.fw.wiring, components: m.fw.components, sim: m.fw.sim || {}, files: m.fw.files, flash: m.flash || {},
        print: (text, kind) => postMessage({ type: 'print', text, kind }), onReset: () => postMessage({ type: 'reset' }) });
      postMessage({ type: 'ready', buttons: dev.buttons, displays: dev.displays });
      setInterval(() => {   // ~30 fps: hardware state, and each screen that changed
        const frames = dev.displays.map((_, i) => dev.frame(i));
        postMessage({ type: 'state', state: dev.state(), frames }, frames.filter(Boolean).map(f => f.buffer));
      }, 33);
      await dev.start();
    } catch (e) { postMessage({ type: 'error', text: String(e.message || e) }); }
  } else if (m.type === 'press') dev?.press(m.id, m.down);
  else if (m.type === 'flash') postMessage({ type: 'flash', files: dev ? dev.flash() : {} });
};
