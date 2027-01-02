// tools/dev/chrome.mjs
//
// A real headless Chrome for the page tests and for measuring, with no npm
// dependency: it serves this folder, drives an installed Chrome over the
// DevTools Protocol, and answers every request that leaves this machine from
// the test itself. Unless a test passes { tiles: 'real' }, nothing goes out:
// map tiles get a 1x1 picture, SafeRoute's own server gets the test's answers,
// and anything else is refused.
//
//   const b = await browser();            null when no Chrome is installed
//   const p = await b.page('/check/', { w: 393, h: 852, tz: 'America/New_York', api: url => ({ body }) });
//   await p.ev('document.title');   p.requests   p.bytes   await p.close();

import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CHROME = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && existsSync(p));
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };
const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const TEXT = /\.(html|css|js|json|svg)$/;
export const sleep = ms => new Promise(r => setTimeout(r, ms));

// Text is gzipped, as the live host does, so measured bytes are like its own.
const serve = root => new Promise(done => {
  const s = createServer(async (req, res) => {
    try {
      let f = resolve(root, '.' + decodeURIComponent(new URL(req.url, 'http://x').pathname));
      if (f !== root && !f.startsWith(root + sep)) throw 0;
      if ((await stat(f)).isDirectory()) f = join(f, 'index.html');
      const raw = await readFile(f), zip = TEXT.test(f);
      res.writeHead(200, { 'Content-Type': TYPES[extname(f)] || 'application/octet-stream', ...(zip ? { 'Content-Encoding': 'gzip' } : {}) });
      res.end(zip ? gzipSync(raw) : raw);
    } catch { res.writeHead(404); res.end('Not found'); }
  }).listen(0, '127.0.0.1', () => done(s));
});

function connect(url) {
  const ws = new WebSocket(url), wait = new Map(), on = new Map();
  let id = 0;
  ws.addEventListener('message', m => {
    const d = JSON.parse(m.data);
    if (d.id) { wait.get(d.id)?.(d); wait.delete(d.id); } else for (const f of on.get(d.method) || []) f(d.params);
  });
  return {
    ready: new Promise(r => ws.addEventListener('open', r)),
    send: (method, params = {}) => new Promise((ok, no) => { wait.set(++id, d => (d.error ? no(new Error(`${method}: ${d.error.message}`)) : ok(d.result))); ws.send(JSON.stringify({ id, method, params })); }),
    on: (method, f) => on.set(method, [...(on.get(method) || []), f]),
    close: () => ws.close(),
  };
}

export async function browser({ root = ROOT } = {}) {
  if (!CHROME) return null;
  const srv = await serve(root), base = `http://127.0.0.1:${srv.address().port}`;
  const profile = await mkdtemp(join(tmpdir(), 'sr-chrome-'));
  const proc = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
    '--disable-gpu', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
  let port;
  for (let i = 0; i < 100 && !port; i++) {
    await sleep(100);
    try { port = +(await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0] || 0; } catch { /* not up yet */ }
  }
  const close = async () => { proc.kill(); srv.close(); srv.closeAllConnections?.(); await sleep(200); await rm(profile, { recursive: true, force: true }).catch(() => {}); };
  if (!port) { await close(); throw new Error('Chrome did not start'); }

  async function page(path, { w = 1280, h = 800, touch = w < 700, tz = 'America/New_York', api = () => null, tiles = 'stub', reduced = false, settle = 400, missing = null } = {}) {
    const t = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
    const c = connect(t.webSocketDebuggerUrl);
    await c.ready;
    const p = { requests: [], tiles: [], bytes: 0, errors: [], api };
    await Promise.all(['Page.enable', 'Runtime.enable', 'Network.enable', 'Accessibility.enable'].map(m => c.send(m)));
    await c.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: touch ? 3 : 1, mobile: touch });
    await c.send('Emulation.setTouchEmulationEnabled', { enabled: touch, maxTouchPoints: touch ? 5 : 1 });
    await c.send('Emulation.setTimezoneOverride', { timezoneId: tz });
    await c.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference' },
      ...(touch ? [{ name: 'hover', value: 'none' }, { name: 'pointer', value: 'coarse' }] : [])] });
    await c.send('Network.setCacheDisabled', { cacheDisabled: true });
    c.on('Network.loadingFinished', e => { p.bytes += e.encodedDataLength; });
    c.on('Runtime.exceptionThrown', e => p.errors.push(e.exceptionDetails.exception?.description || e.exceptionDetails.text));
    await c.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
    c.on('Fetch.requestPaused', async ({ requestId, request }) => {
      const u = new URL(request.url), go = () => c.send('Fetch.continueRequest', { requestId });
      const answer = (code, type, body) => c.send('Fetch.fulfillRequest', { requestId, responseCode: code, body,
        responseHeaders: [{ name: 'Content-Type', value: type }, { name: 'Access-Control-Allow-Origin', value: '*' }] });
      try {
        if (!/^https?:$/.test(u.protocol)) return await go();
        // missing: one of our own files that doesn't arrive.
        if (missing && u.origin === base && u.pathname === missing) return await answer(404, 'text/plain', '');
        if (u.origin === base && !u.pathname.startsWith('/public/')) return await go();
        if (u.hostname === 'api.mapbox.com') {
          p.tiles.push(u.pathname);
          return await (tiles === 'real' ? go() : tiles === 'fail' ? answer(500, 'text/plain', '') : answer(200, 'image/png', PIXEL));
        }
        if (u.pathname.startsWith('/public/')) {
          p.requests.push(u.pathname + u.search);
          const a = await p.api(u);
          if (a === 'offline') return await c.send('Fetch.failRequest', { requestId, errorReason: 'InternetDisconnected' });
          return await answer(a?.status || (a ? 200 : 404), 'application/json', Buffer.from(JSON.stringify(a?.body ?? {})).toString('base64'));
        }
        p.requests.push(`refused ${u.host}`);
        await c.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' });
      } catch { /* the page went away while it was asked */ }
    });
    p.ev = async expression => {
      const r = await c.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    };
    p.until = async (expression, ms = 6000) => {
      for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) { const v = await p.ev(expression).catch(() => null); if (v) return v; }
      throw new Error(`never true: ${expression}`);
    };
    p.key = async (key, code = key, keyCode = { Enter: 13, ArrowDown: 40, ArrowUp: 38, Escape: 27, Tab: 9 }[key]) => {
      for (const type of ['keyDown', 'keyUp']) await c.send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: keyCode, ...(key === 'Enter' && type === 'keyDown' ? { text: '\r' } : {}) });
    };
    p.type = text => c.send('Input.insertText', { text });
    p.shot = async (full = false) => Buffer.from((await c.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: full })).data, 'base64');
    p.send = c.send;
    p.goto = async (to, wait = settle) => {
      const loaded = new Promise(r => c.on('Page.loadEventFired', r));
      await c.send('Page.navigate', { url: base + to });
      await Promise.race([loaded, sleep(10000)]);
      await sleep(wait);
    };
    p.close = async () => { await fetch(`http://127.0.0.1:${port}/json/close/${t.id}`).catch(() => {}); c.close(); };
    await p.goto(path);
    return p;
  }
  return { page, close, base };
}
