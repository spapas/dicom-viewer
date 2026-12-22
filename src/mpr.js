import { imageLoader } from '@cornerstonejs/core';

// Multiplanar reconstruction built from the already sorted slice stack (no Cornerstone volumes).
const MIN_SLICES = 4;
const ACCENT = 'rgba(45, 212, 191, 0.95)';
const LINE_SHADOW = 'rgba(0, 0, 0, 0.45)';
const MIN_WINDOW_WIDTH = 1;
const MAX_DPR = 2;

const PLANES = ['axial', 'coronal', 'sagittal'];

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

// Series level check: a stack of >=4 single-frame slices with consistent size and positive slice spacing.
export function canBuildVolume(series) {
  if (!series || series.instances.length < MIN_SLICES) {
    return false;
  }
  if (series.imageIds.length !== series.instances.length) {
    return false; // multi-frame instances have no slice spacing info here
  }
  const first = series.instances[0];
  if (!first.imageOrientation || first.imageOrientation.length !== 6) {
    return false;
  }
  for (let i = 0; i < series.instances.length; i++) {
    const inst = series.instances[i];
    if (!inst.imagePosition || inst.rows !== first.rows || inst.columns !== first.columns) {
      return false;
    }
    if (i > 0 && !(inst.sliceCoord > series.instances[i - 1].sliceCoord)) {
      return false;
    }
  }
  return true;
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function seriesGeometry(series) {
  const first = series.instances[0];
  const slices = series.instances.length;
  const deltas = [];
  for (let i = 1; i < slices; i++) {
    deltas.push(series.instances[i].sliceCoord - series.instances[i - 1].sliceCoord);
  }
  const pixelSpacing = first.pixelSpacing ?? [1, 1];
  const [rowSpacing = 1, colSpacing = 1] = pixelSpacing;
  const [rx, ry, rz, cx, cy, cz] = first.imageOrientation;
  const rowDir = [rx, ry, rz]; // columns increase along this patient axis
  const colDir = [cx, cy, cz]; // rows increase along this patient axis
  return {
    rows: first.rows,
    cols: first.columns,
    slices,
    spacingX: colSpacing || 1,
    spacingY: rowSpacing || 1,
    spacingZ: median(deltas) || 1,
    rowDir,
    colDir,
    normal: cross(rowDir, colDir),
  };
}

// DICOM IOP gives the plane normals in patient coordinates; map them to AX/COR/SAG.
function anatomyLabel(normal) {
  const [x, y, z] = normal.map(Math.abs);
  const len = Math.hypot(x, y, z) || 1;
  const oblique = Math.max(x, y, z) / len < 0.9;
  if (x >= y && x >= z) {
    return { short: 'SAG', oblique };
  }
  if (y >= x && y >= z) {
    return { short: 'COR', oblique };
  }
  return { short: 'AX', oblique };
}

// Typed-array kinds a volume buffer may use. Slices in one series can arrive with
// different concrete types (e.g. an empty edge slice decoded compactly as Uint8Array),
// so the buffer widens instead of truncating later slices.
const PIXEL_KINDS = {
  u8: { ctor: Uint8Array, bits: 8, signed: false, float: false },
  i8: { ctor: Int8Array, bits: 8, signed: true, float: false },
  u16: { ctor: Uint16Array, bits: 16, signed: false, float: false },
  i16: { ctor: Int16Array, bits: 16, signed: true, float: false },
  u32: { ctor: Uint32Array, bits: 32, signed: false, float: false },
  i32: { ctor: Int32Array, bits: 32, signed: true, float: false },
  f32: { ctor: Float32Array, bits: 32, signed: true, float: true },
};
const PIXEL_KINDS_BY_CTOR = new Map([
  [Uint8Array, PIXEL_KINDS.u8],
  [Uint8ClampedArray, PIXEL_KINDS.u8],
  [Int8Array, PIXEL_KINDS.i8],
  [Uint16Array, PIXEL_KINDS.u16],
  [Int16Array, PIXEL_KINDS.i16],
  [Uint32Array, PIXEL_KINDS.u32],
  [Int32Array, PIXEL_KINDS.i32],
  [Float32Array, PIXEL_KINDS.f32],
  [Float64Array, PIXEL_KINDS.f32],
]);

function pixelKindFor(ctor) {
  return PIXEL_KINDS_BY_CTOR.get(ctor) ?? PIXEL_KINDS.f32;
}

function mergePixelKinds(a, b) {
  if (a === b) {
    return a;
  }
  if (a.float || b.float) {
    return PIXEL_KINDS.f32;
  }
  if (a.signed === b.signed) {
    return a.bits >= b.bits ? a : b;
  }
  const signed = a.signed ? a : b;
  const unsigned = a.signed ? b : a;
  if (signed.bits > unsigned.bits) {
    return signed;
  }
  return signed.bits >= 32 ? PIXEL_KINDS.f32 : signed.bits === 8 ? PIXEL_KINDS.i16 : PIXEL_KINDS.i32;
}

// Load every slice and copy pixel data (already modality-scaled) into one typed volume.
export async function loadVolume(series, { onProgress, isCancelled } = {}) {
  const geom = seriesGeometry(series);
  const total = geom.cols * geom.rows * geom.slices;
  let data = null;
  let kind = null;

  for (let i = 0; i < geom.slices; i++) {
    if (isCancelled?.()) {
      throw new Error('cancelled');
    }
    onProgress?.(i + 1, geom.slices);
    const image = await imageLoader.loadImage(series.imageIds[i], {
      ignoreCache: true,
      requestType: 'prefetch',
    });
    if (isCancelled?.()) {
      throw new Error('cancelled');
    }
    const pixels = image.getPixelData();
    if (!pixels || pixels.length !== geom.cols * geom.rows) {
      throw new Error('inconsistent-slice');
    }

    const preScaled = image.preScale?.scaled === true;
    const slope = image.slope ?? 1;
    const intercept = image.intercept ?? 0;
    const scaleEach = !preScaled && (slope !== 1 || intercept !== 0);
    const sliceKind = scaleEach ? PIXEL_KINDS.f32 : pixelKindFor(pixels.constructor);

    if (!data) {
      data = new sliceKind.ctor(total);
      kind = sliceKind;
    } else if (sliceKind !== kind) {
      // Widen once to hold both slice types without truncating values.
      const merged = mergePixelKinds(kind, sliceKind);
      const widened = new merged.ctor(total);
      widened.set(data);
      data = widened;
      kind = merged;
    }

    const offset = i * geom.cols * geom.rows;
    if (scaleEach) {
      for (let p = 0; p < pixels.length; p++) {
        data[offset + p] = pixels[p] * slope + intercept;
      }
    } else {
      data.set(pixels, offset);
    }
  }

  if (!data) {
    throw new Error('empty-volume');
  }
  return { ...geom, data };
}

// Interactive three-plane view with synchronized crosshair, W/L and invert.
export function createMprView({
  root,
  volume,
  window: initialWindow,
  invert = false,
  initialZ = null,
  getMode,
  getObliqueLabel,
  onCrosshair,
  onWindowChange,
  onMeasureChange,
}) {
  const cells = {};
  const scratch = {};
  const imageBuffers = {};
  const layouts = {};
  const drag = { pointerId: null, plane: null, kind: null, startX: 0, startY: 0, width: 0, level: 0, cellW: 1, cellH: 1 };

  let windowWidth = initialWindow?.width ?? 400;
  let windowLevel = initialWindow?.level ?? 40;
  let inverted = invert;
  const crosshair = {
    x: Math.floor(volume.cols / 2),
    y: Math.floor(volume.rows / 2),
    z: Number.isFinite(initialZ)
      ? Math.min(volume.slices - 1, Math.max(0, Math.round(initialZ)))
      : Math.floor(volume.slices / 2),
  };
  const measurements = [];
  const pending = { mode: null, plane: null, slice: -1, points: [] };

  const planeNormals = {
    axial: volume.normal,
    coronal: cross(volume.rowDir, volume.normal),
    sagittal: cross(volume.colDir, volume.normal),
  };
  const labels = {
    axial: anatomyLabel(planeNormals.axial),
    coronal: anatomyLabel(planeNormals.coronal),
    sagittal: anatomyLabel(planeNormals.sagittal),
  };

  for (const plane of PLANES) {
    const cell = root.querySelector(`.mpr-cell[data-plane="${plane}"]`);
    cells[plane] = {
      cell,
      canvas: cell.querySelector('canvas'),
      label: cell.querySelector('.mpr-label'),
    };
    scratch[plane] = document.createElement('canvas');
  }

  const gridSize = (plane) => {
    if (plane === 'axial') {
      return { w: volume.cols, h: volume.rows, physW: volume.cols * volume.spacingX, physH: volume.rows * volume.spacingY };
    }
    if (plane === 'coronal') {
      return { w: volume.cols, h: volume.slices, physW: volume.cols * volume.spacingX, physH: volume.slices * volume.spacingZ };
    }
    return { w: volume.rows, h: volume.slices, physW: volume.rows * volume.spacingY, physH: volume.slices * volume.spacingZ };
  };

  // Window one plane's slice into its offscreen canvas.
  function buildSlice(plane) {
    const { w, h } = gridSize(plane);
    const canvas = scratch[plane];
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      imageBuffers[plane] = null;
    }
    const ctx = canvas.getContext('2d');
    if (!imageBuffers[plane]) {
      imageBuffers[plane] = ctx.createImageData(w, h);
    }
    const data = imageBuffers[plane].data;
    const gain = 255 / Math.max(MIN_WINDOW_WIDTH, windowWidth);
    const low = windowLevel - windowWidth / 2;
    const sliceStride = volume.cols * volume.rows;
    const cols = volume.cols;
    const src = volume.data;

    let g = 0;
    if (plane === 'axial') {
      const zBase = crosshair.z * sliceStride;
      for (let y = 0; y < volume.rows; y++) {
        const rowBase = zBase + y * cols;
        for (let x = 0; x < cols; x++, g += 4) {
          let v = Math.round((src[rowBase + x] - low) * gain);
          v = v < 0 ? 0 : v > 255 ? 255 : v;
          v = inverted ? 255 - v : v;
          data[g] = data[g + 1] = data[g + 2] = v;
          data[g + 3] = 255;
        }
      }
    } else if (plane === 'coronal') {
      const rowOffset = crosshair.y * cols;
      for (let z = 0; z < volume.slices; z++) {
        const zBase = z * sliceStride + rowOffset;
        for (let x = 0; x < cols; x++, g += 4) {
          let v = Math.round((src[zBase + x] - low) * gain);
          v = v < 0 ? 0 : v > 255 ? 255 : v;
          v = inverted ? 255 - v : v;
          data[g] = data[g + 1] = data[g + 2] = v;
          data[g + 3] = 255;
        }
      }
    } else {
      const xOffset = crosshair.x;
      for (let z = 0; z < volume.slices; z++) {
        const zBase = z * sliceStride + xOffset;
        for (let y = 0; y < volume.rows; y++, g += 4) {
          let v = Math.round((src[zBase + y * cols] - low) * gain);
          v = v < 0 ? 0 : v > 255 ? 255 : v;
          v = inverted ? 255 - v : v;
          data[g] = data[g + 1] = data[g + 2] = v;
          data[g + 3] = 255;
        }
      }
    }
    ctx.putImageData(imageBuffers[plane], 0, 0);
  }

  function drawPlane(plane, rebuild) {
    const { canvas, cell, label } = cells[plane];
    const cssW = cell.clientWidth;
    const cssH = cell.clientHeight;
    if (!cssW || !cssH) {
      return;
    }
    const dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
    const pixelW = Math.round(cssW * dpr);
    const pixelH = Math.round(cssH * dpr);
    if (canvas.width !== pixelW || canvas.height !== pixelH) {
      canvas.width = pixelW;
      canvas.height = pixelH;
    }
    if (rebuild) {
      buildSlice(plane);
    }

    const grid = gridSize(plane);
    const scale = Math.min(cssW / grid.physW, cssH / grid.physH);
    const drawW = grid.physW * scale;
    const drawH = grid.physH * scale;
    const ox = (cssW - drawW) / 2;
    const oy = (cssH - drawH) / 2;
    layouts[plane] = { ox, oy, drawW, drawH, gridW: grid.w, gridH: grid.h };

    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, cssW, cssH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(scratch[plane], ox, oy, drawW, drawH);

    // Crosshair position in this plane's grid coordinates.
    let gx;
    let gy;
    if (plane === 'axial') {
      gx = crosshair.x + 0.5;
      gy = crosshair.y + 0.5;
    } else if (plane === 'coronal') {
      gx = crosshair.x + 0.5;
      gy = crosshair.z + 0.5;
    } else {
      gx = crosshair.y + 0.5;
      gy = crosshair.z + 0.5;
    }
    const cx = ox + (gx / grid.w) * drawW;
    const cy = oy + (gy / grid.h) * drawH;

    for (const [width, color] of [
      [3, LINE_SHADOW],
      [1.4, ACCENT],
    ]) {
      ctx.beginPath();
      ctx.lineWidth = width;
      ctx.strokeStyle = color;
      ctx.moveTo(cx, 0);
      ctx.lineTo(cx, cssH);
      ctx.moveTo(0, cy);
      ctx.lineTo(cssW, cy);
      ctx.stroke();
    }

    drawMeasurementsOnPlane(ctx, plane, layouts[plane], cssW, cssH);

    const counts = {
      axial: [crosshair.z + 1, volume.slices],
      coronal: [crosshair.y + 1, volume.rows],
      sagittal: [crosshair.x + 1, volume.cols],
    };
    const oblique = labels[plane].oblique ? ` ${getObliqueLabel?.() ?? 'oblique'}` : '';
    label.textContent = `${labels[plane].short}${oblique} · ${counts[plane][0]}/${counts[plane][1]}`;
  }

  function planeSlice(plane) {
    if (plane === 'axial') {
      return crosshair.z;
    }
    if (plane === 'coronal') {
      return crosshair.y;
    }
    return crosshair.x;
  }

  function planeGridSpacing(plane) {
    if (plane === 'axial') {
      return [volume.spacingX, volume.spacingY];
    }
    if (plane === 'coronal') {
      return [volume.spacingX, volume.spacingZ];
    }
    return [volume.spacingY, volume.spacingZ];
  }

  function gridPointToCanvas(layout, point) {
    return [
      layout.ox + (point.x / layout.gridW) * layout.drawW,
      layout.oy + (point.y / layout.gridH) * layout.drawH,
    ];
  }

  function measureValue(type, points, spacing) {
    if (type === 'distance') {
      const dx = (points[0].x - points[1].x) * spacing[0];
      const dy = (points[0].y - points[1].y) * spacing[1];
      return `${Math.hypot(dx, dy).toFixed(1)} mm`;
    }
    const [vx, vy] = spacing;
    const a = [(points[0].x - points[1].x) * vx, (points[0].y - points[1].y) * vy];
    const b = [(points[2].x - points[1].x) * vx, (points[2].y - points[1].y) * vy];
    const dot = a[0] * b[0] + a[1] * b[1];
    const na = Math.hypot(a[0], a[1]);
    const nb = Math.hypot(b[0], b[1]);
    const cos = na && nb ? Math.min(1, Math.max(-1, dot / (na * nb))) : 0;
    return `${Math.round((Math.acos(cos) * 180) / Math.PI)}°`;
  }

  function strokeLine(ctx, a, b, dashed) {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.strokeStyle = 'rgba(0,0,0,0.55)';
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 2;
    if (dashed) {
      ctx.setLineDash([5, 4]);
    }
    ctx.stroke();
    ctx.restore();
  }

  function strokeDot(ctx, point, hollow) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(point[0], point[1], 4.5, 0, Math.PI * 2);
    ctx.fillStyle = hollow ? 'rgba(11,17,24,0.9)' : ACCENT;
    ctx.fill();
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = hollow ? ACCENT : '#000';
    ctx.stroke();
    ctx.restore();
  }

  function strokeLabel(ctx, x, y, text, maxW) {
    const width = Math.max(44, text.length * 6.8 + 12);
    const lx = Math.min(Math.max(4, x - width / 2), Math.max(4, maxW - width - 4));
    const ly = Math.max(4, y - 26);
    ctx.save();
    ctx.fillStyle = 'rgba(11,17,24,0.88)';
    ctx.strokeStyle = 'rgba(45,212,191,0.6)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(lx, ly, width, 19, 5);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#e6edf5';
    ctx.font = '600 11.5px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, lx + width / 2, ly + 10);
    ctx.restore();
  }

  // Draw measurements (and pending points) that belong to this plane and slice.
  function drawMeasurementsOnPlane(ctx, plane, layout, cssW, cssH) {
    if (!layout) {
      return;
    }
    const slice = planeSlice(plane);
    for (const item of measurements) {
      if (item.plane !== plane || item.slice !== slice) {
        continue;
      }
      const pts = item.points.map((p) => gridPointToCanvas(layout, p));
      if (item.type === 'distance') {
        strokeLine(ctx, pts[0], pts[1], false);
        strokeDot(ctx, pts[0], false);
        strokeDot(ctx, pts[1], false);
        strokeLabel(ctx, (pts[0][0] + pts[1][0]) / 2, (pts[0][1] + pts[1][1]) / 2, item.text, cssW);
      } else {
        strokeLine(ctx, pts[1], pts[0], false);
        strokeLine(ctx, pts[1], pts[2], false);
        for (const p of pts) {
          strokeDot(ctx, p, false);
        }
        strokeLabel(ctx, pts[1][0], pts[1][1] - 8, item.text, cssW);
      }
    }

    const mode = getMode?.();
    if ((mode === 'distance' || mode === 'angle') && pending.plane === plane && pending.slice === slice) {
      const pts = pending.points.map((p) => gridPointToCanvas(layout, p));
      for (let i = 1; i < pts.length; i++) {
        strokeLine(ctx, pts[i - 1], pts[i], true);
      }
      for (const p of pts) {
        strokeDot(ctx, p, true);
      }
    }
    void cssH;
  }

  function redraw(dirty) {
    for (const plane of PLANES) {
      drawPlane(plane, !dirty || dirty[plane] === true);
    }
  }

  function emitCrosshair() {
    onCrosshair?.({ ...crosshair, labels });
    redraw({ axial: true, coronal: true, sagittal: true });
  }

  function setWindow(width, level) {
    windowWidth = Math.max(MIN_WINDOW_WIDTH, width);
    windowLevel = level;
    onWindowChange?.(windowWidth, windowLevel);
    redraw({ axial: true, coronal: true, sagittal: true });
  }

  function clientToGrid(plane, clientX, clientY) {
    const layout = layouts[plane];
    const rect = cells[plane].cell.getBoundingClientRect();
    if (!layout) {
      return null;
    }
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    const gx = Math.floor(((px - layout.ox) / layout.drawW) * layout.gridW);
    const gy = Math.floor(((py - layout.oy) / layout.drawH) * layout.gridH);
    return {
      gx: clamp(gx, 0, layout.gridW - 1),
      gy: clamp(gy, 0, layout.gridH - 1),
    };
  }

  function clientToGridContinuous(plane, clientX, clientY) {
    const layout = layouts[plane];
    if (!layout) {
      return null;
    }
    const rect = cells[plane].cell.getBoundingClientRect();
    const gx = ((clientX - rect.left - layout.ox) / layout.drawW) * layout.gridW;
    const gy = ((clientY - rect.top - layout.oy) / layout.drawH) * layout.gridH;
    if (gx < 0 || gy < 0 || gx > layout.gridW || gy > layout.gridH) {
      return null;
    }
    return { x: gx, y: gy };
  }

  function moveCrosshair(plane, gx, gy) {
    const before = { ...crosshair };
    if (plane === 'axial') {
      crosshair.x = gx;
      crosshair.y = gy;
    } else if (plane === 'coronal') {
      crosshair.x = gx;
      crosshair.z = gy;
    } else {
      crosshair.y = gx;
      crosshair.z = gy;
    }
    if (before.x === crosshair.x && before.y === crosshair.y && before.z === crosshair.z) {
      return;
    }
    const dirty = {
      axial: before.z !== crosshair.z,
      coronal: before.y !== crosshair.y,
      sagittal: before.x !== crosshair.x,
    };
    onCrosshair?.({ ...crosshair, labels });
    redraw(dirty);
  }

  function onPointerDown(event) {
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }
    const cell = event.currentTarget;
    const plane = cell.dataset.plane;
    event.preventDefault();

    const mode = getMode?.();
    if (mode === 'distance' || mode === 'angle') {
      const point = clientToGridContinuous(plane, event.clientX, event.clientY);
      if (!point) {
        return;
      }
      const slice = planeSlice(plane);
      if (pending.mode !== mode || pending.plane !== plane || pending.slice !== slice) {
        pending.mode = mode;
        pending.plane = plane;
        pending.slice = slice;
        pending.points = [];
      }
      pending.points.push(point);
      const needed = mode === 'distance' ? 2 : 3;
      if (pending.points.length >= needed) {
        const points = pending.points;
        measurements.push({
          type: mode,
          plane,
          slice,
          points,
          text: measureValue(mode, points, planeGridSpacing(plane)),
        });
        pending.points = [];
        onMeasureChange?.();
      }
      drawPlane(plane, false);
      return;
    }

    drag.pointerId = event.pointerId;
    drag.plane = plane;
    drag.startX = event.clientX;
    drag.startY = event.clientY;
    drag.cellW = Math.max(1, cell.clientWidth);
    drag.cellH = Math.max(1, cell.clientHeight);
    cell.setPointerCapture?.(event.pointerId);

    if (getMode?.() === 'window') {
      drag.kind = 'window';
      drag.width = windowWidth;
      drag.level = windowLevel;
      return;
    }
    drag.kind = 'crosshair';
    const point = clientToGrid(plane, event.clientX, event.clientY);
    if (point) {
      moveCrosshair(plane, point.gx, point.gy);
    }
  }

  function onPointerMove(event) {
    if (drag.pointerId !== event.pointerId) {
      return;
    }
    const cell = event.currentTarget;
    event.preventDefault();
    if (drag.kind === 'window') {
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      setWindow(drag.width * (1 + dx / drag.cellW), drag.level + (dy / drag.cellH) * drag.width);
      return;
    }
    const point = clientToGrid(drag.plane, event.clientX, event.clientY);
    if (point) {
      moveCrosshair(drag.plane, point.gx, point.gy);
    }
  }

  function endDrag(event) {
    if (drag.pointerId !== event.pointerId) {
      return;
    }
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    drag.pointerId = null;
    drag.kind = null;
  }

  function onWheel(event, plane) {
    event.preventDefault();
    const step = event.deltaY > 0 ? 1 : -1;
    const before = { ...crosshair };
    if (plane === 'axial') {
      crosshair.z = clamp(crosshair.z + step, 0, volume.slices - 1);
    } else if (plane === 'coronal') {
      crosshair.y = clamp(crosshair.y + step, 0, volume.rows - 1);
    } else {
      crosshair.x = clamp(crosshair.x + step, 0, volume.cols - 1);
    }
    if (before.x === crosshair.x && before.y === crosshair.y && before.z === crosshair.z) {
      return;
    }
    onCrosshair?.({ ...crosshair, labels });
    redraw({
      axial: before.z !== crosshair.z,
      coronal: before.y !== crosshair.y,
      sagittal: before.x !== crosshair.x,
    });
  }

  const listeners = [];
  for (const plane of PLANES) {
    const cell = cells[plane].cell;
    const bind = (type, fn, options) => {
      cell.addEventListener(type, fn, options);
      listeners.push([cell, type, fn, options]);
    };
    bind('pointerdown', onPointerDown);
    bind('pointermove', onPointerMove);
    bind('pointerup', endDrag);
    bind('pointercancel', endDrag);
    bind('wheel', (event) => onWheel(event, plane), { passive: false });
  }

  const observer = new ResizeObserver(() => redraw({ axial: true, coronal: true, sagittal: true }));
  observer.observe(root);

  // Initial paint.
  requestAnimationFrame(() => redraw({ axial: true, coronal: true, sagittal: true }));
  onWindowChange?.(windowWidth, windowLevel);

  return {
    getWindow: () => ({ width: windowWidth, level: windowLevel }),
    setWindow: (width, level) => setWindow(width, level),
    getInvert: () => inverted,
    setInvert(value) {
      inverted = Boolean(value);
      redraw({ axial: true, coronal: true, sagittal: true });
    },
    getCrosshair: () => ({ ...crosshair }),
    getVolumeInfo: () => ({ slices: volume.slices, rows: volume.rows, cols: volume.cols }),
    refreshLabels: () => redraw({}),
    clearMeasurements() {
      measurements.length = 0;
      pending.points = [];
      onMeasureChange?.();
      redraw({});
    },
    undoLastMeasurement() {
      if (pending.points.length) {
        pending.points.pop();
      } else {
        measurements.pop();
        onMeasureChange?.();
      }
      redraw({});
    },
    removeMeasurementAt(index) {
      if (index < 0 || index >= measurements.length) {
        return;
      }
      measurements.splice(index, 1);
      onMeasureChange?.();
      redraw({});
    },
    jumpToPlaneSlice(plane, slice) {
      const before = { ...crosshair };
      if (plane === 'axial') {
        crosshair.z = clamp(slice, 0, volume.slices - 1);
      } else if (plane === 'coronal') {
        crosshair.y = clamp(slice, 0, volume.rows - 1);
      } else {
        crosshair.x = clamp(slice, 0, volume.cols - 1);
      }
      onCrosshair?.({ ...crosshair, labels });
      redraw({
        axial: before.z !== crosshair.z,
        coronal: before.y !== crosshair.y,
        sagittal: before.x !== crosshair.x,
      });
    },
    getMeasurements: () =>
      measurements.map((item) => ({
        type: item.type,
        plane: item.plane,
        slice: item.slice,
        text: item.text,
        points: item.points.map((p) => ({ x: p.x, y: p.y })),
      })),
    destroy() {
      observer.disconnect();
      for (const [target, type, fn, options] of listeners) {
        target.removeEventListener(type, fn, options);
      }
    },
  };
}
