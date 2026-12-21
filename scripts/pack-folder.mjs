// Packs a disc-export folder tree into clean per-exam .zip files (DICOM only, deduped).
// Usage: node scripts/pack-folder.mjs <source-root> <out-dir> [compression-level 0-9]
import { zipSync } from 'fflate';
import fs from 'node:fs';
import path from 'node:path';
import dicomParser from 'dicom-parser';

const [, , sourceRoot, outDir, levelArg] = process.argv;
const LEVEL = Number(levelArg ?? 6);
const DICM_OFFSET = 128;
const MAGIC = 'DICM';

if (!sourceRoot || !outDir) {
  throw new Error('usage: node scripts/pack-folder.mjs <source-root> <out-dir> [level]');
}

function walkFiles(dir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__MACOSX') {
        continue;
      }
      walkFiles(full, acc);
    } else if (entry.isFile()) {
      acc.push(full);
    }
  }
  return acc;
}

// Reads tags from the full buffer: Siemens MR headers can exceed 64 KB before pixel data.
function readTags(bytes) {
  if (bytes.byteLength < DICM_OFFSET + MAGIC.length) {
    return null;
  }
  const magic = Buffer.from(bytes.buffer, bytes.byteOffset + DICM_OFFSET, MAGIC.length).toString('latin1');
  if (magic !== MAGIC) {
    return null;
  }
  let ds;
  try {
    ds = dicomParser.parseDicom(bytes, { untilTag: 'x7fe00010' });
  } catch {
    return null;
  }
  const text = (tag) => {
    try {
      return (ds.string(tag) || '').replace(/\0/g, '').trim();
    } catch {
      return '';
    }
  };
  let rows = 0;
  try {
    rows = ds.uint16('x00280010') || 0;
  } catch {}
  if (!rows) {
    return null;
  }
  return {
    sopUID: text('x00080018'),
    modality: text('x00080060') || 'OT',
    studyDate: text('x00080020'),
  };
}

function prettyDate(raw) {
  if (!/^\d{8}$/.test(raw)) {
    return raw || 'nodate';
  }
  return `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`;
}

function safeName(name) {
  return name.replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '') || 'root';
}

fs.mkdirSync(outDir, { recursive: true });

const topDirs = fs
  .readdirSync(sourceRoot, { withFileTypes: true })
  .filter((e) => e.isDirectory() && e.name !== '__MACOSX')
  .map((e) => e.name)
  .sort((a, b) => a.localeCompare(b));

const seenSop = new Set();
const usedNames = new Set();

for (const dirName of topDirs) {
  const fullDir = path.join(sourceRoot, dirName);
  const entries = {};
  let kept = 0;
  let duplicates = 0;
  let modality = 'OT';
  let studyDate = '';

  for (const file of walkFiles(fullDir)) {
    const bytes = new Uint8Array(fs.readFileSync(file));
    const tags = readTags(bytes);
    if (!tags) {
      continue;
    }
    if (tags.sopUID && seenSop.has(tags.sopUID)) {
      duplicates++;
      continue;
    }
    if (tags.sopUID) {
      seenSop.add(tags.sopUID);
    }
    entries[`img_${String(kept).padStart(4, '0')}.dcm`] = bytes;
    kept++;
    modality = tags.modality || modality;
    studyDate = studyDate || tags.studyDate;
  }

  if (!kept) {
    console.log(`${dirName}: skipped (no new DICOM files${duplicates ? `, ${duplicates} duplicates` : ''})`);
    continue;
  }

  let zipName = `${modality}_${prettyDate(studyDate)}`;
  if (usedNames.has(zipName)) {
    zipName += `_${safeName(dirName)}`;
  }
  usedNames.add(zipName);
  const outFile = path.join(outDir, `${zipName}.zip`);

  const started = Date.now();
  const zipped = zipSync(entries, { level: LEVEL });
  fs.writeFileSync(outFile, zipped);
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  console.log(
    `${dirName} -> ${path.basename(outFile)}: ${kept} files, ${(zipped.byteLength / 1048576).toFixed(1)} MB` +
      ` (${seconds}s)${duplicates ? `, ${duplicates} duplicates skipped` : ''}`,
  );
}
