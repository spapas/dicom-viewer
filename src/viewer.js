import { RenderingEngine, Enums, init as coreInit, cache, utilities } from '@cornerstonejs/core';
import { init as dicomLoaderInit, wadouri, internal as dicomInternal } from '@cornerstonejs/dicom-image-loader';

const ENGINE_ID = 'dicom-viewer';
const VIEWPORT_ID = 'main-viewport';
const COMPARE_VIEWPORT_ID = 'compare-viewport';
const BACKGROUND = [0, 0, 0];
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 24;
const MIN_WINDOW_WIDTH = 1;
const DEFAULT_WINDOW_WIDTH = 400;
const DEFAULT_WINDOW_LEVEL = 40;
const MAX_CACHE_BYTES = 384 * 1024 * 1024; // cap decoded-image cache for phone memory

let renderingEngine = null;
let viewport = null;
let element = null;
let onChange = () => {};
let changeScheduled = false;
let compareViewport = null;
let compareElement = null;
let compareOnChange = () => {};
let compareChangeScheduled = false;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// Vector helpers for camera math (plain arrays of 3 numbers).
const vec = {
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  scale: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  normalize: (a) => {
    const len = Math.hypot(a[0], a[1], a[2]) || 1;
    return [a[0] / len, a[1] / len, a[2] / len];
  },
};

// Coalesce cornerstone events into one UI update per animation frame.
function scheduleChange() {
  if (changeScheduled) {
    return;
  }
  changeScheduled = true;
  requestAnimationFrame(() => {
    changeScheduled = false;
    onChange();
  });
}

function scheduleCompareChange() {
  if (compareChangeScheduled) {
    return;
  }
  compareChangeScheduled = true;
  requestAnimationFrame(() => {
    compareChangeScheduled = false;
    compareOnChange();
  });
}

export async function initViewer(viewportElement, changeHandler) {
  element = viewportElement;
  onChange = changeHandler ?? onChange;

  await coreInit({ rendering: { webGlContextCount: 2 } });
  cache.setMaxCacheSize(MAX_CACHE_BYTES);
  dicomLoaderInit({
    maxWebWorkers: Math.max(1, Math.floor((navigator.hardwareConcurrency || 4) / 2)),
    // dicom-parser based metadata/pixel path; the v5 "naturalized" reader misparses some Siemens MR files.
    useLegacyMetadataProvider: true,
  });

  renderingEngine = new RenderingEngine(ENGINE_ID);
  renderingEngine.setViewports([
    {
      viewportId: VIEWPORT_ID,
      type: Enums.ViewportType.STACK,
      element,
      defaultOptions: { background: BACKGROUND },
    },
  ]);
  viewport = renderingEngine.getViewport(VIEWPORT_ID);

  const events = [Enums.Events.IMAGE_RENDERED, Enums.Events.CAMERA_MODIFIED, Enums.Events.VOI_MODIFIED];
  for (const name of events) {
    element.addEventListener(name, scheduleChange);
  }

  // Keep the canvas matched to the CSS box (address bar, rotation, split screen).
  const observer = new ResizeObserver(() => {
    renderingEngine?.resize(true, false);
    scheduleChange();
  });
  observer.observe(element);
}

// Register the second stage pane used for side-by-side comparison.
export function initCompareView(compareEl, changeHandler) {
  compareElement = compareEl;
  compareOnChange = changeHandler ?? compareOnChange;
  const events = [Enums.Events.IMAGE_RENDERED, Enums.Events.CAMERA_MODIFIED, Enums.Events.VOI_MODIFIED];
  for (const name of events) {
    compareElement.addEventListener(name, scheduleCompareChange);
  }
  const observer = new ResizeObserver(() => {
    if (compareViewport) {
      renderingEngine?.resize(true, false);
      scheduleCompareChange();
    }
  });
  observer.observe(compareElement);
}

export function enableCompare() {
  if (!renderingEngine || !compareElement || compareViewport) {
    return;
  }
  renderingEngine.enableElement({
    viewportId: COMPARE_VIEWPORT_ID,
    type: Enums.ViewportType.STACK,
    element: compareElement,
    defaultOptions: { background: BACKGROUND },
  });
  compareViewport = renderingEngine.getViewport(COMPARE_VIEWPORT_ID);
}

export function disableCompare() {
  if (!renderingEngine || !compareViewport) {
    return;
  }
  renderingEngine.disableElement(COMPARE_VIEWPORT_ID);
  compareViewport = null;
}

export function isCompareReady() {
  return Boolean(compareViewport);
}

export async function showCompareSeries(imageIds) {
  if (!compareViewport) {
    return;
  }
  const startIndex = Math.floor(imageIds.length / 2);
  await compareViewport.setStack(imageIds, startIndex);
  try {
    compareViewport.resetProperties();
  } catch (error) {
    console.warn('compare resetProperties skipped:', error);
  }
  compareViewport.resetCamera();
  compareViewport.render();
  scheduleCompareChange();
}

export function compareScrollBy(delta) {
  if (compareViewport && delta !== 0) {
    compareViewport.scroll(delta);
  }
}

export function compareSetSlice(index) {
  if (!compareViewport) {
    return;
  }
  const imageIds = compareViewport.getImageIds();
  if (!imageIds.length) {
    return;
  }
  const target = clamp(Math.round(index), 0, imageIds.length - 1);
  compareViewport.setImageIdIndex(target).catch(() => {});
}

export function compareSetWindow(width, level) {
  if (compareViewport) {
    setWindowOn(compareViewport, width, level);
    scheduleCompareChange();
  }
}

export function compareGetWindow() {
  return windowOf(compareViewport);
}

export function compareSnapshotCamera() {
  return cameraSnapshotOf(compareViewport);
}

export function compareApplyCamera(base, zoomFactor = 1, panX = 0, panY = 0) {
  if (!compareViewport || !compareElement) {
    return;
  }
  applyCameraOn(compareViewport, compareElement, base, zoomFactor, panX, panY);
  scheduleCompareChange();
}

export function compareGetState() {
  return stateOf(compareViewport);
}

export function compareResetView() {
  resetViewOn(compareViewport);
  scheduleCompareChange();
}

export function compareGetInvert() {
  return compareViewport?.getProperties()?.invert === true;
}

export function compareSetInvert(value) {
  if (!compareViewport) {
    return;
  }
  const next = Boolean(value);
  if (compareGetInvert() !== next) {
    compareViewport.setProperties({ invert: next });
    compareViewport.render();
    scheduleCompareChange();
  }
}

// Free every cached pixel/dataset from the previously opened study.
export function purgeStudy() {
  wadouri.fileManager.purge();
  wadouri.dataSetCacheManager.purge();
  cache.purgeCache();
}

export function addLocalFile(file) {
  return wadouri.fileManager.add(file);
}

// Show a series (flat list of cornerstone imageIds), starting on its middle slice.
export async function showSeries(imageIds) {
  const startIndex = Math.floor(imageIds.length / 2);
  await viewport.setStack(imageIds, startIndex);
  viewport.resetProperties(); // recompute W/L from the new image (needs csImage loaded)
  viewport.resetCamera();
  viewport.render();
  scheduleChange();
}

export function scrollBy(delta) {
  if (!viewport || delta === 0) {
    return;
  }
  viewport.scroll(delta);
}

function windowOf(vp) {
  const range = vp?.getProperties()?.voiRange;
  if (!range) {
    return { width: DEFAULT_WINDOW_WIDTH, level: DEFAULT_WINDOW_LEVEL };
  }
  const width = range.upper - range.lower;
  const level = (range.upper + range.lower) / 2;
  return { width, level };
}

function setWindowOn(vp, width, level) {
  const w = Math.max(MIN_WINDOW_WIDTH, width);
  vp.setProperties({
    voiRange: { lower: level - w / 2, upper: level + w / 2 },
  });
  vp.render();
}

export function getWindow() {
  return windowOf(viewport);
}

export function setWindow(width, level) {
  if (!viewport) {
    return;
  }
  setWindowOn(viewport, width, level);
  scheduleChange();
}

// Capture the camera so a whole drag gesture transforms from a fixed baseline (no drift).
const CAMERA_KEYS = ['position', 'focalPoint', 'viewUp', 'parallelScale'];

function cameraSnapshotOf(vp) {
  const camera = vp.getCamera();
  const snapshot = {};
  for (const key of CAMERA_KEYS) {
    snapshot[key] = Array.isArray(camera[key]) ? [...camera[key]] : camera[key];
  }
  return { camera: snapshot, zoom: vp.getZoom() };
}

function applyCameraOn(vp, el, base, zoomFactor = 1, panX = 0, panY = 0) {
  const zoom = clamp(base.zoom * zoomFactor, MIN_ZOOM, MAX_ZOOM);
  const relative = zoom / base.zoom;
  const parallelScale = base.camera.parallelScale / relative;

  // Image axes on screen: right = viewDir x viewUp.
  const viewDir = vec.normalize(vec.sub(base.camera.focalPoint, base.camera.position));
  const up = vec.normalize(base.camera.viewUp);
  const right = vec.normalize(vec.cross(viewDir, up));

  // Pointer movement (CSS px) -> world shift at the focal plane.
  const worldPerPx = (2 * parallelScale) / Math.max(1, el.clientHeight);
  const shift = vec.add(vec.scale(right, -panX * worldPerPx), vec.scale(up, panY * worldPerPx));

  vp.setCamera({
    ...base.camera,
    parallelScale,
    focalPoint: vec.add(base.camera.focalPoint, shift),
    position: vec.add(base.camera.position, shift),
  });
  vp.render();
}

export function snapshotCamera() {
  return cameraSnapshotOf(viewport);
}

// Apply zoom factor and pan (CSS px) relative to a camera snapshot.
export function applyCamera(base, zoomFactor = 1, panX = 0, panY = 0) {
  if (!viewport || !element) {
    return;
  }
  applyCameraOn(viewport, element, base, zoomFactor, panX, panY);
  scheduleChange();
}

function resetViewOn(vp) {
  if (!vp) {
    return;
  }
  vp.resetCamera();
  vp.setViewPresentation({ rotation: 0, flipHorizontal: false, flipVertical: false });
  vp.resetProperties();
  vp.render();
}

export function resetView() {
  resetViewOn(viewport);
  scheduleChange();
}

// Invert grayscale display (stack viewport only; MPR keeps its own flag).
export function getInvert() {
  return viewport?.getProperties()?.invert === true;
}

export function setInvert(value) {
  if (!viewport) {
    return false;
  }
  const next = Boolean(value);
  if (getInvert() !== next) {
    viewport.setProperties({ invert: next });
    viewport.render();
    scheduleChange();
  }
  return next;
}

export function toggleInvert() {
  return setInvert(!getInvert());
}

// Rotate 90 degrees clockwise (stack viewport only).
export function rotate90() {
  if (!viewport) {
    return;
  }
  const presentation = viewport.getViewPresentation();
  const rotation = ((presentation.rotation ?? 0) + 90) % 360;
  viewport.setViewPresentation({ ...presentation, rotation });
  viewport.render();
  scheduleChange();
}

// Flip image horizontally (stack viewport only).
export function flipHorizontal() {
  if (!viewport) {
    return;
  }
  const presentation = viewport.getViewPresentation();
  viewport.setViewPresentation({ ...presentation, flipHorizontal: !presentation.flipHorizontal });
  viewport.render();
  scheduleChange();
}

export function getCurrentImageId() {
  return viewport?.getCurrentImageId?.() ?? '';
}

// Client (page) coordinates -> world coordinates on the current image plane.
export function clientToWorld(clientX, clientY) {
  if (!viewport) {
    return null;
  }
  const rect = element.getBoundingClientRect();
  try {
    return viewport.canvasToWorld([clientX - rect.left, clientY - rect.top]);
  } catch {
    return null;
  }
}

// World coordinates -> CSS pixel coordinates relative to the viewport element.
export function worldToViewport(world) {
  if (!viewport) {
    return null;
  }
  try {
    const [x, y] = viewport.worldToCanvas(world);
    return [x, y];
  } catch {
    return null;
  }
}

// Sample the displayed pixel under the cursor (HU on CT, raw signal otherwise).
export function probe(clientX, clientY) {
  if (!viewport) {
    return null;
  }
  const world = clientToWorld(clientX, clientY);
  if (!world) {
    return null;
  }
  const imageData = viewport.getImageData?.();
  const scalar = imageData?.scalarData;
  if (!scalar) {
    return null;
  }
  let index;
  try {
    index = utilities.transformWorldToIndex(imageData.imageData, world);
  } catch {
    return null;
  }
  const [cols, rows] = imageData.dimensions;
  const x = Math.round(index[0]);
  const y = Math.round(index[1]);
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x >= cols || y >= rows) {
    return null;
  }
  let value = scalar[x + y * cols];
  if (!Number.isFinite(value)) {
    return null;
  }
  const preScaled = imageData.preScale?.scaled === true;
  if (!preScaled) {
    const image = viewport.getCornerstoneImage?.();
    value = value * (image?.slope ?? 1) + (image?.intercept ?? 0);
  }
  const modality = viewport.modality || '';
  return {
    value,
    unit: modality === 'CT' ? 'HU' : '',
    modality,
  };
}

// Jump directly to a slice index (0-based).
export function setSlice(index) {
  setSliceOn(viewport, index);
}

function setSliceOn(vp, index) {
  if (!vp) {
    return;
  }
  const imageIds = vp.getImageIds();
  if (!imageIds.length) {
    return;
  }
  const target = clamp(Math.round(index), 0, imageIds.length - 1);
  vp.setImageIdIndex(target).catch(() => {});
}

// Extra HTTP headers (e.g. Authorization) for WADO-RS/PACS frame requests.
export function setAuthHeaders(headers) {
  const merged = { ...(headers ?? {}) };
  dicomInternal.setOptions({
    beforeSend: async () => merged,
  });
}

// Client coordinates -> continuous pixel index on the current slice.
export function clientToIndex(clientX, clientY) {
  const world = clientToWorld(clientX, clientY);
  const info = viewport?.getImageData?.();
  if (!world || !info?.imageData) {
    return null;
  }
  try {
    const index = utilities.transformWorldToIndexContinuous(info.imageData, world);
    return [index[0], index[1]];
  } catch {
    return null;
  }
}

// Pixel index on the current slice -> CSS coordinates relative to the viewport element.
export function indexToViewport(index) {
  const info = viewport?.getImageData?.();
  if (!info?.imageData) {
    return null;
  }
  try {
    const world = utilities.transformIndexToWorld(info.imageData, [index[0], index[1], 0]);
    return worldToViewport(world);
  } catch {
    return null;
  }
}

// Mean / SD / min / max (HU on CT, signal otherwise) and area inside a pixel-space ellipse.
export function sampleEllipseStats(cx, cy, rx, ry) {
  const info = viewport?.getImageData?.();
  const scalar = info?.scalarData;
  if (!scalar) {
    return null;
  }
  const [cols, rows] = info.dimensions;
  const preScaled = info.preScale?.scaled === true;
  let slope = 1;
  let intercept = 0;
  if (!preScaled) {
    const image = viewport.getCornerstoneImage?.();
    slope = image?.slope ?? 1;
    intercept = image?.intercept ?? 0;
  }
  const radX = Math.max(0.5, rx);
  const radY = Math.max(0.5, ry);
  const x0 = Math.max(0, Math.floor(cx - radX));
  const x1 = Math.min(cols - 1, Math.ceil(cx + radX));
  const y0 = Math.max(0, Math.floor(cy - radY));
  const y1 = Math.min(rows - 1, Math.ceil(cy + radY));
  let count = 0;
  let sum = 0;
  let sumSq = 0;
  let min = Infinity;
  let max = -Infinity;

  for (let y = y0; y <= y1; y++) {
    const ny = (y - cy) / radY;
    for (let x = x0; x <= x1; x++) {
      const nx = (x - cx) / radX;
      if (nx * nx + ny * ny > 1) {
        continue;
      }
      const value = scalar[y * cols + x] * slope + intercept;
      count++;
      sum += value;
      sumSq += value * value;
      if (value < min) {
        min = value;
      }
      if (value > max) {
        max = value;
      }
    }
  }
  if (!count) {
    return null;
  }
  const mean = sum / count;
  const sd = Math.sqrt(Math.max(0, sumSq / count - mean * mean));
  const spacing = info.spacing ?? [1, 1, 1];
  const areaCm2 = (Math.PI * radX * radY * Math.abs(spacing[0] * spacing[1])) / 100;
  const modality = viewport.modality || '';
  return {
    mean,
    sd,
    min,
    max,
    count,
    areaCm2,
    unit: modality === 'CT' ? 'HU' : '',
  };
}

export function sampleCircleStats(cx, cy, radius) {
  return sampleEllipseStats(cx, cy, radius, radius);
}

// Geometry / presentation helpers used when burning annotations into exported images.
export function getImagePlane() {
  const info = viewport?.getImageData?.();
  if (!info?.imageData) {
    return null;
  }
  return {
    columns: info.dimensions[0],
    rows: info.dimensions[1],
    imageData: info.imageData,
  };
}

export function worldToImageIndex(world) {
  const info = viewport?.getImageData?.();
  if (!info?.imageData) {
    return null;
  }
  try {
    const index = utilities.transformWorldToIndexContinuous(info.imageData, world);
    return [index[0], index[1]];
  } catch {
    return null;
  }
}

export function imageIndexToWorld(index) {
  const info = viewport?.getImageData?.();
  if (!info?.imageData) {
    return null;
  }
  try {
    return utilities.transformIndexToWorld(info.imageData, [index[0], index[1], 0]);
  } catch {
    return null;
  }
}

export function getViewPresentation() {
  if (!viewport) {
    return { rotation: 0, flipHorizontal: false, flipVertical: false };
  }
  const presentation = viewport.getViewPresentation();
  return {
    rotation: ((((presentation.rotation ?? 0) % 360) + 360) % 360),
    flipHorizontal: presentation.flipHorizontal === true,
    flipVertical: presentation.flipVertical === true,
  };
}

// Render the current slice with its window/level, invert and 90° rotation/flip into a plain canvas.
export function renderCurrentSliceCanvas() {
  const imageData = viewport?.getImageData?.();
  const scalar = imageData?.scalarData;
  if (!scalar) {
    return null;
  }
  const [cols, rows] = imageData.dimensions;
  const preScaled = imageData.preScale?.scaled === true;
  let slope = 1;
  let intercept = 0;
  if (!preScaled) {
    const image = viewport.getCornerstoneImage?.();
    slope = image?.slope ?? 1;
    intercept = image?.intercept ?? 0;
  }
  const { width, level } = getWindow();
  const invert = getInvert();

  const source = document.createElement('canvas');
  source.width = cols;
  source.height = rows;
  const sctx = source.getContext('2d');
  const frame = sctx.createImageData(cols, rows);
  const out = frame.data;
  const low = level - Math.max(MIN_WINDOW_WIDTH, width) / 2;
  const gain = 255 / Math.max(MIN_WINDOW_WIDTH, width);

  for (let i = 0, o = 0; i < cols * rows; i++, o += 4) {
    let v = Math.round((scalar[i] * slope + intercept - low) * gain);
    v = v < 0 ? 0 : v > 255 ? 255 : v;
    v = invert ? 255 - v : v;
    out[o] = out[o + 1] = out[o + 2] = v;
    out[o + 3] = 255;
  }
  sctx.putImageData(frame, 0, 0);

  const presentation = viewport.getViewPresentation();
  const angle = (((presentation.rotation ?? 0) % 360) + 360) % 360;
  if (angle === 0 && !presentation.flipHorizontal && !presentation.flipVertical) {
    return source;
  }

  const swap = angle === 90 || angle === 270;
  const result = document.createElement('canvas');
  result.width = swap ? rows : cols;
  result.height = swap ? cols : rows;
  const ctx = result.getContext('2d');
  ctx.translate(result.width / 2, result.height / 2);
  ctx.rotate((angle * Math.PI) / 180);
  ctx.scale(presentation.flipHorizontal ? -1 : 1, presentation.flipVertical ? -1 : 1);
  ctx.drawImage(source, -cols / 2, -rows / 2);
  return result;
}

function stateOf(vp) {
  if (!vp) {
    return { index: 0, total: 0, zoom: 1, ...windowOf(null) };
  }
  const imageIds = vp.getImageIds();
  const index = clamp(vp.getCurrentImageIdIndex(), 0, Math.max(0, imageIds.length - 1));
  return {
    index,
    total: imageIds.length,
    zoom: vp.getZoom(),
    ...windowOf(vp),
  };
}

export function getState() {
  return stateOf(viewport);
}
