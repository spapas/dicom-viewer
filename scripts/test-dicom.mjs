// Unit tests for pure DICOM grouping/sorting logic (no browser needed).
import assert from 'node:assert/strict';
import { groupSeries, attachImageIds } from '../src/dicom.js';

const mk = (overrides) => ({
  name: 'x.dcm',
  studyUID: 'study-1',
  seriesUID: 'series-1',
  modality: 'CT',
  seriesDescription: 'CT',
  seriesNumber: 1,
  studyDescription: '',
  patientName: '',
  patientId: '',
  rows: 16,
  columns: 16,
  frames: 1,
  instanceNumber: 1,
  imagePosition: undefined,
  imageOrientation: undefined,
  ...overrides,
});

// 1. Geometric sorting beats instance number / filename, including flipped orientation.
const slices = [
  mk({ name: 'a.dcm', instanceNumber: 3, imagePosition: [0, 0, 10], imageOrientation: [1, 0, 0, 0, 1, 0] }),
  mk({ name: 'b.dcm', instanceNumber: 1, imagePosition: [0, 0, -10], imageOrientation: [1, 0, 0, 0, 1, 0] }),
  mk({ name: 'c.dcm', instanceNumber: 2, imagePosition: [0, 0, 0], imageOrientation: [1, 0, 0, 0, 1, 0] }),
];
let series = groupSeries(slices);
assert.equal(series.length, 1);
assert.deepEqual(
  series[0].instances.map((i) => i.name),
  ['b.dcm', 'c.dcm', 'a.dcm'],
  'sorted by slice position',
);
assert.equal(series[0].imageCount, 3);

// 2. Sorting falls back to instance number, then natural filename.
series = groupSeries([
  mk({ name: 'img_10.dcm', instanceNumber: undefined }),
  mk({ name: 'img_2.dcm', instanceNumber: undefined }),
  mk({ name: 'img_1.dcm', instanceNumber: undefined }),
]);
assert.deepEqual(
  series[0].instances.map((i) => i.name),
  ['img_1.dcm', 'img_2.dcm', 'img_10.dcm'],
  'natural filename order when no instance numbers',
);

// 3. Grouping by series UID; missing UID falls back to description/modality/dimensions.
series = groupSeries([
  mk({ seriesUID: 's2', seriesNumber: 2, seriesDescription: 'B', modality: 'MR' }),
  mk({ seriesUID: 's1', seriesNumber: 1, seriesDescription: 'A' }),
  mk({ seriesUID: 's2', seriesNumber: 2, seriesDescription: 'B', modality: 'MR' }),
  mk({ seriesUID: '', seriesNumber: 0, seriesDescription: 'NOUID', modality: 'CT' }),
  mk({ seriesUID: '', seriesNumber: 0, seriesDescription: 'NOUID', modality: 'CT' }),
]);
assert.equal(series.length, 3);
const byDesc = Object.fromEntries(series.map((s) => [s.description, s]));
assert.equal(byDesc.B.instances.length, 2);
assert.equal(byDesc.A.instances.length, 1);
assert.equal(byDesc.NOUID.instances.length, 2);
assert.deepEqual(
  series.map((s) => s.description),
  ['NOUID', 'A', 'B'],
  'series ordered by number',
);

// 4. Duplicate instances (same SeriesUID + SOPInstanceUID) are counted once.
series = groupSeries([
  mk({ name: 'copy1.dcm', sopUID: 'sop-1', instanceNumber: 1 }),
  mk({ name: 'copy2.dcm', sopUID: 'sop-1', instanceNumber: 1 }),
  mk({ name: 'other.dcm', sopUID: 'sop-2', instanceNumber: 2 }),
  mk({ name: 'no-uid.dcm', sopUID: '', instanceNumber: 3 }),
  mk({ name: 'no-uid2.dcm', sopUID: '', instanceNumber: 4 }),
]);
assert.equal(series.length, 1);
assert.equal(series[0].instances.length, 4, 'duplicate SOPInstanceUID dropped');
assert.equal(series[0].imageCount, 4);

// 5. Image IDs expand multi-frame instances with ?frame=N (1-based).
const added = [];
const ids = attachImageIds(
  {
    instances: [mk({ frames: 3 }), mk({ frames: 1 })],
  },
  (file) => {
    added.push(file);
    return `dicomfile:${added.length - 1}`;
  },
);
assert.deepEqual(ids, ['dicomfile:0?frame=1', 'dicomfile:0?frame=2', 'dicomfile:0?frame=3', 'dicomfile:1']);

console.log('dicom unit tests passed');
