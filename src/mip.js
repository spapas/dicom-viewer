// Lightweight interactive 3D MIP (maximum intensity projection) from the loaded volume.
const MAX_DIM_FINE = 120;
const MAX_DIM_COARSE = 96;
const OUT_SIZE_FINE = 144;
const OUT_SIZE_COARSE = 112;
const MIN_WINDOW_WIDTH = 1;
const MAX_PITCH = 1.45;
const ROTATE_SENSITIVITY = 0.009;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// Bin the volume down to a small grid so ray marching stays interactive on phones.
function downsampleVolume(volume, maxDim) {
  const factor = Math.max(1, Math.ceil(Math.max(volume.cols, volume.rows, volume.slices) / maxDim));
  const cols = Math.ceil(volume.cols / factor);
  const rows = Math.ceil(volume.rows / factor);
  const slices = Math.ceil(volume.slices / factor);
  const data = new Float32Array(cols * rows * slices);
  const src = volume.data;
  const srcCols = volume.cols;
  const srcRows = volume.rows;
  const srcStride = srcCols * srcRows;

  for (let z = 0; z < slices; z++) {
    const z0 = z * factor;
    const z1 = Math.min(volume.slices, z0 + factor);
    for (let y = 0; y < rows; y++) {
      const y0 = y * factor;
      const y1 = Math.min(volume.rows, y0 + factor);
      for (let x = 0; x < cols; x++) {
        const x0 = x * factor;
        const x1 = Math.min(volume.cols, x0 + factor);
        let max = -Infinity;
        for (let zz = z0; zz < z1; zz++) {
          const zBase = zz * srcStride;
          for (let yy = y0; yy < y1; yy++) {
            const rowBase = zBase + yy * srcCols;
            for (let xx = x0; xx < x1; xx++) {
              const v = src[rowBase + xx];
              if (v > max) {
                max = v;
              }
            }
          }
        }
        data[(z * rows + y) * cols + x] = max === -Infinity ? 0 : max;
      }
    }
  }

  return {
    cols,
    rows,
    slices,
    data,
    spacingX: volume.spacingX * factor,
    spacingY: volume.spacingY * factor,
    spacingZ: volume.spacingZ * factor,
  };
}

export function createMipView({ root, volume, window: initialWindow, invert = false, getMode, onWindowChange }) {
  const canvas = root.querySelector('canvas');
  const coarse = window.matchMedia?.('(pointer: coarse)').matches === true;
  const outSize = coarse ? OUT_SIZE_COARSE : OUT_SIZE_FINE;
  const vol = downsampleVolume(volume, coarse ? MAX_DIM_COARSE : MAX_DIM_FINE);

  let windowWidth = initialWindow?.width ?? 400;
  let windowLevel = initialWindow?.level ?? 40;
  let inverted = invert;
  let yaw = 0.65;
  let pitch = 0.38;
  let drag = null;
  let rafId = 0;
  let destroyed = false;

  const frame = new ImageData(outSize, outSize);
  const offscreen = document.createElement('canvas');
  offscreen.width = outSize;
  offscreen.height = outSize;
  const offCtx = offscreen.getContext('2d');

  const physW = vol.cols * vol.spacingX;
  const physH = vol.rows * vol.spacingY;
  const physD = vol.slices * vol.spacingZ;
  const center = [physW / 2, physH / 2, physD / 2];
  const bounds = [physW, physH, physD];
  const radius = 0.5 * Math.hypot(physW, physH, physD) * 1.02;
  const step = Math.min(vol.spacingX, vol.spacingY, vol.spacingZ) * 0.9;
  const data = vol.data;

  function render() {
    if (destroyed) {
      return;
    }
    const cssW = root.clientWidth;
    const cssH = root.clientHeight;
    if (!cssW || !cssH) {
      return;
    }
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const pixelW = Math.round(cssW * dpr);
    const pixelH = Math.round(cssH * dpr);
    if (canvas.width !== pixelW || canvas.height !== pixelH) {
      canvas.width = pixelW;
      canvas.height = pixelH;
    }

    const cp = Math.cos(pitch);
    const dir = [cp * Math.sin(yaw), Math.sin(pitch), cp * Math.cos(yaw)];
    let right = [dir[2], 0, -dir[0]]; // dir x worldUp(0,1,0) negated sign chosen for natural drag
    const rLen = Math.hypot(right[0], right[1], right[2]);
    if (rLen < 1e-5) {
      right = [1, 0, 0];
    } else {
      right = [right[0] / rLen, right[1] / rLen, right[2] / rLen];
    }
    const up = [
      right[1] * dir[2] - right[2] * dir[1],
      right[2] * dir[0] - right[0] * dir[2],
      right[0] * dir[1] - right[1] * dir[0],
    ];

    const out = frame.data;
    const gain = 255 / Math.max(MIN_WINDOW_WIDTH, windowWidth);
    const low = windowLevel - windowWidth / 2;
    const pixelWorld = (2 * radius) / outSize;
    const half = outSize / 2;
    const inv = inverted;
    const cols = vol.cols;
    const rows = vol.rows;
    const slices = vol.slices;
    const sx = vol.spacingX;
    const sy = vol.spacingY;
    const sz = vol.spacingZ;

    for (let j = 0; j < outSize; j++) {
      const v = (half - (j + 0.5)) * pixelWorld;
      for (let i = 0; i < outSize; i++) {
        const u = ((i + 0.5) - half) * pixelWorld;
        const px = center[0] + right[0] * u + up[0] * v;
        const py = center[1] + right[1] * u + up[1] * v;
        const pz = center[2] + right[2] * u + up[2] * v;

        // Slab intersection of the ray p + t*dir with the volume box.
        let tMin = -radius;
        let tMax = radius;
        let miss = false;
        const p = [px, py, pz];
        for (let a = 0; a < 3; a++) {
          const d = dir[a];
          if (Math.abs(d) < 1e-8) {
            if (p[a] < 0 || p[a] > bounds[a]) {
              miss = true;
              break;
            }
            continue;
          }
          let t1 = (0 - p[a]) / d;
          let t2 = (bounds[a] - p[a]) / d;
          if (t1 > t2) {
            const tmp = t1;
            t1 = t2;
            t2 = tmp;
          }
          if (t1 > tMin) {
            tMin = t1;
          }
          if (t2 < tMax) {
            tMax = t2;
          }
          if (tMin > tMax) {
            miss = true;
            break;
          }
        }

        let best = -Infinity;
        if (!miss) {
          const count = Math.max(1, Math.ceil((tMax - tMin) / step));
          const dt = (tMax - tMin) / count;
          let wx = px + dir[0] * tMin;
          let wy = py + dir[1] * tMin;
          let wz = pz + dir[2] * tMin;
          const vx = wx / sx - 0.5;
          const vy = wy / sy - 0.5;
          const vz = wz / sz - 0.5;
          const dvx = (dir[0] * dt) / sx;
          const dvy = (dir[1] * dt) / sy;
          const dvz = (dir[2] * dt) / sz;
          let cx = vx;
          let cy = vy;
          let cz = vz;
          for (let k = 0; k <= count; k++) {
            const ix = Math.round(cx);
            const iy = Math.round(cy);
            const iz = Math.round(cz);
            if (ix >= 0 && ix < cols && iy >= 0 && iy < rows && iz >= 0 && iz < slices) {
              const val = data[(iz * rows + iy) * cols + ix];
              if (val > best) {
                best = val;
              }
            }
            cx += dvx;
            cy += dvy;
            cz += dvz;
          }
        }

        const o = (j * outSize + i) * 4;
        if (best === -Infinity) {
          out[o] = out[o + 1] = out[o + 2] = 0;
        } else {
          let g = Math.round((best - low) * gain);
          g = g < 0 ? 0 : g > 255 ? 255 : g;
          g = inv ? 255 - g : g;
          out[o] = out[o + 1] = out[o + 2] = g;
        }
        out[o + 3] = 255;
      }
    }

    offCtx.putImageData(frame, 0, 0);
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, cssW, cssH);
    const side = Math.min(cssW, cssH);
    const ox = (cssW - side) / 2;
    const oy = (cssH - side) / 2;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(offscreen, 0, 0, outSize, outSize, ox, oy, side, side);
  }

  function schedule() {
    if (rafId || destroyed) {
      return;
    }
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      render();
    });
  }

  function setWindow(width, level) {
    windowWidth = Math.max(MIN_WINDOW_WIDTH, width);
    windowLevel = level;
    onWindowChange?.(windowWidth, windowLevel);
    schedule();
  }

  function onPointerDown(event) {
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }
    event.preventDefault();
    canvas.setPointerCapture?.(event.pointerId);
    const kind = getMode?.() === 'window' ? 'window' : 'rotate';
    drag = {
      id: event.pointerId,
      kind,
      x: event.clientX,
      y: event.clientY,
      width: windowWidth,
      level: windowLevel,
      yaw,
      pitch,
    };
  }

  function onPointerMove(event) {
    if (!drag || drag.id !== event.pointerId) {
      return;
    }
    event.preventDefault();
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (drag.kind === 'window') {
      const w = Math.max(1, root.clientWidth);
      const h = Math.max(1, root.clientHeight);
      setWindow(drag.width * (1 + dx / w), drag.level + (dy / h) * drag.width);
      return;
    }
    yaw = drag.yaw + dx * ROTATE_SENSITIVITY;
    pitch = clamp(drag.pitch + dy * ROTATE_SENSITIVITY, -MAX_PITCH, MAX_PITCH);
    schedule();
  }

  function onPointerUp(event) {
    if (!drag || drag.id !== event.pointerId) {
      return;
    }
    canvas.releasePointerCapture?.(event.pointerId);
    drag = null;
  }

  function onWheel(event) {
    event.preventDefault();
    yaw += (event.deltaY > 0 ? 1 : -1) * 0.12;
    schedule();
  }

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });

  const observer = new ResizeObserver(() => schedule());
  observer.observe(root);
  schedule();
  onWindowChange?.(windowWidth, windowLevel);

  return {
    getWindow: () => ({ width: windowWidth, level: windowLevel }),
    setWindow,
    getInvert: () => inverted,
    setInvert(value) {
      inverted = Boolean(value);
      schedule();
    },
    getCanvas: () => canvas,
    render: schedule,
    destroy() {
      destroyed = true;
      cancelAnimationFrame(rafId);
      observer.disconnect();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerUp);
      canvas.removeEventListener('wheel', onWheel);
    },
  };
}
