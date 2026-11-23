# EverythingPDF

Aplicație desktop (macOS și Windows) pentru lucrul cu PDF-uri: semnare, unelte de pagină, conversii și securitate. Totul rulează local, fără internet — documentele nu pleacă de pe calculator.

## Funcții

- **Semnează**: semnătură scrisă (25 de fonturi de mână), desenată sau din poză; text și dată cu formatare completă (font, mărime, îngroșat, înclinat, subliniat, aliniere, culoare, fundal alb sau evidențiere), 9 formate de dată
- **Completare automată**: „My Details” (nume, e-mail, telefon, adresă), sugestii în timp ce scrii, formulare PDF completabile direct pe pagină și „Auto-fill” care pune datele lângă etichete ca „Name: ____”
- **Text selectabil** în orice PDF și **OCR offline** pentru scanări (model românesc, citește și engleză): textul recunoscut poate fi selectat, căutat, redactat și se salvează în PDF
- **Pagini**: organizare cu miniaturi — reordonare prin tragere, rotire, ștergere, extragere, inserare alt PDF
- **Îmbină / Împarte** (pe intervale, la fiecare N pagini sau automat pe capitole din cuprins)
- **Comprimă** (doar imaginile; textul rămâne vectorial)
- **PDF → Word** (.docx cu titluri, paragrafe, formatare) și **Word → PDF** (Microsoft Word / LibreOffice dacă sunt instalate, altfel convertor integrat)
- **Filigran**, **numerotare pagini** (sare automat coperta), **decupare** (detectează marginile)
- **Protejare cu parolă** (AES-256) și **redactare** reală (CNP, IBAN, e-mail, telefon detectate automat)
- **Mai multe documente deschise deodată**, în taburi (⌘W închide, Ctrl+Tab comută)
- **Cuprins inteligent**: link-urile din PDF sunt clicabile, panoul „Cuprins” arată semnele de carte, iar un cuprins tipărit (fără link-uri) e recunoscut automat: apeși pe un articol și ajungi direct la el (⌘[ te întoarce)
- Recente, documente cu stea, anulare/refacere pentru toate operațiile

## Dezvoltare

```bash
npm install        # instalează dependențele și copiază pdf.js, pdf-lib și fonturile în app/vendor
npm start          # pornește aplicația
```

## Build

```bash
npm run app:install    # construiește versiunea universală și o instalează în Aplicații (înlocuiește versiunea veche)
npm run dist:mac       # release/EverythingPDF-<versiune>-Mac.dmg (universal: Apple Silicon + Intel)
npm run dist:win-zip   # release/…-Windows-x64-portable.zip și -arm64-portable.zip
npm run dist:win       # installer .exe (NSIS) — pe Mac cu Apple Silicon necesită Rosetta
```

Aplicațiile nu sunt semnate cu certificat de dezvoltator: la prima pornire, pe Mac: click dreapta → Deschide; pe Windows: „Mai multe informații → Rulează oricum”.

## Structură

- `main.js`, `preload.js` — procesul principal Electron (fișiere, dialoguri, recente, Word → PDF)
- `app/index.html`, `app/app.css` — interfața
- `app/js/app.js` — documente, vizualizare, semnături, istoric, salvare
- `app/js/tools.js` — panourile de unelte, organizatorul de pagini, îmbinare, Word → PDF
- `app/js/ops.js` — operațiile pe PDF (pdf-lib / pdf.js)
- `app/js/docx.js` — conversia PDF → Word
- `scripts/vendor.js` — copiază bibliotecile și fonturile pentru folosire offline
