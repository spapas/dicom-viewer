# DICOM Viewer (PWA)

Τοπικός προβολέας CT/MR για κινητό (Android πρώτα). Τρέχει εξ ολοκλήρου στον browser· κανένα αρχείο δεν ανεβαίνει πουθενά.

## Χαρακτηριστικά

- Άνοιγμα μεμονωμένων `.dcm`, `.zip`, ή **ολόκληρου φακέλου** (σε desktop — στο Android Chrome διάλεξε zip ή πολλαπλά αρχεία)
- Αγνοεί αυτόματα installers/documents μέσα σε CD exports· αφαιρεί διπλότυπα (`SOPInstanceUID`)
- Κουμπί **κλεισίματος εξέτασης** (✕) για επιστροφή στην αρχική χωρίς refresh· το κουμπί ανοίγματος (πάνω αριστερά) δίνει ξανά επιλογή **αρχείων/zip ή φακέλου**
- Ομαδοποίηση ανά series, ταξινόμηση τομών με `ImagePositionPatient`/`ImageOrientationPatient` (fallback: `InstanceNumber`, όνομα)
- Πλαϊνός κατάλογος με **μικρογραφίες** όλων των series (αριστερά) — επιλογή με κλικ/tap
- **Λεξικό ιατρικών όρων**: αναγνωρισμένες συντομογραφίες στη modality/περιγραφή series (T1, STIR, ME3D, Br64, HU, Doppler κ.λπ.) — hover tip σε desktop, tap για επεξήγηση στο κινητό· κουμπί λεξικού πάνω δεξιά με αναζήτηση (~80 όροι)
- Πολλαπλές εξετάσεις μαζί: ομαδοποίηση με ημερομηνία, νεότερη πρώτη
- Πολυ-πλαίσια (multi-frame) και πολυ-τομικές σειρές
- Συμπιεσμένα transfer syntaxes μέσω Cornerstone codecs (JPEG Lossless, JPEG-LS, JPEG 2000, JPEG XL, RLE, HTJ2K)
- Χειρισμός: μία λειτουργία κάθε φορά από το κάτω μενού
  - **Κύλιση**: σύρσιμο πάνω/κάτω = αλλαγή τομής (και ροδέλα σε desktop)
  - **W/L**: αριστερά-δεξιά = πλάτος, πάνω-κάτω = επίπεδο
  - **Ζουμ**: σύρσιμο πάνω/κάτω
  - **Μετακίνηση**: σύρσιμο
  - **Pinch**: ζουμ + μετακίνηση πάντα ενεργό
- **Δεξιά κάθετη μπάρα τομών** (scrubber) με ένδειξη `n/N`: σύρσιμο ή tap για άλμα κατευθείαν σε οποιαδήποτε τομή (π.χ. 15/128), συγχρονισμένη με κύλιση/wheel
- Επαναφορά προβολής (πάνω δεξιά)
- PWA: εγκαθίσταται στην αρχική οθόνη, δουλεύει offline μετά την πρώτη φόρτωση

## Τρέξιμο

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # παράγει το dist/
npm run preview
```

## Live (GitHub Pages)

**https://spapas.github.io/dicom-viewer/**

Κάθε push στο `main` κάνει build (`npm ci && npm run build`) και deploy μέσω GitHub Actions (`.github/workflows/deploy.yml`). Στο repo: Settings → Pages → Source: **GitHub Actions**.

## Εγκατάσταση στο Android

Το PWA απαιτεί HTTPS — δουλεύει στο live URL παραπάνω. Άνοιξέ το στον Chrome του κινητού → μενού ⋮ → **Add to Home screen / Install app** (μετά δουλεύει και offline). Εναλλακτικά ανέβασε το `dist/` σε όποιο static host θέλεις.

Για δοκιμή στο ίδιο Wi-Fi χωρίς deploy: `npm run dev -- --host` (δουλεύει η προβολή, αλλά όχι η εγκατάσταση/offline).

## Δομή

```
src/
  dicom.js     Ανάγνωση αρχείων/zip, εξαγωγή tags, ομαδοποίηση + ταξινόμηση series
  viewer.js    Cornerstone3D: rendering engine, stack viewport, camera/W-L/zoom/pan
  gestures.js  Pointer/pinch/wheel χειρισμοί -> viewer
  thumbs.js    Μικρογραφίες series (off-main queue + canvas, grayscale/color)
  glossary.js  Λεξικό όρων MR/CT/US + tokenizer για inline όρους
  main.js      UI, πλαϊνός κατάλογος series, λεξικό (tooltip/sheet), overlays, ροή φόρτωσης
scripts/
  make-icons.mjs        PNG εικονίδια PWA (χωρίς εξαρτήσεις)
  test-dicom.mjs        Unit tests λογικής ομαδοποίησης/ταξινόμησης
  test-glossary.mjs     Unit tests λεξικού/tokenizer (όροι, όρια λέξης, μοναδικά keys)
  smoke.mjs             Headless smoke test (Playwright + Chrome)
  make-test-series.mjs  Συνθετική πολυ-τομική σειρά για δοκιμές
  pack-folder.mjs       Καθαρά .zip ανά εξέταση από φάκελο/CD (μόνο DICOM, χωρίς διπλότυπα)
```

## Έλεγχοι

```bash
npm run test:unit
node scripts/smoke.mjs <φάκελος-με-δείγματα> [φάκελος-screenshots]
```

Το smoke test θέλει Chrome ή Edge εγκατεστημένο (ή `CHROME_PATH`). Δείγματα: `CT_small.dcm`, `MR_small.dcm`, `rtdose.dcm`, `sample.zip`, `series24/` (από `make-test-series.mjs`), `compressed/` (JPEG-LS/JPEG 2000).

## Όρια

- Χωρίς MPR, μετρήσεις, annotations, PACS/PACS-web
- Τοπικά αρχεία μόνο
- Δεν είναι πιστοποιημένο ιατροτεχνολογικό προϊόν — προσωπική θέαση μόνο
