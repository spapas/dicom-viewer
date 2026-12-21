// Builds a synthetic multi-slice CT series from one source DICOM (for local testing).
// Usage: node scripts/make-test-series.mjs <source.dcm> <out-dir> [sliceCount]
import dcmjs from 'dcmjs';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const { DicomMessage } = dcmjs.data;
const [, , source, outDir, countArg] = process.argv;
const COUNT = Number(countArg ?? 24);
const SLICE_SPACING_MM = 5;
const SERIES_NUMBER = 7;
const SERIES_DESC = 'AXIAL TEST';
const SERIES_UID = '1.2.826.0.1.3680043.8.498.99999.1';
const STUDY_UID = '1.2.826.0.1.3680043.8.498.99999.0';
const BASE_SOP_UID = '1.2.826.0.1.3680043.8.498.99999.100.';

if (!source || !outDir) {
  throw new Error('usage: node scripts/make-test-series.mjs <source.dcm> <out-dir> [count]');
}

const raw = readFileSync(source);
const template = DicomMessage.readFile(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
const orientation = template.dict['00200037'].Value.map(Number);
const [rx, ry, rz, cx, cy, cz] = orientation;
const normal = [ry * cz - rz * cy, rz * cx - rx * cz, rx * cy - ry * cx];

mkdirSync(outDir, { recursive: true });

function setTag(dict, tag, vr, value) {
  if (dict[tag]) {
    dict[tag].Value = value;
  } else {
    dict[tag] = { vr, Value: value };
  }
}

for (let i = 0; i < COUNT; i++) {
  const dicom = DicomMessage.readFile(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
  const d = dicom.dict;
  const offset = (i - (COUNT - 1) / 2) * SLICE_SPACING_MM;

  setTag(d, '00080018', 'UI', [BASE_SOP_UID + i]); // SOPInstanceUID
  dicom.meta['00020003'].Value = [BASE_SOP_UID + i]; // MediaStorageSOPInstanceUID
  setTag(d, '0020000d', 'UI', [STUDY_UID]); // StudyInstanceUID
  setTag(d, '0020000e', 'UI', [SERIES_UID]); // SeriesInstanceUID
  setTag(d, '00200011', 'IS', [SERIES_NUMBER]);
  setTag(d, '0008103e', 'LO', [SERIES_DESC]);
  setTag(d, '00100010', 'PN', [{ Alphabetic: 'Test^Multi^Slice' }]);
  setTag(d, '00100020', 'LO', ['TEST-024']);
  // Reverse instance numbers vs. position to prove geometric sorting wins.
  setTag(d, '00200013', 'IS', [COUNT - i]);
  setTag(d, '00200032', 'DS', normal.map((n) => Number((n * offset).toFixed(2))));
  setTag(d, '00200037', 'DS', orientation);
  setTag(d, '00180050', 'DS', [String(SLICE_SPACING_MM)]);

  const out = dicom.write();
  // Filenames intentionally reversed vs. slice order.
  const name = `img_${String(COUNT - 1 - i).padStart(3, '0')}.dcm`;
  writeFileSync(join(outDir, name), Buffer.from(out));
}

console.log(`wrote ${COUNT} slices to ${outDir}`);
