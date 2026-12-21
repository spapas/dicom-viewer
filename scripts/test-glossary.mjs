// Unit tests for the medical glossary tokenizer + data integrity.
import assert from 'node:assert/strict';
import { GLOSSARY, lookupTerm, tokenizeTerms } from '../src/glossary.js';
import { GLOSSARY_EN } from '../src/glossary-en.js';

function recognized(text) {
  const parts = tokenizeTerms(text);
  assert.equal(parts.map((p) => p.text).join(''), text, `round-trip text: ${text}`);
  return parts.filter((p) => p.entry).map((p) => p.text.toUpperCase());
}

// Real protocol strings from Siemens CT/MR exports.
assert.deepEqual(recognized('pd+t2_tse_SAG'), ['PD', 'T2', 'TSE', 'SAG']);
assert.deepEqual(recognized('t2_me3d_we_cor_iso'), ['T2', 'ME3D', 'WE', 'COR', 'ISO']);
assert.deepEqual(recognized('Ax PD FSE FS FOREARM'), ['AX', 'PD', 'FSE', 'FS', 'FOREARM']);
assert.deepEqual(recognized('Upper Extremity 1,00 Br64 S2 ax R'), [
  'UPPER EXTREMITY',
  'BR64',
  'S2',
  'AX',
  'R',
]);
assert.deepEqual(recognized('Topogram 0,60 Tr20 cor'), ['TOPOGRAM', 'TR20', 'COR']);
assert.deepEqual(recognized('localizer_sag+cor+tra'), ['LOCALIZER', 'SAG', 'COR', 'TRA']);
assert.deepEqual(recognized('Cor FSPGR FS HUM'), ['COR', 'FSPGR', 'FS', 'HUM']);
assert.deepEqual(recognized('t1_tirm_COR'), ['T1', 'TIRM', 'COR']);
assert.deepEqual(recognized('t2_tse_fs_COR'), ['T2', 'TSE', 'FS', 'COR']);

// Non-medical strings must not produce matches (boundaries matter).
assert.deepEqual(recognized('Patient Protocol'), []);
assert.deepEqual(recognized('PhoenixZIPReport'), []);
assert.deepEqual(recognized('Series 24 AXIAL TEST'), ['AXIAL']);

// Lookup is case-insensitive; unknown words return null.
assert.equal(lookupTerm('stir')?.keys[0], 'STIR');
assert.equal(lookupTerm('T2')?.title.startsWith('T2'), true);
assert.equal(lookupTerm('xyz-unknown'), null);

// Every entry is well-formed and keyed uniquely across the glossary.
const seenKeys = new Set();
for (const entry of GLOSSARY) {
  assert.ok(entry.keys.length > 0 && entry.title && entry.category && entry.text, `entry ${entry.title}`);
  for (const key of entry.keys) {
    const normalized = key.trim().toUpperCase();
    assert.equal(seenKeys.has(normalized), false, `duplicate key ${key}`);
    seenKeys.add(normalized);
  }
}

// English glossary must cover exactly the same primary keys.
const enKeys = Object.keys(GLOSSARY_EN);
assert.deepEqual(
  enKeys.sort(),
  GLOSSARY.map((entry) => entry.keys[0]).sort(),
  'English glossary keys match Greek entries',
);
for (const [key, entry] of Object.entries(GLOSSARY_EN)) {
  assert.ok(entry.title && entry.text, `English entry ${key}`);
}

console.log(`glossary tests passed (${GLOSSARY.length} entries, ${seenKeys.size} keys, ${enKeys.length} EN translations)`);
