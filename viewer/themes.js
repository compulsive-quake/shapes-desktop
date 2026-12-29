// Color themes for the viewer. Loaded as a classic script right after the page's <style>, before anything is drawn.
//
// The page and its modules write plain hex colors in their CSS. Rather than hand-name every color, this rewrites each
// hex in a stylesheet into a variable (#14171c -> var(--t-14171c, #14171c)) and a theme sets those variables from a
// function of the original color: greys take the theme's tint and depth, the blue accent becomes the theme's accent,
// and meaning-carrying colors (red problems, green ok, amber warnings, wire and net colors drawn in SVG) stay as they
// are. <style> elements added later (wiring.js, pcb.js, library.js, software.js) are rewritten as they arrive.
// Inline style="" attributes keep their colors.
//   window.themes.list, .current, .set(id), .color(hex) (for three.js), event 'themechange' on window.
(() => {
  const HEX = /#([0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3})\b/gi;
  const seen = new Set();
  let current = null;

  // ---- color maths ----
  const parse = h => { h = h.replace('#', ''); if (h.length === 3) h = [...h].map(c => c + c).join(''); return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255); };
  const toHex = rgb => '#' + rgb.map(v => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('');
  function hsl([r, g, b]) {
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
    if (!d) return [0, 0, l];
    const s = d / (1 - Math.abs(2 * l - 1));
    const h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h * 60, s, l];
  }
  function rgb([h, s, l]) {
    const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = l - c / 2;
    const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    return [r + m, g + m, b + m];
  }

  // ---- themes ----
  // tint: hue / saturation for greys (saturation fades out towards white text); lift: how much lighter the darkest greys
  // get (0 = as dark as now); accent: hue / saturation / lightness offset for the blues; plus optional hue swaps for
  // the few other UI colors (ok green, warning amber) where a theme has its own.
  const THEMES = [
    { id: 'shapes', name: 'Shapes', note: 'The original: cool slate grey, blue accent', swatch: ['#1e2229', '#14171c', '#4c8dff', '#e6edf3'] },
    { id: 'dracula', name: 'Dracula', note: 'Purple-grey with lavender and pink', swatch: ['#282a36', '#21222c', '#bd93f9', '#ff79c6'],
      tint: [231, 0.16], lift: 0.07, accent: [265, 0.89, 0.06], swaps: [[[90, 170], 135, 0.9], [[25, 55], 65, 0.92]] },
    { id: 'cyberpunk', name: 'Cyberpunk', note: 'Near-black violet with neon magenta and cyan', swatch: ['#0d0221', '#160b33', '#ff2a6d', '#05d9e8'],
      tint: [262, 0.55], lift: -0.02, accent: [334, 1, 0.04], swaps: [[[90, 170], 184, 0.95], [[25, 55], 52, 1]] },
    { id: 'nord', name: 'Nord', note: 'Arctic blue-grey with frost blue', swatch: ['#2e3440', '#3b4252', '#88c0d0', '#eceff4'],
      tint: [220, 0.17], lift: 0.1, accent: [193, 0.43, 0.08] },
    { id: 'gruvbox', name: 'Gruvbox', note: 'Warm brown-grey with orange and aqua', swatch: ['#282828', '#1d2021', '#fe8019', '#ebdbb2'],
      tint: [35, 0.1], lift: 0.04, accent: [24, 0.95, 0.02], swaps: [[[90, 170], 104, 0.35]], text: [43, 0.55] },
    // light: the grey scale turns over (dark panels become paper, light text becomes ink); dark accent backgrounds turn
    // pale, bright accents deep; red / green / amber text darkens so it reads on paper
    { id: 'shapes-light', light: true, name: 'Shapes Light', note: 'Cool paper white with the Shapes blue', swatch: ['#eef1f5', '#ffffff', '#2f6fe0', '#1d2530'],
      tint: [215, 0.16], lift: 0.0, accent: [217, 0.78, 0] },
    { id: 'alucard', light: true, name: 'Dracula Light', note: 'Lavender paper with purple and pink', swatch: ['#f3f1fa', '#fbfaff', '#7c4dcc', '#d6358a'],
      tint: [255, 0.28], lift: 0.0, accent: [266, 0.62, 0], swaps: [[[90, 170], 140, 0.7], [[25, 55], 30, 0.85]], text: [250, 0.35] },
    { id: 'cyberpunk-light', light: true, name: 'Cyberpunk Light', note: 'Chrome white with hot magenta and cyan', swatch: ['#f4f0fa', '#ffffff', '#e0115f', '#008b9e'],
      tint: [290, 0.25], lift: 0.0, accent: [336, 0.95, 0], swaps: [[[90, 170], 188, 0.95], [[25, 55], 45, 1]], text: [265, 0.55] },
    { id: 'nord-light', light: true, name: 'Nord Light', note: 'Snow storm white with polar blue', swatch: ['#e5e9f0', '#eceff4', '#5e81ac', '#2e3440'],
      tint: [219, 0.2], lift: -0.02, accent: [213, 0.38, 0], text: [220, 0.17] },
    { id: 'solarized', light: true, name: 'Solarized Light', note: 'Warm cream with blue and slate ink', swatch: ['#fdf6e3', '#eee8d5', '#268bd2', '#586e75'],
      tint: [44, 0.75], lift: 0.0, accent: [205, 0.69, 0], swaps: [[[90, 170], 68, 0.9], [[25, 55], 45, 0.95]], text: [194, 0.16] },
  ];

  const clamp = v => Math.max(0, Math.min(1, v));
  function mapLight(h, s, l, t) {
    const grey = s < 0.2 || l < 0.12 && s < 0.45;
    if (grey) {
      const L = clamp(1 - l * 0.9 + t.lift - (l < 0.1 ? 0 : 0.015));
      const ink = L < 0.5, tint = ink && t.text ? t.text : t.tint;
      const S = ink ? tint[1] * 0.9 : tint[1] * Math.min(1, (1 - L) * 4);
      return toHex(rgb([tint[0], clamp(S), L]));
    }
    if (h >= 195 && h <= 235) {
      const [ah, as] = t.accent;
      return l < 0.42 ? toHex(rgb([ah, clamp(as * 0.75), clamp(0.9 - l * 0.3)])) : toHex(rgb([ah, clamp(as), clamp(0.36 + (l - 0.5) * 0.25)]));
    }
    let H = h, S = s;
    for (const [[a, b], nh, ns] of t.swaps || []) if (h >= a && h <= b && s > 0.25) { H = nh; S = ns; }
    const L = l < 0.35 ? 0.92 - l * 0.3 : l > 0.55 ? l * 0.45 : l * 0.75;
    return toHex(rgb([H, clamp(S), clamp(L)]));
  }
  function mapColor(hex, t) {
    if (!t.tint) return hex;
    const [h, s, l] = hsl(parse(hex));
    if (t.light) return mapLight(h, s, l, t);
    const grey = s < 0.2 || l < 0.12 && s < 0.45;
    if (grey) {
      const lift = l < 0.55 ? t.lift * (1 - l / 0.55) : 0;
      const L = Math.max(0, Math.min(1, l + lift));
      const light = L > 0.6, tint = light && t.text ? t.text : t.tint;
      const S = light ? tint[1] * Math.max(0, (0.97 - L)) * 1.6 : tint[1] * (L < 0.5 ? 1 : 1 - (L - 0.5) * 1.6);
      return toHex(rgb([tint[0], Math.max(0, Math.min(1, S)), L]));
    }
    if (h >= 195 && h <= 235) {   // the blue accent family
      const [ah, as, al] = t.accent;
      return toHex(rgb([ah, Math.min(1, Math.max(s, 0.35) * (as / 0.8)), Math.min(0.92, l + al * (l > 0.5 ? 0.5 : 1))]));
    }
    for (const [[a, b], nh, ns] of t.swaps || []) if (h >= a && h <= b && s > 0.25) return toHex(rgb([nh, Math.min(1, ns), l]));
    return hex;
  }

  // ---- stylesheet rewriting ----
  const rewrite = css => css.replace(HEX, m => {
    const k = m.slice(1).toLowerCase(), base = k.length === 8 ? k.slice(0, 6) : k, alpha = k.length === 8 ? k.slice(6) : '';
    const full = base.length === 3 ? [...base].map(c => c + c).join('') : base;
    seen.add(full);
    if (alpha) return `color-mix(in srgb, var(--t-${full}, #${full}) ${Math.round(parseInt(alpha, 16) / 2.55)}%, transparent)`;
    return `var(--t-${full}, #${full})`;
  });
  function themeStyle(el) {
    if (el.dataset.themed || !el.textContent.includes('#')) return;
    el.dataset.themed = '1'; el.textContent = rewrite(el.textContent);
    if (current) apply(current, false);
  }
  for (const el of document.querySelectorAll('style')) themeStyle(el);
  new MutationObserver(ms => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeName === 'STYLE') themeStyle(n); }).observe(document.head, { childList: true });

  // ---- applying ----
  const root = document.documentElement;
  function apply(id, announce = true) {
    const t = THEMES.find(x => x.id === id) || THEMES[0];
    current = t.id;
    for (const k of seen) root.style.setProperty('--t-' + k, mapColor('#' + k, t));
    root.dataset.theme = t.id;
    root.dataset.mode = t.light ? 'light' : 'dark';
    root.style.colorScheme = t.light ? 'light' : 'dark';
    if (announce) dispatchEvent(new CustomEvent('themechange', { detail: t.id }));
  }
  window.themes = {
    list: THEMES,
    get current() { return current; },
    set(id) { try { localStorage.setItem('theme', id); } catch {} apply(id); },
    color: hex => mapColor(hex, THEMES.find(x => x.id === current) || THEMES[0]),
  };
  let saved = 'shapes'; try { saved = localStorage.getItem('theme') || 'shapes'; } catch {}
  apply(saved, false);
})();
