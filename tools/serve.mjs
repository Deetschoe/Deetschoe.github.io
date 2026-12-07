#!/usr/bin/env node
/* A tiny local server for working on the site: it serves this folder, and it lets the
   "edit photos" picker save what you picked.

     node tools/serve.mjs                     → http://127.0.0.1:4173
     node tools/serve.mjs --port 8080
     node tools/serve.mjs --also ../copy      → every save is written to ../copy/assets/edits.js too
                                                (for while the site lives in two folders)

   The only file it ever writes is assets/edits.js, and only when asked by a page it served itself.
   It listens on this computer only, and won't hand out dotfiles (.git, .env).
   The published site doesn't need it: there, the picker offers the file as a download instead. */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REAL_ROOT = fs.realpathSync(ROOT);
const args = process.argv.slice(2);
const opt = (name) => args.flatMap((a, i) => (a === name && args[i + 1] ? [args[i + 1]] : []));
const PORT = Number(opt('--port')[0]) || 4173;
const ALSO = opt('--also').map((d) => path.resolve(d));
for (const d of ALSO) {
  if (!fs.existsSync(path.join(d, 'assets'))) { console.error(`--also ${d}: there's no assets/ folder in there`); process.exit(1); }
}

const TYPES = {
  html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8',
  json: 'application/json', txt: 'text/plain; charset=utf-8', svg: 'image/svg+xml', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png',
  gif: 'image/gif', webp: 'image/webp', ico: 'image/x-icon', mp3: 'audio/mpeg', wav: 'audio/wav', mp4: 'video/mp4', pdf: 'application/pdf',
  woff: 'font/woff', woff2: 'font/woff2', webmanifest: 'application/manifest+json',
};
const LOCAL = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/;
const KEY = /^[0-9a-f]{6,40}$/;                           // a photo's file name: hex, nothing else
const MAX = 2 * 1024 * 1024;

const end = (res, code, text) => {
  if (res.writableEnded) return;
  res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(text + '\n');
};

// what the picker sent, checked and tidied. anything that isn't exactly a set of edits is refused.
function clean(d) {
  if (!d || typeof d !== 'object' || Array.isArray(d)) return null;
  const hide = d.hide ?? [], turn = d.turn ?? {};
  if (!Array.isArray(hide) || !turn || typeof turn !== 'object' || Array.isArray(turn)) return null;
  const tk = Object.keys(turn);
  if (hide.length > 50000 || tk.length > 50000) return null;
  if (!hide.every((k) => typeof k === 'string' && KEY.test(k))) return null;
  if (!tk.every((k) => KEY.test(k) && [90, 180, 270].includes(turn[k]))) return null;
  return { hide: [...new Set(hide)].sort(), turn: Object.fromEntries(tk.sort().map((k) => [k, turn[k]])) };
}

// the file, as text. (tools/edit-photos.js makes the same thing for its download: keep the two in step.)
function fileText(d) {
  const rows = [];
  for (let i = 0; i < d.hide.length; i += 6) rows.push('    ' + d.hide.slice(i, i + 6).map((k) => `"${k}"`).join(', '));
  const turns = Object.keys(d.turn).map((k) => `    "${k}": ${d.turn[k]}`);
  return '/* Which photos the earth leaves out, and which it turns round.\n'
    + '   The "edit photos" picker writes this file; you can also edit it by hand.\n'
    + '     hide: photos that never burst out (the file name in web/, without ".jpg")\n'
    + '     turn: degrees clockwise (90, 180 or 270) for the ones stored sideways */\n'
    + 'window.EDITS = {\n'
    + '  hide: [' + (rows.length ? '\n' + rows.join(',\n') + ',\n  ' : '') + '],\n'
    + '  turn: {' + (turns.length ? '\n' + turns.join(',\n') + ',\n  ' : '') + '},\n'
    + '};\n';
}

function saveEdits(req, res, host) {
  if (req.method !== 'POST') return end(res, 405, 'method not allowed');
  // only from a page this server served: JSON, posted from this same address
  const type = (req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (type !== 'application/json' || req.headers.origin !== `http://${host}`) return end(res, 403, 'forbidden');
  const chunks = [];
  let size = 0;
  req.on('data', (c) => {
    size += c.length;
    if (size > MAX) { end(res, 413, 'too big'); req.destroy(); } else chunks.push(c);
  });
  req.on('end', () => {
    if (res.writableEnded) return;
    let d = null;
    try { d = clean(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { /* not JSON */ }
    if (!d) return end(res, 400, 'not a set of edits');
    try {
      const text = fileText(d);
      for (const dir of [ROOT, ...ALSO]) {
        const file = path.join(dir, 'assets', 'edits.js'), tmp = file + '.tmp';
        fs.writeFileSync(tmp, text);
        fs.renameSync(tmp, file);
      }
    } catch (e) {
      console.error('could not save:', e.message);
      return end(res, 500, 'could not save');
    }
    console.log(`saved: ${d.hide.length} left out, ${Object.keys(d.turn).length} turned`);
    end(res, 200, 'saved');
  });
}

function serveFile(pathname, req, res) {
  let rel;
  try { rel = decodeURIComponent(pathname); } catch { return end(res, 400, 'bad request'); }
  const parts = rel.split('/').filter(Boolean);
  // no dotfiles, no climbing out of the folder
  if (/[\0\\]/.test(rel) || parts.some((s) => s.startsWith('.'))) return end(res, 404, 'not found');
  let file = path.join(ROOT, ...parts);
  const send = (err, st) => {
    if (err || !st.isFile()) return end(res, 404, 'not found');
    let real;
    try { real = fs.realpathSync(file); } catch { return end(res, 404, 'not found'); }
    if (!real.startsWith(REAL_ROOT + path.sep)) return end(res, 404, 'not found');
    const stamp = new Date(Math.floor(st.mtimeMs / 1000) * 1000).toUTCString();
    const head = { 'Last-Modified': stamp, 'Cache-Control': 'no-cache' };       // always check back, so edits show on reload
    if (req.headers['if-modified-since'] === stamp) { res.writeHead(304, head); return res.end(); }
    head['Content-Type'] = TYPES[path.extname(file).slice(1).toLowerCase()] || 'application/octet-stream';
    head['Content-Length'] = st.size;
    res.writeHead(200, head);
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
  };
  fs.stat(file, (err, st) => {
    if (!err && st.isDirectory()) { file = path.join(file, 'index.html'); return fs.stat(file, send); }
    send(err, st);
  });
}

const server = http.createServer((req, res) => {
  const host = req.headers.host || '';
  if (!LOCAL.test(host)) return end(res, 403, 'forbidden');                    // reached by its own address, or not at all
  let url;
  try { url = new URL(req.url, 'http://x'); } catch { return end(res, 400, 'bad request'); }
  if (url.pathname === '/__edits') return saveEdits(req, res, host);
  if (req.method !== 'GET' && req.method !== 'HEAD') return end(res, 405, 'method not allowed');
  serveFile(url.pathname, req, res);
});
server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `port ${PORT} is taken: stop what's on it, or pass --port` : e.message);
  process.exit(1);
});
server.listen(PORT, '127.0.0.1', () => {
  console.log(`http://127.0.0.1:${PORT}  (serving ${ROOT})`);
  for (const d of ALSO) console.log(`saves also go to ${path.join(d, 'assets', 'edits.js')}`);
});
