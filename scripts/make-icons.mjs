// Generates the PWA icons (PNG) without external dependencies.
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const SIZES = [192, 512];
const BG = [11, 17, 24, 255]; // #0b1118
const RING = [45, 212, 191, 255]; // teal accent
const CORE = [230, 237, 245, 255];

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return c >>> 0;
});

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function encodePng(size, pixels) {
  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (stride + 1)] = 0; // filter: none
    Buffer.from(pixels.buffer, y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// Simple CT-slice glyph: bright ring + center dot on dark background.
function drawIcon(size) {
  const pixels = new Uint8Array(size * size * 4);
  const c = (size - 1) / 2;
  const ringOuter = size * 0.31;
  const ringInner = size * 0.24;
  const dotOuter = size * 0.1;
  const aa = size / 192;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - c, y - c);
      let color = BG;
      if (d <= dotOuter) {
        color = CORE;
      } else if (d >= ringInner && d <= ringOuter) {
        color = RING;
      }
      // Soften edges with a narrow alpha ramp.
      const distToRing = Math.abs(d - (ringOuter + ringInner) / 2) - (ringOuter - ringInner) / 2;
      const distToDot = d - dotOuter;
      const edge = Math.min(distToRing, distToDot);
      const alpha = edge < 0 ? 1 : Math.max(0, 1 - edge / (1.5 * aa));
      const i = (y * size + x) * 4;
      for (let k = 0; k < 4; k++) {
        pixels[i + k] = Math.round(BG[k] + (color[k] - BG[k]) * alpha);
      }
    }
  }
  return pixels;
}

mkdirSync(OUT_DIR, { recursive: true });
for (const size of SIZES) {
  const png = encodePng(size, drawIcon(size));
  writeFileSync(join(OUT_DIR, `icon-${size}.png`), png);
  console.log(`public/icon-${size}.png (${png.length} bytes)`);
}
