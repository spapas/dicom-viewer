// Ιατρικό λεξικό για συντομογραφίες που εμφανίζονται σε MR / CT / US.
// Κάθε καταχώρηση έχει μία ή περισσότερες γραφές-κλειδιά (χωρίς διάκριση πεζών-κεφαλαίων).

export const Category = Object.freeze({
  Sequence: 'Ακολουθία MR',
  Plane: 'Επίπεδο',
  Modality: 'Μέθοδος',
  Ct: 'CT',
  Us: 'Υπέρηχος (US)',
  Anatomy: 'Ανατομία',
  Parameter: 'Παράμετρος',
  General: 'Γενικά',
});

export const GLOSSARY = [
  // ----- Μέθοδοι -----
  {
    keys: ['CT'],
    title: 'CT — Υπολογιστική Τομογραφία',
    category: Category.Modality,
    text: 'Ακτινογραφία με ακτίνες Χ από πολλές γωνίες, υπολογισμένη σε τομές. Γρήγορη, εξαιρετική για οστά και πνεύμονες. Οι τιμές μετριούνται σε HU.',
  },
  {
    keys: ['MR', 'MRI'],
    title: 'MR / MRI — Μαγνητική Τομογραφία',
    category: Category.Modality,
    text: 'Χρήση ισχυρού μαγνητικού πεδίου και ραδιοκυμάτων, χωρίς ιονίζουσα ακτινοβολία. Καλύτερη αντίθεση σε μαλακούς ιστούς: σύνδεσμοι, τένοντες, χόνδρος, μυελός των οστών.',
  },
  {
    keys: ['US', 'ULTRASOUND'],
    title: 'US — Υπερηχογράφημα',
    category: Category.Modality,
    text: 'Ηχητικά κύματα που αναπηδούν στους ιστούς. Χωρίς ακτινοβολία, δυναμική εξέταση (π.χ. κίνηση, πίεση, Doppler ροής).',
  },
  {
    keys: ['NM'],
    title: 'NM — Πυρηνική Ιατρική',
    category: Category.Modality,
    text: 'Σπινθηρογράφημα: χορήγηση μικρής ποσότητας ραδιοφαρμάκου που συγκεντρώνεται σε όργανα/οστά και απεικονίζεται με ειδική κάμερα.',
  },
  {
    keys: ['PET'],
    title: 'PET — Τομογραφία Εκπομπής Ποζιτρονίων',
    category: Category.Modality,
    text: 'Λειτουργική απεικόνιση με ραδιοφάρμακο (συνήθως FDG) — δείχνει μεταβολισμό· συχνά σε συνδυασμό PET/CT.',
  },
  {
    keys: ['RTDOSE'],
    title: 'RTDOSE — Δόση Ακτινοθεραπείας',
    category: Category.Modality,
    text: 'DICOM αρχείο με την κατανομή δόσης ακτινοθεραπείας, όχι διαγνωστική εικόνα.',
  },
  {
    keys: ['SR'],
    title: 'SR — Structured Report',
    category: Category.Modality,
    text: 'Δομημένο κείμενο-αναφορά σε DICOM (όχι εικόνα).',
  },
  {
    keys: ['DICOM'],
    title: 'DICOM',
    category: Category.General,
    text: 'Το πρότυπο αρχείων ιατρικής απεικόνισης: εικόνα + μεταδεδομένα (ασθενής, εξέταση, παράμετροι) σε ένα αρχείο.',
  },

  // ----- Ακολουθίες MR -----
  {
    keys: ['T1'],
    title: 'T1 — Τ1 σταθμισμένη',
    category: Category.Sequence,
    text: 'Λίπος φωτεινό, υγρό σκοτεινό. Βασική για ανατομία, μυελό των οστών και μετά από σκιαγραφικό.',
  },
  {
    keys: ['T2'],
    title: 'T2 — Τ2 σταθμισμένη',
    category: Category.Sequence,
    text: 'Υγρό φωτεινό (αρθρικό υγρό, οίδημα). Το λίπος είναι σχετικά φωτεινό — με FS/STIR σκοτεινιάζει ώστε να ξεχωρίζει το οίδημα.',
  },
  {
    keys: ['PD'],
    title: 'PD — Proton Density',
    category: Category.Sequence,
    text: 'Στάθμιση στην πυκνότητα πρωτονίων: εξαιρετική ανατομία αρθρώσεων (μηνίσκοι, σύνδεσμοι, χόνδρος). Υγρό και λίπος φωτεινά· με FS το λίπος σκοτεινιάζει.',
  },
  {
    keys: ['STIR'],
    title: 'STIR',
    category: Category.Sequence,
    text: 'Short Tau Inversion Recovery: καταστολή λίπους με παλμό αναστροφής. Λίπος σκοτεινό, υγρό/οίδημα πολύ φωτεινά — ευαίσθητη για κακώσεις και φλεγμονή.',
  },
  {
    keys: ['TIRM'],
    title: 'TIRM',
    category: Category.Sequence,
    text: 'Turbo Inversion Recovery Magnitude (Siemens): ισοδύναμο του STIR — λίπος σκοτεινό, υγρό/οίδημα φωτεινά.',
  },
  {
    keys: ['FS'],
    title: 'FS — Fat Saturation',
    category: Category.Sequence,
    text: 'Τεχνική καταστολής λίπους: το λίπος εμφανίζεται σκοτεινό, ώστε να ξεχωρίζει το οίδημα/υγρό (φωτεινό).',
  },
  {
    keys: ['WE'],
    title: 'WE — Water Excitation',
    category: Category.Sequence,
    text: 'Επιλεκτική διέγερση μόνο του νερού (Siemens): καταστέλλει το λίπος χωρίς να χάνεται σήμα από υγρό.',
  },
  {
    keys: ['FSE'],
    title: 'FSE — Fast Spin Echo',
    category: Category.Sequence,
    text: 'Γρήγορη τεχνική spin echo με αλληλουχία παλμών· συνηθισμένη για T2 και PD σε λογικό χρόνο.',
  },
  {
    keys: ['TSE'],
    title: 'TSE — Turbo Spin Echo',
    category: Category.Sequence,
    text: 'Ίδιο με FSE (ονομασία Siemens).',
  },
  {
    keys: ['SE'],
    title: 'SE — Spin Echo',
    category: Category.Sequence,
    text: 'Κλασική ακολουθία spin echo: καθαρότερη εικόνα, λιγότερα artifacts, αλλά πιο αργή.',
  },
  {
    keys: ['FSPGR'],
    title: 'FSPGR — Fast Spoiled Gradient Recalled',
    category: Category.Sequence,
    text: 'Gradient echo με T1 αντίθεση και καταστροφή εγκάρσιας μαγνήτισης: λεπτές τομές/3D, συχνά με FS.',
  },
  {
    keys: ['FL2D'],
    title: 'FL2D — 2D FLASH',
    category: Category.Sequence,
    text: 'Γρήγορη 2D gradient echo ακολουθία (Siemens FLASH).',
  },
  {
    keys: ['ME3D'],
    title: 'ME3D — Multi-Echo 3D',
    category: Category.Sequence,
    text: 'Τρισδιάστατη ακολουθία πολλαπλών ηχών: λεπτές, ισοτροπικές τομές ενός όγκου — επιτρέπει ανασύνθεση σε άλλα επίπεδα.',
  },
  {
    keys: ['ISO'],
    title: 'ISO — Isotropic',
    category: Category.Sequence,
    text: 'Ισοτροπικά voxel: ίδιο μέγεθος στοιχείου και στους τρεις άξονες — δεν παραμορφώνεται όταν ανασυντεθεί η τομή.',
  },
  {
    keys: ['3D'],
    title: '3D — Τρισδιάστατη λήψη',
    category: Category.Sequence,
    text: 'Λήψη ολόκληρου όγκου αντί για μεμονωμένες τομές.',
  },
  {
    keys: ['FLAIR'],
    title: 'FLAIR',
    category: Category.Sequence,
    text: 'Fluid-Attenuated Inversion Recovery: σβήνει το ελεύθερο υγρό (ΕΝΥ), ώστε να φαίνονται παθολογικές αλλοιώσεις δίπλα σε υγρό — κυρίως εγκέφαλος/νωτιαίος μυελός.',
  },
  {
    keys: ['DWI'],
    title: 'DWI — Diffusion-Weighted Imaging',
    category: Category.Sequence,
    text: 'Μετρά την κίνηση (διάχυση) των μορίων νερού. Περιορισμός διάχυσης μπορεί να σημαίνει οξύ έμφραγμα ή υψηλή κυτταρικότητα.',
  },
  {
    keys: ['ADC'],
    title: 'ADC — Apparent Diffusion Coefficient',
    category: Category.Sequence,
    text: 'Ποσοτικός χάρτης διάχυσης από DWI: χαμηλό ADC μαζί με υψηλό DWI στηρίζει περιορισμό διάχυσης (μαύρο στο ADC).',
  },
  {
    keys: ['HASTE'],
    title: 'HASTE',
    category: Category.Sequence,
    text: 'Half-Fourier Acquisition Single-shot TSE (Siemens): πολύ γρήγορη T2 λήψη, ανθεκτική σε κίνηση.',
  },
  {
    keys: ['SSFP', 'TRUEFISP', 'FIESTA'],
    title: 'SSFP / TrueFISP / FIESTA',
    category: Category.Sequence,
    text: 'Steady-State Free Precession: γρήγορη ακολουθία με φωτεινό υγρό, καλή για κινούμενες δομές και αγγεία.',
  },
  {
    keys: ['VIBE', 'LAVA'],
    title: 'VIBE / LAVA',
    category: Category.Sequence,
    text: 'Τρισδιάστατη T1 gradient echo με καταστολή λίπους (Siemens VIBE / GE LAVA).',
  },
  {
    keys: ['DIXON'],
    title: 'DIXON',
    category: Category.Sequence,
    text: 'Τεχνική που διαχωρίζει νερό και λίπος από πολλαπλές λήψεις με διαφορετικό χρόνο echo.',
  },
  {
    keys: ['SWI'],
    title: 'SWI — Susceptibility-Weighted Imaging',
    category: Category.Sequence,
    text: 'Ευαίσθητη σε μαγνητικές ανομοιογένειες: αίμα, ασβέστιο, σίδηρος.',
  },
  {
    keys: ['MRA'],
    title: 'MRA — MR Αγγειογραφία',
    category: Category.Sequence,
    text: 'Απεικόνιση αγγείων με μαγνητική τομογραφία, χωρίς ή με σκιαγραφικό.',
  },

  // ----- Επίπεδα + προσανατολισμός -----
  {
    keys: ['AX', 'AXIAL', 'TRA', 'TRANSVERSE'],
    title: 'AX / Axial / Transverse — Εγκάρσιο',
    category: Category.Plane,
    text: 'Οριζόντιο επίπεδο, σαν φέτες ψωμιού (τoμή από πάνω προς κάτω).',
  },
  {
    keys: ['SAG', 'SAGITTAL'],
    title: 'SAG — Sagittal — Οβελαίο',
    category: Category.Plane,
    text: 'Τομή από μπροστά προς πίσω· δείχνει το μέλος «από την πλάγια όψη».',
  },
  {
    keys: ['COR', 'CORONAL'],
    title: 'COR — Coronal — Στεφανιαίο',
    category: Category.Plane,
    text: 'Τομή από δεξιά προς αριστερά· δείχνει το μέλος «από μπροστά».',
  },
  {
    keys: ['OBL', 'OBLIQUE'],
    title: 'OBL — Oblique — Λοξό',
    category: Category.Plane,
    text: 'Λοξό επίπεδο, γωνιασμένο ώστε να ακολουθεί τη δομή που θέλουμε να δούμε (π.χ. σύνδεσμος).',
  },
  {
    keys: ['RADIAL'],
    title: 'RADIAL — Ακτινοειδές επίπεδο',
    category: Category.Plane,
    text: 'Τομές σαν ακτίνες τροχού γύρω από έναν άξονα (ή ακτινοειδές ως προς το αντιβράχιο: «σε σχέση με την κερκίδα»).',
  },
  {
    keys: ['LOCALIZER', 'LOCALISER'],
    title: 'Localizer — Τοπογραφική',
    category: Category.Plane,
    text: 'Γρήγορη σάρωση για σχεδιασμό των υπόλοιπων λήψεων· όχι για διάγνωση.',
  },
  {
    keys: ['TOPOGRAM', 'SCOUT'],
    title: 'Topogram / Scout — Τοπογραμμα',
    category: Category.Ct,
    text: 'Απλή 2D εικόνα τύπου ακτινογραφίας για να σχεδιαστεί το εύρος της CT — όχι για διάγνωση. Στο «Topogram 0,60 Tr20 cor»: 0,60 = χρόνος περιστροφής (s), Tr20 = φίλτρο ανακατασκευής, cor = στεφανιαία προβολή.',
  },
  {
    keys: ['TR20'],
    title: 'Tr20 — Kernel τοπογραφίας (CT)',
    category: Category.Ct,
    text: 'Φίλτρο/αλγόριθμος ανακατασκευής της τοπογραφίας (scout) σε συστήματα Siemens. Δεν είναι «TR» (Repetition Time) της μαγνητικής — ίδια γράμματα, άλλη έννοια.',
  },
  {
    keys: ['R'],
    title: 'R — Δεξιά (Right)',
    category: Category.General,
    text: 'Πλευρά του ασθενούς. Στις εικόνες το R σημειώνει τη δεξιά πλευρά· δεν είναι πάντα δεξιά στην οθόνη — εξαρτάται από το επίπεδο.',
  },
  {
    keys: ['L'],
    title: 'L — Αριστερά (Left)',
    category: Category.General,
    text: 'Πλευρά του ασθενούς (αριστερά).',
  },

  // ----- Ανατομία -----
  {
    keys: ['UPPER EXTREMITY'],
    title: 'Upper Extremity — Άνω άκρο',
    category: Category.Anatomy,
    text: 'Χέρι, καρπός, αντιβράχιο, αγκώνας, βραχιόνιο και ώμος.',
  },
  {
    keys: ['FOREARM'],
    title: 'Forearm — Αντιβράχιο',
    category: Category.Anatomy,
    text: 'Το τμήμα μεταξύ αγκώνα και καρπού (κερκίδα + ωλένη).',
  },
  {
    keys: ['HUMERUS', 'HUM'],
    title: 'Humerus — Βραχιόνιο',
    category: Category.Anatomy,
    text: 'Το οστό του άνω βραχίονα.',
  },
  {
    keys: ['ELBOW'],
    title: 'Elbow — Αγκώνας',
    category: Category.Anatomy,
    text: 'Άρθρωση βραχιονίου-κερκίδας-ωλένης.',
  },
  {
    keys: ['WRIST'],
    title: 'Wrist — Καρπός',
    category: Category.Anatomy,
    text: 'Άρθρωση μεταξύ αντιβραχίου και άκρας χειρός (κερκίδα, ωλένη, καρπιαία οστά).',
  },
  {
    keys: ['HAND'],
    title: 'Hand — Χέρι',
    category: Category.Anatomy,
    text: 'Παλάμη και δάκτυλα.',
  },

  // ----- CT -----
  {
    keys: ['HU'],
    title: 'HU — Hounsfield Units',
    category: Category.Ct,
    text: 'Μονάδες πυκνότητας CT: νερό 0, αέρας -1000, λίπος περίπου -100, μαλακοί ιστοί +20…+70, οστά +300…+1000 και πάνω.',
  },
  {
    keys: ['W/L', 'WW/WL', 'WINDOW/LEVEL'],
    title: 'W/L — Window / Level',
    category: Category.Ct,
    text: 'Πλάτος (αντίθεση) και επίπεδο (φωτεινότητα) παραθύρου. Αλλάζει μόνο την εμφάνιση — όχι τα δεδομένα ή την εξέταση.',
  },
  {
    keys: ['KERNEL', 'BR44', 'BR64', 'BR40', 'BR60'],
    title: 'Br44 / Br64 — Kernel ανακατασκευής',
    category: Category.Ct,
    text: 'Siemens CT αλγόριθμος ανακατασκευής. Br44: πιο μαλακός, λιγότερος θόρυβος — μαλακά μόρια. Br64: πιο οξύς, καλύτερη λεπτομέρεια οστού/πνεύμονα, περισσότερος θόρυβος.',
  },
  {
    keys: ['SAFIRE', 'S2', 'S4'],
    title: 'S2 / S4 — SAFIRE',
    category: Category.Ct,
    text: 'Επίπεδο επαναληπτικής ανακατασκευής (Siemens): μεγαλύτερο νούμερο = πιο δυνατή μείωση θορύβου.',
  },
  {
    keys: ['MPR'],
    title: 'MPR — Multiplanar Reconstruction',
    category: Category.Ct,
    text: 'Ανακατασκευή τομών σε άλλα επίπεδα (οβελαίο, στεφανιαίο) από τα τρισδιάστατα δεδομένα.',
  },
  {
    keys: ['MIP', 'MINIP'],
    title: 'MIP / MinIP',
    category: Category.Ct,
    text: 'Maximum / Minimum Intensity Projection: προβολή της φωτεινότερης (ή σκοτεινότερης) τιμής κατά μήκος μιας ακτίνας — χρήσιμη για αγγεία (MIP) ή αερόχωρους (MinIP).',
  },

  // ----- Παράμετροι -----
  {
    keys: ['TR'],
    title: 'TR — Repetition Time (MR)',
    category: Category.Parameter,
    text: 'Χρόνος μεταξύ διαδοχικών παλμών διέγερσης (ms). Μικρός TR → T1 στάθμιση· μεγάλος → T2/PD. Προσοχή: στο CT «Topogram 0,60 Tr20» το Tr20 είναι kernel τοπογραφίας, όχι TR.',
  },
  {
    keys: ['TE'],
    title: 'TE — Echo Time',
    category: Category.Parameter,
    text: 'Χρόνος από τον παλμό μέχρι τη λήψη του σήματος (ms). Μικρός TE → T1/PD· μεγάλος → T2.',
  },
  {
    keys: ['TI'],
    title: 'TI — Inversion Time',
    category: Category.Parameter,
    text: 'Χρόνος αναμονής μετά τον παλμό αναστροφής (STIR/TIRM/FLAIR) μέχρι τη λήψη.',
  },
  {
    keys: ['FOV'],
    title: 'FOV — Field of View',
    category: Category.Parameter,
    text: 'Ορατό πεδίο: πόσο μεγάλη περιοχή καλύπτει η εικόνα (mm ή cm).',
  },
  {
    keys: ['NEX', 'NSA'],
    title: 'NEX / NSA — Number of Excitations / Signal Averages',
    category: Category.Parameter,
    text: 'Πόσες φορές επαναλαμβάνεται η λήψη και αθροίζεται το σήμα: περισσότερες → καλύτερη σχέση σήματος/θορύβου, μεγαλύτερος χρόνος.',
  },

  // ----- Υπέρηχος (US) -----
  {
    keys: ['B-MODE', 'BMODE'],
    title: 'B-mode — Απλή υπερηχογραφία',
    category: Category.Us,
    text: 'Κλασική 2D γκρι εικόνα υπερήχου (φωτεινότητα = ένταση ηχούμενου σήματος).',
  },
  {
    keys: ['DOPPLER'],
    title: 'Doppler — Υπερηχητικό Doppler',
    category: Category.Us,
    text: 'Δείχνει ροή αίματος μέσω μετατόπισης συχνότητας· έγχρωμο Doppler, power Doppler, φασματικό (ταχύτητες).',
  },
  {
    keys: ['ECHOGENICITY'],
    title: 'Echogenicity — Ηχογένεια',
    category: Category.Us,
    text: 'Πόσο φωτεινός ή σκοτεινός φαίνεται ένας ιστός στο υπερηχογράφημα σε σχέση με τους γύρω.',
  },
  {
    keys: ['HYPERECHOIC'],
    title: 'Hyperechoic — Υπερηχογενές',
    category: Category.Us,
    text: 'Πιο φωτεινό από τον γύρω ιστό (π.χ. λίπος, ινώδης ιστός, ασβέστιο).',
  },
  {
    keys: ['HYPOECHOIC'],
    title: 'Hypoechoic — Υποηχογενές',
    category: Category.Us,
    text: 'Πιο σκοτεινό από τον γύρω ιστό (π.χ. μυς, κάποιοι όγκοι, φλεγμονή).',
  },
  {
    keys: ['ISOECHOIC'],
    title: 'Isoechoic — Ισοηχογενές',
    category: Category.Us,
    text: 'Ίδια φωτεινότητα με τον γύρω ιστό.',
  },
  {
    keys: ['ANECHOIC'],
    title: 'Anechoic — Ανηχοϊκό',
    category: Category.Us,
    text: 'Εντελώς μαύρο — δεν επιστρέφει σήμα. Τυπικό για καθαρό υγρό (κύστη, ασκίτης, ούρο).',
  },
  {
    keys: ['POSTERIOR SHADOWING'],
    title: 'Posterior shadowing — Οπίσθια σκίαση',
    category: Category.Us,
    text: 'Σκοτεινή λωρίδα πίσω από πολύ πυκνή δομή (πέτρα, ασβέστιο, αέρας) που εμποδίζει τον υπέρηχο.',
  },
  {
    keys: ['POSTERIOR ENHANCEMENT'],
    title: 'Posterior enhancement — Οπίσθια ενίσχυση',
    category: Category.Us,
    text: 'Φωτεινότερη περιοχή πίσω από υγρή δομή (π.χ. κύστη), επειδή ο υπέρηχος περνά πιο εύκολα.',
  },
  {
    keys: ['CYST'],
    title: 'Cyst — Κύστη',
    category: Category.Us,
    text: 'Υγρογεμής σάκος: συνήθως ανηχοϊκός με οπίσθια ενίσχυση και λεπτά τοιχώματα.',
  },
  {
    keys: ['CALCIFICATION'],
    title: 'Calcification — Ασβέστωση',
    category: Category.Us,
    text: 'Εναπόθεση ασβεστίου: φωτεινή στο US, συχνά με οπίσθια σκίαση· λευκή στην ακτινογραφία/CT.',
  },
  {
    keys: ['TI-RADS'],
    title: 'TI-RADS',
    category: Category.Us,
    text: 'Thyroid Imaging Reporting and Data System: σύστημα κατηγοριοποίησης θυρεοειδικών όζων σε υπέρηχο (TR1–TR5).',
  },
  {
    keys: ['BI-RADS'],
    title: 'BI-RADS',
    category: Category.Us,
    text: 'Breast Imaging Reporting and Data System: τυποποιημένη κατηγορία μαστού (0–6) σε US, μαστογραφία ή MR.',
  },

  // ----- Συνήθεις όροι αναφορών -----
  {
    keys: ['EDEMA'],
    title: 'Edema — Οίδημα',
    category: Category.General,
    text: 'Περίσσεια υγρού στον ιστό ή στον μυελό των οστών· φωτεινό σε T2/STIR/PD-FS.',
  },
  {
    keys: ['EFFUSION'],
    title: 'Effusion — Συλλογή υγρού',
    category: Category.General,
    text: 'Υγρό σε άρθρωση ή κοιλότητα (π.χ. αρθρική συλλογή).',
  },
  {
    keys: ['FRACTURE'],
    title: 'Fracture — Κάταγμα',
    category: Category.General,
    text: 'Διακοπή συνέχειας του οστού — κύρια εύρημα σε CT/ακτινογραφία.',
  },
  {
    keys: ['TEAR'],
    title: 'Tear — Ρήξη',
    category: Category.General,
    text: 'Διακοπή τένοντα ή συνδέσμου (πλήρης ή μερική).',
  },
  {
    keys: ['TENDON'],
    title: 'Tendon — Τένοντας',
    category: Category.Anatomy,
    text: 'Ινώδης ιστός που συνδέει μυ με οστό· σκοτεινός σε όλες τις ακολουθίες MR.',
  },
  {
    keys: ['LIGAMENT'],
    title: 'Ligament — Σύνδεσμος',
    category: Category.Anatomy,
    text: 'Ινώδης ιστός που συνδέει οστά μεταξύ τους (π.χ. πλάγιοι σύνδεσμοι αγκώνα).',
  },
  {
    keys: ['CARTILAGE'],
    title: 'Cartilage — Χόνδρος',
    category: Category.Anatomy,
    text: 'Οστικό κάλυμμα της άρθρωσης· ενδιάμεσο σήμα, καλύτερα σε PD/T2 με FS.',
  },
];

function normalizeKey(value) {
  return value.trim().toUpperCase();
}

const byKey = new Map();
for (const entry of GLOSSARY) {
  for (const key of entry.keys) {
    byKey.set(normalizeKey(key), entry);
  }
}

export function lookupTerm(term) {
  return byKey.get(normalizeKey(term)) ?? null;
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Longest keys first so "UPPER EXTREMITY" wins over shorter parts.
const aliasAlternatives = [...byKey.keys()].sort((a, b) => b.length - a.length).map(escapeRegex);
const TERM_PATTERN = new RegExp(`(?<![A-Za-z0-9])(${aliasAlternatives.join('|')})(?![A-Za-z0-9])`, 'gi');

// Split free text into plain chunks and recognized glossary entries.
export function tokenizeTerms(text) {
  const parts = [];
  if (!text) {
    return parts;
  }

  let last = 0;
  for (const match of text.matchAll(TERM_PATTERN)) {
    const start = match.index;
    const value = match[0];
    const entry = byKey.get(normalizeKey(value));

    if (start > last) {
      parts.push({ text: text.slice(last, start), entry: null });
    }
    parts.push({ text: value, entry });
    last = start + value.length;
  }

  if (last < text.length) {
    parts.push({ text: text.slice(last), entry: null });
  }
  return parts;
}
