// English explanations for the medical glossary (keyed by each entry's first key).
// Greek originals + keys live in glossary.js; tests enforce that every entry has a translation here.
export const GLOSSARY_EN = {
  CT: {
    title: 'CT — Computed Tomography',
    text: 'X-ray images from many angles, reconstructed into slices. Fast, excellent for bone and lungs. Values are measured in HU.',
  },
  MR: {
    title: 'MR / MRI — Magnetic Resonance Imaging',
    text: 'Uses a strong magnetic field and radio waves, with no ionising radiation. Best soft-tissue contrast: ligaments, tendons, cartilage, bone marrow.',
  },
  US: {
    title: 'US — Ultrasound',
    text: 'Sound waves bouncing off tissues. No radiation, real-time examination (e.g. movement, compression, Doppler flow).',
  },
  NM: {
    title: 'NM — Nuclear Medicine',
    text: 'Scintigraphy: a small amount of radiopharmaceutical is given, collects in organs/bone and is imaged with a special camera.',
  },
  PET: {
    title: 'PET — Positron Emission Tomography',
    text: 'Functional imaging with a radiotracer (usually FDG) showing metabolism; often combined as PET/CT.',
  },
  RTDOSE: {
    title: 'RTDOSE — Radiotherapy Dose',
    text: 'DICOM file holding a radiotherapy dose distribution, not a diagnostic image.',
  },
  SR: {
    title: 'SR — Structured Report',
    text: 'Structured text report stored in DICOM (not an image).',
  },
  DICOM: {
    title: 'DICOM',
    text: 'The medical imaging file standard: image plus metadata (patient, study, parameters) in one file.',
  },
  T1: {
    title: 'T1 — T1-weighted',
    text: 'Fat is bright, fluid is dark. The workhorse for anatomy, bone marrow and post-contrast imaging.',
  },
  T2: {
    title: 'T2 — T2-weighted',
    text: 'Fluid is bright (joint fluid, oedema). Fat is fairly bright — with FS/STIR it turns dark so oedema stands out.',
  },
  PD: {
    title: 'PD — Proton Density',
    text: 'Proton-density weighting: excellent joint anatomy (menisci, ligaments, cartilage). Fluid and fat are bright; with FS fat turns dark.',
  },
  STIR: {
    title: 'STIR',
    text: 'Short Tau Inversion Recovery: fat suppression by an inversion pulse. Fat is dark, fluid/oedema very bright — sensitive for injury and inflammation.',
  },
  TIRM: {
    title: 'TIRM',
    text: 'Turbo Inversion Recovery Magnitude (Siemens): equivalent to STIR — dark fat, bright fluid/oedema.',
  },
  FS: {
    title: 'FS — Fat Saturation',
    text: 'Fat-suppression technique: fat appears dark so that bright oedema/fluid is easier to see.',
  },
  WE: {
    title: 'WE — Water Excitation',
    text: 'Selective excitation of water only (Siemens): suppresses fat without losing signal from fluid.',
  },
  FSE: {
    title: 'FSE — Fast Spin Echo',
    text: 'Fast spin-echo technique using a train of pulses; common for T2 and PD in reasonable scan time.',
  },
  TSE: {
    title: 'TSE — Turbo Spin Echo',
    text: 'Same as FSE (Siemens naming).',
  },
  SE: {
    title: 'SE — Spin Echo',
    text: 'Classic spin-echo sequence: cleaner image, fewer artefacts, but slower.',
  },
  FSPGR: {
    title: 'FSPGR — Fast Spoiled Gradient Recalled',
    text: 'Gradient echo with T1 contrast and spoiled transverse magnetisation: thin slices/3D, often with FS.',
  },
  FL2D: {
    title: 'FL2D — 2D FLASH',
    text: 'Fast 2D gradient-echo sequence (Siemens FLASH).',
  },
  ME3D: {
    title: 'ME3D — Multi-Echo 3D',
    text: 'Three-dimensional multi-echo sequence: thin isotropic slices of a volume, allowing reconstruction in other planes.',
  },
  ISO: {
    title: 'ISO — Isotropic',
    text: 'Isotropic voxels: same element size along all three axes — no distortion when the slice is reformatted.',
  },
  '3D': {
    title: '3D — Three-dimensional acquisition',
    text: 'Acquisition of a whole volume instead of individual slices.',
  },
  FLAIR: {
    title: 'FLAIR',
    text: 'Fluid-Attenuated Inversion Recovery: nulls free fluid (CSF) so lesions next to fluid stand out — mainly brain/spinal cord.',
  },
  DWI: {
    title: 'DWI — Diffusion-Weighted Imaging',
    text: 'Measures water molecule diffusion. Restricted diffusion can mean acute infarction or high cellularity.',
  },
  ADC: {
    title: 'ADC — Apparent Diffusion Coefficient',
    text: 'Quantitative diffusion map from DWI: low ADC together with high DWI supports restricted diffusion (dark on ADC).',
  },
  HASTE: {
    title: 'HASTE',
    text: 'Half-Fourier Acquisition Single-shot TSE (Siemens): very fast T2 acquisition, resistant to motion.',
  },
  SSFP: {
    title: 'SSFP / TrueFISP / FIESTA',
    text: 'Steady-State Free Precession: fast sequence with bright fluid, good for moving structures and vessels.',
  },
  VIBE: {
    title: 'VIBE / LAVA',
    text: '3D T1 gradient echo with fat suppression (Siemens VIBE / GE LAVA).',
  },
  DIXON: {
    title: 'DIXON',
    text: 'Technique separating water and fat from multiple acquisitions at different echo times.',
  },
  SWI: {
    title: 'SWI — Susceptibility-Weighted Imaging',
    text: 'Sensitive to magnetic field inhomogeneities: blood, calcium, iron.',
  },
  MRA: {
    title: 'MRA — MR Angiography',
    text: 'Imaging of blood vessels with MRI, with or without contrast.',
  },
  AX: {
    title: 'AX / Axial / Transverse',
    text: 'Horizontal plane, like slices of bread (cross-section from top to bottom).',
  },
  SAG: {
    title: 'SAG — Sagittal',
    text: 'Slice from front to back; shows the limb from the side.',
  },
  COR: {
    title: 'COR — Coronal',
    text: 'Slice from right to left; shows the limb from the front.',
  },
  OBL: {
    title: 'OBL — Oblique',
    text: 'Angled plane, aligned with the structure of interest (e.g. a ligament).',
  },
  RADIAL: {
    title: 'RADIAL — Radial plane',
    text: 'Slices like spokes around an axis (or radial to the forearm, i.e. relative to the radius).',
  },
  LOCALIZER: {
    title: 'Localizer',
    text: 'Quick planning scan used to position the remaining sequences; not for diagnosis.',
  },
  TOPOGRAM: {
    title: 'Topogram / Scout',
    text: 'Simple 2D radiograph-like image used to plan the CT scan range — not for diagnosis. In "Topogram 0,60 Tr20 cor": 0.60 = rotation time (s), Tr20 = reconstruction filter, cor = coronal projection.',
  },
  TR20: {
    title: 'Tr20 — Topogram kernel (CT)',
    text: 'Reconstruction filter/kernel of the topogram (scout) on Siemens scanners. It is NOT "TR" (Repetition Time) in MRI — same letters, different meaning.',
  },
  R: {
    title: 'R — Right',
    text: 'Patient side. On images R marks the patient’s right side; it is not always on the right of the screen — it depends on the plane.',
  },
  L: {
    title: 'L — Left',
    text: 'Patient side (left).',
  },
  'UPPER EXTREMITY': {
    title: 'Upper Extremity',
    text: 'Hand, wrist, forearm, elbow, humerus and shoulder.',
  },
  FOREARM: {
    title: 'Forearm',
    text: 'The segment between elbow and wrist (radius + ulna).',
  },
  HUMERUS: {
    title: 'Humerus',
    text: 'The bone of the upper arm.',
  },
  ELBOW: {
    title: 'Elbow',
    text: 'Humerus–radius–ulna joint.',
  },
  WRIST: {
    title: 'Wrist',
    text: 'Joint between forearm and hand (radius, ulna, carpal bones).',
  },
  HAND: {
    title: 'Hand',
    text: 'Palm and fingers.',
  },
  HU: {
    title: 'HU — Hounsfield Units',
    text: 'CT density units: water 0, air -1000, fat about -100, soft tissue +20…+70, bone +300…+1000 and above.',
  },
  'W/L': {
    title: 'W/L — Window / Level',
    text: 'Window width (contrast) and level (brightness). Changes display only — not the data or the exam.',
  },
  KERNEL: {
    title: 'Br44 / Br64 — Reconstruction kernel',
    text: 'Siemens CT reconstruction algorithm. Br44: smoother, less noise — soft tissue. Br64: sharper, better bone/lung detail, more noise.',
  },
  SAFIRE: {
    title: 'S2 / S4 — SAFIRE',
    text: 'Iterative reconstruction strength (Siemens): higher number = stronger noise reduction.',
  },
  MPR: {
    title: 'MPR — Multiplanar Reconstruction',
    text: 'Reconstructing slices in other planes (sagittal, coronal) from the 3D data.',
  },
  MIP: {
    title: 'MIP / MinIP',
    text: 'Maximum / Minimum Intensity Projection: projects the brightest (or darkest) value along a ray — useful for vessels (MIP) or air spaces (MinIP).',
  },
  TR: {
    title: 'TR — Repetition Time (MR)',
    text: 'Time between successive excitation pulses (ms). Short TR → T1 weighting; long → T2/PD. Note: on CT "Topogram 0,60 Tr20", Tr20 is a topogram kernel, not TR.',
  },
  TE: {
    title: 'TE — Echo Time',
    text: 'Time from the pulse to signal readout (ms). Short TE → T1/PD; long → T2.',
  },
  TI: {
    title: 'TI — Inversion Time',
    text: 'Wait time after the inversion pulse (STIR/TIRM/FLAIR) before readout.',
  },
  FOV: {
    title: 'FOV — Field of View',
    text: 'Visible field: how large an area the image covers (mm or cm).',
  },
  NEX: {
    title: 'NEX / NSA — Number of Excitations / Signal Averages',
    text: 'How many times the acquisition is repeated and averaged: more → better signal-to-noise, longer scan time.',
  },
  'B-MODE': {
    title: 'B-mode — B-mode ultrasound',
    text: 'Classic 2D grey ultrasound image (brightness = strength of returning echo).',
  },
  DOPPLER: {
    title: 'Doppler — Ultrasound Doppler',
    text: 'Shows blood flow via frequency shift: colour Doppler, power Doppler, spectral (velocities).',
  },
  ECHOGENICITY: {
    title: 'Echogenicity',
    text: 'How bright or dark a tissue appears on ultrasound compared with its surroundings.',
  },
  HYPERECHOIC: {
    title: 'Hyperechoic',
    text: 'Brighter than surrounding tissue (e.g. fat, fibrous tissue, calcium).',
  },
  HYPOECHOIC: {
    title: 'Hypoechoic',
    text: 'Darker than surrounding tissue (e.g. muscle, some tumours, inflammation).',
  },
  ISOECHOIC: {
    title: 'Isoechoic',
    text: 'Same brightness as surrounding tissue.',
  },
  ANECHOIC: {
    title: 'Anechoic',
    text: 'Completely black — no returning signal. Typical for clear fluid (cyst, ascites, urine).',
  },
  'POSTERIOR SHADOWING': {
    title: 'Posterior shadowing',
    text: 'Dark band behind a very dense structure (stone, calcium, air) that blocks the ultrasound beam.',
  },
  'POSTERIOR ENHANCEMENT': {
    title: 'Posterior enhancement',
    text: 'Brighter area behind a fluid structure (e.g. cyst), because sound travels through it more easily.',
  },
  CYST: {
    title: 'Cyst',
    text: 'Fluid-filled sac: usually anechoic with posterior enhancement and thin walls.',
  },
  CALCIFICATION: {
    title: 'Calcification',
    text: 'Calcium deposit: bright on ultrasound, often with posterior shadowing; white on X-ray/CT.',
  },
  'TI-RADS': {
    title: 'TI-RADS',
    text: 'Thyroid Imaging Reporting and Data System: categorisation of thyroid nodules on ultrasound (TR1–TR5).',
  },
  'BI-RADS': {
    title: 'BI-RADS',
    text: 'Breast Imaging Reporting and Data System: standardised breast category (0–6) on US, mammography or MRI.',
  },
  EDEMA: {
    title: 'Edema',
    text: 'Excess fluid in tissue or bone marrow; bright on T2/STIR/PD-FS.',
  },
  EFFUSION: {
    title: 'Effusion',
    text: 'Fluid collection in a joint or cavity (e.g. joint effusion).',
  },
  FRACTURE: {
    title: 'Fracture',
    text: 'Break in bone continuity — the key finding on CT/X-ray.',
  },
  TEAR: {
    title: 'Tear',
    text: 'Disruption of a tendon or ligament (complete or partial).',
  },
  TENDON: {
    title: 'Tendon',
    text: 'Fibrous tissue connecting muscle to bone; dark on all MRI sequences.',
  },
  LIGAMENT: {
    title: 'Ligament',
    text: 'Fibrous tissue connecting bones (e.g. elbow collateral ligaments).',
  },
  CARTILAGE: {
    title: 'Cartilage',
    text: 'Joint surface covering; intermediate signal, best seen on PD/T2 with FS.',
  },
};
