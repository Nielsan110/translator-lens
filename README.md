# Translator Lens

A frosted-glass floating translator overlay for Windows — drag the lens over any app (browser, PDF, game, manga, image) and translate on-screen text **in place**.

![Translator Lens Concept](docs/concept.png)

---

<details open>
<summary><strong>🇬🇧 English</strong> (click to expand / collapse)</summary>

<br>

### How It Works
1. **Floating glass overlay** — frameless, transparent, always-on-top Electron window. Excludes itself from screen capture during translation so it never reads its own translated patches.
2. **DPI-aware screen capture** — grabs the exact region underneath the lens via `desktopCapturer`.
3. **Hybrid OCR (RapidOCR + Tesseract.js fallback)** — runs **RapidOCR (PP-OCR)** offline in a lightweight Python sidecar for accurate scene-text, comic lettering, and CJK recognition. If Python/RapidOCR is not installed, automatically falls back to **Tesseract.js** (2× upscale + sparse-text PSM 11).
4. **Bubble & block grouping** — merges detected OCR lines into complete speech bubbles/paragraphs, deduplicating and filtering stray symbols.
5. **SFX handling** — maps common comic onomatopoeia (e.g. `WHAM → BUK`) or preserves original stylized art text.
6. **Batch translation** — translates all blocks in one request via **Google Translate** (`sl=auto` auto-detect), with **MyMemory** fallback.
7. **In-place rendering** — paints auto-fitted, anti-overlap translated text directly over the original regions using median background color sampling.

### Requirements
- **Node.js 18+** (tested on Node 22)
- *(Optional, recommended)* **Python 3.10+** for offline RapidOCR:
  ```powershell
  pip install -r python/requirements.txt
  ```
  > Works without Python too — automatically falls back to built-in **Tesseract.js**. RapidOCR ONNX models download once and cache locally. Set `TL_PYTHON` if you use a custom Python path.

### Quick Start
```powershell
git clone https://github.com/Nielsan110/translator-lens.git
cd translator-lens
npm install
npm start
```
Development mode (with DevTools):
```powershell
npm run dev
```
The bottom status bar shows the active OCR engine (`RapidOCR` or `Tesseract`).

### Usage
- **Drag** the top bar to position the lens over a text block or speech bubble.
- **Left dropdown**: OCR language hint (used for Tesseract fallback; RapidOCR auto-reads multiple scripts). **Right dropdown**: target translation language.
- Click **Translate** (or press `Ctrl+Enter`).
- Enable **Auto** to automatically re-translate whenever you move/resize the lens or when on-screen text changes.
- **Resize** using the bottom-right handle.
- **Settings (⚙)**:
  - **Show lens in screenshots & streams** — toggle between visible in Discord/OBS/screenshots vs hidden via `WDA_EXCLUDEFROMCAPTURE` (zero flicker).
  - Window opacity & optional email (for higher MyMemory fallback quota).

### Supported Languages
English, Indonesian, Japanese (日本語), Spanish, French, German, Chinese (中文), Korean (한국어), Russian, Arabic, Portuguese, Italian.

### Project Structure
```text
translator-lens/
├── electron/
│   ├── main.js          # Electron main process, capture, OCR sidecar & translate IPC
│   └── preload.js       # Context-isolated preload bridge
├── python/
│   ├── ocr_server.py    # Standalone RapidOCR JSON stdin/stdout sidecar
│   └── requirements.txt # Python dependencies for RapidOCR
├── src/
│   ├── index.html       # Lens UI layout
│   ├── styles.css       # Frosted-glass styling
│   └── renderer.js      # Capture → OCR → grouping → translate → overlay render
├── docs/
│   └── concept.png      # Concept overview
├── package.json
└── README.md
```

### Roadmap
- [x] Offline **RapidOCR (PP-OCR)** Python sidecar + **Tesseract.js** fallback
- [x] Speech-bubble line grouping, deduplication & batch translation
- [x] Auto source-language detection + MyMemory fallback
- [x] Self-capture exclusion & anti-overlap patch rendering
- [x] Comic SFX mapping
- [ ] Bundled Python sidecar (`PyInstaller`) for zero-Python installs
- [ ] Global show/hide hotkey
- [ ] Windows installer package (`electron-builder`)

### License
MIT

</details>

<details>
<summary><strong>🇮🇩 Bahasa Indonesia</strong> (klik untuk buka / tutup)</summary>

<br>

### Cara Kerja
1. **Kaca mengambang** — jendela Electron transparan, tanpa bingkai, selalu di atas. Lensa mengecualikan dirinya dari tangkapan layar saat menerjemahkan supaya tidak pernah membaca ulang hasil terjemahannya sendiri.
2. **Tangkap layar sadar-DPI** — menangkap area tepat di bawah lensa lewat `desktopCapturer`.
3. **OCR Hybrid (RapidOCR + fallback Tesseract.js)** — menjalankan **RapidOCR (PP-OCR)** secara offline lewat sidecar Python untuk deteksi teks komik, UI game, dan aksara Jepang/CJK yang tajam. Jika Python/RapidOCR belum terpasang, otomatis memakai **Tesseract.js** (upscale 2× + PSM 11).
4. **Pengelompokan blok/balon** — menggabungkan baris OCR menjadi kalimat utuh per balon dialog (deduplikasi + buang simbol acak).
5. **Penanganan SFX** — memetakan onomatope komik (`WHAM → BUK`) atau membiarkan teks efek aslinya tetap utuh.
6. **Terjemahan batch** — menerjemahkan semua blok sekaligus lewat **Google Translate** (`sl=auto`, deteksi bahasa otomatis), dengan cadangan **MyMemory**.
7. **Tempel di tempatnya** — menggambar ulang terjemahan pas di posisi teks asli (multi-baris, auto-fit, anti-tumpang-tindih) dengan warna latar median dari layar.

### Prasyarat
- **Node.js 18+** (teruji di Node 22)
- *(Opsional, disarankan)* **Python 3.10+** untuk RapidOCR offline:
  ```powershell
  pip install -r python/requirements.txt
  ```
  > Tanpa Python aplikasi tetap jalan otomatis memakai **Tesseract.js**. Model ONNX RapidOCR diunduh sekali lalu di-cache lokal. Gunakan env var `TL_PYTHON` jika memakai path Python khusus.

### Cara Menjalankan
```powershell
git clone https://github.com/Nielsan110/translator-lens.git
cd translator-lens
npm install
npm start
```
Mode pengembangan (dengan DevTools):
```powershell
npm run dev
```
Bilah status bawah menampilkan mesin OCR yang aktif (`RapidOCR` atau `Tesseract`).

### Cara Pakai
- **Seret** bilah atas dan posisikan lensa di atas blok teks atau balon dialog.
- **Dropdown kiri**: pilihan bahasa OCR (untuk fallback Tesseract; RapidOCR otomatis membaca banyak aksara). **Dropdown kanan**: bahasa hasil terjemahan.
- Klik **Terjemahkan** (atau tekan `Ctrl+Enter`).
- Aktifkan **Auto** agar otomatis menerjemahkan ulang saat lensa digeser/diubah ukuran atau teks di layar berubah.
- **Ubah ukuran** lewat pojok kanan-bawah.
- **Pengaturan (⚙)**:
  - **Tampilkan lensa di screenshot & streaming** — pilih apakah lensa terlihat di Discord/OBS/screenshot atau disembunyikan lewat `WDA_EXCLUDEFROMCAPTURE` (tanpa kedip).
  - Transparansi jendela & email opsional (untuk kuota fallback MyMemory).

### Bahasa yang Didukung
English, Indonesia, 日本語, Español, Français, Deutsch, 中文, 한국어, Русский, العربية, Português, Italiano.

### Struktur Proyek
```text
translator-lens/
├── electron/
│   ├── main.js          # Proses utama Electron, capture, sidecar OCR & IPC terjemahan
│   └── preload.js       # Jembatan contextBridge
├── python/
│   ├── ocr_server.py    # Sidecar RapidOCR mandiri (JSON stdin/stdout)
│   └── requirements.txt # Dependensi Python untuk RapidOCR
├── src/
│   ├── index.html       # Struktur tampilan lensa
│   ├── styles.css       # Gaya frosted glass
│   └── renderer.js      # Pipeline capture → OCR → kelompokkan → terjemah → render
├── docs/
│   └── concept.png      # Diagram konsep
├── package.json
└── README.md
```

### Lisensi
MIT

</details>
