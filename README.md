# Translator Lens

Sebuah **jendela kaca (frosted glass) yang mengambang di atas aplikasi apa pun** di Windows.
Geser lensa ke atas teks — di aplikasi mana pun (browser, PDF, game, gambar) — klik
**Terjemahkan**, dan teks di bawah lensa diganti dengan terjemahannya *di tempatnya*,
dengan warna latar yang menyesuaikan agar menyatu dengan tampilan asli.

Dikembangkan dari konsep prototipe "Translator Lens" (Claude Design) menjadi aplikasi
desktop nyata.

![Konsep](docs/concept.png)

## Cara kerja

1. **Kaca mengambang** — jendela Electron transparan, tanpa bingkai, selalu di atas.
   Lensa **dikecualikan dari tangkapan layar** (`setContentProtection`, setara
   `WDA_EXCLUDEFROMCAPTURE`), sehingga tak pernah menangkap & menerjemahkan
   patch-nya sendiri.
2. **Tangkap layar** — area di bawah lensa ditangkap (`desktopCapturer`, sadar-DPI).
3. **OCR (hybrid)** — tangkapan dikirim ke **sidecar Python** yang menjalankan
   **RapidOCR (PP-OCR)** — mesin deteksi teks scene sekelas Google Lens, akurat
   pada lettering komik & aksara Jepang, gratis + offline. Bila sidecar tak
   tersedia, otomatis jatuh ke **Tesseract.js** (preprocessing upscale + PSM 11).
4. **Kelompokkan** — baris hasil OCR **dirakit menjadi blok/balon** dan digabung
   jadi kalimat utuh (dedup + buang simbol nyasar).
5. **SFX** — onomatope dipetakan ke SFX Indonesia (WHAM→BUK) atau dibiarkan
   sebagai art asli (NYA!, GAAAH) tanpa menimpa.
6. **Terjemahan** — tiap blok prosa diterjemahkan lewat endpoint gratis **Google
   Translate** (`sl=auto`, sumber terdeteksi otomatis; batch satu permintaan),
   fallback **MyMemory**.
7. **Tempel di tempatnya** — terjemahan digambar ulang di posisi blok aslinya
   (multi-baris, auto-fit, **anti-tumpang-tindih**), warna latar median di-sample
   dari layar.

> Mesin OCR & logika di atas diadaptasi/dipakai-ulang dari aplikasi referensi
> Python `hover-translator`.

## Prasyarat

- **Node.js 18+** (teruji di Node 22).
- **Python 3.10+** dengan paket OCR (untuk kualitas RapidOCR):

  ```bash
  pip install rapidocr onnxruntime opencv-python pillow pytesseract numpy
  ```

  Sidecar memakai-ulang kode OCR dari aplikasi referensi `hover-translator`.
  Secara default dicari di `C:\dev\hover-translator`; ubah dengan env var
  **`TL_REF_DIR`** bila lokasinya berbeda, atau **`TL_PYTHON`** untuk memilih
  interpreter Python tertentu.

> Tanpa Python/RapidOCR aplikasi tetap jalan — otomatis memakai **Tesseract.js**
> (kualitas lebih rendah pada manga). Model RapidOCR (ONNX) diunduh sekali lalu
> di-cache. Terjemahan butuh internet.

## Menjalankan

```bash
cd translator-lens
npm install
npm start
```

Status di bilah bawah lensa menampilkan mesin yang dipakai tiap terjemahan
(`… · RapidOCR` atau `… · Tesseract`).

Mode pengembangan (dengan DevTools):

```bash
npm run dev
```

## Pemakaian

- **Seret** kaca lewat bilah atas dan pas-kan ke **satu balon/blok teks**. Makin
  pas lensa dengan satu balon, makin akurat hasilnya (hindari menutupi banyak
  gambar sekaligus).
- Dropdown **kiri = bahasa/aksara untuk OCR** (cocokkan dengan teks di layar, mis.
  English untuk scanlation Inggris, 日本語 untuk manga mentah). Dropdown **kanan =
  bahasa hasil**. Bahasa sumber terjemahan terdeteksi otomatis.
- Klik **Terjemahkan** (atau `Ctrl+Enter`).
- Centang **Auto** agar menerjemahkan ulang tiap kali lensa digeser/diubah ukuran.
- **Ubah ukuran** lewat pegangan pojok kanan-bawah.
- **⚙ Pengaturan**:
  - **Tampilkan lensa di screenshot & streaming** (default nyala) — atur apakah
    lensa terlihat saat di-screenshot / share screen Discord/OBS. Nyala =
    terlihat (ada kedip singkat tiap menerjemahkan). Mati = disembunyikan dari
    semua perekaman layar (tanpa kedip). Lihat catatan di bawah.
  - Transparansi jendela; email opsional (hanya untuk fallback MyMemory).

## Bahasa yang didukung

English, Indonesia, 日本語, Español, Français, Deutsch, 中文, 한국어, Русский,
العربية, Português, Italiano.
(RapidOCR membaca banyak aksara sekaligus; bahasa sumber terjemahan terdeteksi
otomatis. Dropdown OCR kiri hanya relevan untuk fallback Tesseract.)

## Batasan & catatan

- **Mesin OCR**: dengan RapidOCR aktif, kualitasnya mendekati Google Lens
  (teks cetak, scanlation, hingga aksara Jepang). Tanpa Python, fallback
  Tesseract.js lebih lemah pada manga.
- **Kualitas** tetap bergantung pada ketajaman teks — pas-kan lensa ke satu balon.
- Warna latar di-sample sebagai median per blok; pada latar bergradien/gambar
  hasilnya berupa perkiraan.
- Google Lens "asli" (via Google Cloud Vision) butuh API key berbayar; RapidOCR
  adalah jalur gratis + offline terbaik.
- **Screenshot / streaming**: agar lensa tak menangkap terjemahannya sendiri,
  ia harus dikecualikan dari perekaman layar. Karena itu ada trade-off — lihat
  toggle "Tampilkan lensa di screenshot & streaming". Nyala: terlihat di
  Discord/OBS/screenshot, dengan kedip singkat saat menerjemahkan. Mati: bebas
  kedip tapi tak muncul di rekaman layar.

## Struktur proyek

```
translator-lens/
├── electron/
│   ├── main.js      # proses utama: jendela, tangkap layar, sidecar OCR, API terjemahan
│   └── preload.js   # jembatan contextBridge yang aman
├── python/
│   └── ocr_server.py # sidecar RapidOCR (stdin/stdout JSON), pakai-ulang hover-translator
├── src/
│   ├── index.html   # struktur lensa
│   ├── styles.css   # estetika frosted glass
│   └── renderer.js  # pipeline capture → OCR (RapidOCR/Tesseract) → group → translate → render
├── docs/
│   └── concept.png  # diagram konsep
├── .gitignore
├── LICENSE
├── package.json
└── README.md
```

## Roadmap ide

- [x] **Backend OCR RapidOCR (Python)** — sekelas Google Lens, gratis/offline.
- [x] Preprocessing gambar + PSM 11 (fallback Tesseract) untuk teks komik.
- [x] Pengelompokan baris menjadi blok/balon + terjemahan batch.
- [x] Terjemahan Google dengan deteksi sumber otomatis.
- [x] Lensa dikecualikan dari tangkapan (anti feedback-loop).
- [x] SFX/onomatope + anti-tumpang-tindih patch.
- [ ] Bundel sidecar Python (PyInstaller) agar tak perlu install Python manual.
- [ ] Hotkey global untuk memunculkan/menyembunyikan lensa.
- [ ] Paket installer (`electron-builder`).

## Lisensi

MIT
