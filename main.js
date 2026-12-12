/* dieter.sh
   Every page of the site loads this: the home page (index.html) and the blog (deets/index.html).
     - a page whose <html> says data-tone="grey" (the blog, a post, the snippets) gets the strip in greys,
       data-tone="yellow" (the resources page) in golds and yellows, and each resource folder its own colours
       (lab, paper, stain, money, neon, pop: see PALETTES).
     - going from one page to the other, the words fade out, the next page's fade in, and the strip stays exactly
       as it was: same height, same picture, and its colours turn where they stand (see "going between pages").
     - the name's letters lean away from a mouse that comes near (see "the name").
     - the strip is one small WebGL shader: soft bands of blue, green and red over VrtlBio's near-black,
       with a little fine grain over it. The colours change where they stand: nothing slides across.
       It leans a little toward the pointer, and a mouse resting on it draws the colours in toward itself.
       Where WebGL isn't there (or JavaScript is off) a still gradient stands in for it.
     - on a wide screen the home page never scrolls: if the window is short the words shrink a touch.
   The words live in the .html files. The colours and sizes live in style.css. */
(() => {
  'use strict';

  const $ = (s, el = document) => el.querySelector(s);
  const root = document.documentElement;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const stacked = matchMedia('(max-width: 1039px)');      // keep in step with style.css: one column under the other
  const listen = (mq, fn) => (mq.addEventListener ? mq.addEventListener('change', fn) : mq.addListener(fn));

  /* ------------------------------ small things ------------------------------ */

  // age, from the birthday
  const ageEl = $('#age');
  if (ageEl) {
    const now = new Date(), bday = new Date(now.getFullYear(), 5, 9);
    ageEl.textContent = now.getFullYear() - 2005 - (now < bday ? 1 : 0);
  }

  // the home page only: no scrolling on a wide screen. If the page is taller than the window, the words shrink a touch until it fits.
  // They never go under SMALLEST: past that the page scrolls instead, because small words are worse than a scroll.
  const SMALLEST = 13.5;
  const home = $('#home');
  function fit() {
    root.style.removeProperty('--fs');
    if (!home || stacked.matches) return;
    const over = () => home.offsetHeight > innerHeight + 0.5;
    let fs = parseFloat(getComputedStyle(root).getPropertyValue('--fs')) || 15;
    while (fs > SMALLEST && over()) {
      fs -= 0.25;
      root.style.setProperty('--fs', fs + 'px');
    }
  }

  /* The strip is the same height on every page, so nothing jumps going from one to another. On the home page that
     height is whatever its words leave over, so the home page writes it down (for this window size, on this
     computer) and the other pages use it. A page opened before the home page ever was gets the height in style.css. */
  function sameStrip() {
    const el = $('#cover');
    if (!el) return;
    const key = innerWidth + 'x' + innerHeight;
    let seen = {};
    try { seen = JSON.parse(localStorage.getItem('strip-heights-2') || '{}') || {}; } catch (_) { /* no storage */ }
    if (home) {
      if (stacked.matches) return;
      const h = Math.round(el.getBoundingClientRect().height * 100) / 100;
      if (seen[key] === h) return;
      const keys = Object.keys(seen);
      if (keys.length > 20) delete seen[keys[0]];
      seen[key] = h;
      try { localStorage.setItem('strip-heights-2', JSON.stringify(seen)); } catch (_) { /* no storage */ }
    } else if (!stacked.matches && seen[key] > 0) root.style.setProperty('--strip', seen[key] + 'px');
    else root.style.removeProperty('--strip');
  }
  const layout = () => { fit(); sameStrip(); };
  addEventListener('resize', layout);
  listen(stacked, layout);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(layout);
  layout();

  // the note the last page left about its strip, if this page was reached from it a moment ago (see "going between pages")
  const takeNote = () => {
    try {
      const n = JSON.parse(sessionStorage.getItem('strip') || 'null');
      sessionStorage.removeItem('strip');
      const ago = n ? Date.now() - n.at : -1;
      return ago >= 0 && ago < 3000 && !reduce.matches ? n : null;
    } catch (_) { return null; }
  };
  const note = takeNote();
  if (note) root.classList.add('arrived');      // (style.css fades this page's words in)
  let resume = () => {};                        // colour() fills this in: carry the strip on from a note

  /* ------------------------------ the strip of colour ------------------------------ */

  const VERT = 'attribute vec2 a; void main() { gl_Position = vec4(a, 0.0, 1.0); }';

  /* What it draws, per pixel:
       1. `s` runs across the strip from its bottom-right corner to its top-left, bent by slow noise, so lines of
          equal `s` are long ribbons crossing the strip at a slant.
       2. each colour is a soft band at its own place along `s`. They add up like light.
       3. a second, slower noise thins the light out in places, so there are dark gaps.
       4. grain: every pixel a touch lighter or darker than it should be, more so where the picture is brighter.

     How it moves: it doesn't travel. Each noise is a stack of unrelated pictures and time climbs through the stack,
     so every ribbon bends and fades where it is. (Sliding the noise sideways instead, which is what this used to do,
     reads as one image being dragged across.) The big bends, which decide where the ribbons run, turn into a new
     layout about every half minute; the small bends and the patches of light change every few seconds, each part of
     the strip on its own, so no two neighbouring stretches move the same way for long. An edge moves about 5px a
     second on a laptop. The grain holds still, like the tooth of paper.

     A mouse over the strip gathers the picture toward itself: near the pointer every pixel shows what would have been
     a little farther out, so the ribbons bow in toward it and follow it about, a moment behind. (Touch screens: nothing.)

     The knobs are the #define lines below. */
  const FRAG = `
    #ifdef GL_FRAGMENT_PRECISION_HIGH
    precision highp float;
    #else
    precision mediump float;
    #endif
    uniform vec2 uRes;      // the strip, in device pixels
    uniform float uPx;      // device pixels per CSS pixel
    uniform float uT;       // seconds
    uniform vec2 uM;        // the pointer, -1..1 across the window, eased
    uniform vec3 uC;        // a mouse over the strip: where (in strip heights from its middle, y up) and how much it counts (0..1), both eased
    uniform vec3 uP[6];     // the six bands' colours, lowest first (main.js eases them from one page's colours to the next)

    #define PACE 1.0          // how fast the colours change: 1.5 is half as fast again, 0.5 is half as fast, 0.0 is a still picture
    #define GRAIN 0.8         // how much grain: 0.0 is none, 2.0 is heavy
    #define GRAIN_PACE 0.0    // 0.0 holds the grain still. Above that it shimmers: that many fresh sheets of it a second
    #define STACK 24.0        // pictures in each stack (it comes back round after this many)
    #define PULL 0.4          // how hard a mouse over the strip draws the colours toward itself: 0.0 is not at all, 0.8 is a lot
    #define REACH 0.8         // how far round the mouse that reaches, in strip heights

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }
    float hash13(vec3 p3) {
      p3 = fract(p3 * 0.1031);
      p3 += dot(p3, p3.zyx + 31.32);
      return fract((p3.x + p3.y) * p3.z);
    }
    // sheet number n of grain: -1..1 on each pixel, mostly near 0 (two rolls added together), nothing shared between sheets
    float sheet(vec2 cell, float n) { return hash13(vec3(cell, n)) + hash13(vec3(cell.yx + 37.0, n + 113.0)) - 1.0; }
    float noise(vec2 p) {
      vec2 i = floor(p), f = fract(p);
      f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
      return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), f.x), mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), f.x), f.y);
    }
    // picture number i of a stack: the same noise, read somewhere far enough away to have nothing in common
    float picture(vec2 p, float i) { return noise(p + mod(i, STACK) * vec2(11.0, 5.0)) - 0.5; }
    // partway up the stack (z): a smooth mix of the three nearest pictures. The weights are a quadratic B-spline, so it
    // never stops or starts, and dividing by their length keeps it from going flat halfway between two pictures.
    float morph(vec2 p, float z) {
      float i = floor(z), f = z - i;
      float a = 0.5 * (1.0 - f) * (1.0 - f), c = 0.5 * f * f, b = 1.0 - a - c;
      return 0.5 + (a * picture(p, i - 1.0) + b * picture(p, i) + c * picture(p, i + 1.0)) / sqrt(a * a + b * b + c * c);
    }
    float soft(vec2 p, float z) { return 0.68 * morph(p, z) + 0.32 * morph(p * 2.07 + vec2(17.3, 9.1), 1.31 * z + 0.43); }
    float band(float s, float c, float w) { float d = (s - c) / w; return exp(-d * d); }

    void main() {
      vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y;
      vec2 away = p - uC.xy;                                                // from the mouse to this pixel
      p += away * (PULL * uC.z * exp(-dot(away, away) / (REACH * REACH)));  // look a little farther out: the picture closes in on the mouse
      float across = p.x * uRes.y / uRes.x;                                 // -0.5 at the left edge, 0.5 at the right
      float t = uT * PACE;

      vec2 q = vec2(p.x * 0.5, p.y * 0.85) + uM * vec2(0.07, 0.04);
      float w1 = soft(q, 0.03 * t);                                         // the big bends: where the ribbons run. A new layout every half minute or so
      float w2 = soft(q * 1.6 + 1.8 * w1 + 5.2, 0.24 * t + 0.6);            // smaller bends, a new set every four seconds or so
      float w3 = morph(vec2(p.x * 1.9, p.y * 1.5) + 23.0, 0.38 * t + 0.2);   // ripples, smaller and quicker again

      float s = p.y - across * 0.95 + (w1 - 0.5) * 1.15 + (w2 - 0.5) * 0.44 + (w3 - 0.5) * 0.13 + uM.y * 0.05;

      // each band, lowest first, in this page's colours
      vec3 c = vec3(0.0);
      c += uP[0] * band(s, -0.66, 0.15);
      c += uP[1] * band(s, -0.30, 0.11);
      c += uP[2] * band(s, -0.12, 0.095);
      c += uP[3] * band(s, 0.06, 0.075);
      c += uP[4] * band(s, 0.24, 0.13);
      c += uP[5] * band(s, 0.48, 0.17);

      float body = smoothstep(0.2, 0.66, soft(vec2(p.x * 0.4, p.y * 0.75) + 11.0, 0.18 * t + 0.3));     // where the light is: patches that swell and fade
      c *= (0.16 + 1.3 * body) * (0.6 + 0.8 * w2);

      c = sqrt(1.0 - exp(-1.7 * c));                            // soft clip, then roughly linear light to screen values
      vec3 bg = vec3(0.043, 0.059, 0.055);                      // #0b0f0e
      vec3 col = bg + c * (1.0 - bg);

      vec2 cell = floor(gl_FragCoord.xy / uPx);
      float k = uT * GRAIN_PACE;
      float n = mod(floor(k), 97.0);
      float f = smoothstep(0.0, 1.0, fract(k));
      float g = mix(sheet(cell, n), sheet(cell, mod(n + 1.0, 97.0)), f) / sqrt(1.0 - 2.0 * f * (1.0 - f));      // (the division keeps it as strong halfway through a dissolve)
      float lum = dot(col, vec3(0.299, 0.587, 0.114));
      col += GRAIN * g * (0.018 + 0.11 * sqrt(lum));

      gl_FragColor = vec4(col, 1.0);
    }`;

  const cover = $('#cover'), canvas = $('#gl');
  /* the strip's colours, one list for each data-tone: the six bands as red, green, blue (0 to 1), lowest band first.
     The bands nearest the middle (the 3rd and 4th) show most; the 2nd and 5th are the dark ones between.
     The resource folders all follow one recipe (the same brightness and strength in each band, only two hues change), so they read as a set. */
  const PALETTES = {
    colour: [[0.85, 0.07, 0.03], [0.02, 0.30, 0.13], [0.11, 0.66, 0.33], [0.10, 0.50, 0.90], [0.06, 0.11, 0.80], [0.34, 0.29, 0.92]],      // home: red, deep green, VrtlBio's green, sky blue, blue, lavender
    grey:   [[0.50, 0.52, 0.51], [0.06, 0.065, 0.065], [0.20, 0.21, 0.205], [0.42, 0.44, 0.43], [0.10, 0.105, 0.105], [0.30, 0.31, 0.31]],   // the blog, a post, the snippets
    yellow: [[0.92, 0.50, 0.04], [0.26, 0.17, 0.02], [0.80, 0.60, 0.06], [1.00, 0.84, 0.22], [0.20, 0.13, 0.02], [0.88, 0.74, 0.38]],     // the resources page: amber to pale gold
    lab:    [[0.17, 0.42, 0.71], [0.04, 0.14, 0.16], [0.21, 0.61, 0.67], [0.55, 0.78, 0.81], [0.05, 0.12, 0.19], [0.45, 0.59, 0.75]],      // lab gear: teal and steel blue
    paper:  [[0.71, 0.39, 0.17], [0.16, 0.11, 0.04], [0.67, 0.49, 0.21], [0.81, 0.71, 0.55], [0.19, 0.11, 0.05], [0.75, 0.57, 0.45]],      // papers: sepia and old paper
    stain:  [[0.55, 0.17, 0.71], [0.16, 0.04, 0.11], [0.67, 0.21, 0.50], [0.81, 0.55, 0.72], [0.15, 0.05, 0.19], [0.66, 0.45, 0.75]],      // biology: the pink and purple of a stained slide
    money:  [[0.71, 0.57, 0.17], [0.04, 0.16, 0.10], [0.21, 0.67, 0.42], [0.55, 0.81, 0.67], [0.19, 0.15, 0.05], [0.75, 0.67, 0.45]],      // grants: green and gold
    neon:   [[0.17, 0.60, 0.71], [0.09, 0.04, 0.16], [0.38, 0.21, 0.67], [0.64, 0.55, 0.81], [0.05, 0.16, 0.19], [0.45, 0.69, 0.75]],      // AI for biology: violet and cyan
    pop:    [[0.71, 0.17, 0.28], [0.16, 0.07, 0.04], [0.67, 0.32, 0.21], [0.81, 0.61, 0.55], [0.19, 0.05, 0.08], [0.75, 0.45, 0.51]],      // design and media: terracotta and rose
  };
  const TARGET = (PALETTES[root.dataset.tone] || PALETTES.colour).flat();      // this page's colours, the 18 numbers in a row
  const nums = (a, n) => Array.isArray(a) && a.length === n && a.every((v) => typeof v === 'number' && isFinite(v));

  function colour() {
    if (!cover || !canvas || !canvas.getContext) return false;
    const opts = { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' };
    let gl = null;
    try { gl = canvas.getContext('webgl', opts) || canvas.getContext('experimental-webgl', opts); } catch (_) { /* no WebGL */ }
    if (!gl) return false;

    let uni = null;
    function build() {
      const compile = (type, src) => {
        const sh = gl.createShader(type);
        gl.shaderSource(sh, src);
        gl.compileShader(sh);
        if (gl.getShaderParameter(sh, gl.COMPILE_STATUS)) return sh;
        console.warn('shader: ' + gl.getShaderInfoLog(sh));
        return null;
      };
      const vs = compile(gl.VERTEX_SHADER, VERT), fs = compile(gl.FRAGMENT_SHADER, FRAG);
      if (!vs || !fs) return false;
      const prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return false;
      gl.useProgram(prog);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);      // one triangle that covers the lot
      const a = gl.getAttribLocation(prog, 'a');
      gl.enableVertexAttribArray(a);
      gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
      uni = { res: gl.getUniformLocation(prog, 'uRes'), px: gl.getUniformLocation(prog, 'uPx'), t: gl.getUniformLocation(prog, 'uT'), m: gl.getUniformLocation(prog, 'uM'), c: gl.getUniformLocation(prog, 'uC'), p: gl.getUniformLocation(prog, 'uP') };
      return true;
    }
    if (!build()) return false;

    const START = 180;                    // the moment it opens on (seconds into its changes): a layout with all the colours in view
    let clock = 0, last = 0, raf = 0, lost = false, seen = true, shown = false;
    let mx = 0, my = 0, tx = 0, ty = 0;   // the pointer: where the picture leans now, and where it's heading
    let gx = 0, gy = 0, gk = 0, hx = 0, hy = 0, hk = 0;      // a mouse over the strip: where it gathers the colours and how strongly (g), and where that's heading (h)
    let pal = TARGET.slice();             // the colours it's showing now (it heads for TARGET)

    function size() {
      const px = Math.min(devicePixelRatio || 1, 2);
      return [px, Math.max(1, Math.round(cover.clientWidth * px)), Math.max(1, Math.round(cover.clientHeight * px))];
    }
    /* Going to another page of the site, this one leaves a note of exactly where its strip had got to. The next page,
       if its strip is the same size, starts from that note: the same picture, in the same colours, which then turn
       to its own. So the strip never blinks or jumps between pages. (The note is kept in this tab only.) */
    addEventListener('pagehide', () => {
      try { sessionStorage.setItem('strip', JSON.stringify({ at: Date.now(), w: canvas.width, h: canvas.height, clock, p: pal, m: [mx, my, tx, ty], g: [gx, gy, gk, hx, hy, hk] })); } catch (_) { /* no storage */ }
    });
    function arrive(n) {
      if (!n || !nums([n.clock], 1) || !nums(n.m, 4) || !nums(n.g, 6)) return false;
      const [, w, h] = size();
      if (n.w !== w || n.h !== h) return false;      // a different size would be a different picture: start afresh instead
      clock = n.clock;
      if (nums(n.p, 18)) pal = n.p.map((v) => Math.min(1, Math.max(0, v)));      // the colours the last page had got to
      [mx, my, tx, ty] = n.m;
      [gx, gy, gk, hx, hy, hk] = n.g;
      return true;
    }

    function draw() {
      const [px, w, h] = size();
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      gl.viewport(0, 0, w, h);
      gl.uniform2f(uni.res, w, h);
      gl.uniform1f(uni.px, px);
      gl.uniform1f(uni.t, START + clock);
      gl.uniform2f(uni.m, mx, my);
      gl.uniform3f(uni.c, gx, gy, gk);
      gl.uniform3fv(uni.p, pal);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (!shown) { shown = true; root.classList.add('gl-on'); }
    }
    function frame(now) {
      raf = requestAnimationFrame(frame);
      if (now - last < 30) return;        // about thirty a second is plenty for something this slow
      clock += Math.min(0.1, (now - last) / 1000);
      last = now;
      mx += (tx - mx) * 0.05;
      my += (ty - my) * 0.05;
      gx += (hx - gx) * 0.14;
      gy += (hy - gy) * 0.14;
      gk += (hk - gk) * 0.07;             // it comes on and lets go over about half a second
      for (let i = 0; i < 18; i++) {      // arriving from another page, the colours take a couple of seconds to turn (0.1 is quicker, 0.02 slower)
        pal[i] += (TARGET[i] - pal[i]) * 0.045;
        if (Math.abs(TARGET[i] - pal[i]) < 0.002) pal[i] = TARGET[i];
      }
      draw();
    }
    // moving: only while it's on screen, the tab is showing, and nobody has asked for less motion. Otherwise one still frame.
    function run() {
      cancelAnimationFrame(raf);
      raf = 0;
      if (lost || document.hidden) return;
      if (reduce.matches || !seen) { draw(); return; }
      last = performance.now();
      raf = requestAnimationFrame(frame);
    }

    addEventListener('pointermove', (e) => {
      tx = (e.clientX / innerWidth) * 2 - 1;
      ty = 1 - (e.clientY / innerHeight) * 2;
    }, { passive: true });
    // a mouse over the strip (a finger has nothing to hover with, so touch does nothing here)
    const over = (e) => {
      if (e.pointerType !== 'mouse') return;
      const r = cover.getBoundingClientRect();
      if (!r.height) return;
      hx = (e.clientX - r.left - r.width / 2) / r.height;
      hy = (r.top + r.height / 2 - e.clientY) / r.height;
      if (gk < 0.01) { gx = hx; gy = hy; }      // arriving: start under the mouse, not where it last left
      hk = 1;
    };
    cover.addEventListener('pointerenter', over, { passive: true });
    cover.addEventListener('pointermove', over, { passive: true });
    cover.addEventListener('pointerleave', () => { hk = 0; }, { passive: true });
    document.addEventListener('visibilitychange', run);
    listen(reduce, run);
    if ('IntersectionObserver' in window) new IntersectionObserver((es) => { seen = es[es.length - 1].isIntersecting; run(); }).observe(cover);
    const resized = () => { if (!raf && !lost && !document.hidden) draw(); };
    if ('ResizeObserver' in window) new ResizeObserver(resized).observe(cover); else addEventListener('resize', resized);
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); lost = true; cancelAnimationFrame(raf); raf = 0; });
    canvas.addEventListener('webglcontextrestored', () => { lost = !build(); run(); });

    if (arrive(note)) { canvas.style.transition = 'none'; draw(); }      // (already there: no fading up from black)
    resume = (n) => { if (arrive(n) && !lost) draw(); run(); };
    run();
    return true;
  }

  if (!colour()) root.classList.add('no-gl');

  /* ------------------------------ the name ------------------------------ */

  /* Each letter of the name sits on a little spring. A mouse that comes near pushes the letters away from itself,
     and they settle back when it leaves. (Touch screens: nothing, and nothing if less motion was asked for.)
     NEAR is how close the mouse has to be and PUSH how hard it shoves, both for a name 48px tall: bigger and smaller
     names scale to match. PUSH 0.21 moves a letter a pixel or two at most; 2.1 is ten times that. STIFF pulls a letter home, DAMP is how quickly it stops wobbling (lower stops sooner). */
  const NEAR = 82, PUSH = 0.21, STIFF = 0.14, DAMP = 0.72;
  const letters = [];
  let mouse = null, nameRaf = 0, nameLast = 0, nameAcc = 0;

  for (const h of document.querySelectorAll('#cover h1')) {
    const text = h.textContent.trim();
    h.setAttribute('aria-label', text);   // read out as the whole name, not letter by letter
    h.textContent = '';
    text.split(/\s+/).forEach((word, i) => {
      if (i) h.appendChild(document.createTextNode(' '));
      const w = document.createElement('span');
      w.className = 'word';
      w.setAttribute('aria-hidden', 'true');
      for (const ch of word) {
        const el = document.createElement('span');
        el.className = 'ch';
        el.textContent = ch;
        w.appendChild(el);
        letters.push({ el, h, x: 0, y: 0, vx: 0, vy: 0, cx: 0, cy: 0, size: 48 });
      }
      h.appendChild(w);
    });
  }

  // where each letter rests, in the window (taken when the mouse arrives, so it's right after a resize or a scroll)
  function rest() {
    const sizes = new Map();
    for (const l of letters) {
      if (!sizes.has(l.h)) sizes.set(l.h, parseFloat(getComputedStyle(l.h).fontSize) || 48);
      const r = l.el.getBoundingClientRect();
      l.cx = r.left + r.width / 2 - l.x;
      l.cy = r.top + r.height / 2 - l.y;
      l.size = sizes.get(l.h);
    }
  }
  function step() {
    let moving = false;
    for (const l of letters) {
      let fx = -l.x * STIFF, fy = -l.y * STIFF;
      if (mouse) {
        const k = l.size / 48, dx = mouse.x - (l.cx + l.x), dy = mouse.y - (l.cy + l.y), d = Math.hypot(dx, dy);
        if (d > 0 && d < NEAR * k) {
          const f = (1 - d / (NEAR * k)) * PUSH * k;
          fx -= (dx / d) * f;
          fy -= (dy / d) * f;
        }
      }
      l.vx = (l.vx + fx) * DAMP;
      l.vy = (l.vy + fy) * DAMP;
      l.x += l.vx;
      l.y += l.vy;
      if (Math.abs(l.x) + Math.abs(l.y) + Math.abs(l.vx) + Math.abs(l.vy) > 0.02) moving = true;
      else l.x = l.y = l.vx = l.vy = 0;
    }
    return moving;
  }
  function sway(now) {
    nameAcc += Math.min(50, now - nameLast);
    nameLast = now;
    let moving = true;
    while (nameAcc >= 16.6) { moving = step(); nameAcc -= 16.6; }      // sixty steps a second, whatever the screen runs at
    for (const l of letters) l.el.style.transform = l.x || l.y ? `translate(${l.x.toFixed(2)}px, ${l.y.toFixed(2)}px)` : '';
    nameRaf = mouse || moving ? requestAnimationFrame(sway) : 0;
  }
  if (cover && letters.length) {
    const near = (e) => {
      if (e.pointerType !== 'mouse' || reduce.matches) return;
      if (!mouse) rest();
      mouse = { x: e.clientX, y: e.clientY };
      if (!nameRaf) { nameLast = performance.now(); nameAcc = 0; nameRaf = requestAnimationFrame(sway); }
    };
    cover.addEventListener('pointerenter', near, { passive: true });
    cover.addEventListener('pointermove', near, { passive: true });
    cover.addEventListener('pointerleave', () => { mouse = null; }, { passive: true });
    addEventListener('resize', () => { if (mouse) rest(); });
  }

  /* ------------------------------ going between pages ------------------------------ */

  /* A click on a link to another page of the site: this page's words fade out first (style.css, "leaving"), then the
     browser goes. The next page starts its strip from this one's note and fades its own words in ("arrived").
     Nothing overlaps: the strip holds still and one set of words makes way for the other. */
  const LEAVE = 170;                      // how long the words take to fade out, in milliseconds (keep in step with style.css)
  document.addEventListener('click', (e) => {
    const a = e.target.closest ? e.target.closest('a[href]') : null;
    if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (a.target || a.hasAttribute('download') || a.origin !== location.origin || a.pathname === location.pathname || reduce.matches) return;
    e.preventDefault();
    root.classList.add('leaving');
    setTimeout(() => { location.href = a.href; }, LEAVE);
    setTimeout(() => root.classList.remove('leaving'), 4000);      // (if the next page never came, the words come back)
  });
  /* ------------------------------ a post's photos ------------------------------ */

  /* They sit in black and white (style.css) and come up in colour under the mouse; a clip (a <video>) also plays,
     silent and looping, until the mouse leaves. A phone has nothing to hover with, so there each one comes up in
     colour (and a clip plays) while it's in the middle of the screen. A clip marked autoplay is a short loop that
     always plays, like a GIF: it only gets the colour. */
  const media = document.querySelectorAll('.post figure img, .post figure video');
  const light = (el, on) => {
    el.classList.toggle('lit', on);
    if (el.tagName !== 'VIDEO' || el.autoplay) return;
    if (on) { el.muted = true; el.play().catch(() => {}); } else el.pause();
  };
  if (matchMedia('(hover: none)').matches) {
    if ('IntersectionObserver' in window) {
      const io = new IntersectionObserver((es) => { for (const e of es) light(e.target, e.isIntersecting); }, { rootMargin: '-30% 0px -30% 0px' });
      for (const el of media) io.observe(el);
    }
  } else {
    for (const el of media) {
      if (el.tagName !== 'VIDEO' || el.autoplay) continue;
      el.addEventListener('mouseenter', () => light(el, true));
      el.addEventListener('mouseleave', () => light(el, false));
    }
  }

  // Back or Forward to a page the browser kept whole: bring its words back, and carry the strip on the same way
  addEventListener('pageshow', (e) => {
    if (!e.persisted) return;
    const n = takeNote();
    root.classList.remove('leaving', 'arrived');
    if (!n) return;
    void root.offsetWidth;                // (so the fade-in runs again)
    root.classList.add('arrived');
    resume(n);
  });

  /* a resource folder of links: a small bar under its first line to share it.
     "copy link" copies the page's address. "copy for an agent" copies every link on the page, grouped, with a few
     words about each and a note asking the agent to use them for your project (it ends on "My project: " for you to fill in).
     "open in Claude" starts a new Claude chat with that same text. */
  const shelf = $('.tool .links') && $('.tool .lede');
  if (shelf) {
    const copy = async (text) => {
      try { await navigator.clipboard.writeText(text); return true; } catch (_) {}
      const t = document.createElement('textarea');
      t.value = text; t.setAttribute('readonly', ''); t.style.cssText = 'position:fixed;opacity:0';
      document.body.appendChild(t); t.select();
      let ok = false; try { ok = document.execCommand('copy'); } catch (_) {}
      t.remove(); return ok;
    };
    const page = location.origin + location.pathname;
    const title = ($('h1') || {}).textContent || document.title;
    function forAgent() {
      const lines = [`Here are some resources from ${title} on Dieter Schoening's site (${page}). ${shelf.textContent.replace(/last updated.*$/i, '').trim()}`, ''];
      for (const el of document.querySelectorAll('.tool .group-h, .tool .links li')) {
        if (el.matches('.group-h')) { lines.push('', `${el.textContent.trim()}:`); continue; }
        const a = el.querySelector('a'), d = (el.querySelector('.val') || {}).textContent || '';
        lines.push(`- ${a.textContent.trim()}: ${a.href}${d.trim() ? ` (${d.trim()})` : ''}`);
      }
      lines.push('', 'Use these for my project. When one of them fits what I am doing, point me to it and say why, and open the site to check before you rely on it, since sites change. If none of them fit, say so.', '', 'My project: ');
      return lines.join('\n').replace(/\n{3,}/g, '\n\n');
    }
    const bar = document.createElement('p');
    bar.className = 'share';
    bar.innerHTML = '<button type="button" data-do="link">copy link</button><button type="button" data-do="agent">copy for an agent</button><a href="#" data-do="claude" target="_blank" rel="noopener noreferrer">open in Claude</a>';
    shelf.after(bar);
    bar.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-do]');
      if (!b) return;
      if (b.dataset.do === 'claude') { b.href = 'https://claude.ai/new?q=' + encodeURIComponent(forAgent()); return; }      // (the link opens on its own)
      const ok = await copy(b.dataset.do === 'link' ? page : forAgent());
      const was = b.dataset.was || (b.dataset.was = b.textContent);
      b.textContent = ok ? 'copied' : 'couldn\'t copy';
      b.classList.add('done');
      clearTimeout(b.t); b.t = setTimeout(() => { b.textContent = was; b.classList.remove('done'); }, 1600);
    });
  }
})();
