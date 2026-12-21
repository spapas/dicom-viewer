import { imageLoader } from '@cornerstonejs/core';

const CANVAS_SIZE = 160;
const DEFAULT_CONCURRENCY = 2;
const scratch = document.createElement('canvas');

function firstNumber(value) {
  return Array.isArray(value) ? Number(value[0]) : Number(value);
}

function setScratchSize(width, height) {
  if (scratch.width !== width) {
    scratch.width = width;
  }
  if (scratch.height !== height) {
    scratch.height = height;
  }
}

// Paint one full-size grayscale frame (already windowed) onto the shared scratch canvas.
function paintGrayscale(image, pixels, width, height) {
  setScratchSize(width, height);
  const ctx = scratch.getContext('2d');
  const imageData = ctx.createImageData(width, height);
  const out = imageData.data;

  // Pixel data arrives pre-scaled (to HU etc.) on modern loaders.
  const preScaled = image.preScale?.scaled === true;
  const slope = preScaled ? 1 : (image.slope ?? 1);
  const intercept = preScaled ? 0 : (image.intercept ?? 0);

  let center = firstNumber(image.windowCenter);
  let widthW = firstNumber(image.windowWidth);
  const hasWindow = Number.isFinite(center) && Number.isFinite(widthW) && widthW > 0;

  if (!hasWindow) {
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < pixels.length; i++) {
      const v = pixels[i] * slope + intercept;
      if (v < min) {
        min = v;
      }
      if (v > max) {
        max = v;
      }
    }
    center = (min + max) / 2;
    widthW = Math.max(1, max - min);
  }

  const low = center - widthW / 2;
  const gain = 255 / widthW;
  const invert = image.invert === true;

  for (let i = 0, o = 0; i < pixels.length; i++, o += 4) {
    let g = Math.round((pixels[i] * slope + intercept - low) * gain);
    g = g < 0 ? 0 : g > 255 ? 255 : g;
    g = invert ? 255 - g : g;
    out[o] = g;
    out[o + 1] = g;
    out[o + 2] = g;
    out[o + 3] = 255;
  }

  ctx.putImageData(imageData, 0, 0);
  return scratch;
}

// Paint one color frame (already converted by the loader) onto the shared scratch canvas.
function paintColor(image, pixels, width, height) {
  setScratchSize(width, height);
  const ctx = scratch.getContext('2d');
  const imageData = ctx.createImageData(width, height);
  const out = imageData.data;
  const channels = image.numberOfComponents ?? 4;
  const count = width * height;

  for (let i = 0, o = 0; i < count; i++, o += 4) {
    const s = i * channels;
    out[o] = pixels[s];
    out[o + 1] = pixels[s + 1];
    out[o + 2] = pixels[s + 2];
    out[o + 3] = 255;
  }

  ctx.putImageData(imageData, 0, 0);
  return scratch;
}

function fitDraw(ctx, source, size) {
  const sw = source.width;
  const sh = source.height;
  const scale = Math.min(size / sw, size / sh);
  const dw = sw * scale;
  const dh = sh * scale;

  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, size, size);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, (size - dw) / 2, (size - dh) / 2, dw, dh);
}

// Render a decoded cornerstone image into a small square thumbnail canvas.
export function paintThumbnail(canvas, image) {
  const ctx = canvas.getContext('2d');

  if (image.color) {
    const loaded = image.getCanvas?.() ?? image.canvas;
    if (loaded) {
      fitDraw(ctx, loaded, canvas.width);
    }
    return;
  }

  const width = image.columns ?? image.width;
  const height = image.rows ?? image.height;
  const pixels = image.getPixelData();
  if (!width || !height || !pixels?.length) {
    return;
  }

  const src = paintGrayscale(image, pixels, width, height);
  fitDraw(ctx, src, canvas.width);
}

// Loads thumbnails in the background, a couple at a time, and paints them as they arrive.
export function queueThumbnails(jobs, concurrency = DEFAULT_CONCURRENCY) {
  let cancelled = false;
  let next = 0;

  async function worker() {
    while (!cancelled && next < jobs.length) {
      const job = jobs[next++];
      try {
        const image = await imageLoader.loadImage(job.imageId, { ignoreCache: true, requestType: 'prefetch' });
        if (cancelled) {
          return;
        }
        paintThumbnail(job.canvas, image);
        job.canvas.classList.add('ready');
      } catch {
        if (!cancelled) {
          job.canvas.classList.add('failed');
        }
      }
    }
  }

  for (let i = 0; i < Math.min(concurrency, jobs.length); i++) {
    worker();
  }

  return {
    cancel() {
      cancelled = true;
    },
  };
}

export { CANVAS_SIZE };
