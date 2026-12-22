import dicomParser from 'dicom-parser';
import { unzipSync } from 'fflate';

// DICOM tag dictionary (only what the viewer needs).
const Tag = Object.freeze({
  Modality: 'x00080060',
  SOPInstanceUID: 'x00080018',
  StudyDate: 'x00080020',
  StudyInstanceUID: 'x0020000d',
  Manufacturer: 'x00080070',
  InstitutionName: 'x00080080',
  SeriesDescription: 'x0008103e',
  ManufacturerModelName: 'x00081090',
  PatientName: 'x00100010',
  PatientId: 'x00100020',
  SliceThickness: 'x00180050',
  BodyPart: 'x00180015',
  Kvp: 'x00180060',
  RepetitionTime: 'x00180080',
  EchoTime: 'x00180081',
  MagneticFieldStrength: 'x00180087',
  ConvolutionKernel: 'x00181210',
  StudyDescription: 'x00081030',
  SeriesInstanceUID: 'x0020000e',
  SeriesNumber: 'x00200011',
  InstanceNumber: 'x00200013',
  ImagePositionPatient: 'x00200032',
  ImageOrientationPatient: 'x00200037',
  PixelSpacing: 'x00280030',
  Rows: 'x00280010',
  Columns: 'x00280011',
  NumberOfFrames: 'x00280008',
  PixelData: 'x7fe00010',
});

const FRAME_SEPARATOR = '?frame=';
const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04];
const ZIP_EXTENSION = '.zip';
const JUNK_PREFIXES = ['__MACOSX', '.'];
const DEFAULT_FRAMES = 1;
const DICM_OFFSET = 128;
const DICM_MAGIC = 'DICM';
const RAW_FALLBACK_EXTENSIONS = ['.dcm', '.dicom', '.ima'];
const RAW_FALLBACK_MAX_BYTES = 64 * 1024 * 1024;

// Read a text tag, stripping DICOM padding.
function readText(dataSet, tag) {
  try {
    return (dataSet.string(tag) ?? '').replace(/\0/g, '').trim();
  } catch {
    return '';
  }
}

function readNumber(dataSet, tag) {
  const value = parseFloat(readText(dataSet, tag).split('\\')[0]);
  return Number.isFinite(value) ? value : undefined;
}

// US (unsigned short) tags cannot be read as text.
function readUint16(dataSet, tag) {
  try {
    return dataSet.uint16(tag);
  } catch {
    return undefined;
  }
}

function readNumberList(dataSet, tag) {
  const parts = readText(dataSet, tag).split('\\').map(Number);
  return parts.length && parts.every(Number.isFinite) ? parts : undefined;
}

// DICOM person names look like "Last^First^Middle".
function prettyName(raw) {
  return raw.split('^').filter(Boolean).join(' ') || raw;
}

function isZip(name, bytes) {
  return name.toLowerCase().endsWith(ZIP_EXTENSION) || ZIP_MAGIC.every((b, i) => bytes[i] === b);
}

const JUNK_NAMES = ['dicomdir'];

function isJunkEntry(name) {
  if (JUNK_PREFIXES.some((p) => name.startsWith(p)) || name.endsWith('/')) {
    return true;
  }
  const lower = name.toLowerCase();
  return JUNK_NAMES.some((junk) => lower === junk || lower.endsWith(`/${junk}`));
}

// Extract the tags needed for grouping and sorting one instance.
function parseInstance(file, buffer) {
  let dataSet;
  try {
    dataSet = dicomParser.parseDicom(new Uint8Array(buffer), { untilTag: Tag.PixelData });
  } catch {
    return null;
  }

  const rows = readUint16(dataSet, Tag.Rows);
  const columns = readUint16(dataSet, Tag.Columns);
  if (!rows || !columns) {
    return null;
  }

  const frames = Math.max(1, parseInt(readText(dataSet, Tag.NumberOfFrames), 10) || DEFAULT_FRAMES);

  return {
    file,
    name: file.name,
    sopUID: readText(dataSet, Tag.SOPInstanceUID),
    modality: readText(dataSet, Tag.Modality),
    studyUID: readText(dataSet, Tag.StudyInstanceUID),
    seriesUID: readText(dataSet, Tag.SeriesInstanceUID),
    seriesDescription: readText(dataSet, Tag.SeriesDescription),
    seriesNumber: readNumber(dataSet, Tag.SeriesNumber),
    studyDescription: readText(dataSet, Tag.StudyDescription),
    studyDate: readText(dataSet, Tag.StudyDate),
    patientName: prettyName(readText(dataSet, Tag.PatientName)),
    patientId: readText(dataSet, Tag.PatientId),
    institutionName: readText(dataSet, Tag.InstitutionName),
    manufacturer: readText(dataSet, Tag.Manufacturer),
    model: readText(dataSet, Tag.ManufacturerModelName),
    sliceThickness: readNumber(dataSet, Tag.SliceThickness),
    bodyPart: readText(dataSet, Tag.BodyPart),
    kvp: readNumber(dataSet, Tag.Kvp),
    repetitionTime: readNumber(dataSet, Tag.RepetitionTime),
    echoTime: readNumber(dataSet, Tag.EchoTime),
    fieldStrength: readNumber(dataSet, Tag.MagneticFieldStrength),
    kernel: readText(dataSet, Tag.ConvolutionKernel),
    instanceNumber: readNumber(dataSet, Tag.InstanceNumber),
    imagePosition: readNumberList(dataSet, Tag.ImagePositionPatient),
    imageOrientation: readNumberList(dataSet, Tag.ImageOrientationPatient),
    pixelSpacing: readNumberList(dataSet, Tag.PixelSpacing),
    rows,
    columns,
    frames,
  };
}

const PROBE_BYTES = 256 * 1024;
const YIELD_EVERY = 24;

// Stream a zip in a module worker; resolves with extracted files as Blobs wrapped in File.
function unzipInWorker(file, onProgress) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./zip-worker.js', import.meta.url), { type: 'module' });
    const out = [];
    let settled = false;
    const finish = (fn, value) => {
      if (settled) {
        return;
      }
      settled = true;
      worker.terminate();
      fn(value);
    };
    worker.onmessage = (event) => {
      const message = event.data;
      if (message.type === 'file') {
        out.push(new File([message.blob], message.name, { type: 'application/dicom' }));
        return;
      }
      if (message.type === 'progress') {
        onProgress?.(message.loaded, message.total);
        return;
      }
      if (message.type === 'done') {
        finish(resolve, { files: out, found: message.found });
        return;
      }
      finish(reject, new Error(message.message || 'zip worker failed'));
    };
    worker.onerror = (event) => finish(reject, new Error(event.message || 'zip worker error'));
    worker.postMessage({ id: Date.now(), file });
  });
}

// Synchronous fallback (Node tests / environments without module workers).
function unzipSyncEntries(buffer) {
  const entries = unzipSync(new Uint8Array(buffer));
  const files = [];
  for (const [path, bytes] of Object.entries(entries)) {
    if (isJunkEntry(path)) {
      continue;
    }
    files.push(new File([bytes], path.split('/').pop(), { type: 'application/dicom' }));
  }
  return files;
}

// Unwrap .zip archives into individual files so the picker can accept them.
// onProgress(loadedBytes, totalZipBytes) reports streaming extraction progress.
export async function expandInputs(files, { onProgress } = {}) {
  const result = [];
  let skipped = 0;
  const plans = [];
  let totalZipBytes = 0;

  for (const file of files) {
    const head = new Uint8Array(await file.slice(0, ZIP_MAGIC.length).arrayBuffer());
    const zip = isZip(file.name, head);
    // Archives sitting inside a picked folder are redundant (their DICOMs are already there).
    if (zip && file.webkitRelativePath) {
      skipped++;
      continue;
    }
    if (zip) {
      totalZipBytes += file.size || 0;
    }
    plans.push({ file, zip });
  }

  let doneZipBytes = 0;
  for (const { file, zip } of plans) {
    if (!zip) {
      result.push(file);
      continue;
    }
    const baseProgress = doneZipBytes;
    const report = (loaded) => {
      if (totalZipBytes) {
        onProgress?.(baseProgress + loaded, totalZipBytes);
      }
    };
    try {
      let extracted = null;
      if (typeof Worker !== 'undefined') {
        try {
          const workerResult = await unzipInWorker(file, report);
          extracted = workerResult.files;
        } catch (error) {
          console.warn('zip worker failed, falling back to sync unzip', error);
        }
      }
      if (!extracted) {
        extracted = unzipSyncEntries(await file.arrayBuffer());
      }
      if (extracted.length) {
        result.push(...extracted);
      } else {
        skipped++;
      }
    } catch {
      skipped++;
    }
    doneZipBytes += file.size || 0;
    report(file.size || 0);
  }

  return { files: result, skipped };
}

function hasDicmMagic(bytes) {
  if (bytes.byteLength < DICM_OFFSET + DICM_MAGIC.length) {
    return false;
  }
  for (let i = 0; i < DICM_MAGIC.length; i++) {
    if (bytes[DICM_OFFSET + i] !== DICM_MAGIC.charCodeAt(i)) {
      return false;
    }
  }
  return true;
}

// Headerless DICOM only has a chance if it has a DICOM-ish name and sane size.
function mayBeHeaderless(file) {
  const lower = file.name.toLowerCase();
  const dot = lower.lastIndexOf('.');
  if (dot > 0 && !RAW_FALLBACK_EXTENSIONS.some((ext) => lower.endsWith(ext))) {
    return false;
  }
  return file.size <= RAW_FALLBACK_MAX_BYTES;
}

// Parse every candidate file; non-DICOM files are counted and skipped.
export async function collectInstances(files, onProgress) {
  const instances = [];
  let skipped = 0;

  for (let i = 0; i < files.length; i++) {
    onProgress?.(i + 1, files.length);
    if (i && i % YIELD_EVERY === 0) {
      // Keep the UI responsive while parsing hundreds of files.
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    const file = files[i];
    if (!isCandidate(file.name)) {
      skipped++;
      continue;
    }

    // Reject installers/docs/etc. from the first KB without reading whole files.
    const prefix = new Uint8Array(await file.slice(0, DICM_OFFSET + DICM_MAGIC.length).arrayBuffer());
    if (!hasDicmMagic(prefix) && !mayBeHeaderless(file)) {
      skipped++;
      continue;
    }

    // Only the header matters (parse stops at PixelData); read a prefix first and
    // fall back to the full file when the header is unusually large.
    let instance = null;
    if (file.size > PROBE_BYTES) {
      instance = parseInstance(file, await file.slice(0, PROBE_BYTES).arrayBuffer());
    }
    if (!instance) {
      instance = parseInstance(file, await file.arrayBuffer());
    }
    if (instance) {
      instances.push(instance);
    } else {
      skipped++;
    }
  }

  return { instances, skipped };
}

// DICOM files from a folder/zip sometimes carry no extension.
export function isCandidate(name) {
  return !isJunkEntry(name) && name.toLowerCase() !== 'dicomdir';
}

// Project a slice position onto the slice normal (cross product of row/column axes).
function sliceCoordinate(instance) {
  const [rx, ry, rz, cx, cy, cz] = instance.imageOrientation;
  const nx = ry * cz - rz * cy;
  const ny = rz * cx - rx * cz;
  const nz = rx * cy - ry * cx;
  const [px, py, pz] = instance.imagePosition;
  return px * nx + py * ny + pz * nz;
}

function compareNatural(a, b) {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

// Sort slices anatomically when geometry is present, otherwise by instance number.
function sortInstances(instances) {
  const hasGeometry = instances.every((i) => i.imagePosition && i.imageOrientation?.length === 6);

  if (hasGeometry) {
    for (const instance of instances) {
      instance.sliceCoord = sliceCoordinate(instance);
    }
    instances.sort((a, b) => a.sliceCoord - b.sliceCoord || compareNatural(a.name, b.name));
    return;
  }

  instances.sort(
    (a, b) => (a.instanceNumber ?? 0) - (b.instanceNumber ?? 0) || compareNatural(a.name, b.name),
  );
}

function seriesKey(instance) {
  if (instance.seriesUID) {
    return instance.seriesUID;
  }
  return [instance.studyUID, instance.seriesDescription, instance.modality, instance.rows, instance.columns].join('|');
}

// Group instances into displayable series.
export function groupSeries(instances) {
  const byKey = new Map();
  const seenSop = new Set(); // same instance can appear twice (duplicate CD copy, zip)

  for (const instance of instances) {
    const key = seriesKey(instance);
    if (instance.sopUID) {
      const identity = `${key}|${instance.sopUID}`;
      if (seenSop.has(identity)) {
        continue;
      }
      seenSop.add(identity);
    }
    if (!byKey.has(key)) {
      byKey.set(key, {
        key,
        studyUID: instance.studyUID,
        seriesUID: instance.seriesUID,
        modality: instance.modality,
        description: instance.seriesDescription,
        seriesNumber: instance.seriesNumber,
        studyDescription: instance.studyDescription,
        studyDate: instance.studyDate,
        patientName: instance.patientName,
        patientId: instance.patientId,
        rows: instance.rows,
        columns: instance.columns,
        sliceThickness: instance.sliceThickness,
        pixelSpacing: instance.pixelSpacing,
        bodyPart: instance.bodyPart,
        kvp: instance.kvp,
        repetitionTime: instance.repetitionTime,
        echoTime: instance.echoTime,
        fieldStrength: instance.fieldStrength,
        kernel: instance.kernel,
        institutionName: instance.institutionName,
        manufacturer: instance.manufacturer,
        model: instance.model,
        instances: [],
      });
    }
    byKey.get(key).instances.push(instance);
  }

  const series = [...byKey.values()];
  for (const item of series) {
    sortInstances(item.instances);
    item.imageIds = [];
    item.imageCount = item.instances.reduce((sum, i) => sum + i.frames, 0);
  }

  // Keep studies together (newest first) and series in their DICOM order.
  series.sort(
    (a, b) =>
      (b.studyDate ?? '').localeCompare(a.studyDate ?? '') ||
      a.studyUID.localeCompare(b.studyUID) ||
      (a.seriesNumber ?? 0) - (b.seriesNumber ?? 0) ||
      a.description.localeCompare(b.description),
  );

  return series;
}

// Expand a series into cornerstone imageIds (one per frame).
export function attachImageIds(series, addFile) {
  const imageIds = [];
  for (const instance of series.instances) {
    const baseId = addFile(instance.file);
    for (let frame = 0; frame < instance.frames; frame++) {
      imageIds.push(instance.frames > 1 ? `${baseId}${FRAME_SEPARATOR}${frame + 1}` : baseId);
    }
  }
  series.imageIds = imageIds;
  return imageIds;
}
