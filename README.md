# DICOM Viewer (PWA)

Τοπικός προβολέας CT/MR για κινητό (Android πρώτα). Τρέχει εξ ολοκλήρου στον browser· κανένα αρχείο δεν ανεβαίνει πουθενά.

## Χαρακτηριστικά

- Άνοιγμα μεμονωμένων `.dcm`, `.zip`, ή **ολόκληρου φακέλου** (σε desktop — στο Android Chrome διάλεξε zip ή πολλαπλά αρχεία)
- Αγνοεί αυτόματα installers/documents μέσα σε CD exports· αφαιρεί διπλότυπα (`SOPInstanceUID`)
- Κουμπί **κλεισίματος εξέτασης** (✕) για επιστροφή στην αρχική χωρίς refresh· το κουμπί ανοίγματος (πάνω αριστερά) δίνει ξανά επιλογή **αρχείων/zip ή φακέλου**
- Ομαδοποίηση ανά series, ταξινόμηση τομών με `ImagePositionPatient`/`ImageOrientationPatient` (fallback: `InstanceNumber`, όνομα)
- Πλαϊνός κατάλογος με **μικρογραφίες** όλων των series — αριστερά σε desktop· σε κινητό (≤760px) γίνεται **οριζόντιο filmstrip κάτω από την εικόνα** και το viewport παίρνει όλο το πλάτος
- **Λεξικό ιατρικών όρων**: αναγνωρισμένες συντομογραφίες στη modality/περιγραφή series (T1, STIR, ME3D, Br64, HU, Doppler κ.λπ.) — hover tip σε desktop, tap για επεξήγηση στο κινητό· κουμπί λεξικού πάνω δεξιά με αναζήτηση (~80 όροι, στα ελληνικά και αγγλικά)
- **Δύο γλώσσες (EL / EN)**: κουμπί `EN`/`ΕΛ` στο toolbar ή «English» στην αρχική οθόνη· αλλάζει όλο το UI, τα presets, τα μηνύματα και το λεξικό (αποθηκεύεται στο `localStorage`)
- **Θέμα Dark / Light / Auto**: κουμπί `Θέμα: …` στο toolbar — Auto ακολουθεί το σύστημα (`prefers-color-scheme`), Light φωτεινά μενού με μαύρο καμβά εικόνας, Dark κλασικό· αποθηκεύεται στο `localStorage` (εφαρμόζεται και πριν το πρώτο paint)
- **Οδηγός χρήσης (?)** με απλή γλώσσα για κάθε εργαλείο, **Πληροφορίες εξέτασης** με tap στο πάνω μέρος (ασθενής, ημερομηνία, μηχάνημα, TR/TE, kV, kernel κ.λπ.) και **Λίστα μετρήσεων** από το πλωτό bar (μετάβαση στη σωστή τομή/επίπεδο, διαγραφή μεμονωμένης)
- **Tooltips** σε όλα τα κουμπιά του toolbar (απλή γλώσσα, EL/EN), **drag & drop ολόκληρου φακέλου** σε desktop, **συντομεύσεις πληκτρολογίου** (1–7 λειτουργίες, 0 reset, M MPR, V 3D, C cine, P presets, I invert, E export, F full, T theme, ? οδηγός, βέλη = τομή)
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
- **MPR**: τρεις κάθετοι επίπεδοι (AX / COR / SAG, με ένδειξη λοξών επιπέδων) από πολυ-τομική σειρά, συγχρονισμένος σταυροειδής δρομέας με drag/tap/wheel, κοινό W/L + presets + invert· έξοδος συγχρονίζει τομή/W-L πίσω στην απλή προβολή
- **3D**: περιστρεφόμενη τρισδιάστατη προβολή από τον όγκο με εναλλαγή **Volume** (σκιασμένη απόδοση όγκου με gradient shading, default σε CT) ↔ **MIP** (μέγιστης έντασης)· drag = περιστροφή, pinch = zoom+pan, wheel/κουμπιά +/− = zoom, W/L mode = παράθυρο, presets/invert, progressive quality (γρήγορο low-res όσο σέρνεις, full-res refine μόλις σταματήσεις)
- **Μετρήσεις**: Απόσταση (mm) με 2 σημεία, Γωνία (°) με 3 σημεία — SVG overlay ανά τομή στην απλή προβολή, ζωντανή προεπισκόπηση· **και στα τρία επίπεδα του MPR** (ανά επίπεδο/τομή, mm/° με φυσική κλίμακα)· **ROI** (κύκλος με σύρσιμο από το κέντρο) με μέση τιμή ± SD, min/max και εμβαδόν cm²· πλωτό bar με πλήθος + «Αναίρεση»/«Καθαρισμός» εμφανίζεται μόλις υπάρχουν μετρήσεις/ROI (και στο MPR), μαζί με τα αντίστοιχα chips στο toolbar (και στο JSON export)
- **Εξαγωγή**: κουμπί «Εξαγωγή» → εικόνα **PNG** (τρέχουσα τομή με W/L/invert/rotation + caption **και καμένες πάνω της τις μετρήσεις/ROI**, σύνθετη εικόνα MPR, ή 3D), **μετρήσεις JSON** (τύπος, τιμή, επίπεδο/τομή, σημεία, ROI stats), **Εκτύπωση / PDF** (σύνοψη με στοιχεία, εικόνα και πίνακα μετρήσεων μέσω του print dialog) και **Κοινοποίηση εικόνας** μέσω του share sheet του κινητού όπου υποστηρίζεται
- **Χειροκίνητο W/L**: στο παράθυρο Presets μπορείς να γράψεις ακριβείς αριθμούς Πλάτος/Επίπεδο
- **3D auto-rotate**: κουμπί ⟳ στο 3D για αυτόματη περιστροφή του όγκου
- **PACS / DICOMweb**: επιλογή «PACS / DICOMweb» στο μενού ανοίγματος (ή στην αρχική οθόνη) → URL DICOMweb server (QIDO-RS studies/series + WADO-RS metadata/frames)· προαιρετικό **Bearer/Basic token** (sessionStorage, εφαρμόζεται και στα frame requests), ιστορικό πρόσφατων URLs, φόρτωση **ολόκληρης μελέτης** (όλες οι series) ή μεμονωμένης series· θέλει CORS-enabled server
- **PWA UX**: κουμπί **Εγκατάσταση** όταν ο browser το προσφέρει, ειδοποίηση/αυτόματη ενημέρωση νέας έκδοσης, ένδειξη **Offline** όταν χάνεται η σύνδεση
- **HU / σήμα**: παρατεταμένο πάτημα (long press) δείχνει τιμή HU σε CT ή σήμα σε MR στο σημείο
- **Presets & εικόνας**: CT presets (Οστά / Μαλακά μόρια / Πνεύμονας / Εγκέφαλος / Ευρύ / Αυτόματο), σχετικά presets MR, Invert, Στροφή 90°, Flip
- **Cine**: autoplay τομών με κλικ στο chip (8 → 15 fps → off)
- **Πλήρης προβολή**: απόκρυψη topbar/πλαϊνής/ toolbar με κουμπί εξόδου (ή Esc)
- Το κάτω toolbar κάνει οριζόντιο scroll για όλα τα εργαλεία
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
  glossary.js  Λεξικό όρων MR/CT/US (ελληνικά) + tokenizer για inline όρους
  glossary-en.js Αγγλικές επεξηγήσεις λεξικού (ίδια keys)
  i18n.js      Μεταφράσεις UI (el/en) + data-i18n helpers
  mpr.js       Φόρτωση όγκου από slices + 3 επίπεδα MPR (crosshair, W/L, invert, μετρήσεις)
  mip.js       Απλό 3D MIP (downsample + ray-march projection, περιστροφή με drag)
  main.js      UI, thumbnails, λεξικό, μετρήσεις, export, PACS, presets, cine, focus, MPR/3D ενσωμάτωση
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
