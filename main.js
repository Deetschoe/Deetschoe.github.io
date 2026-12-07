/* dieter.sh
   One page: the words, two lists, and a strip of slow colour across the top.
     - the strip is one small WebGL shader: soft bands of blue, green and red over VrtlBio's near-black,
       with a little fine grain over it. The colours change where they stand: nothing slides across.
       It leans a little toward the pointer, and a mouse resting on it draws the colours in toward itself.
       Where WebGL isn't there (or JavaScript is off) a still gradient stands in for it.
     - on a wide screen the page never scrolls: if the window is short the words shrink a touch.
   The words live in index.html. The colours and sizes live in style.css. */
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

  // no scrolling on a wide screen: if the page is taller than the window, the words shrink a touch until it fits.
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
  addEventListener('resize', fit);
  listen(stacked, fit);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(fit);
  fit();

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

      vec3 c = vec3(0.0);
      c += vec3(0.85, 0.07, 0.03) * band(s, -0.66, 0.15);       // red, lowest
      c += vec3(0.02, 0.30, 0.13) * band(s, -0.30, 0.11);       // deep green
      c += vec3(0.11, 0.66, 0.33) * band(s, -0.12, 0.095);      // VrtlBio's green (#5fd49a)
      c += vec3(0.10, 0.50, 0.90) * band(s, 0.06, 0.075);       // sky blue
      c += vec3(0.06, 0.11, 0.80) * band(s, 0.24, 0.13);        // blue
      c += vec3(0.34, 0.29, 0.92) * band(s, 0.48, 0.17);        // lavender, highest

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
      uni = { res: gl.getUniformLocation(prog, 'uRes'), px: gl.getUniformLocation(prog, 'uPx'), t: gl.getUniformLocation(prog, 'uT'), m: gl.getUniformLocation(prog, 'uM'), c: gl.getUniformLocation(prog, 'uC') };
      return true;
    }
    if (!build()) return false;

    const START = 180;                    // the moment it opens on (seconds into its changes): a layout with all the colours in view
    let clock = 0, last = 0, raf = 0, lost = false, seen = true, shown = false;
    let mx = 0, my = 0, tx = 0, ty = 0;   // the pointer: where the picture leans now, and where it's heading
    let gx = 0, gy = 0, gk = 0, hx = 0, hy = 0, hk = 0;      // a mouse over the strip: where it gathers the colours and how strongly (g), and where that's heading (h)

    function draw() {
      const px = Math.min(devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.round(cover.clientWidth * px)), h = Math.max(1, Math.round(cover.clientHeight * px));
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      gl.viewport(0, 0, w, h);
      gl.uniform2f(uni.res, w, h);
      gl.uniform1f(uni.px, px);
      gl.uniform1f(uni.t, START + clock);
      gl.uniform2f(uni.m, mx, my);
      gl.uniform3f(uni.c, gx, gy, gk);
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

    run();
    return true;
  }

  if (!colour()) root.classList.add('no-gl');
})();
