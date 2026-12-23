# EverythingPDF

A desktop app for macOS and Windows for signing, editing and converting PDFs. Everything runs locally and offline: documents never leave the computer.

## Features

- **Sign**: typed signatures (34 handwriting fonts), drawn or from a picture, plus initials; text and dates with full formatting (font, size, bold, italic, underline, alignment, color, white background or highlight) and 9 date formats
- **Saved layouts**: place the signature, name and date once on a form you sign often, save it under a name, and add everything to the next one in one click, with that day’s date
- **Fill in**: "My Details" (name, e-mail, phone, address) with suggestions as you type, fillable PDF forms filled right on the page, and "Auto-fill", which places your details next to labels such as "Name: ____"
- **Edit**: change the document’s own text in its own font, or drag it somewhere else; add text by clicking on the page, whiteout
- **Markup and drawing**: highlight, underline, strike out, sticky notes (saved as real PDF comments); pen, checkmarks, lines, arrows and shapes
- **Selectable text** in any PDF and **offline OCR** for scans (Romanian model, also reads English): recognized text can be selected, searched and redacted, and is saved into the PDF
- **Find** in the document (⌘F / Ctrl+F), ignoring case and diacritics
- **Pages**: organize with thumbnails (drag to reorder, rotate, delete, extract, insert another PDF), crop (detects the margins), page numbers (skips the cover), watermark
- **Merge / Split** (by ranges, every N pages, or by chapter from the table of contents)
- **Compress** (images only; text stays vector)
- **Convert**: PDF → Word (.docx with headings, paragraphs and formatting), Word → PDF (Microsoft Word or LibreOffice if installed, otherwise a built-in converter), images → PDF
- **Batch** work on several PDFs at once, **compare** two PDFs, and **apply to other PDFs** (put the open document's signatures, text and drawings on other files)
- **Password protection** (AES-256) and true **redaction**: redacted pages are re-drawn as images, so the hidden text is really gone; national ID numbers (CNP), IBANs, e-mails and phone numbers are detected automatically
- **Print** with a preview of every page, straight to the chosen printer
- **Tabs and windows**: several documents open at once; drag a tab out to open it in its own window, onto another window to move it, or onto the page to view documents side by side (up to 4)
- **Smart table of contents**: links in the PDF are clickable, the Contents panel shows bookmarks, and a printed table of contents without links is recognized automatically
- **Crash recovery**: unsaved changes are kept on this computer while you work, and offered at the next start if the app or the computer stopped
- Recent files and starred documents, undo/redo for every operation, light/dark theme, and automatic updates

## Development

```bash
npm install        # installs dependencies and copies pdf.js, pdf-lib, OCR data and fonts into app/vendor
npm start          # starts the app (the first run downloads the Electron binary)
```

`npm start` uses its own data folder (`EverythingPDF-dev`), so it can run next to the installed app.

## Build

```bash
npm run app:install    # macOS: builds the universal app and installs it in /Applications (replaces the old version)
npm run dist:mac       # release/EverythingPDF-<version>-Mac.dmg and .zip (universal: Apple Silicon + Intel)
npm run dist:win       # Windows installer (NSIS, x64); also builds on Apple Silicon Macs
npm run dist:win-zip   # release/…-Windows-x64-portable.zip and -arm64-portable.zip
npm run release -- "What changed"   # builds and publishes a release (bump the version in package.json first)
```

Without a Mac: on GitHub, open **Actions → Release → Run workflow**, enter what changed, and run it. GitHub's own Mac and Windows machines build both versions and publish them the same way (`.github/workflows/release.yml`).

Requires macOS 13 (Ventura) or later, or Windows 10 or later (64-bit).

The apps aren't signed with a developer certificate. On the first start, on a Mac: right-click → Open; on Windows: "More info → Run anyway".

## Updates

Releases are published in this repository. The app checks them at start and every 6 hours. On Windows (installed with the Setup.exe) the update installs itself through electron-updater; on macOS the app downloads the release's .zip, verifies its SHA-512 checksum against `latest-mac.yml`, and swaps the app when it quits. `npm run release` uploads everything as a draft, publishes it only once every file is there, then removes older releases.

## Structure

- `main.js` — Electron main process: windows and tab tear-off, files and dialogs, recent files, Word → PDF, printing, updates
- `preload.js` — the bridge between the page and the main process (`window.desktop`)
- `app/index.html`, `app/app.css` — the interface
- `app/js/app.js` — documents, tabs, viewer, signatures, history, saving
- `app/js/tools.js` — tool panels, page organizer, merge, Word → PDF, menus
- `app/js/ops.js` — PDF operations (pdf-lib / pdf.js): pages, merge, split, compress, password, redaction, OCR text layer
- `app/js/annot.js` — markup and drawing
- `app/js/pdffonts.js` — the PDF's own fonts, for Edit Text
- `app/js/recovery.js` — copies of unsaved work and restoring them after a crash (files are written by `main.js`)
- `app/js/layouts.js` — saved layouts for forms signed often
- `app/js/toolbar.js` — which buttons the toolbar has, and customizing it
- `app/js/fill.js` — My Details and auto-fill
- `app/js/extras.js` — images to PDF, batch, compare, apply to other PDFs
- `app/js/split.js` — side-by-side view and dragging tabs between windows
- `app/js/nav.js` — links, bookmarks and printed tables of contents
- `app/js/search.js` — find in document
- `app/js/ocr.js` — offline OCR (Tesseract)
- `app/js/docx.js` — PDF → Word
- `app/js/print.js` — print window
- `app/js/pdftext.js` — fixes text stored with byte-swapped characters
- `app/js/settings.js`, `app/js/updates.js` — Settings and the update notice
- `scripts/vendor.js` — copies the libraries and fonts into `app/vendor` for offline use (and patches the pdf.js worker)
- `scripts/release.js`, `scripts/install-mac.js`, `scripts/icon.js` — publishing, Mac install, icon
