// Small two-language UI dictionary (Greek default, English toggle) + DOM helpers.
const STORAGE_KEY = 'dicomViewerLang';
const SUPPORTED = ['el', 'en'];

function loadInitial() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (SUPPORTED.includes(saved)) {
      return saved;
    }
  } catch {
    // storage unavailable (private mode etc.)
  }
  return 'el';
}

let current = loadInitial();

export function getLang() {
  return current;
}

export function setLang(lang) {
  if (!SUPPORTED.includes(lang)) {
    return;
  }
  current = lang;
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    // ignore
  }
}

const MESSAGES = {
  el: {
    'open.title': 'Άνοιγμα αρχείων ή φακέλου',
    'glossary.title': 'Λεξικό ιατρικών όρων',
    'reset.title': 'Επαναφορά προβολής',
    'close.title': 'Κλείσιμο εξέτασης',
    'slider.aria': 'Τομή',
    'empty.hint': 'CT / MR στον browser. Τοπική προβολή — τα αρχεία δεν ανεβαίνουν πουθενά.',
    'empty.openFiles': 'Επιλογή αρχείων',
    'empty.openFolder': 'Επιλογή φακέλου',
    'empty.formats': 'Δέχεται .dcm, αρχεία χωρίς κατάληξη ή .zip',
    'toolbar.aria': 'Εργαλεία',
    'mode.scroll': 'Κύλιση',
    'mode.windowTitle': 'Παράθυρο / Επίπεδο',
    'mode.zoom': 'Ζουμ',
    'mode.pan': 'Μετακίνηση',
    'mode.distance': 'Απόσταση',
    'mode.angle': 'Γωνία',
    'mode.roi': 'ROI',
    'mode.undo': 'Αναίρεση',
    'mode.rotate': 'Στροφή',
    'mode.clear': 'Καθαρισμός',
    'mode.export': 'Εξαγωγή',
    'mode.install': 'Εγκατάσταση',
    'toast.roiHint': 'Σύρε από το κέντρο για κυκλικό ROI (μέση τιμή, SD, min/max)',
    'pwa.update': 'Νέα έκδοση — ενημέρωση…',
    'pwa.offlineReady': 'Έτοιμο για offline χρήση',
    'status.offline': 'Εκτός σύνδεσης',
    'status.online': 'Σε σύνδεση',
    'pacs.loadStudy': 'Όλη η μελέτη',
    'pacs.tokenPlaceholder': 'Bearer token (προαιρετικό)',
    'mode.focus': 'Πλήρης',
    'export.sheet': 'Εξαγωγή',
    'export.png': 'Εικόνα (PNG)',
    'export.json': 'Μετρήσεις (JSON)',
    'export.hint': 'Το αρχείο αποθηκεύεται στη συσκευή σου — τίποτα δεν ανεβαίνει πουθενά.',
    'export.noMeasurements': 'Δεν υπάρχουν μετρήσεις για εξαγωγή',
    'export.error': 'Αποτυχία εξαγωγής',
    'busy.mip': 'Προετοιμασία 3D {pct}%',
    'toast.mipFailed': 'Αποτυχία δημιουργίας 3D προβολής',
    'lang.switch': 'Αλλαγή γλώσσας',
    'focus.exit': 'Έξοδος',
    'sheet.close': 'Κλείσιμο',
    'unknown.patient': 'Άγνωστος ασθενής',
    'default.series': 'Σειρά',
    'toast.loadSeriesFail': 'Αποτυχία φόρτωσης σειράς — πιθανώς μη υποστηριζόμενη συμπίεση',
    'toast.noValidDicom': 'Δεν βρέθηκαν έγκυρα αρχεία DICOM',
    'toast.skipped': 'Παραλείφθηκαν {n} μη-DICOM αρχεία',
    'toast.readError': 'Σφάλμα ανάγνωσης αρχείων',
    'toast.webgl': 'Το WebGL δεν είναι διαθέσιμο σε αυτόν τον browser',
    'toast.noStudy': 'Άνοιξε πρώτα εξέταση',
    'toast.measureMpr': 'Οι μετρήσεις είναι διαθέσιμες μόνο σε απλή προβολή',
    'toast.distanceHint': 'Πάτησε 2 σημεία για απόσταση (mm)',
    'toast.angleHint': 'Πάτησε 3 σημεία: αρχή, κορυφή, τέλος (μοίρες)',
    'toast.cleared': 'Καθαρίστηκαν οι μετρήσεις',
    'toast.rotateMpr': 'Η στροφή είναι διαθέσιμη μόνο σε απλή προβολή',
    'toast.flipMpr': 'Το flip είναι διαθέσιμο μόνο σε απλή προβολή',
    'toast.cineMpr': 'Το Cine δεν είναι διαθέσιμο σε MPR',
    'toast.mprNeeds': 'Το MPR χρειάζεται πολυ-τομική σειρά με ομοιόμορφες τομές',
    'toast.mprFailed': 'Αποτυχία δημιουργίας MPR',
    'busy.reading': 'Ανάγνωση αρχείων…',
    'busy.readingN': 'Ανάγνωση {done}/{total}',
    'busy.loading': 'Φόρτωση εικόνων…',
    'busy.mpr': 'Προετοιμασία MPR {pct}%',
    'probe.signal': 'Σήμα {value}',
    'open.sheet': 'Άνοιγμα εξέτασης',
    'open.files': 'Αρχεία ή .zip',
    'open.folder': 'Φάκελος',
    'open.pacs': 'PACS / DICOMweb',
    'pacs.sheet': 'Σύνδεση PACS (DICOMweb)',
    'pacs.connect': 'Αναζήτηση εξετάσεων',
    'pacs.hint': 'Δουλεύει με DICOMweb server (QIDO-RS / WADO-RS) που επιτρέπει CORS. Το URL μένει αποθηκευμένο στη συσκευή.',
    'pacs.loadingStudies': 'Φόρτωση εξετάσεων…',
    'pacs.noStudies': 'Δεν βρέθηκαν εξετάσεις',
    'pacs.error': 'Αποτυχία σύνδεσης — έλεγξε URL/CORS',
    'pacs.loading': 'Φόρτωση από PACS…',
    'pacs.back': '← Εξετάσεις',
    'pacs.seriesEmpty': 'Δεν βρέθηκαν σειρές',
    'open.hint': 'Ο φάκελος ανοίγει κατευθείαν σε desktop Chrome. Στο κινητό διάλεξε .zip ή πολλά αρχεία μαζί.',
    'presets.sheet': 'Παράθυρο / Επίπεδο (presets)',
    'preset.default': 'Αυτόματο (DICOM)',
    'preset.bone': 'Οστά',
    'preset.soft': 'Μαλακά μόρια',
    'preset.lung': 'Πνεύμονας',
    'preset.brain': 'Εγκέφαλος',
    'preset.wide': 'Ευρύ',
    'preset.contrast': 'Περισσότερη αντίθεση',
    'preset.softer': 'Πιο απαλό',
    'glossary.sheet': 'Λεξικό ιατρικών όρων',
    'glossary.search': 'Αναζήτηση: π.χ. STIR, T2, HU, Doppler',
    'glossary.empty': 'Δεν βρέθηκε όρος. Δοκίμασε π.χ. STIR, FSE, T1, HU.',
    'glossary.forms': 'Γραφές: {keys}',
    'glossary.all': 'Όλοι οι όροι →',
    'mpr.oblique': 'λοξή',
    'measure.mm': '{value} mm',
    'measure.deg': '{value}°',
  },
  en: {
    'open.title': 'Open files or folder',
    'glossary.title': 'Medical glossary',
    'reset.title': 'Reset view',
    'close.title': 'Close study',
    'slider.aria': 'Slice',
    'empty.hint': 'CT / MR in your browser. Local viewing — files never leave your device.',
    'empty.openFiles': 'Choose files',
    'empty.openFolder': 'Choose folder',
    'empty.formats': 'Accepts .dcm, files without extension, or .zip',
    'toolbar.aria': 'Tools',
    'mode.scroll': 'Scroll',
    'mode.windowTitle': 'Window / Level',
    'mode.zoom': 'Zoom',
    'mode.pan': 'Pan',
    'mode.distance': 'Distance',
    'mode.angle': 'Angle',
    'mode.roi': 'ROI',
    'mode.undo': 'Undo',
    'mode.rotate': 'Rotate',
    'mode.clear': 'Clear',
    'mode.export': 'Export',
    'mode.install': 'Install',
    'toast.roiHint': 'Drag from the centre to draw a circular ROI (mean, SD, min/max)',
    'pwa.update': 'New version — updating…',
    'pwa.offlineReady': 'Ready for offline use',
    'status.offline': 'Offline',
    'status.online': 'Online',
    'pacs.loadStudy': 'Whole study',
    'pacs.tokenPlaceholder': 'Bearer token (optional)',
    'mode.focus': 'Full',
    'export.sheet': 'Export',
    'export.png': 'Image (PNG)',
    'export.json': 'Measurements (JSON)',
    'export.hint': 'The file is saved on your device — nothing is uploaded.',
    'export.noMeasurements': 'No measurements to export',
    'export.error': 'Export failed',
    'busy.mip': 'Preparing 3D {pct}%',
    'toast.mipFailed': 'Failed to build 3D view',
    'lang.switch': 'Switch language',
    'focus.exit': 'Exit',
    'sheet.close': 'Close',
    'unknown.patient': 'Unknown patient',
    'default.series': 'Series',
    'toast.loadSeriesFail': 'Failed to load series — possibly unsupported compression',
    'toast.noValidDicom': 'No valid DICOM files found',
    'toast.skipped': 'Skipped {n} non-DICOM files',
    'toast.readError': 'Error reading files',
    'toast.webgl': 'WebGL is not available in this browser',
    'toast.noStudy': 'Open a study first',
    'toast.measureMpr': 'Measurements are available in single view only',
    'toast.distanceHint': 'Tap 2 points to measure distance (mm)',
    'toast.angleHint': 'Tap 3 points: start, vertex, end (degrees)',
    'toast.cleared': 'Measurements cleared',
    'toast.rotateMpr': 'Rotation is available in single view only',
    'toast.flipMpr': 'Flip is available in single view only',
    'toast.cineMpr': 'Cine is not available in MPR',
    'toast.mprNeeds': 'MPR requires a multi-slice series with uniform slices',
    'toast.mprFailed': 'Failed to build MPR',
    'busy.reading': 'Reading files…',
    'busy.readingN': 'Reading {done}/{total}',
    'busy.loading': 'Loading images…',
    'busy.mpr': 'Preparing MPR {pct}%',
    'probe.signal': 'Signal {value}',
    'open.sheet': 'Open study',
    'open.files': 'Files or .zip',
    'open.folder': 'Folder',
    'open.pacs': 'PACS / DICOMweb',
    'pacs.sheet': 'Connect PACS (DICOMweb)',
    'pacs.connect': 'Search studies',
    'pacs.hint': 'Works with a CORS-enabled DICOMweb server (QIDO-RS / WADO-RS). The URL is stored on this device.',
    'pacs.loadingStudies': 'Loading studies…',
    'pacs.noStudies': 'No studies found',
    'pacs.error': 'Connection failed — check URL/CORS',
    'pacs.loading': 'Loading from PACS…',
    'pacs.back': '← Studies',
    'pacs.seriesEmpty': 'No series found',
    'open.hint': 'Folders open directly in desktop Chrome. On phones pick a .zip or multiple files.',
    'presets.sheet': 'Window / Level (presets)',
    'preset.default': 'Automatic (DICOM)',
    'preset.bone': 'Bone',
    'preset.soft': 'Soft tissue',
    'preset.lung': 'Lung',
    'preset.brain': 'Brain',
    'preset.wide': 'Wide',
    'preset.contrast': 'More contrast',
    'preset.softer': 'Softer',
    'glossary.sheet': 'Medical glossary',
    'glossary.search': 'Search: e.g. STIR, T2, HU, Doppler',
    'glossary.empty': 'No term found. Try e.g. STIR, FSE, T1, HU.',
    'glossary.forms': 'Forms: {keys}',
    'glossary.all': 'All terms →',
    'mpr.oblique': 'oblique',
    'measure.mm': '{value} mm',
    'measure.deg': '{value}°',
  },
};

export function t(key, vars) {
  let text = MESSAGES[current]?.[key] ?? MESSAGES.el[key] ?? key;
  if (vars) {
    for (const [name, value] of Object.entries(vars)) {
      text = text.replaceAll(`{${name}}`, String(value));
    }
  }
  return text;
}

// Update elements carrying data-i18n / data-i18n-title / data-i18n-aria.
export function applyStaticTranslations(root = document) {
  for (const el of root.querySelectorAll('[data-i18n]')) {
    el.textContent = t(el.dataset.i18n);
  }
  for (const el of root.querySelectorAll('[data-i18n-title]')) {
    el.title = t(el.dataset.i18nTitle);
  }
  for (const el of root.querySelectorAll('[data-i18n-aria]')) {
    el.setAttribute('aria-label', t(el.dataset.i18nAria));
  }
  for (const el of root.querySelectorAll('[data-i18n-placeholder]')) {
    el.placeholder = t(el.dataset.i18nPlaceholder);
  }
  document.documentElement.lang = current;
}
