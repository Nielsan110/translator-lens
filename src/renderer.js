'use strict';

/* ================================================================== */
/* Languages                                                           */
/*   ocr : Tesseract traineddata code (used for reading the screen)    */
/*   Translation auto-detects the source, so only the TARGET matters.  */
/* ================================================================== */
const LANGS = [
  { ocr: 'eng', mm: 'en', label: 'English' },
  { ocr: 'ind', mm: 'id', label: 'Indonesia' },
  { ocr: 'jpn', mm: 'ja', label: '日本語' },
  { ocr: 'spa', mm: 'es', label: 'Español' },
  { ocr: 'fra', mm: 'fr', label: 'Français' },
  { ocr: 'deu', mm: 'de', label: 'Deutsch' },
  { ocr: 'chi_sim', mm: 'zh-CN', label: '中文' },
  { ocr: 'kor', mm: 'ko', label: '한국어' },
  { ocr: 'rus', mm: 'ru', label: 'Русский' },
  { ocr: 'ara', mm: 'ar', label: 'العربية' },
  { ocr: 'por', mm: 'pt', label: 'Português' },
  { ocr: 'ita', mm: 'it', label: 'Italiano' },
];

const DEFAULT_SRC = 'eng';
const DEFAULT_TGT = 'id';

// OCR is done on an upscaled copy of the capture — Tesseract is far more
// accurate on larger, high-contrast glyphs (comic lettering especially).
const PRE = 2;
// Page-segmentation mode 11 = "sparse text": find as much text as possible in
// no particular order. This is the right mode for comics / scattered UI text
// (the default mode produced the garbage the user saw).
const PSM_SPARSE = '11';
const MIN_CONF = 55;
const MAX_GROUPS = 16;

/* ================================================================== */
/* DOM references                                                      */
/* ================================================================== */
const el = {
  header: document.getElementById('header'),
  srcLang: document.getElementById('srcLang'),
  tgtLang: document.getElementById('tgtLang'),
  translateBtn: document.getElementById('translateBtn'),
  autoToggle: document.getElementById('autoToggle'),
  settingsBtn: document.getElementById('settingsBtn'),
  minBtn: document.getElementById('minBtn'),
  closeBtn: document.getElementById('closeBtn'),
  body: document.getElementById('body'),
  patches: document.getElementById('patches'),
  hint: document.getElementById('hint'),
  status: document.getElementById('status'),
  resize: document.getElementById('resize'),
  settings: document.getElementById('settings'),
  settingsClose: document.getElementById('settingsClose'),
  emailInput: document.getElementById('emailInput'),
  opacityRange: document.getElementById('opacityRange'),
  opacityVal: document.getElementById('opacityVal'),
  streamToggle: document.getElementById('streamToggle'),
  sampler: document.getElementById('sampler'),
};

const sampleCtx = el.sampler.getContext('2d', { willReadFrequently: true });
// Off-screen canvas used for OCR preprocessing.
const preCanvas = document.createElement('canvas');
const preCtx = preCanvas.getContext('2d', { willReadFrequently: true });

/* ================================================================== */
/* State                                                               */
/* ================================================================== */
let ocrWorker = null;
let ocrWorkerLang = null;
let busy = false;
let autoTimer = null;
let lastSignature = '';
// Auto content-watch: re-translate when the pixels under a stationary lens change.
let autoWatch = null;
let lastCaptureSig = '';
const AUTO_POLL_MS = 900;

/* ================================================================== */
/* Settings persistence                                                */
/* ================================================================== */
function loadSettings() {
  try { return JSON.parse(localStorage.getItem('tl.settings') || '{}'); }
  catch { return {}; }
}
function saveSettings(patch) {
  const s = { ...loadSettings(), ...patch };
  localStorage.setItem('tl.settings', JSON.stringify(s));
  return s;
}

/* ================================================================== */
/* Init UI                                                             */
/* ================================================================== */
function populateLangs() {
  const settings = loadSettings();
  for (const lang of LANGS) {
    const o1 = document.createElement('option');
    o1.value = lang.ocr; o1.textContent = lang.label;
    el.srcLang.appendChild(o1);

    const o2 = document.createElement('option');
    o2.value = lang.mm; o2.textContent = lang.label;
    el.tgtLang.appendChild(o2);
  }
  el.srcLang.value = settings.src || DEFAULT_SRC;
  el.tgtLang.value = settings.tgt || DEFAULT_TGT;
  el.autoToggle.checked = !!settings.auto;

  el.emailInput.value = settings.email || '';
  const op = settings.opacity != null ? settings.opacity : 100;
  el.opacityRange.value = op;
  el.opacityVal.textContent = op + '%';
  window.lens.setOpacity(op / 100);

  // Capture-visibility. Default ON: the lens shows in screenshots/streams and no
  // longer disappears while translating (it is excluded only for the OCR frame,
  // see capture:region). One-time migration resets a stale saved value so the
  // new default takes effect once; the user can still toggle it afterwards.
  let stream;
  if (settings.captureModeV2 === undefined) {
    stream = true;
    saveSettings({ stream: true, captureModeV2: true });
  } else {
    stream = settings.stream != null ? settings.stream : true;
  }
  el.streamToggle.checked = stream;
  window.lens.setContentProtection(!stream);
}

function currentSrc() {
  return LANGS.find((l) => l.ocr === el.srcLang.value) || LANGS[0];
}
function currentTgtCode() { return el.tgtLang.value; }

/* ================================================================== */
/* Status helpers                                                      */
/* ================================================================== */
let statusHideTimer = null;
function setStatus(text, kind = 'idle', autohide = false) {
  clearTimeout(statusHideTimer);
  el.status.textContent = text;
  el.status.className = kind;
  if (autohide) {
    statusHideTimer = setTimeout(() => el.status.classList.add('hidden'), 1600);
  }
}

/* ================================================================== */
/* OCR worker                                                          */
/* ================================================================== */
async function getWorker(ocrLang) {
  if (ocrWorker && ocrWorkerLang === ocrLang) return ocrWorker;
  if (ocrWorker) {
    try { await ocrWorker.terminate(); } catch (_) {}
    ocrWorker = null; ocrWorkerLang = null;
  }
  setStatus('Menyiapkan OCR (' + ocrLang + ')…', 'working');
  ocrWorker = await Tesseract.createWorker(ocrLang, 1, {
    logger: (m) => {
      if (m.status === 'recognizing text') {
        setStatus('Membaca teks ' + Math.round((m.progress || 0) * 100) + '%', 'working');
      } else if (m.status && m.status.startsWith('loading')) {
        setStatus('Memuat data OCR…', 'working');
      }
    },
  });
  await ocrWorker.setParameters({
    tessedit_pageseg_mode: PSM_SPARSE,
    preserve_interword_spaces: '1',
  });
  ocrWorkerLang = ocrLang;
  return ocrWorker;
}

/* ================================================================== */
/* Text validity (ported from the reference app)                       */
/* ================================================================== */
function cleanText(t) { return (t || '').split(/\s+/).join(' ').trim(); }

function countAlpha(t) { let n = 0; for (const c of t) if (/[\p{L}]/u.test(c)) n++; return n; }
function countAlnum(t) { let n = 0; for (const c of t) if (/[\p{L}\p{N}]/u.test(c)) n++; return n; }

function validOcrText(t) {
  return countAlpha(t) >= 2 && countAlnum(t) >= 3;
}

// A group is worth drawing a translation patch over only if letters dominate —
// this drops logo/number blobs like "228mg" (ratio 0.4) while keeping short
// real words like "UH" (ratio 1.0).
function worthTranslating(t) {
  const letters = countAlpha(t);
  const alnum = countAlnum(t);
  return letters >= 2 && alnum > 0 && letters / alnum >= 0.6;
}

// A block that is really a file path, URL, hex dump, address, byte count or code
// token — not natural language. These are left untouched (no patch, no merge
// into prose) instead of being mangled by the translator.
function looksUntranslatable(t) {
  const s = (t || '').trim();
  if (!s) return true;
  if (/[A-Za-z]:[\\/]|\\\\|:\/\//.test(s)) return true;            // path or URL
  if (/0x[0-9a-fA-F]{2,}/.test(s)) return true;                    // hex address
  if (/\.(bin|exe|dll|ino|js|ts|py|json|cpp|c|h|hpp|txt|log|cfg|ini|bat|sh|md|csv|xml|yml|yaml)\b/i.test(s)) return true; // filename
  const letters = countAlpha(s);
  const nonspace = s.replace(/\s/g, '').length;
  if (nonspace > 0 && letters / nonspace < 0.45) return true;      // digit/symbol heavy
  // A long token with no vowel is almost always an identifier/hash, not a word.
  if (s.split(/\s+/).some((w) => w.length >= 8 && !/[aeiouAEIOU]/.test(w))) return true;
  return false;
}

const JUNK_EDGE = /^[\s`~_|—–\-<>\[\]{}()"'.,:;!?♪♫○●•*=+/\\]+|[\s`~_|—–\-<>\[\]{}♪♫○●•*=+/\\]+$/g;
function stripJunk(t) {
  return (t || '').replace(JUNK_EDGE, '').replace(/\s{2,}/g, ' ').trim();
}

/* ================================================================== */
/* OCR text corrections (subset of the reference's fix_ocr_text)       */
/* ================================================================== */
const OCR_WORD_FIXES = {
  RHIMES: 'RHYMES', HAVNT: "HAVEN'T", NOWAY: 'NO WAY', ITWAS: 'IT WAS',
  ISTHE: 'IS THE', THISIS: 'THIS IS', IFI: 'IF I', OUTT: 'OUT',
  SOMME: 'SOME', TMES: 'TIMES', MINND: 'MIND', THOS: 'THIS',
  HAPED: 'HAPPENED', TRIPED: 'TRIPPED', READIG: 'READING',
};
function fixOcrText(text) {
  text = text.replace(/(?<=\s)\/(?=\s)/g, 'I'); // stray italic-I read as slash
  text = text.replace(/\bG\.FT\b/gi, 'GIFT').replace(/\bTHAT\.S\b/gi, "THAT'S");
  for (const [wrong, right] of Object.entries(OCR_WORD_FIXES)) {
    text = text.replace(new RegExp(`\\b${wrong}\\b`, 'gi'), right);
  }
  // Re-attach Japanese honorifics: "YAMADAKUN" -> "YAMADA-KUN".
  text = text.replace(/\b([A-Z]{3,})(KUN|SAN|CHAN|SAMA|SENPAI)\b/gi, '$1-$2');
  return text;
}

/* ================================================================== */
/* SFX / onomatopoeia handling                                         */
/*   Mapped sounds become Indonesian SFX; unmapped sounds (cat noises, */
/*   screams) are left as the original art with no patch drawn.        */
/* ================================================================== */
const SFX_MAP = {
  OW: 'ADUH', OWW: 'ADUH', OUCH: 'ADUH',
  BAM: 'BUK', WHAM: 'BUK', POW: 'BUK', PUNCH: 'BUK',
  SLAM: 'BRAK', BANG: 'BRAK', CRASH: 'BRAK',
  THUD: 'DUK', STOMP: 'DUK', STEP: 'DUK', TAP: 'TUK',
  KNOCK: 'TOK', CLICK: 'KLIK', CLACK: 'TAK', CLAP: 'PLOK',
  SIGH: 'HAA', GASP: 'HAH', HUFF: 'HAH', PANT: 'HAH',
  GRIP: 'CENGKERAM', TUG: 'TARIK', RUB: 'GOSOK', PEEK: 'INTIP',
  SWISH: 'WUS', WHOOSH: 'WUS', FLAP: 'KIBAS', TURN: 'BALIK',
  MUMBLE: 'GUMAM', RUSTLE: 'SRASAK', RATTLE: 'GEMERETAK',
  THUMP: 'DEG', BADUM: 'DEG', BADUMP: 'DEG', SNAP: 'JEPRET',
};
// Sounds we recognise as SFX but deliberately keep untranslated.
const SFX_KEEP = new Set([
  'NYA', 'NYAA', 'NYAN', 'MEOW', 'MEW', 'HAHA', 'HAHAHA', 'HEHE', 'HEH',
  'HAH', 'HUH', 'UGH', 'HMM', 'HMPH', 'HMPF', 'WAAH', 'WAH', 'AH', 'AAH',
  'AHH', 'EH', 'OH', 'OHH', 'WHOA', 'GAH', 'GRR', 'TCH', 'HAA', 'GAAAH',
  'GAAAAH', 'AAAAH', 'AAAH', 'WAAAH', 'EEK', 'YAWN', 'ZZZ',
]);

// A "word" is onomatopoeia if it is a known SFX or has 3+ identical letters in
// a row (GAAAAAH, WHOOOSH) — a pattern real words practically never have, so
// ordinary words like COOL/GOOD/LOOK are not misclassified.
function wordIsSfx(w) {
  return !!SFX_MAP[w] || SFX_KEEP.has(w) || /(.)\1\1/i.test(w);
}

/** Returns { isSfx, out } where out=null means "leave original, draw nothing". */
function sfxResult(text) {
  const words = (text.toUpperCase().match(/[A-Z]+/g) || []);
  if (!words.length) return { isSfx: false };
  const repeated = words.length > 1 && new Set(words).size === 1;
  const allSfx = words.every(wordIsSfx);
  if (!(repeated || allSfx)) return { isSfx: false };
  if (words.every((w) => SFX_MAP[w])) {
    return { isSfx: true, out: words.map((w) => SFX_MAP[w]).join(' ') };
  }
  return { isSfx: true, out: null };
}

/* ================================================================== */
/* Image preprocessing for OCR                                         */
/* ================================================================== */
function preprocess(img) {
  const W = img.width * PRE, H = img.height * PRE;
  preCanvas.width = W; preCanvas.height = H;
  preCtx.imageSmoothingEnabled = true;
  preCtx.imageSmoothingQuality = 'high';
  preCtx.drawImage(img, 0, 0, W, H);

  const data = preCtx.getImageData(0, 0, W, H);
  const px = data.data;

  // Grayscale + histogram for a contrast stretch.
  const hist = new Uint32Array(256);
  for (let i = 0; i < px.length; i += 4) {
    const g = (px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114) | 0;
    px[i] = px[i + 1] = px[i + 2] = g;
    hist[g]++;
  }
  const total = W * H;
  const cut = total * 0.01;
  let lo = 0, hi = 255, acc = 0;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc > cut) { lo = v; break; } }
  acc = 0;
  for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc > cut) { hi = v; break; } }
  const span = Math.max(1, hi - lo);
  const lut = new Uint8Array(256);
  for (let v = 0; v < 256; v++) {
    lut[v] = Math.max(0, Math.min(255, ((v - lo) * 255) / span)) | 0;
  }
  for (let i = 0; i < px.length; i += 4) {
    const v = lut[px[i]];
    px[i] = px[i + 1] = px[i + 2] = v;
  }
  preCtx.putImageData(data, 0, 0);
  return preCanvas.toDataURL('image/png');
}

/* ================================================================== */
/* OCR line extraction + filtering                                     */
/* ================================================================== */
function extractLines(data, W, H) {
  const raw = [];
  const push = (ln) => {
    if (!ln || !ln.bbox) return;
    const text = cleanText(ln.text);
    if (!text || !validOcrText(text)) return;
    if ((ln.confidence || 0) < MIN_CONF) return;
    const b = ln.bbox;
    // Drop boxes clipped at the capture edge (usually partial/garbled text).
    const m = 2 * PRE;
    if (b.x0 <= m || b.y0 <= m || b.x1 >= W - m || b.y1 >= H - m) return;
    raw.push({ x: b.x0, y: b.y0, w: b.x1 - b.x0, h: b.y1 - b.y0, text });
  };
  if (Array.isArray(data.lines) && data.lines.length) {
    data.lines.forEach(push);
  } else if (Array.isArray(data.blocks)) {
    for (const b of data.blocks)
      for (const p of b.paragraphs || [])
        for (const ln of p.lines || []) push(ln);
  }
  return raw;
}

/* ================================================================== */
/* Group lines into speech-bubble-like blocks                          */
/* (simplified port of group_bubble_lines)                             */
/* ================================================================== */
function groupLines(lines) {
  const sorted = [...lines].sort((a, b) => a.y - b.y || a.x - b.x);
  const groups = [];
  for (const ln of sorted) {
    let best = null, bestScore = Infinity;
    for (const g of groups) {
      // Never fuse a code/path/number line with a prose line — keep them apart
      // so each is handled (translated or left alone) correctly.
      if (!!ln.nt !== !!g[0].nt) continue;
      const p = g[g.length - 1];
      const vgap = ln.y - (p.y + p.h);
      const maxh = Math.max(ln.h, p.h);
      const minh = Math.min(ln.h, p.h);
      const centerDist = Math.abs(ln.x + ln.w / 2 - (p.x + p.w / 2));
      // Horizontal overlap ratio — lines in one bubble/column overlap in x.
      const xOverlap = Math.min(ln.x + ln.w, p.x + p.w) - Math.max(ln.x, p.x);
      const xOverlapRatio = xOverlap / Math.max(1, Math.min(ln.w, p.w));
      const aligned = xOverlapRatio >= 0.4 || centerDist <= Math.max(ln.w, p.w) * 0.9;
      // Only merge lines of SIMILAR size — a big logo/heading must not absorb a
      // small caption below it (that was pushing the patch up and off-position).
      const similarSize = maxh <= minh * 1.8;
      // Gap tolerance scales with the SMALLER line so a tall logo can't widen it.
      // A blank-line gap exceeds this, so paragraphs stay separate blocks placed
      // at their own positions instead of fusing into one giant block.
      const stacked =
        similarSize &&
        vgap >= -minh * 0.6 &&
        vgap <= Math.max(8, minh * 0.9) &&
        aligned;
      if (stacked) {
        const score = centerDist + Math.max(0, vgap) * 0.5;
        if (score < bestScore) { bestScore = score; best = g; }
      }
    }
    if (best) best.push(ln); else groups.push([ln]);
  }
  return groups
    .map((g) => {
      const x = Math.min(...g.map((l) => l.x));
      const y = Math.min(...g.map((l) => l.y));
      const right = Math.max(...g.map((l) => l.x + l.w));
      const bottom = Math.max(...g.map((l) => l.y + l.h));
      let text = g[0].text;
      for (const l of g.slice(1)) {
        text = text.endsWith('-') ? text.slice(0, -1) + l.text : text + ' ' + l.text;
      }
      // Drop lone symbol tokens (♪ ○ | …) then trim edge junk.
      text = cleanText(text)
        .split(/\s+/)
        .filter((w) => /[\p{L}\p{N}]/u.test(w))
        .join(' ');
      const cleaned = stripJunk(text);
      return { x, y, w: right - x, h: bottom - y, text: cleaned, nt: looksUntranslatable(cleaned) };
    })
    .filter((g) => g.text)
    .sort((a, b) => a.y - b.y || a.x - b.x);
}

function overlapRatio(a, b) {
  const left = Math.max(a.x, b.x);
  const top = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.w, b.x + b.w);
  const bottom = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, right - left) * Math.max(0, bottom - top);
  const smallest = Math.min(a.w * a.h, b.w * b.h);
  return smallest > 0 ? inter / smallest : 0;
}

function dedup(groups) {
  const out = [];
  for (const g of groups) {
    const dup = out.find((e) => overlapRatio(g, e) >= 0.6);
    if (!dup) out.push(g);
    else if (g.text.length > dup.text.length) out[out.indexOf(dup)] = g;
  }
  return out;
}

/* ================================================================== */
/* Colour sampling (median of the box on the original capture)         */
/* ================================================================== */
function loadImage(dataURL) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = dataURL;
  });
}

function median(arr) {
  arr.sort((a, b) => a - b);
  return arr[arr.length >> 1] || 0;
}

function sampleBackground(imgData, W, H, ox, oy, ow, oh) {
  const rs = [], gs = [], bs = [];
  const steps = 12;
  for (let i = 0; i <= steps; i++) {
    for (let j = 0; j <= steps; j++) {
      const x = Math.min(W - 1, Math.max(0, Math.round(ox + (ow * i) / steps)));
      const y = Math.min(H - 1, Math.max(0, Math.round(oy + (oh * j) / steps)));
      const idx = (y * W + x) * 4;
      rs.push(imgData[idx]); gs.push(imgData[idx + 1]); bs.push(imgData[idx + 2]);
    }
  }
  return { r: median(rs), g: median(gs), b: median(bs) };
}

function textColorFor(bg) {
  const lum = 0.299 * bg.r + 0.587 * bg.g + 0.114 * bg.b;
  return lum > 140 ? '#141210' : '#f6f3ec';
}

/* ================================================================== */
/* needs_overlay — skip patches whose translation equals the source    */
/* ================================================================== */
function normAlnum(t) {
  return (t || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}
function needsOverlay(src, tr) {
  const n = normAlnum(tr);
  return n.length > 0 && normAlnum(src) !== n;
}

/* ================================================================== */
/* Patch rendering (multi-line, wrapped, auto-fit)                     */
/* ================================================================== */
function clearPatches() { el.patches.innerHTML = ''; }

function renderPatch(left, top, width, height, text, bg) {
  if (width < 8 || height < 7) return false;
  const div = document.createElement('div');
  div.className = 'patch';
  div.style.left = left + 'px';
  div.style.top = top + 'px';
  div.style.width = width + 'px';
  div.style.height = height + 'px';
  div.style.background = `rgb(${bg.r},${bg.g},${bg.b})`;
  div.style.color = textColorFor(bg);
  div.style.whiteSpace = 'normal';
  div.style.wordBreak = 'break-word';
  div.style.textAlign = 'left';
  div.style.justifyContent = 'flex-start';
  div.style.alignItems = 'flex-start';
  div.style.lineHeight = '1.15';
  div.textContent = text;
  el.patches.appendChild(div);

  // Shrink the font until the wrapped text fits the box.
  let fs = Math.min(22, Math.max(9, Math.floor(height * 0.55)));
  div.style.fontSize = fs + 'px';
  let guard = 0;
  while (
    fs > 7 && guard++ < 40 &&
    (div.scrollHeight > div.clientHeight + 1 || div.scrollWidth > div.clientWidth + 1)
  ) {
    fs -= 1;
    div.style.fontSize = fs + 'px';
  }
  return true;
}

/* ================================================================== */
/* Main pipeline                                                       */
/* ================================================================== */
/**
 * OCR the captured region into groups {x,y,w,h,text} in ORIGINAL capture pixels.
 * Primary engine is the Python RapidOCR sidecar; if it is unavailable it falls
 * back to the built-in Tesseract.js pipeline. Grouping into bubbles is done here
 * so both engines share the same assembly + rendering.
 */
async function ocrGroups(cap) {
  const img = await loadImage(cap.dataURL);
  el.sampler.width = img.width;
  el.sampler.height = img.height;
  sampleCtx.drawImage(img, 0, 0);
  const origData = sampleCtx.getImageData(0, 0, img.width, img.height).data;

  // Primary: Python RapidOCR sidecar (accurate scene-text line reads).
  const py = await window.lens.ocr(cap.dataURL);
  if (py && !py.error && Array.isArray(py.lines) && py.lines.length) {
    const lines = py.lines
      .map((l) => {
        const text = stripJunk(l.text);
        return { x: l.x, y: l.y, w: l.w, h: l.h, text, nt: looksUntranslatable(text) };
      })
      .filter((l) => l.text);
    const groups = dedup(groupLines(lines)).slice(0, MAX_GROUPS);
    return { engine: 'RapidOCR', img, origData, groups };
  }

  // Fallback: Tesseract.js (upscaled + preprocessed). Coordinates are divided
  // back down to original pixels so grouping/placement is engine-agnostic.
  const processedURL = preprocess(img);
  const W = img.width * PRE, H = img.height * PRE;
  const worker = await getWorker(currentSrc().ocr);
  const { data } = await worker.recognize(processedURL, {}, { blocks: true });
  const lines = extractLines(data, W, H).map((l) => ({
    x: l.x / PRE, y: l.y / PRE, w: l.w / PRE, h: l.h / PRE, text: l.text,
    nt: looksUntranslatable(l.text),
  }));
  const groups = dedup(groupLines(lines))
    .slice(0, MAX_GROUPS)
    .map((g) => ({ ...g, text: stripJunk(fixOcrText(g.text)) }))
    .filter((g) => g.text);
  return { engine: 'Tesseract', img, origData, groups };
}

async function runTranslate() {
  if (busy) return;
  busy = true;
  el.translateBtn.disabled = true;
  el.hint.style.display = 'none';

  try {
    const region = await currentRegion();
    if (!region) throw new Error('no bounds');
    if (region.width < 20 || region.height < 20) {
      setStatus('Lensa terlalu kecil', 'error', true);
      return;
    }

    setStatus('Menangkap layar…', 'working');
    // Keep the OLD patches on screen during capture: they are hidden for the
    // shot by the opacity dip in main (so never re-read), and leaving them up
    // avoids a blank flash while OCR + translation run (~1s).
    const cap = await window.lens.capture(region);
    if (!cap || !cap.dataURL) {
      setStatus('Gagal menangkap layar' + (cap && cap.error ? ': ' + cap.error : ''), 'error', true);
      return;
    }
    const sf = cap.scaleFactor || 1;

    setStatus('Membaca teks…', 'working');
    const { engine, img, origData, groups } = await ocrGroups(cap);
    if (!groups.length) {
      clearPatches();
      lastSignature = '';
      setStatus('Tidak ada teks terbaca', 'error', true);
      return;
    }

    // Classify each block as SFX/onomatopoeia or prose.
    for (const g of groups) g.sfx = sfxResult(g.text);

    // Skip the whole run if the reading is identical to what is already shown.
    const signature = groups.map((g) =>
      `${Math.round(g.x / 10)},${Math.round(g.y / 10)}:${g.text}`
    ).join('|');
    if (signature === lastSignature && el.patches.childElementCount) {
      setStatus('Sudah terjemahan terbaru', 'done', true);
      return;
    }

    // Translate only the prose blocks (SFX handled locally, source auto-detected).
    const to = currentTgtCode();
    const email = (loadSettings().email || '').trim();
    const proseIdx = [];
    const proseTexts = [];
    groups.forEach((g, i) => { if (!g.sfx.isSfx && !g.nt) { proseIdx.push(i); proseTexts.push(g.text); } });

    const translations = new Array(groups.length);
    if (proseTexts.length) {
      setStatus('Menerjemahkan ' + proseTexts.length + ' blok…', 'working');
      const resp = await window.lens.translateBatch({ texts: proseTexts, to, from: currentSrc().mm, email });
      const out = (resp && resp.texts) || proseTexts;
      proseIdx.forEach((gi, k) => { translations[gi] = out[k]; });
    }
    groups.forEach((g, i) => { if (g.sfx.isSfx) translations[i] = g.sfx.out; });

    // Decide which blocks actually get a patch.
    const candidates = [];
    for (let i = 0; i < groups.length; i++) {
      const g = groups[i];
      if (g.nt) continue; // code / path / number — leave the original as-is
      let finalText = translations[i];
      if (g.sfx.isSfx) {
        if (finalText == null) continue;          // leave original SFX art
      } else {
        finalText = finalText || g.text;
        if (!worthTranslating(g.text)) continue;  // skip logos / number blobs
        if (!needsOverlay(g.text, finalText)) continue;
      }
      candidates.push({
        left: g.x / sf, top: g.y / sf, width: g.w / sf, height: g.h / sf,
        ox: g.x, oy: g.y, ow: g.w, oh: g.h,
        text: finalText, weight: countAlpha(finalText),
      });
    }

    // Place text-richer blocks first; skip any that would overlap an already
    // placed patch (guarantees patches never cover each other).
    candidates.sort((a, b) => b.weight - a.weight);
    clearPatches();
    const placed = [];
    let shown = 0;
    for (const c of candidates) {
      const box = { x: c.left, y: c.top, w: c.width, h: c.height };
      const overlaps = placed.some((p) => {
        const inter =
          Math.max(0, Math.min(box.x + box.w, p.x + p.w) - Math.max(box.x, p.x)) *
          Math.max(0, Math.min(box.y + box.h, p.y + p.h) - Math.max(box.y, p.y));
        return inter / Math.max(1, box.w * box.h) > 0.35;
      });
      if (overlaps) continue;
      const bg = sampleBackground(origData, img.width, img.height, c.ox, c.oy, c.ow, c.oh);
      if (renderPatch(c.left, c.top, c.width, c.height, c.text, bg)) {
        placed.push(box);
        shown++;
      }
    }
    lastSignature = signature;
    setStatus(
      shown ? `Selesai · ${shown} blok · ${engine}` : 'Tidak ada yang perlu diterjemahkan',
      'done', true
    );
  } catch (err) {
    console.error(err);
    setStatus('Error: ' + (err && err.message ? err.message : String(err)), 'error', true);
  } finally {
    busy = false;
    el.translateBtn.disabled = false;
    // Re-baseline so the watcher compares against the just-drawn frame.
    if (el.autoToggle.checked) refreshAutoBaseline();
  }
}

/* ================================================================== */
/* Auto mode: one-shot (after move/resize) + content watcher           */
/* ================================================================== */
async function currentRegion() {
  const bounds = await window.lens.getBounds();
  if (!bounds) return null;
  const headerH = el.header.offsetHeight;
  return {
    x: bounds.x + 1,
    y: bounds.y + headerH,
    width: bounds.width - 2,
    height: bounds.height - headerH - 1,
  };
}

function scheduleAuto() {
  if (!el.autoToggle.checked) return;
  clearTimeout(autoTimer);
  autoTimer = setTimeout(() => runTranslate(), 280);
}

// Record the current frame's fingerprint so the watcher doesn't re-fire on it.
async function refreshAutoBaseline() {
  try {
    const region = await currentRegion();
    if (!region) return;
    const r = await window.lens.captureSignature(region);
    if (r && r.sig) lastCaptureSig = r.sig;
  } catch (_) {}
}

// Poll the region cheaply; when the pixels change (e.g. the page scrolled),
// re-translate. Uses captureSignature, which does NOT hide the lens, so there
// is no flicker unless an actual re-translate happens.
function startAutoWatch() {
  stopAutoWatch();
  if (!el.autoToggle.checked) return;
  autoWatch = setInterval(async () => {
    if (busy || !el.autoToggle.checked) return;
    try {
      const region = await currentRegion();
      if (!region || region.width < 20 || region.height < 20) return;
      const r = await window.lens.captureSignature(region);
      if (!r || !r.sig) return;
      if (!lastCaptureSig) { lastCaptureSig = r.sig; return; }
      if (r.sig !== lastCaptureSig) {
        lastCaptureSig = r.sig;
        runTranslate();
      }
    } catch (_) {}
  }, AUTO_POLL_MS);
}
function stopAutoWatch() {
  if (autoWatch) { clearInterval(autoWatch); autoWatch = null; }
}

/* ================================================================== */
/* Resize handle                                                       */
/* ================================================================== */
let resizeRAF = null;
el.resize.addEventListener('pointerdown', async (e) => {
  e.preventDefault();
  const startBounds = await window.lens.getBounds();
  const startX = e.screenX, startY = e.screenY;
  el.resize.setPointerCapture(e.pointerId);

  let pending = null;
  const onMove = (ev) => {
    pending = {
      x: startBounds.x,
      y: startBounds.y,
      width: Math.max(360, startBounds.width + (ev.screenX - startX)),
      height: Math.max(170, startBounds.height + (ev.screenY - startY)),
    };
    if (!resizeRAF) {
      resizeRAF = requestAnimationFrame(() => {
        resizeRAF = null;
        if (pending) window.lens.setBounds(pending);
      });
    }
  };
  const onUp = () => {
    el.resize.releasePointerCapture(e.pointerId);
    el.resize.removeEventListener('pointermove', onMove);
    el.resize.removeEventListener('pointerup', onUp);
    scheduleAuto();
  };
  el.resize.addEventListener('pointermove', onMove);
  el.resize.addEventListener('pointerup', onUp);
});

/* ================================================================== */
/* Wiring                                                              */
/* ================================================================== */
el.translateBtn.addEventListener('click', runTranslate);

el.srcLang.addEventListener('change', () => { saveSettings({ src: el.srcLang.value }); lastSignature = ''; });
el.tgtLang.addEventListener('change', () => { saveSettings({ tgt: el.tgtLang.value }); lastSignature = ''; });
el.autoToggle.addEventListener('change', () => {
  saveSettings({ auto: el.autoToggle.checked });
  if (el.autoToggle.checked) { startAutoWatch(); scheduleAuto(); }
  else stopAutoWatch();
});

el.minBtn.addEventListener('click', () => window.lens.minimize());
el.closeBtn.addEventListener('click', () => window.lens.close());

el.settingsBtn.addEventListener('click', () => el.settings.classList.remove('hidden'));
el.settingsClose.addEventListener('click', () => {
  saveSettings({ email: el.emailInput.value.trim() });
  el.settings.classList.add('hidden');
});
el.emailInput.addEventListener('change', () => saveSettings({ email: el.emailInput.value.trim() }));
el.opacityRange.addEventListener('input', () => {
  const v = Number(el.opacityRange.value);
  el.opacityVal.textContent = v + '%';
  window.lens.setOpacity(v / 100);
  saveSettings({ opacity: v });
});
el.streamToggle.addEventListener('change', () => {
  saveSettings({ stream: el.streamToggle.checked });
  window.lens.setContentProtection(!el.streamToggle.checked);
});

// Clear stale patches on move/resize; re-translate if Auto is on.
window.lens.onMoved(() => { clearPatches(); lastSignature = ''; lastCaptureSig = ''; scheduleAuto(); });
window.lens.onResized(() => { clearPatches(); lastSignature = ''; lastCaptureSig = ''; scheduleAuto(); });

window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); runTranslate(); }
  if (e.key === 'Escape') el.settings.classList.add('hidden');
});

/* ================================================================== */
/* Boot                                                                */
/* ================================================================== */
populateLangs();
setStatus('Siap', 'idle');
if (el.autoToggle.checked) startAutoWatch();
