// Interactive 3D view built from the slice volume:
// - Volume style: shaded opacity rendering (bone / dense tissue stands out)
// - MIP style: maximum intensity projection
// Progressive quality: fast low-res while dragging, full-res refine when idle.
const MAX_DIM_FINE = 168;
const MAX_DIM_COARSE = 132;
const OUT_FINE_FINE = 190;
const OUT_FINE_COARSE = 156;
const ROTATE_SENSITIVITY = 0.009;
const MAX_PITCH = 1.45;
const MIN_WINDOW_WIDTH = 1;
const REFINE_DELAY_MS = 150;
const VOLUME_T0 = 0.36;
const VOLUME_T1 = 0.86;
const VOLUME_OPACITY = 0.42;
// MR auto volume transfer: shifted low + T0 lands the threshold on the window floor,
// ramps early, stays translucent and maps tissue brighter (see gpu3d.js).
const MR_VOLUME_LOW_SHIFT = 0.3;
const MR_VOLUME_T0 = 0.3;
const MR_VOLUME_T1 = 0.85;
const MR_VOLUME_OPACITY = 0.06;
const VOLUME_EARLY_EXIT = 0.97;
const ROTATE_STEP_YAW = 0.12;
const SPIN_SPEED = 0.55; // radians per second

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// Bin the volume to a small grid and precompute gradients for shading.
// Binning is anisotropic so thick slices do not become blocky in side views.
function downsampleVolume(volume, maxDim) {
  const factorXY = Math.max(1, Math.ceil(Math.max(volume.cols, volume.rows) / maxDim));
  const binnedXY = Math.max(volume.spacingX, volume.spacingY) * factorXY;
  // Match slice spacing to the binned in-plane spacing, with a safety cap on slice count.
  let factorZ = Math.max(1, Math.round(volume.spacingZ / binnedXY));
  factorZ = Math.max(factorZ, Math.ceil(volume.slices / 200));
  const cols = Math.ceil(volume.cols / factorXY);
  const rows = Math.ceil(volume.rows / factorXY);
  const slices = Math.ceil(volume.slices / factorZ);
  const data = new Float32Array(cols * rows * slices);
  const src = volume.data;
  const srcCols = volume.cols;
  const srcRows = volume.rows;
  const srcStride = srcCols * srcRows;

  for (let z = 0; z < slices; z++) {
    const z0 = z * factorZ;
    const z1 = Math.min(volume.slices, z0 + factorZ);
    for (let y = 0; y < rows; y++) {
      const y0 = y * factorXY;
      const y1 = Math.min(volume.rows, y0 + factorXY);
      for (let x = 0; x < cols; x++) {
        const x0 = x * factorXY;
        const x1 = Math.min(volume.cols, x0 + factorXY);
        let sum = 0;
        let count = 0;
        let max = -Infinity;
        for (let zz = z0; zz < z1; zz++) {
          const zBase = zz * srcStride;
          for (let yy = y0; yy < y1; yy++) {
            const rowBase = zBase + yy * srcCols;
            for (let xx = x0; xx < x1; xx++) {
              const v = src[rowBase + xx];
              sum += v;
              count++;
              if (v > max) {
                max = v;
              }
            }
          }
        }
        // Blend mean and max so edges keep bone detail without becoming too noisy.
        data[(z * rows + y) * cols + x] = max === -Infinity ? 0 : 0.45 * (sum / Math.max(1, count)) + 0.55 * max;
      }
    }
  }

  const spacingX = volume.spacingX * factorXY;
  const spacingY = volume.spacingY * factorXY;
  const spacingZ = volume.spacingZ * factorZ;

  // Central-difference gradients (physical spacing), used for Lambert shading.
  const grads = new Float32Array(cols * rows * slices * 3);
  for (let z = 0; z < slices; z++) {
    const zPrev = z > 0 ? z - 1 : z;
    const zNext = z < slices - 1 ? z + 1 : z;
    for (let y = 0; y < rows; y++) {
      const yPrev = y > 0 ? y - 1 : y;
      const yNext = y < rows - 1 ? y + 1 : y;
      for (let x = 0; x < cols; x++) {
        const xPrev = x > 0 ? x - 1 : x;
        const xNext = x < cols - 1 ? x + 1 : x;
        const i = (z * rows + y) * cols + x;
        const gx = (data[(z * rows + y) * cols + xNext] - data[(z * rows + y) * cols + xPrev]) / (2 * spacingX);
        const gy = (data[(z * rows + yNext) * cols + x] - data[(z * rows + yPrev) * cols + x]) / (2 * spacingY);
        const gz = (data[(zNext * rows + y) * cols + x] - data[(zPrev * rows + y) * cols + x]) / (2 * spacingZ);
        grads[i * 3] = gx;
        grads[i * 3 + 1] = gy;
        grads[i * 3 + 2] = gz;
      }
    }
  }

  return { cols, rows, slices, data, grads, spacingX, spacingY, spacingZ };
}

export function createMipView({
  root,
  volume,
  window: initialWindow,
  invert = false,
  initialStyle = 'volume',
  initialPreset = null,
  initialClip = null,
  initialProfile = 'ct',
  initialSlab = 1,
  getMode,
  onWindowChange,
  onStyleChange,
  onSpinChange,
}) {
  const canvas = root.querySelector('canvas');
  const coarse = window.matchMedia?.('(pointer: coarse)').matches === true;
  const isCt = initialProfile === 'ct';
  const outSize = coarse ? OUT_FINE_COARSE : OUT_FINE_FINE;
  const interactiveSize = Math.max(64, Math.round(outSize * 0.48));
  const vol = downsampleVolume(volume, coarse ? MAX_DIM_COARSE : MAX_DIM_FINE);

  let windowWidth = initialWindow?.width ?? 400;
  let windowLevel = initialWindow?.level ?? 40;
  let inverted = invert;
  let style = initialStyle === 'mip' ? 'mip' : 'volume';
  let preset = initialPreset;
  let clipAxis = initialClip?.axis ?? 2;
  let clipCut = initialClip?.cut ?? 0;
  let slabThickness = clamp(initialSlab, 0.05, 1);
  let yaw = 0.65;
  let pitch = 0.38;
  let zoom = 1;
  let panU = 0;
  let panV = 0;
  let drag = null;
  const pointers = new Map();
  let rafId = 0;
  let refineTimer = 0;
  let wantHigh = false;
  let destroyed = false;
  let spin = false;
  let spinSpeed = SPIN_SPEED;
  let spinRaf = 0;
  let lastSpinTs = 0;

  const frameBuffers = new Map();
  const offscreen = document.createElement('canvas');
  const offCtx = offscreen.getContext('2d');

  const physW = vol.cols * vol.spacingX;
  const physH = vol.rows * vol.spacingY;
  const physD = vol.slices * vol.spacingZ;
  const center = [physW / 2, physH / 2, physD / 2];
  const bounds = [physW, physH, physD];
  const radius = 0.5 * Math.hypot(physW, physH, physD) * 1.02;
  const step = Math.min(vol.spacingX, vol.spacingY, vol.spacingZ) * 0.85;
  const cols = vol.cols;
  const rows = vol.rows;
  const slices = vol.slices;
  const sx = vol.spacingX;
  const sy = vol.spacingY;
  const sz = vol.spacingZ;
  const data = vol.data;
  const grads = vol.grads;

  function frameFor(n) {
    let frame = frameBuffers.get(n);
    if (!frame) {
      frame = new ImageData(n, n);
      frameBuffers.set(n, frame);
    }
    return frame;
  }

  // Trilinear sample in voxel space (continuous index coordinates).
  function trilinear(vx, vy, vz) {
    const x0 = Math.floor(vx);
    const y0 = Math.floor(vy);
    const z0 = Math.floor(vz);
    const fx = vx - x0;
    const fy = vy - y0;
    const fz = vz - z0;
    const xa = x0 < 0 ? 0 : x0 >= cols - 1 ? cols - 1 : x0;
    const xb = x0 + 1 < 0 ? 0 : x0 + 1 >= cols ? cols - 1 : x0 + 1;
    const ya = y0 < 0 ? 0 : y0 >= rows - 1 ? rows - 1 : y0;
    const yb = y0 + 1 < 0 ? 0 : y0 + 1 >= rows ? rows - 1 : y0 + 1;
    const za = z0 < 0 ? 0 : z0 >= slices - 1 ? slices - 1 : z0;
    const zb = z0 + 1 < 0 ? 0 : z0 + 1 >= slices ? slices - 1 : z0 + 1;
    const c00 = data[(za * rows + ya) * cols + xa] * (1 - fx) + data[(za * rows + ya) * cols + xb] * fx;
    const c01 = data[(za * rows + yb) * cols + xa] * (1 - fx) + data[(za * rows + yb) * cols + xb] * fx;
    const c10 = data[(zb * rows + ya) * cols + xa] * (1 - fx) + data[(zb * rows + ya) * cols + xb] * fx;
    const c11 = data[(zb * rows + yb) * cols + xa] * (1 - fx) + data[(zb * rows + yb) * cols + xb] * fx;
    const c0 = c00 * (1 - fy) + c01 * fy;
    const c1 = c10 * (1 - fy) + c11 * fy;
    return c0 * (1 - fz) + c1 * fz;
  }

  function render(highQuality) {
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
    if (offscreen.width !== 1) {
      offscreen.width = 1;
      offscreen.height = 1;
    }

    const N = highQuality ? outSize : interactiveSize;
    const frame = frameFor(N);
    const out = frame.data;

    const cp = Math.cos(pitch);
    const dir = [cp * Math.sin(yaw), Math.sin(pitch), cp * Math.cos(yaw)];
    let right = [dir[2], 0, -dir[0]];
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

    // Headlight slightly above/right of the camera for surface shading.
    const lx = -dir[0] * 0.78 + up[0] * 0.42 + right[0] * 0.46;
    const ly = -dir[1] * 0.78 + up[1] * 0.42 + right[1] * 0.46;
    const lz = -dir[2] * 0.78 + up[2] * 0.42 + right[2] * 0.46;
    const lLen = Math.hypot(lx, ly, lz) || 1;
    const light = [lx / lLen, ly / lLen, lz / lLen];

    const span = Math.max(MIN_WINDOW_WIDTH, preset ? preset.high - preset.low : windowWidth);
    const gain = 1 / span;
    const low = preset ? preset.low : windowLevel - windowWidth / 2;
    const t0 = preset ? 0 : isCt ? VOLUME_T0 : MR_VOLUME_T0;
    const t1 = preset ? 1 : isCt ? VOLUME_T1 : MR_VOLUME_T1;
    const opacity = preset?.opacity ?? (isCt ? VOLUME_OPACITY : MR_VOLUME_OPACITY);
    const volLow = !preset && !isCt && style === 'volume' ? low - MR_VOLUME_LOW_SHIFT * windowWidth : low;
    const clipMax = [physW, physH, physD];
    clipMax[clipAxis] = bounds[clipAxis] * (1 - clipCut);
    // Fit the projected volume box to the view so the anatomy fills the screen.
    const halfU =
      0.5 * (Math.abs(right[0]) * physW + Math.abs(right[1]) * physH + Math.abs(right[2]) * physD) * 1.04;
    const halfV = 0.5 * (Math.abs(up[0]) * physW + Math.abs(up[1]) * physH + Math.abs(up[2]) * physD) * 1.04;
    const viewHalf = Math.max(halfU, halfV);
    const pixelWorld = (2 * viewHalf) / N;
    const half = N / 2;
    const invZoom = 1 / zoom;
    const inv = inverted;
    const volumeMode = style === 'volume';

    for (let j = 0; j < N; j++) {
      const v = (half - (j + 0.5)) * pixelWorld * invZoom + panV;
      for (let i = 0; i < N; i++) {
        const u = ((i + 0.5) - half) * pixelWorld * invZoom + panU;
        const px = center[0] + right[0] * u + up[0] * v;
        const py = center[1] + right[1] * u + up[1] * v;
        const pz = center[2] + right[2] * u + up[2] * v;

        let tMin = -radius;
        let tMax = radius;
        let miss = false;
        const p = [px, py, pz];
        for (let a = 0; a < 3; a++) {
          const d = dir[a];
          if (Math.abs(d) < 1e-8) {
            if (p[a] < 0 || p[a] > clipMax[a]) {
              miss = true;
              break;
            }
            continue;
          }
          let t1 = (0 - p[a]) / d;
          let t2 = (clipMax[a] - p[a]) / d;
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

        let gray = 0;
        if (!miss) {
          if (!volumeMode && slabThickness < 0.999) {
            const mid = (tMin + tMax) / 2;
            const half = (tMax - tMin) * 0.5 * slabThickness;
            tMin = mid - half;
            tMax = mid + half;
          }
          const count = Math.max(1, Math.ceil((tMax - tMin) / step));
          const dt = (tMax - tMin) / count;
          let cx = (px + dir[0] * tMin) / sx - 0.5;
          let cy = (py + dir[1] * tMin) / sy - 0.5;
          let cz = (pz + dir[2] * tMin) / sz - 0.5;
          const dvx = (dir[0] * dt) / sx;
          const dvy = (dir[1] * dt) / sy;
          const dvz = (dir[2] * dt) / sz;

          if (!volumeMode) {
            let best = -Infinity;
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
            if (best !== -Infinity) {
              gray = clamp((best - low) * gain * 255, 0, 255);
            }
          } else {
            const threshold = volLow + t0 * span;
            const range = Math.max(1, (t1 - t0) * span);
            let accR = 0;
            let accA = 0;
            for (let k = 0; k <= count; k++) {
              const ix = Math.round(cx);
              const iy = Math.round(cy);
              const iz = Math.round(cz);
              if (ix >= 0 && ix < cols && iy >= 0 && iy < rows && iz >= 0 && iz < slices) {
                const nearest = data[(iz * rows + iy) * cols + ix];
                if (nearest >= threshold) {
                  const val = trilinear(cx, cy, cz);
                  if (val >= threshold) {
                    const s = clamp((val - threshold) / range, 0, 1);
                    // Presets and MR use a smoothstep ramp like the GPU engine to cut low-signal noise.
                    const alpha = (preset || !isCt ? s * s * (3 - 2 * s) : s) * opacity;
                    if (alpha > 0.002) {
                      const gi = (iz * rows + iy) * cols + ix;
                      let nx = grads[gi * 3];
                      let ny = grads[gi * 3 + 1];
                      let nz = grads[gi * 3 + 2];
                      const nLen = Math.hypot(nx, ny, nz) || 1;
                      // Outward normal points toward lower density.
                      nx = -nx / nLen;
                      ny = -ny / nLen;
                      nz = -nz / nLen;
                      const lambert = Math.max(0, nx * light[0] + ny * light[1] + nz * light[2]);
                      const shade = 0.28 + 0.72 * lambert;
                      const base = clamp((val - volLow) * gain * 255, 0, 255);
                      accR += (1 - accA) * alpha * base * shade;
                      accA += (1 - accA) * alpha;
                      if (accA >= VOLUME_EARLY_EXIT) {
                        break;
                      }
                    }
                  }
                }
              }
              cx += dvx;
              cy += dvy;
              cz += dvz;
            }
            gray = clamp(accR, 0, 255);
          }
          if (inv) {
            gray = 255 - gray;
          }
        }

        const o = (j * N + i) * 4;
        out[o] = out[o + 1] = out[o + 2] = Math.round(gray);
        out[o + 3] = 255;
      }
    }

    offscreen.width = N;
    offscreen.height = N;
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
    ctx.drawImage(offscreen, 0, 0, N, N, ox, oy, side, side);
  }

  // high=true renders at full size; high=false renders fast and refines after a short idle.
  function schedule(high = true) {
    if (destroyed) {
      return;
    }
    if (high) {
      wantHigh = true;
      clearTimeout(refineTimer);
      refineTimer = 0;
    } else if (!refineTimer) {
      refineTimer = setTimeout(() => {
        refineTimer = 0;
        schedule(true);
      }, REFINE_DELAY_MS);
    }
    if (rafId) {
      return;
    }
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      const highQuality = wantHigh;
      wantHigh = false;
      render(highQuality);
    });
  }

  function setWindow(width, level) {
    windowWidth = Math.max(MIN_WINDOW_WIDTH, width);
    windowLevel = level;
    onWindowChange?.(windowWidth, windowLevel);
    schedule(false);
  }

  function spinLoop(ts) {
    if (!spin || destroyed) {
      spinRaf = 0;
      return;
    }
    if (!drag) {
      const dt = lastSpinTs ? Math.min(0.05, (ts - lastSpinTs) / 1000) : 0.016;
      if (dt > 0) {
        yaw += dt * spinSpeed;
        schedule(false);
      }
    }
    lastSpinTs = ts;
    spinRaf = requestAnimationFrame(spinLoop);
  }

  function setSpin(next, speed = SPIN_SPEED) {
    spin = Boolean(next);
    spinSpeed = speed > 0 ? speed : SPIN_SPEED;
    cancelAnimationFrame(spinRaf);
    spinRaf = 0;
    lastSpinTs = 0;
    if (spin && !destroyed) {
      spinRaf = requestAnimationFrame(spinLoop);
    }
    onSpinChange?.(spin);
  }

  function setStyle(next) {
    const value = next === 'mip' ? 'mip' : 'volume';
    if (value === style) {
      return;
    }
    style = value;
    onStyleChange?.(style);
    schedule(true);
  }

  function pinchState() {
    const pts = [...pointers.values()];
    if (pts.length < 2) {
      return null;
    }
    const [a, b] = pts;
    return {
      dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    };
  }

  function onPointerDown(event) {
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }
    event.preventDefault();
    canvas.setPointerCapture?.(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size >= 2) {
      const pinch = pinchState();
      drag = { kind: 'pinch', pinch, zoom, panU, panV };
      return;
    }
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
    if (!pointers.has(event.pointerId)) {
      return;
    }
    event.preventDefault();
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (drag?.kind === 'pinch') {
      const pinch = pinchState();
      if (!pinch) {
        return;
      }
      zoom = clamp(drag.zoom * (pinch.dist / drag.pinch.dist), 0.6, 5);
      const scale = (2 * radius) / Math.max(1, Math.min(root.clientWidth, root.clientHeight)) / drag.zoom;
      panU = drag.panU - (pinch.mid.x - drag.pinch.mid.x) * scale;
      panV = drag.panV + (pinch.mid.y - drag.pinch.mid.y) * scale;
      schedule(false);
      return;
    }
    if (!drag || drag.id !== event.pointerId) {
      return;
    }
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
    schedule(false);
  }

  function onPointerUp(event) {
    if (!pointers.has(event.pointerId)) {
      return;
    }
    canvas.releasePointerCapture?.(event.pointerId);
    pointers.delete(event.pointerId);
    if (pointers.size === 0) {
      drag = null;
      schedule(true);
      return;
    }
    if (pointers.size === 1) {
      const remaining = [...pointers.entries()][0];
      drag = {
        id: remaining[0],
        kind: getMode?.() === 'window' ? 'window' : 'rotate',
        x: remaining[1].x,
        y: remaining[1].y,
        width: windowWidth,
        level: windowLevel,
        yaw,
        pitch,
      };
    }
  }

  function onWheel(event) {
    event.preventDefault();
    zoom = clamp(zoom * (event.deltaY > 0 ? 0.9 : 1.1), 0.6, 5);
    schedule(false);
  }

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });

  const observer = new ResizeObserver(() => schedule(true));
  observer.observe(root);
  onStyleChange?.(style);
  schedule(true);
  onWindowChange?.(windowWidth, windowLevel);

  return {
    engine: 'classic',
    getWindow: () => ({ width: windowWidth, level: windowLevel }),
    setWindow,
    getInvert: () => inverted,
    setInvert(value) {
      inverted = Boolean(value);
      schedule(true);
    },
    getStyle: () => style,
    setStyle,
    toggleStyle: () => setStyle(style === 'volume' ? 'mip' : 'volume'),
    getSpin: () => spin,
    setSpin,
    toggleSpin: () => setSpin(!spin),
    setPreset(next) {
      preset = next;
      schedule(true);
    },
    setClip(axis, cut) {
      clipAxis = clamp(Math.round(axis), 0, 2);
      clipCut = clamp(cut, 0, 0.95);
      schedule(false);
    },
    setSlab(fraction) {
      slabThickness = clamp(Number(fraction) || 1, 0.05, 1);
      schedule(false);
    },
    zoomBy(factor) {
      zoom = clamp(zoom * factor, 0.6, 5);
      schedule(true);
    },
    resetView() {
      zoom = 1;
      panU = 0;
      panV = 0;
      yaw = 0.65;
      pitch = 0.38;
      schedule(true);
    },
    getCanvas: () => canvas,
    render: () => schedule(true),
    destroy() {
      destroyed = true;
      cancelAnimationFrame(rafId);
      cancelAnimationFrame(spinRaf);
      clearTimeout(refineTimer);
      observer.disconnect();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerUp);
      canvas.removeEventListener('wheel', onWheel);
    },
  };
}
