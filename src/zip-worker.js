// Streaming ZIP extractor running off the main thread: keeps the UI responsive and
// avoids holding the whole archive plus every extracted file in main-thread memory.
import { Unzip, UnzipInflate } from 'fflate';

const CHUNK_BYTES = 4 * 1024 * 1024;
const JUNK_PREFIXES = ['__MACOSX', '.'];
const DICOMDIR_RE = /(^|\/)dicomdir$/i;

function isJunk(name) {
  return JUNK_PREFIXES.some((prefix) => name.startsWith(prefix)) || name.endsWith('/') || DICOMDIR_RE.test(name);
}

self.onmessage = async (event) => {
  const { id, file } = event.data;
  try {
    const total = file.size;
    if (!total) {
      throw new Error('empty archive');
    }
    let found = 0;
    const unzip = new Unzip();
    unzip.register(UnzipInflate);
    unzip.onfile = (entry) => {
      // Skipped entries still must be started so their compressed bytes are drained.
      if (isJunk(entry.name)) {
        entry.ondata = () => {};
        entry.start();
        return;
      }
      const parts = [];
      let failed = false;
      entry.ondata = (error, chunk, final) => {
        if (error) {
          failed = true;
          return;
        }
        if (chunk && chunk.length) {
          parts.push(chunk);
        }
        if (final && !failed) {
          const name = entry.name.split('/').pop();
          const blob = new Blob(parts, { type: 'application/dicom' });
          self.postMessage({ id, type: 'file', name, blob });
          found++;
        }
      };
      entry.start();
    };

    for (let offset = 0; offset < total; offset += CHUNK_BYTES) {
      const end = Math.min(total, offset + CHUNK_BYTES);
      const chunk = new Uint8Array(await file.slice(offset, end).arrayBuffer());
      unzip.push(chunk, end >= total);
      self.postMessage({ id, type: 'progress', loaded: end, total });
      // Let the main thread interleave progress handling between chunks.
      await Promise.resolve();
    }
    if (found === 0) {
      self.postMessage({ id, type: 'error', message: 'empty archive' });
      return;
    }
    self.postMessage({ id, type: 'done', found });
  } catch (error) {
    self.postMessage({ id, type: 'error', message: String(error?.message ?? error) });
  }
};
