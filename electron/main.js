'use strict';

const { app, BrowserWindow, ipcMain, desktopCapturer, screen } = require('electron');
const path = require('path');
const { spawn } = require('child_process');

/** The single floating lens window. */
let win = null;

/**
 * When true the window is hidden from ALL screen capture (WDA_EXCLUDEFROMCAPTURE)
 * — no feedback loop and no flicker, but the lens is invisible in the user's own
 * screenshots and Discord/OBS streams. When false the lens is visible in
 * captures, and we briefly hide it during our own capture instead. Toggled from
 * the settings drawer; default false (visible in streams).
 */
let contentProtected = false;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/* ------------------------------------------------------------------ */
/* Python OCR sidecar (RapidOCR)                                       */
/*   A long-lived process we talk to over newline-delimited JSON.      */
/*   Reused from the reference app for Google-Lens-class OCR quality.  */
/* ------------------------------------------------------------------ */
// Where the reusable OCR code (hover-translator/app.py) lives. Default to the
// sibling checkout next to this project; override with TL_REF_DIR if elsewhere.
const REF_DIR =
  process.env.TL_REF_DIR || path.resolve(__dirname, '..', '..', 'hover-translator');
const PYTHON_CMD = process.env.TL_PYTHON || 'python';

const py = {
  proc: null,
  ready: false,
  error: null,
  buf: '',
  nextId: 1,
  pending: new Map(),
};

function startPython() {
  const script = path.join(__dirname, '..', 'python', 'ocr_server.py');
  try {
    py.proc = spawn(PYTHON_CMD, [script, REF_DIR], {
      cwd: path.join(__dirname, '..'),
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
    });
  } catch (err) {
    py.error = String(err && err.message ? err.message : err);
    py.proc = null;
    return;
  }

  py.proc.stdout.setEncoding('utf8');
  py.proc.stdout.on('data', (chunk) => {
    py.buf += chunk;
    let nl;
    while ((nl = py.buf.indexOf('\n')) >= 0) {
      const line = py.buf.slice(0, nl).trim();
      py.buf = py.buf.slice(nl + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      if (Object.prototype.hasOwnProperty.call(msg, 'ready')) {
        py.ready = !!msg.ready;
        if (!msg.ready) py.error = msg.error || 'sidecar not ready';
        continue;
      }
      if (msg.id != null && py.pending.has(msg.id)) {
        py.pending.get(msg.id)(msg);
        py.pending.delete(msg.id);
      }
    }
  });
  py.proc.stderr.on('data', () => { /* RapidOCR logs — ignore */ });
  py.proc.on('exit', (code) => {
    py.ready = false;
    py.proc = null;
    if (code) py.error = 'sidecar exited (code ' + code + ')';
    // Reject any in-flight requests so the renderer can fall back.
    for (const resolve of py.pending.values()) resolve({ error: 'sidecar exited' });
    py.pending.clear();
  });
}

function pyOcr(base64) {
  return new Promise((resolve) => {
    if (!py.proc || !py.ready) return resolve({ error: py.error || 'sidecar not ready' });
    const id = py.nextId++;
    py.pending.set(id, resolve);
    try {
      py.proc.stdin.write(JSON.stringify({ id, img: base64 }) + '\n');
    } catch (err) {
      py.pending.delete(id);
      return resolve({ error: String(err && err.message ? err.message : err) });
    }
    setTimeout(() => {
      if (py.pending.has(id)) { py.pending.delete(id); resolve({ error: 'ocr timeout' }); }
    }, 25000);
  });
}

ipcMain.handle('ocr:image', async (_evt, dataURL) => {
  const base64 = String(dataURL || '').replace(/^data:image\/\w+;base64,/, '');
  if (!base64) return { error: 'empty image' };
  return await pyOcr(base64);
});

ipcMain.handle('ocr:status', () => ({ ready: py.ready, running: !!py.proc, error: py.error }));

function createWindow() {
  const primary = screen.getPrimaryDisplay();
  const { width: sw, height: sh } = primary.workAreaSize;

  win = new BrowserWindow({
    width: 480,
    height: 340,
    x: Math.round(sw / 2 - 240),
    y: Math.round(sh / 2 - 170),
    minWidth: 360,
    minHeight: 170,
    frame: false,
    transparent: true,
    resizable: true,
    alwaysOnTop: true,
    hasShadow: false,
    skipTaskbar: false,
    backgroundColor: '#00000000',
    title: 'Translator Lens',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  // Stay above virtually everything, including fullscreen apps.
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  // Apply the current capture-visibility mode (renderer overrides from saved
  // settings once it loads).
  try { win.setContentProtection(contentProtected); } catch (_) {}

  win.loadFile(path.join(__dirname, '..', 'src', 'index.html'));

  win.on('move', () => { if (win && !win.isDestroyed()) win.webContents.send('lens:moved'); });
  win.on('resize', () => { if (win && !win.isDestroyed()) win.webContents.send('lens:resized'); });
  win.on('closed', () => { win = null; });

  if (process.argv.includes('--dev')) {
    win.webContents.openDevTools({ mode: 'detach' });
  }
}

app.whenReady().then(() => {
  startPython();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => { if (py.proc) { try { py.proc.kill(); } catch (_) {} } });

/* ------------------------------------------------------------------ */
/* Window control IPC                                                  */
/* ------------------------------------------------------------------ */

ipcMain.handle('lens:getBounds', () => (win ? win.getBounds() : null));

ipcMain.handle('lens:setBounds', (_evt, bounds) => {
  if (!win) return;
  const b = win.getBounds();
  win.setBounds({
    x: Math.round(bounds.x ?? b.x),
    y: Math.round(bounds.y ?? b.y),
    width: Math.max(360, Math.round(bounds.width ?? b.width)),
    height: Math.max(170, Math.round(bounds.height ?? b.height)),
  });
});

ipcMain.handle('lens:minimize', () => { if (win) win.minimize(); });
ipcMain.handle('lens:close', () => { if (win) win.close(); });

ipcMain.handle('lens:setIgnoreMouse', (_evt, ignore) => {
  if (win) win.setIgnoreMouseEvents(!!ignore, { forward: true });
});

ipcMain.handle('lens:setOpacity', (_evt, value) => {
  if (win) win.setOpacity(Math.max(0.1, Math.min(1, Number(value) || 1)));
});

ipcMain.handle('lens:setContentProtection', (_evt, on) => {
  contentProtected = !!on;
  if (win) { try { win.setContentProtection(contentProtected); } catch (_) {} }
});

/* ------------------------------------------------------------------ */
/* Screen capture under the lens                                       */
/* ------------------------------------------------------------------ */

/**
 * Capture the screen region behind the lens body.
 * `region` is in DIP screen coordinates: { x, y, width, height }.
 * Returns a cropped PNG data URL plus the effective scale factor so the
 * renderer can map OCR pixel boxes back to CSS/DIP coordinates.
 */
ipcMain.handle('capture:region', async (_evt, region) => {
  if (!win) return { dataURL: null, error: 'no window' };

  const centre = {
    x: Math.round(region.x + region.width / 2),
    y: Math.round(region.y + region.height / 2),
  };
  const disp = screen.getDisplayNearestPoint(centre);

  // Exclude the lens from THIS capture only, without hiding it: flip
  // WDA_EXCLUDEFROMCAPTURE on for the shot, then off. The window stays fully
  // visible (and in the user's own screenshots) and never disappears, yet our
  // OCR gets a clean frame with no lens in it. If the user turned on persistent
  // protection, it is already excluded and we do nothing.
  let restoreProtect = false;
  if (!contentProtected) {
    try { win.setContentProtection(true); restoreProtect = true; } catch (_) {}
    await sleep(60); // give the compositor a frame to drop the overlay
  } else {
    await sleep(10);
  }

  let result = { dataURL: null, scaleFactor: 1, width: 0, height: 0 };
  try {
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: {
        width: Math.round(disp.size.width * disp.scaleFactor),
        height: Math.round(disp.size.height * disp.scaleFactor),
      },
    });

    let src =
      sources.find((s) => String(s.display_id) === String(disp.id)) ||
      sources.find((s) => s.id.includes(String(disp.id))) ||
      sources[0];

    if (src && src.thumbnail && !src.thumbnail.isEmpty()) {
      const full = src.thumbnail;
      const fs = full.getSize();
      // Derive the real scale factor from the actual thumbnail dimensions —
      // more reliable than trusting disp.scaleFactor across mixed-DPI setups.
      const sfx = fs.width / disp.size.width;
      const sfy = fs.height / disp.size.height;

      let cx = Math.round((region.x - disp.bounds.x) * sfx);
      let cy = Math.round((region.y - disp.bounds.y) * sfy);
      let cw = Math.round(region.width * sfx);
      let ch = Math.round(region.height * sfy);

      // Clamp to the captured image bounds.
      cx = Math.max(0, Math.min(cx, fs.width - 1));
      cy = Math.max(0, Math.min(cy, fs.height - 1));
      cw = Math.max(1, Math.min(cw, fs.width - cx));
      ch = Math.max(1, Math.min(ch, fs.height - cy));

      const cropped = full.crop({ x: cx, y: cy, width: cw, height: ch });
      const size = cropped.getSize();
      result = {
        dataURL: cropped.toDataURL(),
        scaleFactor: sfx,
        width: size.width,
        height: size.height,
      };
    } else {
      result.error = 'empty capture';
    }
  } catch (err) {
    result.error = String(err && err.message ? err.message : err);
  } finally {
    if (restoreProtect) { try { win.setContentProtection(false); } catch (_) {} }
  }

  return result;
});

/**
 * Cheap change-detector for Auto mode: capture the region at low resolution
 * WITHOUT hiding the lens (so no flicker) and return a coarse hash. The renderer
 * polls this and only runs the real pipeline when the hash changes.
 */
ipcMain.handle('capture:signature', async (_evt, region) => {
  if (!win) return { sig: null };
  const centre = {
    x: Math.round(region.x + region.width / 2),
    y: Math.round(region.y + region.height / 2),
  };
  const disp = screen.getDisplayNearestPoint(centre);
  try {
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: {
        width: Math.round((disp.size.width * disp.scaleFactor) / 4),
        height: Math.round((disp.size.height * disp.scaleFactor) / 4),
      },
    });
    const src =
      sources.find((s) => String(s.display_id) === String(disp.id)) ||
      sources.find((s) => s.id.includes(String(disp.id))) ||
      sources[0];
    if (!src || !src.thumbnail || src.thumbnail.isEmpty()) return { sig: null };
    const full = src.thumbnail;
    const fs = full.getSize();
    const sfx = fs.width / disp.size.width;
    const sfy = fs.height / disp.size.height;
    let cx = Math.round((region.x - disp.bounds.x) * sfx);
    let cy = Math.round((region.y - disp.bounds.y) * sfy);
    let cw = Math.round(region.width * sfx);
    let ch = Math.round(region.height * sfy);
    cx = Math.max(0, Math.min(cx, fs.width - 1));
    cy = Math.max(0, Math.min(cy, fs.height - 1));
    cw = Math.max(1, Math.min(cw, fs.width - cx));
    ch = Math.max(1, Math.min(ch, fs.height - cy));
    const cropped = full.crop({ x: cx, y: cy, width: cw, height: ch });
    const buf = cropped.toBitmap();
    // FNV-1a over a sparse sample of the pixels — fast and change-sensitive.
    let h = 2166136261;
    for (let i = 0; i < buf.length; i += 199) { h = ((h ^ buf[i]) * 16777619) >>> 0; }
    const size = cropped.getSize();
    return { sig: h.toString(16) + ':' + size.width + 'x' + size.height };
  } catch (_) {
    return { sig: null };
  }
});

/* ------------------------------------------------------------------ */
/* Translation (free, no API key)                                      */
/*                                                                     */
/* Primary: Google's free web endpoint (translate_a/single) with       */
/* sl=auto — same source the reference app uses. It auto-detects the    */
/* source language (so the user never has to pick it) and returns much  */
/* better results than MyMemory. Fallbacks: MyMemory, then LibreTranslate.*/
/* ------------------------------------------------------------------ */

// Abort a translation request that hangs, so a slow endpoint never stalls the
// whole pipeline (OCR already has its own timeout).
async function fetchWithTimeout(url, opts, ms = 8000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

function decodeEntities(str) {
  if (!str) return str;
  return str
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(parseInt(n, 10)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

async function googleTranslate(text, to) {
  const params = new URLSearchParams({
    client: 'gtx', sl: 'auto', tl: to, dt: 't', q: text,
  });
  const url = `https://translate.googleapis.com/translate_a/single?${params.toString()}`;
  const res = await fetchWithTimeout(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!res.ok) throw new Error('google http ' + res.status);
  const data = await res.json();
  // data[0] is an array of [translatedChunk, sourceChunk, ...]; joining the
  // chunks preserves the newlines we send, so batch order is retained.
  const out = (data[0] || []).map((part) => part[0]).filter(Boolean).join('');
  return out;
}

async function myMemoryTranslate(text, to, from, email) {
  // MyMemory rejects "auto" as a source — it needs a real language code. Use the
  // OCR language the user picked as the hint, falling back to English.
  const src = (from && from !== 'auto') ? from : 'en';
  const params = new URLSearchParams({ q: text, langpair: `${src}|${to}` });
  if (email) params.set('de', email);
  const res = await fetchWithTimeout(
    `https://api.mymemory.translated.net/get?${params.toString()}`,
    { headers: { 'User-Agent': 'TranslatorLens/1.0' } }
  );
  const json = await res.json();
  const out = json && json.responseData && json.responseData.translatedText;
  if (out) return decodeEntities(out);
  throw new Error((json && json.responseDetails) || 'mymemory failed');
}

/* Small LRU cache so a block that was already translated (e.g. the same speech
 * bubble re-read in Auto mode) returns instantly and costs no network call. */
const _transCache = new Map();
const TRANS_CACHE_MAX = 500;
const cacheKey = (to, t) => to + '\n' + t;
function cacheGet(to, t) {
  const k = cacheKey(to, t);
  const v = _transCache.get(k);
  if (v !== undefined) { _transCache.delete(k); _transCache.set(k, v); } // bump LRU
  return v;
}
function cacheSet(to, t, v) {
  const k = cacheKey(to, t);
  if (_transCache.has(k)) _transCache.delete(k);
  else if (_transCache.size >= TRANS_CACHE_MAX) _transCache.delete(_transCache.keys().next().value);
  _transCache.set(k, v);
}

/**
 * Translate an array of strings to `to`. Cached entries are filled instantly;
 * only the misses hit the network, sent as one newline-joined request (fast,
 * keeps context). If the line count comes back wrong, falls back to translating
 * each missing entry individually. `from` is the source-language hint used by
 * MyMemory (Google auto-detects).
 */
async function translateBatch(texts, to, from, email) {
  const clean = texts.map((t) => (t || '').replace(/\r?\n/g, ' ').trim());
  const result = new Array(clean.length);
  const need = [];
  const needTexts = [];
  clean.forEach((t, i) => {
    if (!t) { result[i] = ''; return; }
    const hit = cacheGet(to, t);
    if (hit !== undefined) { result[i] = hit; return; }
    need.push(i); needTexts.push(t);
  });
  if (!need.length) return result;

  const engines = [
    (s) => googleTranslate(s, to),
    (s) => myMemoryTranslate(s, to, from, email),
  ];

  let out = null;
  for (const engine of engines) {
    try {
      const whole = await engine(needTexts.join('\n'));
      let parts = whole.split('\n').map((p) => p.trim());
      if (parts.length !== needTexts.length) {
        // Line count mismatch — translate each missing entry individually.
        parts = await Promise.all(
          needTexts.map((s) => engine(s).then((r) => r.trim()).catch(() => s))
        );
      }
      out = parts;
      break;
    } catch (_) {
      // try next engine
    }
  }
  if (!out) out = needTexts.slice(); // everything failed — sources unchanged

  need.forEach((gi, k) => {
    const v = out[k];
    result[gi] = v;
    if (v && v !== needTexts[k]) cacheSet(to, needTexts[k], v); // don't cache failures
  });
  return result;
}

ipcMain.handle('translate:batch', async (_evt, payload) => {
  const texts = Array.isArray(payload.texts) ? payload.texts : [];
  const to = payload.to || 'id';
  const from = payload.from || '';
  const email = payload.email || '';
  try {
    return { texts: await translateBatch(texts, to, from, email), ok: true };
  } catch (err) {
    return { texts, ok: false, error: String(err && err.message ? err.message : err) };
  }
});

// Kept for single-string callers / backward compatibility.
ipcMain.handle('translate:text', async (_evt, payload) => {
  const text = (payload.text || '').trim();
  const to = payload.to || 'id';
  const from = payload.from || '';
  const email = payload.email || '';
  if (!text) return { text: '', ok: true };
  const [out] = await translateBatch([text], to, from, email);
  return { text: out || text, ok: true };
});
