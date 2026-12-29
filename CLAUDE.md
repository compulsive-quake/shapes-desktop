# shapes

Describe-a-shape → STL pipeline. The user imports the STL into Bambu Studio by hand.

This is the desktop app: one user, their own computer, no other server. In the installed app change files in projects/ and library/, not the code of Shapes (viewer/, lib/): the next update overwrites it.

## Projects (the unit of work)
- `projects/<slug>/` is a project: any number of STL models, the shape scripts that make them, a `README.md` and `previews/*.png`. Slugs are lower-case kebab (`slugify` in `viewer/server.js`).
- `README.md` is the project's notes: `# Title` on the first line, a description, what each model is for, and preview pictures under `## Previews` as `![name](previews/name.png)`. Keep it current when you add or change a model. The viewer renders it in the Details panel.
- `assembly.json` (optional) says how the project's parts fit together, which of them move and which bought components sit in it: see `docs/assembly.md`.
- `shopping.json` (optional) is the project's shopping list: bought parts, links to buy them, prices: see `docs/mounts-frames-shopping.md`.
- Shape scripts: `projects/<slug>/<model>.js`, run with `node projects/<slug>/<model>.js` from the repo root. Import `../../lib/shape.js`. Call `toSTL(model, '<model>.stl')`: a relative path is resolved against the script's own folder (via `process.argv[1]`), so the STL lands next to the script. Prints size + volume.
- `lib/shape.js` — initialises manifold-3d (WASM CSG, no external installs) and re-exports primitives: `cube, cylinder, sphere, union, difference, intersection, hull, circle, square, roundedBox`, plus `toSTL(manifold, path)`.
- `lib/preview.py in.stl out.png` — renders iso/top/front views with a small numpy z-buffer rasterizer (numpy + Pillow; matplotlib's 3D axes have no depth buffer and drew garbage). Write previews to `projects/<slug>/previews/<model>.png` and link them from the README. Always render and look at the PNG before telling the user a shape is ready.
- Units are mm. Put the shape's bottom at z=0 so it lands flat on the bed in Bambu Studio.
- manifold-3d API: `cube([x,y,z], center)`, `cylinder(height, rBottom, rTop?, segments?, center?)`, `sphere(r, segments)`, `.translate([x,y,z])`, `.rotate([x,y,z])` in degrees, `.scale()`, `.mirror()`, `Manifold.extrude(crossSection, h)`, `Manifold.revolve(crossSection)`, `CrossSection.offset(delta, 'Round')`.
- Files starting with `_` (models or whole project folders) are hidden from the viewer: use them for scratch output.

## Detailed docs (read the one that fits BEFORE changing that area)
How each feature works, its files, routes, CLIs and pitfalls. Keep new detail there, not here: this file is loaded in every conversation. Only rules that apply everywhere and this index belong here.

| Doc | Covers |
|---|---|
| `docs/viewer.md` | page layout, themes, tabs, Files, Pieces, History, flying, tool windows (`layout.js`), split view, phone |
| `docs/print-settings.md` | plates.json, 3MF export, presets, filaments and picker, colors, modifiers, height ranges, painted faces, inlays, pauses, G-code preview |
| `docs/printability.md` | support / overhang report, surface finish and build plate, hardware and fits, print log and fixes, print watcher, timelapse, strength, stress simulation |
| `docs/printer.md` | sending prints, AMS mapping, printer control, panel, live camera, blocked zones, drying, print queue |
| `docs/model-tools.md` | cut and connectors, mesh repair, STEP import / export, text on a face, Dimension tool, rebuilding an existing STL as a script |
| `docs/cricut.md` | labels, stickers, face cut-outs, fonts |
| `docs/assembly.md` | assembly.json format, variants, joints, hardware catalogue, cables, actuator loads, tolerances, screw access |
| `docs/mounts-frames-shopping.md` | board mounts, enclosure helpers, T-slot frames, shopping.json |
| `docs/wiring-firmware.md` | component library, wiring.json, PCB / perfboard, MicroPython firmware, emulator, flashing, board bridge |
| `docs/materials.md` | calibration plate, inventory, nozzles, material choice |
| `docs/chat.md` | chat panel, commands, attachments, usage limits, Claude login, Gemini |
| `docs/desktop.md` | the Windows desktop app (`desktop/`, Rust shell): build, folder, own Claude login, printer setup, memory |

## Rules that apply everywhere
- American spelling, always "color", in UI text, notes and commits. Saved keys keep their old name (`colour`, `colours`, paint kind `colour`).
- No inline `onclick=` / `onerror=` handlers (the page policy blocks them), and a new CDN or asset folder must be allowed in `viewer/static-fence.js`.
- Write plain hex colors in `<style>`: `viewer/themes.js` rewrites them. Inline styles, SVG and three.js need `themes.color('#...')`.
- Never `classList.add` / `remove` on a window element inside `layout()` in `viewer/layout.js` (endless loop): use `toggle(c, bool)`.
- Never export an "assembly.stl": the Assembly view reads `assembly.json`. Run `node lib/assembly.js check <slug>` after every assembly change.
- For generated models change the script, not the STL: the next run overwrites viewer edits. Take hole, screw and fit sizes from `lib/hardware.js`.
- Shopping links must be real pages found by a web search; `pick` and `have` in shopping.json are the user's.
- The server's private state (`projects/_app/private/`) and `.env` never go into git, logs or replies.
- Formats are documented at the top of their `lib/*-core.js`; most `lib/*.js` files are also CLIs (`node lib/<name>.js ...`).
