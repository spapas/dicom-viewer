import './style.css';
import * as viewer from './viewer.js';
import { attachGestures, Mode } from './gestures.js';
import { expandInputs, collectInstances, groupSeries, attachImageIds } from './dicom.js';
import { CANVAS_SIZE, queueThumbnails } from './thumbs.js';
import { GLOSSARY, tokenizeTerms } from './glossary.js';
import { GLOSSARY_EN } from './glossary-en.js';
import { t, getLang, setLang, applyStaticTranslations } from './i18n.js';
import { canBuildVolume, loadVolume, createMprView } from './mpr.js';
import { createMipView } from './mip.js';
import { createGpuView } from './gpu3d.js';
import { createMesh3dView } from './mesh3d.js';
import { wadors } from '@cornerstonejs/dicom-image-loader';
import { zipSync, strToU8 } from 'fflate';
import { registerSW } from 'virtual:pwa-register';

const TOAST_MS = 2800;
const THUMB_CONCURRENCY = 2;
const SLICE_DEBOUNCE_MS = 50;
const FALLBACK_THUMB_H = 46;
const MEASURE_MODES = ['distance', 'angle'];
const CINE_FPS = [0, 8, 15];
const PROBE_HOLD_MS = 550;
const PROBE_HIDE_MS = 4000;
const PROBE_MOVE_TOLERANCE = 8;
const SVG_NS = 'http://www.w3.org/2000/svg';
const MEASURE_COLOR = '#2dd4bf';
const PWA_REGISTER_ERROR = 'service worker registration failed';
const PACS_TOKEN_KEY = 'dicomViewerPacsToken';
const PACS_HISTORY_KEY = 'dicomViewerPacsHistory';
const PACS_HISTORY_MAX = 5;
const THEME_KEY = 'dicomViewerTheme';
const THEME_MODES = ['auto', 'light', 'dark'];
const MIP_ENGINE_KEY = 'dicomViewer3dEngine';
const MIP_ENGINES = ['classic', 'gpu', 'mesh'];
// CT density ranges (HU) and opacity per 3D transfer preset; presets bypass W/L.
const MIP_PRESETS = {
  bone: { low: 250, high: 1400, opacity: 0.55 },
  soft: { low: -160, high: 360, opacity: 0.3 },
  lung: { low: -950, high: -300, opacity: 0.3 },
  angio: { low: 130, high: 650, opacity: 0.6 },
};
// MR presets use volume percentiles when available; these window fractions are the fallback.
const MR_PRESETS = {
  soft: { low: 0.05, high: 0.55, opacity: 0.07 },
  bright: { low: 0.4, high: 0.95, opacity: 0.12 },
};
const MR_STATS_STEP = 20000;
const MIP_PRESET_IDS = ['auto', ...Object.keys(MIP_PRESETS)];
const MR_PRESET_IDS = ['auto', ...Object.keys(MR_PRESETS)];
const CLIP_AXIS_LABELS = ['X', 'Y', 'Z'];
const CLIP_MAX_PERCENT = 95;
const SPIN_VIDEO_MS = 3600;
const VIDEO_FPS = 30;
const VIDEO_BPS = 8_000_000;
let mipEngine = loadMipEngine();
const NOTES_KEY = 'dicomViewerNotes';
const TIMELINE_KEY = 'dicomViewerTimeline';
const TIMELINE_MAX = 60;
const PRIVACY_KEY = 'dicomViewerPrivacy';
let privacyOn = false;
let meshExportScale = 1;

function loadMipEngine() {
  try {
    const saved = localStorage.getItem(MIP_ENGINE_KEY);
    return MIP_ENGINES.includes(saved) ? saved : 'classic';
  } catch {
    return 'classic';
  }
}
let pacsAuthHeader = '';
let deferredInstallPrompt = null;
let themeMode = loadThemeMode();

function loadThemeMode() {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    return THEME_MODES.includes(saved) ? saved : 'auto';
  } catch {
    return 'auto';
  }
}

// CT window presets (width / level in HU). MR presets are relative to the DICOM default.
const CT_PRESETS = [
  { id: 'default', key: 'preset.default', auto: true },
  { id: 'bone', key: 'preset.bone', width: 2000, level: 400 },
  { id: 'soft', key: 'preset.soft', width: 400, level: 40 },
  { id: 'lung', key: 'preset.lung', width: 1500, level: -600 },
  { id: 'brain', key: 'preset.brain', width: 80, level: 40 },
  { id: 'wide', key: 'preset.wide', width: 2500, level: 500 },
];

// Greek glossary categories -> English labels.
const CATEGORY_EN = {
  'Ακολουθία MR': 'MR sequence',
  Επίπεδο: 'Plane',
  Μέθοδος: 'Modality',
  CT: 'CT',
  'Υπέρηχος (US)': 'Ultrasound (US)',
  Ανατομία: 'Anatomy',
  Παράμετρος: 'Parameter',
  Γενικά: 'General',
};

function localizeEntry(entry) {
  if (getLang() !== 'en') {
    return entry;
  }
  const en = GLOSSARY_EN[entry.keys[0]];
  if (!en) {
    return entry;
  }
  return {
    ...entry,
    title: en.title,
    text: en.text,
    category: CATEGORY_EN[entry.category] ?? entry.category,
  };
}

const $ = (id) => document.getElementById(id);
const els = {
  fileInput: $('file-input'),
  folderInput: $('folder-input'),
  openBtn: $('open-btn'),
  glossaryBtn: $('glossary-btn'),
  helpBtn: $('help-btn'),
  studyInfo: $('study-info'),
  resetBtn: $('reset-btn'),
  closeBtn: $('close-btn'),
  termTip: $('term-tip'),
  probeTip: $('probe-tip'),
  sheet: $('sheet'),
  sheetTitle: $('sheet-title'),
  sheetBody: $('sheet-body'),
  sheetClose: $('sheet-close'),
  sheetBackdrop: $('sheet-backdrop'),
  emptyOpenBtn: $('empty-open-btn'),
  emptyFolderBtn: $('empty-folder-btn'),
  emptyLangBtn: $('empty-lang-btn'),
  emptyPacsBtn: $('empty-pacs-btn'),
  seriesPanel: $('series-panel'),
  viewport: $('viewport'),
  measureLayer: $('measure-layer'),
  mprView: $('mpr-view'),
  compareView: $('compare-view'),
  compareLabel: $('compare-label'),
  compareOverlay: $('compare-overlay'),
  compareClose: $('compare-close'),
  compareBtn: $('compare-btn'),
  mipView: $('mip-view'),
  mipStyleBtn: $('mip-style-btn'),
  mipEngineSelect: $('mip-engine-select'),
  mipPresetSelect: $('mip-preset-select'),
  mipClipBtn: $('mip-clip-btn'),
  mipClipPanel: $('mip-clip-panel'),
  mipClipAxis: $('mip-clip-axis'),
  mipClipRange: $('mip-clip-range'),
  mipClipValue: $('mip-clip-value'),
  mipSlabBtn: $('mip-slab-btn'),
  mipSlabPanel: $('mip-slab-panel'),
  mipSlabRange: $('mip-slab-range'),
  mipSlabValue: $('mip-slab-value'),
  mipLabel: document.querySelector('#mip-view .mip-label'),
  focusExit: $('focus-exit'),
  toolbarScroll: $('toolbar-scroll'),
  mprBtn: $('mpr-btn'),
  mipBtn: $('mip-btn'),
  exportBtn: $('export-btn'),
  cineBtn: $('cine-btn'),
  presetsBtn: $('presets-btn'),
  invertBtn: $('invert-btn'),
  rotateBtn: $('rotate-btn'),
  flipBtn: $('flip-btn'),
  clearMeasureBtn: $('clear-measure-btn'),
  undoBtn: $('undo-btn'),
  redoBtn: $('redo-btn'),
  langBtn: $('lang-btn'),
  themeBtn: $('theme-btn'),
  installBtn: $('install-btn'),
  focusBtn: $('focus-btn'),
  guideBtn: $('guide-btn'),
  privacyBtn: $('privacy-btn'),
  mipZoomIn: $('mip-zoom-in'),
  mipZoomOut: $('mip-zoom-out'),
  mipResetBtn: $('mip-reset-btn'),
  mipSpinBtn: $('mip-spin-btn'),
  measureActions: $('measure-actions'),
  measureCount: $('measure-count'),
  measureListBtn: $('measure-list-btn'),
  measureUndoBtn: $('measure-undo-btn'),
  measureRedoBtn: $('measure-redo-btn'),
  measureClearBtn: $('measure-clear-btn'),
  patientName: $('patient-name'),
  studyDesc: $('study-desc'),
  ovModality: $('ov-modality'),
  ovSeries: $('ov-series'),
  counter: $('overlay-tr'),
  windowInfo: $('overlay-bl'),
  zoomInfo: $('overlay-br'),
  sliceSlider: $('slice-slider'),
  sliceThumb: $('slice-thumb'),
  sliceBubble: $('slice-bubble'),
  busy: $('busy'),
  busyText: $('busy-text'),
  toast: $('toast'),
};

const state = {
  seriesList: [],
  cards: [],
  activeSeries: -1,
  gestures: null,
  loadToken: 0,
  thumbJob: null,
  toastTimer: null,
  sliceDragId: null,
  slicePending: null,
  sliceTimer: null,
  mode: Mode.SCROLL,
  measureMode: null,
  measurements: [],
  pendingMeasure: { imageId: '', points: [] },
  undoStack: [],
  redoStack: [],
  hoverWorld: null,
  roiMode: false,
  rois: [],
  pendingRoi: null,
  mpr: null,
  mprToken: 0,
  mprDefaultWindow: null,
  mip: null,
  mipToken: 0,
  mipDefaultWindow: null,
  mipVolume: null,
  mipWindow: null,
  mipInvert: false,
  mipStyle: 'volume',
  mipPreset: 'auto',
  mipClip: { axis: 2, cut: 0 },
  mipSlab: 1,
  compare: { active: false, index: -1 },
  compareGestures: null,
  inverted: false,
  cineFps: 0,
  cineTimer: null,
  focusMode: false,
  probe: { start: null, holdTimer: null, hideTimer: null, imageId: '' },
};

/* ---------- Overlay + status ---------- */

// DICOM DA "YYYYMMDD" -> "DD/MM/YYYY".
function formatDate(raw) {
  if (!/^\d{8}$/.test(raw ?? '')) {
    return raw ?? '';
  }
  return `${raw.slice(6, 8)}/${raw.slice(4, 6)}/${raw.slice(0, 4)}`;
}

function renderOverlay() {
  if (state.activeSeries < 0) {
    return;
  }
  if (state.mpr) {
    updateMprOverlays();
    return;
  }
  if (state.mip) {
    updateMipOverlays();
    return;
  }
  if (isComparing()) {
    if (activeSide === 'main') {
      syncCompareFromMain();
    }
    updateCompareOverlay();
  }
  const view = viewer.getState();
  els.counter.textContent = view.total ? `${view.index + 1} / ${view.total}` : '0 / 0';
  els.windowInfo.textContent = `W ${Math.round(view.width)}  L ${Math.round(view.level)}`;
  els.zoomInfo.textContent = `${view.zoom.toFixed(1)}×`;

  // While scrubbing the slider, the preview stays under the finger until release.
  if (state.sliceDragId === null) {
    updateSliceSlider(view.index + 1, view.total);
  }

  if (!els.probeTip.hidden && state.probe.imageId !== viewer.getCurrentImageId()) {
    hideProbe();
  }
  renderMeasurements();
}

/* ---------- Side-by-side comparison ---------- */

// Sync flows strictly from the pane being interacted with (activeSide) to the other,
// so compare/main render events cannot ping-pong updates.
let activeSide = 'main';
let camBaseMain = null;
let camBaseCompare = null;
let camSourceSize = { w: 1, h: 1 };
const WINDOW_SYNC_EPSILON = 0.5;

function isComparing() {
  return state.compare.active && viewer.isCompareReady();
}

function comparableIndex(index, fromTotal, toTotal) {
  if (toTotal <= 1 || fromTotal <= 1) {
    return 0;
  }
  return Math.round((index / (fromTotal - 1)) * (toTotal - 1));
}

function updateCompareOverlay() {
  if (!isComparing()) {
    return;
  }
  const series = state.seriesList[state.compare.index];
  if (series) {
    els.compareLabel.textContent = [formatDate(series.studyDate), series.modality, series.description]
      .filter(Boolean)
      .join(' · ');
  }
  const cmp = viewer.compareGetState();
  els.compareOverlay.textContent = cmp.total
    ? `${cmp.index + 1} / ${cmp.total} · W ${Math.round(cmp.width)}  L ${Math.round(cmp.level)}`
    : '';
}

function syncCompareFromMain() {
  if (!isComparing()) {
    return;
  }
  const main = viewer.getState();
  const cmp = viewer.compareGetState();
  if (!cmp.total || !main.total) {
    return;
  }
  const target = comparableIndex(main.index, main.total, cmp.total);
  if (target !== cmp.index) {
    viewer.compareSetSlice(target);
  }
  if (
    Math.abs(cmp.width - main.width) > WINDOW_SYNC_EPSILON ||
    Math.abs(cmp.level - main.level) > WINDOW_SYNC_EPSILON
  ) {
    viewer.compareSetWindow(main.width, main.level);
  }
}

function syncMainFromCompare() {
  if (!isComparing()) {
    return;
  }
  const cmp = viewer.compareGetState();
  const main = viewer.getState();
  if (!cmp.total || !main.total) {
    return;
  }
  const target = comparableIndex(cmp.index, cmp.total, main.total);
  if (target !== main.index) {
    viewer.setSlice(target);
  }
  if (
    Math.abs(main.width - cmp.width) > WINDOW_SYNC_EPSILON ||
    Math.abs(main.level - cmp.level) > WINDOW_SYNC_EPSILON
  ) {
    viewer.setWindow(cmp.width, cmp.level);
  }
}

function onCompareChange() {
  if (!isComparing()) {
    return;
  }
  if (activeSide === 'compare') {
    syncMainFromCompare();
  }
  updateCompareOverlay();
}

// Gesture targets: whichever pane is touched drives synced scroll / W/L / camera.
function makeMainTarget() {
  return {
    snapshotCamera() {
      activeSide = 'main';
      camBaseMain = viewer.snapshotCamera();
      camSourceSize = { w: Math.max(1, els.viewport.clientWidth), h: Math.max(1, els.viewport.clientHeight) };
      camBaseCompare = isComparing() ? viewer.compareSnapshotCamera() : null;
      return camBaseMain;
    },
    getWindow() {
      activeSide = 'main';
      return viewer.getWindow();
    },
    setWindow(width, level) {
      activeSide = 'main';
      viewer.setWindow(width, level);
    },
    scrollBy(delta) {
      activeSide = 'main';
      viewer.scrollBy(delta);
    },
    applyCamera(_base, zoomFactor = 1, panX = 0, panY = 0) {
      activeSide = 'main';
      viewer.applyCamera(camBaseMain, zoomFactor, panX, panY);
      if (!camBaseCompare || !isComparing()) {
        return;
      }
      const rect = els.compareView.getBoundingClientRect();
      const rx = rect.width / camSourceSize.w;
      const ry = rect.height / camSourceSize.h;
      viewer.compareApplyCamera(camBaseCompare, zoomFactor, panX * rx, panY * ry);
    },
  };
}

function makeCompareTarget() {
  return {
    snapshotCamera() {
      activeSide = 'compare';
      camBaseCompare = viewer.compareSnapshotCamera();
      const rect = els.compareView.getBoundingClientRect();
      camSourceSize = { w: Math.max(1, rect.width), h: Math.max(1, rect.height) };
      camBaseMain = viewer.snapshotCamera();
      return camBaseCompare;
    },
    getWindow() {
      activeSide = 'compare';
      return viewer.compareGetWindow();
    },
    setWindow(width, level) {
      activeSide = 'compare';
      viewer.compareSetWindow(width, level);
    },
    scrollBy(delta) {
      activeSide = 'compare';
      viewer.compareScrollBy(delta);
    },
    applyCamera(_base, zoomFactor = 1, panX = 0, panY = 0) {
      activeSide = 'compare';
      viewer.compareApplyCamera(camBaseCompare, zoomFactor, panX, panY);
      if (!camBaseMain) {
        return;
      }
      const rect = els.viewport.getBoundingClientRect();
      const rx = rect.width / camSourceSize.w;
      const ry = rect.height / camSourceSize.h;
      viewer.applyCamera(camBaseMain, zoomFactor, panX * rx, panY * ry);
    },
  };
}

async function startCompare(index) {
  const series = state.seriesList[index];
  if (!series || index === state.activeSeries) {
    showToast(t('toast.compareNeeds'));
    return;
  }
  stopCine();
  if (state.mpr) {
    exitMpr(true);
  }
  if (state.mip) {
    exitMip(true);
  }
  if (state.measureMode || state.roiMode) {
    selectMode(Mode.SCROLL);
  }
  activeSide = 'main';
  state.compare.active = true;
  state.compare.index = index;
  document.body.classList.add('compare-mode');
  els.compareView.hidden = false;
  els.compareBtn.classList.add('active');
  els.compareBtn.setAttribute('aria-pressed', 'true');
  try {
    viewer.enableCompare();
    await viewer.showCompareSeries(series.imageIds);
  } catch (error) {
    console.error(error);
    showToast(t('toast.readError'));
    exitCompare();
    return;
  }
  els.compareView.hidden = false;
  state.compareGestures?.setMode(state.mode);
  state.compareGestures?.setEnabled(!state.measureMode && !state.roiMode);
  viewer.compareSetInvert(viewer.getInvert());
  syncCompareFromMain();
  updateCompareOverlay();
}

function exitCompare() {
  if (!state.compare.active && !viewer.isCompareReady()) {
    return;
  }
  state.compare.active = false;
  state.compare.index = -1;
  state.compareGestures?.setEnabled(false);
  document.body.classList.remove('compare-mode');
  els.compareView.hidden = true;
  els.compareBtn.classList.remove('active');
  els.compareBtn.setAttribute('aria-pressed', 'false');
  viewer.disableCompare();
  activeSide = 'main';
}

function openCompareSheet() {
  if (state.activeSeries < 0) {
    showToast(t('toast.noStudy'));
    return;
  }
  const others = state.seriesList.filter((_, index) => index !== state.activeSeries);
  if (!others.length) {
    showToast(t('toast.compareNeeds'));
    return;
  }
  openSheet(t('compare.sheet'), (body) => {
    const wrap = document.createElement('div');
    wrap.className = 'open-menu';
    for (let index = 0; index < state.seriesList.length; index++) {
      if (index === state.activeSeries) {
        continue;
      }
      const series = state.seriesList[index];
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'ghost-btn compare-pick';
      button.dataset.series = String(index);
      button.dataset.count = String(series.imageCount ?? series.instances?.length ?? 0);
      button.textContent = [
        formatDate(series.studyDate),
        series.modality,
        series.description || t('default.series'),
        `(${series.imageCount ?? series.instances?.length ?? 0})`,
      ]
        .filter(Boolean)
        .join(' · ');
      button.addEventListener('click', () => {
        closeSheet();
        startCompare(index).catch((error) => {
          console.error(error);
          showToast(t('toast.readError'));
        });
      });
      wrap.append(button);
    }
    const hint = document.createElement('p');
    hint.className = 'open-hint';
    hint.textContent = t('compare.hint');
    wrap.append(hint);
    body.append(wrap);
  });
}

/* ---------- Right-side slice scrubber ---------- */

function thumbHeight() {
  return els.sliceThumb.offsetHeight || FALLBACK_THUMB_H;
}

// Thumb and bubble are vertically centered on the given percentage of the usable rail.
function positionSliceThumb(zeroBased, total) {
  const rect = els.sliceSlider.getBoundingClientRect();
  if (!rect.height) {
    return;
  }
  const thumb = thumbHeight();
  const usable = Math.max(1, rect.height - thumb);
  const ratio = total > 1 ? zeroBased / (total - 1) : 0;
  const centerY = thumb / 2 + ratio * usable;
  els.sliceThumb.style.top = `${centerY}px`;
  els.sliceBubble.style.top = `${centerY}px`;
  els.sliceBubble.textContent = `${zeroBased + 1}/${total}`;
}

function updateSliceSlider(index, total) {
  if (!total || total <= 1) {
    els.sliceSlider.hidden = true;
    return;
  }
  els.sliceSlider.hidden = false;
  els.sliceSlider.dataset.total = String(total);
  els.sliceSlider.dataset.index = String(index - 1);
  els.sliceSlider.setAttribute('aria-valuemin', '1');
  els.sliceSlider.setAttribute('aria-valuemax', String(total));
  els.sliceSlider.setAttribute('aria-valuenow', String(index));
  positionSliceThumb(index - 1, total);
}

function sliderIndexFromY(clientY) {
  const rect = els.sliceSlider.getBoundingClientRect();
  const total = Number(els.sliceSlider.dataset.total || 0);
  const thumb = thumbHeight();
  const usable = Math.max(1, rect.height - thumb);
  const ratio = Math.min(1, Math.max(0, (clientY - rect.top - thumb / 2) / usable));
  return Math.round(ratio * Math.max(0, total - 1));
}

function applyPendingSlice() {
  clearTimeout(state.sliceTimer);
  state.sliceTimer = null;
  if (state.slicePending === null) {
    return;
  }
  const target = state.slicePending;
  state.slicePending = null;
  activeSide = 'main';
  viewer.setSlice(target);
}

function previewSlice(zeroBased, total) {
  activeSide = 'main';
  positionSliceThumb(zeroBased, total);
  els.sliceSlider.dataset.index = String(zeroBased);
  els.sliceSlider.setAttribute('aria-valuenow', String(zeroBased + 1));
  state.slicePending = zeroBased;
  clearTimeout(state.sliceTimer);
  state.sliceTimer = setTimeout(applyPendingSlice, SLICE_DEBOUNCE_MS);
}

function slicePointerDown(event) {
  const total = Number(els.sliceSlider.dataset.total || 0);
  if (state.mpr || total <= 1 || (event.pointerType === 'mouse' && event.button !== 0)) {
    return;
  }
  event.preventDefault();
  hideTermTip();
  state.sliceDragId = event.pointerId;
  els.sliceSlider.classList.add('dragging');
  els.sliceSlider.setPointerCapture?.(event.pointerId);
  previewSlice(sliderIndexFromY(event.clientY), total);
}

function slicePointerMove(event) {
  if (state.sliceDragId !== event.pointerId) {
    return;
  }
  event.preventDefault();
  const total = Number(els.sliceSlider.dataset.total || 0);
  previewSlice(sliderIndexFromY(event.clientY), total);
}

function slicePointerUp(event) {
  if (state.sliceDragId !== event.pointerId) {
    return;
  }
  state.sliceDragId = null;
  els.sliceSlider.releasePointerCapture?.(event.pointerId);
  const total = Number(els.sliceSlider.dataset.total || 0);
  previewSlice(sliderIndexFromY(event.clientY), total);
  applyPendingSlice();
  els.sliceSlider.classList.remove('dragging');
}

function slicePointerCancel(event) {
  if (state.sliceDragId !== event.pointerId) {
    return;
  }
  state.sliceDragId = null;
  els.sliceSlider.releasePointerCapture?.(event.pointerId);
  els.sliceSlider.classList.remove('dragging');
  applyPendingSlice();
}

function sliceKeyDown(event) {
  const total = Number(els.sliceSlider.dataset.total || 0);
  if (total <= 1) {
    return;
  }
  const current = Number(els.sliceSlider.dataset.index || 0);
  let next = null;
  if (event.key === 'ArrowUp' || event.key === 'ArrowRight') {
    next = Math.min(total - 1, current + 1);
  } else if (event.key === 'ArrowDown' || event.key === 'ArrowLeft') {
    next = Math.max(0, current - 1);
  } else if (event.key === 'Home') {
    next = 0;
  } else if (event.key === 'End') {
    next = total - 1;
  }
  if (next === null) {
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  previewSlice(next, total);
  applyPendingSlice();
}

function setStudyInfo(series) {
  els.patientName.textContent = series.patientName || t('unknown.patient');
  els.studyDesc.textContent = [
    formatDate(series.studyDate),
    series.studyDescription,
    series.patientId && `ID ${series.patientId}`,
  ]
    .filter(Boolean)
    .join(' · ');
  renderTermText(els.ovModality, series.modality || '');
  renderTermText(els.ovSeries, series.description || t('default.series'));
}

/* ---------- Medical glossary (inline terms, hover tip, sheets) ---------- */

const DIACRITICS_RE = /[\u0300-\u036f]/g;
const sortedGlossary = [...GLOSSARY].sort((a, b) =>
  a.keys[0].localeCompare(b.keys[0], undefined, { sensitivity: 'base' }),
);

// Accent/case-insensitive folding for Greek + Latin search.
function foldText(text) {
  return (text ?? '').normalize('NFD').replace(DIACRITICS_RE, '').replace(/ς/g, 'σ').toLowerCase();
}

function hideTermTip() {
  els.termTip.hidden = true;
}

function showTermTip(entry, target) {
  els.termTip.replaceChildren();
  const title = document.createElement('strong');
  title.textContent = entry.title;
  const text = document.createElement('span');
  text.textContent = entry.text;
  els.termTip.append(title, text);
  els.termTip.hidden = false;

  const rect = target.getBoundingClientRect();
  const tip = els.termTip.getBoundingClientRect();
  const margin = 8;
  const left = Math.min(
    Math.max(margin, rect.left + rect.width / 2 - tip.width / 2),
    window.innerWidth - tip.width - margin,
  );
  let top = rect.top - tip.height - 8;
  if (top < margin) {
    top = rect.bottom + 8;
  }
  els.termTip.style.left = `${Math.round(left)}px`;
  els.termTip.style.top = `${Math.round(top)}px`;
}

// Fill a container with text where recognized terms become hoverable/tappable buttons.
function renderTermText(container, text) {
  container.replaceChildren();
  for (const part of tokenizeTerms(text)) {
    if (!part.entry) {
      container.append(document.createTextNode(part.text));
      continue;
    }
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'term';
    button.textContent = part.text;
    button.title = localizeEntry(part.entry).title;
    const entry = part.entry;
    button.addEventListener('pointerenter', (event) => {
      if (event.pointerType === 'mouse') {
        showTermTip(localizeEntry(entry), button);
      }
    });
    button.addEventListener('pointerleave', hideTermTip);
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      hideTermTip();
      openTermSheet(localizeEntry(entry));
    });
    container.append(button);
  }
}

function openSheet(title, buildBody) {
  els.sheetTitle.textContent = title;
  els.sheetBody.replaceChildren();
  buildBody(els.sheetBody);
  els.sheetBody.scrollTop = 0;
  els.sheet.hidden = false;
}

function closeSheet() {
  els.sheet.hidden = true;
  els.sheetBody.replaceChildren();
  hideTermTip();
}

function openTermSheet(entry) {
  openSheet(entry.title, (body) => {
    const category = document.createElement('span');
    category.className = 'sheet-cat';
    category.textContent = entry.category;

    const text = document.createElement('p');
    text.className = 'sheet-text';
    text.textContent = entry.text;

    const keys = document.createElement('p');
    keys.className = 'sheet-keys';
    keys.textContent = t('glossary.forms', { keys: entry.keys.join(' · ') });

    const all = document.createElement('button');
    all.type = 'button';
    all.className = 'sheet-link';
    all.textContent = t('glossary.all');
    all.addEventListener('click', () => openGlossarySheet(entry.keys[0]));

    body.append(category, text, keys, all);
  });
}

function renderGlossaryList(list, query) {
  const needle = foldText(query);
  const localized = sortedGlossary.map(localizeEntry);
  const titleHas = (entry) => foldText([entry.title, entry.keys.join(' ')].join(' ')).includes(needle);
  // Entries matched by name/abbreviation come before entries that only mention the word in their text.
  const matches = needle
    ? localized
        .filter((entry) => foldText([entry.title, entry.text, entry.keys.join(' ')].join(' ')).includes(needle))
        .sort((a, b) => Number(titleHas(b)) - Number(titleHas(a)))
    : localized;

  list.replaceChildren();
  if (!matches.length) {
    const empty = document.createElement('p');
    empty.className = 'glossary-empty';
    empty.textContent = t('glossary.empty');
    list.append(empty);
    return;
  }

  for (const entry of matches) {
    const item = document.createElement('div');
    item.className = 'glossary-item';

    const row = document.createElement('div');
    row.className = 'glossary-term';
    const title = document.createElement('span');
    title.textContent = entry.title;
    const keys = document.createElement('span');
    keys.className = 'glossary-keys';
    keys.textContent = entry.keys.join(' · ');
    row.append(title, keys);

    const text = document.createElement('p');
    text.className = 'glossary-text';
    text.textContent = entry.text;

    item.append(row, text);
    list.append(item);
  }
}

function openGlossarySheet(initialQuery = '') {
  openSheet(t('glossary.sheet'), (body) => {
    const search = document.createElement('input');
    search.id = 'glossary-search';
    search.type = 'search';
    search.placeholder = t('glossary.search');
    search.autocomplete = 'off';
    search.value = initialQuery;

    const list = document.createElement('div');
    const update = () => renderGlossaryList(list, search.value);
    search.addEventListener('input', update);
    body.append(search, list);
    update();

    // Focus only on hover-capable devices so the phone keyboard doesn't pop up uninvited.
    if (window.matchMedia?.('(hover: hover)').matches) {
      requestAnimationFrame(() => search.focus());
    }
  });
}

/* ---------- Help guide + study info + measurement list sheets ---------- */

const HELP_SECTIONS = [
  ['open', ['open']],
  ['browse', ['browse']],
  ['view', ['view']],
  ['measure', ['measure']],
  ['mpr', ['mpr']],
  ['3d', ['3d']],
  ['glossary', ['glossary']],
  ['keys', ['keys']],
  ['export', ['export']],
  ['safety', ['safety']],
];

function openHelpSheet() {
  openSheet(t('help.title'), (body) => {
    const intro = document.createElement('p');
    intro.className = 'help-intro';
    intro.textContent = t('help.intro');
    body.append(intro);
    for (const [section] of HELP_SECTIONS) {
      const title = document.createElement('h3');
      title.className = 'help-heading';
      title.textContent = t(`help.${section}.title`);
      const text = document.createElement('p');
      text.className = 'help-text';
      text.textContent = t(`help.${section}.text`);
      body.append(title, text);
    }
  });
}

function openStudyInfoSheet() {
  const series = state.seriesList[state.activeSeries];
  if (!series) {
    return;
  }
  openSheet(t('info.title'), (body) => {
    const rows = [
      ['info.patient', series.patientName],
      ['info.id', series.patientId],
      ['info.date', formatDate(series.studyDate)],
      ['info.study', series.studyDescription],
      ['info.bodyPart', series.bodyPart],
      ['info.modality', series.modality],
      ['info.series', series.description],
      ['info.number', series.seriesNumber],
      ['info.images', series.imageCount],
      ['info.matrix', series.columns && series.rows ? `${series.columns} × ${series.rows}` : ''],
      [
        'info.spacing',
        series.pixelSpacing?.length === 2
          ? `${series.pixelSpacing[1].toFixed(2)} × ${series.pixelSpacing[0].toFixed(2)} mm`
          : '',
      ],
      ['info.thickness', series.sliceThickness ? `${series.sliceThickness} mm` : ''],
      ['info.tr', series.repetitionTime ? `${series.repetitionTime} ms` : ''],
      ['info.te', series.echoTime ? `${series.echoTime} ms` : ''],
      ['info.field', series.fieldStrength ? `${series.fieldStrength} T` : ''],
      ['info.kvp', series.kvp ? `${series.kvp} kV` : ''],
      ['info.kernel', series.kernel],
      ['info.scanner', [series.manufacturer, series.model].filter(Boolean).join(' ')],
      ['info.institution', series.institutionName],
    ];
    const list = document.createElement('dl');
    list.className = 'info-list';
    for (const [labelKey, value] of rows) {
      if (value === undefined || value === null || value === '') {
        continue;
      }
      const dt = document.createElement('dt');
      dt.textContent = t(labelKey);
      const dd = document.createElement('dd');
      dd.textContent = String(value);
      list.append(dt, dd);
    }
    body.append(list);
    const notesField = document.createElement('label');
    notesField.className = 'notes-field';
    notesField.textContent = t('info.notes');
    const notes = document.createElement('textarea');
    notes.id = 'study-notes';
    notes.placeholder = t('info.notesPlaceholder');
    notes.value = loadExamNotes(series);
    notes.addEventListener('input', () => saveExamNotes(series, notes.value));
    notesField.append(notes);
    body.append(notesField);
  });
}

function examKey(series) {
  return [series?.patientId || series?.patientName || 'exam', series?.studyDate || '', series?.studyDescription || ''].join('|');
}

function loadExamNotes(series) {
  try {
    const map = JSON.parse(localStorage.getItem(NOTES_KEY) || '{}');
    return map[examKey(series)] || '';
  } catch {
    return '';
  }
}

function saveExamNotes(series, text) {
  try {
    const map = JSON.parse(localStorage.getItem(NOTES_KEY) || '{}');
    if (text.trim()) {
      map[examKey(series)] = text;
    } else {
      delete map[examKey(series)];
    }
    localStorage.setItem(NOTES_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

function loadTimeline() {
  try {
    const list = JSON.parse(localStorage.getItem(TIMELINE_KEY) || '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function recordTimeline(series, measurements) {
  if (!series || !measurements.length) {
    return;
  }
  const patient = series.patientId || series.patientName || '';
  const entry = {
    patient,
    date: series.studyDate || '',
    study: series.studyDescription || '',
    createdAt: Date.now(),
    items: measurements.map((m) => ({ type: m.type, value: m.value ?? m.text ?? '' })),
  };
  try {
    const key = `${patient}|${entry.date}|${entry.study}`;
    const list = loadTimeline().filter((item) => `${item.patient}|${item.date}|${item.study}` !== key);
    list.push(entry);
    list.sort((a, b) => String(a.date).localeCompare(String(b.date)) || a.createdAt - b.createdAt);
    localStorage.setItem(TIMELINE_KEY, JSON.stringify(list.slice(-TIMELINE_MAX)));
  } catch {
    // ignore storage errors
  }
}

function openTimelineSheet() {
  openSheet(t('timeline.sheet'), (body) => {
    const series = state.seriesList[state.activeSeries];
    const patient = series?.patientId || series?.patientName || '';
    const entries = loadTimeline().filter((entry) => !patient || entry.patient === patient);
    const wrap = document.createElement('div');
    wrap.className = 'open-menu';
    const who = document.createElement('p');
    who.className = 'open-hint';
    who.textContent = t('timeline.patient', { name: patient || t('unknown.patient') });
    wrap.append(who);
    if (!entries.length) {
      const empty = document.createElement('p');
      empty.className = 'glossary-empty';
      empty.textContent = t('timeline.empty');
      wrap.append(empty);
    }
    for (const entry of entries) {
      const row = document.createElement('div');
      row.className = 'timeline-row';
      const date = document.createElement('span');
      date.className = 'timeline-date';
      date.textContent = [formatDate(entry.date), entry.study].filter(Boolean).join(' · ');
      const items = document.createElement('span');
      items.textContent = entry.items.map((item) => `${t(`measure.${item.type}`)}: ${item.value}`).join(' | ');
      row.append(date, items);
      wrap.append(row);
    }
    body.append(wrap);
  });
}

function openGuideSheet() {
  openSheet(t('guide.sheet'), (body) => {
    const wrap = document.createElement('div');
    wrap.className = 'open-menu';
    const intro = document.createElement('p');
    intro.className = 'open-hint';
    intro.textContent = t('guide.intro');
    wrap.append(intro);
    for (let step = 1; step <= 5; step++) {
      const card = document.createElement('div');
      card.className = 'guide-step';
      const title = document.createElement('h3');
      title.textContent = t(`guide.step${step}.title`);
      const text = document.createElement('p');
      text.textContent = t(`guide.step${step}.text`);
      card.append(title, text);
      wrap.append(card);
    }
    body.append(wrap);
  });
}

function applyPrivacy(on) {
  privacyOn = Boolean(on);
  document.body.classList.toggle('privacy-mode', privacyOn);
  els.privacyBtn.classList.toggle('active', privacyOn);
  els.privacyBtn.setAttribute('aria-pressed', String(privacyOn));
  try {
    localStorage.setItem(PRIVACY_KEY, privacyOn ? '1' : '0');
  } catch {
    // ignore storage errors
  }
}

function openMeasureManagerSheet() {
  openSheet(t('measure.list'), (body) => {
    const list = document.createElement('div');
    list.className = 'measure-list';
    const entries = [];

    if (state.mpr) {
      state.mpr.getMeasurements().forEach((item, index) => {
        entries.push({
          title: `${t(`measure.${item.type}`)} · ${item.text}`,
          location: `${t(`plane.${item.plane}`)} · ${t('measure.slice', { n: item.slice + 1 })}`,
          jump: () => {
            state.mpr?.jumpToPlaneSlice(item.plane, item.slice);
            updateMprOverlays();
          },
          remove: () => {
            state.mpr?.removeMeasurementAt(index);
            updateMeasureActions();
          },
        });
      });
    } else {
      const imageIds = state.seriesList[state.activeSeries]?.imageIds ?? [];
      state.measurements.forEach((item, index) => {
        const slice = imageIds.indexOf(item.imageId);
        entries.push({
          title: `${t(`measure.${item.type}`)} · ${item.text}`,
          location: t('measure.slice', { n: slice + 1 }),
          jump: slice >= 0 ? () => viewer.setSlice(slice) : null,
          remove: () => {
            pushMarksHistory();
            state.measurements.splice(index, 1);
            renderOverlay();
          },
        });
      });
      state.rois.forEach((roi, index) => {
        const slice = imageIds.indexOf(roi.imageId);
        const unit = roi.stats.unit ? ` ${roi.stats.unit}` : '';
        entries.push({
          title: `ROI · ${roi.stats.mean.toFixed(0)}${unit} ± ${roi.stats.sd.toFixed(0)}`,
          location: `${t('measure.slice', { n: slice + 1 })} · ${roi.stats.areaCm2.toFixed(2)} cm²`,
          jump: slice >= 0 ? () => viewer.setSlice(slice) : null,
          remove: () => {
            pushMarksHistory();
            state.rois.splice(index, 1);
            renderOverlay();
          },
        });
      });
    }

    if (!entries.length) {
      const empty = document.createElement('p');
      empty.className = 'glossary-empty';
      empty.textContent = t('measure.empty');
      list.append(empty);
      body.append(list);
      return;
    }

    for (const entry of entries) {
      const row = document.createElement('div');
      row.className = 'measure-row';
      const info = document.createElement('div');
      info.className = 'measure-info';
      const title = document.createElement('div');
      title.className = 'measure-title';
      title.textContent = entry.title;
      const location = document.createElement('div');
      location.className = 'measure-location';
      location.textContent = entry.location;
      info.append(title, location);
      row.append(info);

      if (entry.jump) {
        const jump = document.createElement('button');
        jump.type = 'button';
        jump.className = 'measure-btn';
        jump.textContent = t('measure.jump');
        jump.addEventListener('click', () => {
          closeSheet();
          entry.jump();
        });
        row.append(jump);
      }
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'measure-btn danger';
      remove.textContent = t('measure.delete');
      remove.addEventListener('click', () => {
        entry.remove();
        updateMeasureActions();
        openMeasureManagerSheet();
      });
      row.append(remove);
      list.append(row);
    }
    body.append(list);
  });
}

function bindGlossary() {
  els.glossaryBtn.addEventListener('click', () => openGlossarySheet());
  els.helpBtn.addEventListener('click', openHelpSheet);
  els.studyInfo.addEventListener('click', () => {
    if (state.activeSeries >= 0) {
      openStudyInfoSheet();
    }
  });
  els.studyInfo.addEventListener('keydown', (event) => {
    if ((event.key === 'Enter' || event.key === ' ') && state.activeSeries >= 0) {
      event.preventDefault();
      openStudyInfoSheet();
    }
  });
  els.sheetClose.addEventListener('click', closeSheet);
  els.sheetBackdrop.addEventListener('click', closeSheet);
  window.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') {
      return;
    }
    if (!els.sheet.hidden) {
      closeSheet();
    } else if (state.focusMode) {
      setFocusMode(false);
    } else {
      hideTermTip();
    }
  });
  window.addEventListener('scroll', hideTermTip, true);
}

/* ---------- Series thumbnails (left panel) ---------- */

function studyKey(series) {
  return series.studyUID || `${series.studyDate}|${series.studyDescription}`;
}

function createSeriesCard(series, index) {
  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'series-card';
  card.dataset.index = String(index);
  card.dataset.modality = series.modality || '';
  card.dataset.count = String(series.imageCount);
  card.dataset.description = series.description || '';
  card.dataset.studyDate = series.studyDate || '';

  const canvas = document.createElement('canvas');
  canvas.className = 'series-thumb';
  canvas.width = CANVAS_SIZE;
  canvas.height = CANVAS_SIZE;

  const tag = [series.seriesNumber !== undefined && `S${series.seriesNumber}`, series.modality || '—']
    .filter(Boolean)
    .join(' ');

  const meta = document.createElement('div');
  meta.className = 'series-meta';
  const tagEl = document.createElement('span');
  tagEl.textContent = tag;
  const countEl = document.createElement('span');
  countEl.textContent = String(series.imageCount);
  meta.append(tagEl, countEl);

  const name = document.createElement('div');
  name.className = 'series-name';
  name.textContent = series.description || t('default.series');

  card.title = `${tag} · ${name.textContent} (${series.imageCount})`;
  card.append(canvas, meta, name);
  card.addEventListener('click', () => switchSeries(index));

  state.cards[index] = { card, canvas };
  return card;
}

function buildSeriesPanel() {
  state.thumbJob?.cancel();
  state.thumbJob = null;
  state.cards = [];
  els.seriesPanel.replaceChildren();

  const multiStudy = new Set(state.seriesList.map(studyKey)).size > 1;
  let currentStudy = null;

  state.seriesList.forEach((series, index) => {
    const key = studyKey(series);
    if (multiStudy && key !== currentStudy) {
      currentStudy = key;
      const header = document.createElement('div');
      header.className = 'series-date';
      header.textContent = formatDate(series.studyDate) || '—';
      header.title = series.studyDescription || '';
      els.seriesPanel.append(header);
    }
    els.seriesPanel.append(createSeriesCard(series, index));
  });
}

function startThumbnails() {
  const jobs = [];
  state.seriesList.forEach((series, index) => {
    const canvas = state.cards[index]?.canvas;
    const imageId = series.imageIds[Math.floor(series.imageIds.length / 2)];
    if (canvas && imageId) {
      jobs.push({ imageId, canvas });
    }
  });
  state.thumbJob = queueThumbnails(jobs, THUMB_CONCURRENCY);
}

function markActiveCard(index) {
  state.cards.forEach((entry) => {
    entry?.card.classList.toggle('active', entry.card.dataset.index === String(index));
  });
  state.cards[index]?.card.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function showBusy(text) {
  els.busyText.textContent = text;
  els.busy.hidden = false;
}

function setBusyText(text) {
  els.busyText.textContent = text;
}

function hideBusy() {
  els.busy.hidden = true;
}

function showToast(text) {
  clearTimeout(state.toastTimer);
  els.toast.textContent = text;
  els.toast.classList.add('show');
  state.toastTimer = setTimeout(() => els.toast.classList.remove('show'), TOAST_MS);
}

/* ---------- Measurements (distance / angle) ---------- */

function svgEl(name, attrs) {
  const el = document.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attrs)) {
    el.setAttribute(key, String(value));
  }
  return el;
}

function addSvgLine(svg, a, b, dashed = false) {
  svg.append(
    svgEl('line', {
      x1: a[0],
      y1: a[1],
      x2: b[0],
      y2: b[1],
      stroke: 'rgba(0,0,0,0.55)',
      'stroke-width': 4,
      'stroke-linecap': 'round',
    }),
  );
  const attrs = {
    x1: a[0],
    y1: a[1],
    x2: b[0],
    y2: b[1],
    stroke: MEASURE_COLOR,
    'stroke-width': 2,
    'stroke-linecap': 'round',
  };
  if (dashed) {
    attrs['stroke-dasharray'] = '5 4';
  }
  svg.append(svgEl('line', attrs));
}

function addSvgDot(svg, point, hollow = false) {
  svg.append(
    svgEl('circle', {
      cx: point[0],
      cy: point[1],
      r: 4.5,
      fill: hollow ? 'rgba(11,17,24,0.9)' : MEASURE_COLOR,
      stroke: hollow ? MEASURE_COLOR : '#000',
      'stroke-width': 1.4,
    }),
  );
}

function addSvgLabel(svg, x, y, text) {
  const width = Math.max(44, text.length * 6.8 + 12);
  const viewW = els.viewport.clientWidth || 300;
  const lx = Math.min(Math.max(4, x - width / 2), Math.max(4, viewW - width - 4));
  const ly = Math.max(4, y - 26);
  svg.append(
    svgEl('rect', {
      x: lx,
      y: ly,
      width,
      height: 19,
      rx: 5,
      fill: 'rgba(11,17,24,0.88)',
      stroke: 'rgba(45,212,191,0.6)',
      'stroke-width': 1,
    }),
  );
  const label = svgEl('text', {
    x: lx + width / 2,
    y: ly + 13.5,
    fill: '#e6edf5',
    'font-size': 11.5,
    'font-weight': 600,
    'text-anchor': 'middle',
    'font-family': 'system-ui, sans-serif',
  });
  label.textContent = text;
  svg.append(label);
}

function vectorDistance(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function measureText(type, points) {
  if (type === 'distance') {
    return `${vectorDistance(points[0], points[1]).toFixed(1)} mm`;
  }
  const vertex = points[1];
  const v1 = points[0].map((v, i) => v - vertex[i]);
  const v2 = points[2].map((v, i) => v - vertex[i]);
  const dot = v1[0] * v2[0] + v1[1] * v2[1] + v1[2] * v2[2];
  const n1 = Math.hypot(...v1);
  const n2 = Math.hypot(...v2);
  const cos = n1 && n2 ? Math.min(1, Math.max(-1, dot / (n1 * n2))) : 0;
  return `${Math.round((Math.acos(cos) * 180) / Math.PI)}°`;
}

function measurementCount() {
  if (state.mip) {
    return 0;
  }
  if (state.mpr) {
    return state.mpr.getMeasurements().length;
  }
  return state.measurements.length + state.rois.length;
}

// Floating undo/clear bar appears whenever there is something to manage.
function updateMeasureActions() {
  const count = measurementCount();
  const visible = count > 0 && state.activeSeries >= 0;
  els.measureActions.hidden = !visible;
  document.body.classList.toggle('has-measure', visible);
  els.measureCount.textContent = String(count);
}

function renderMeasurements() {
  updateMeasureActions();
  const svg = els.measureLayer;
  const width = els.viewport.clientWidth;
  const height = els.viewport.clientHeight;
  if (width && height) {
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  }
  svg.replaceChildren();
  if (state.mpr || state.activeSeries < 0) {
    return;
  }
  const imageId = viewer.getCurrentImageId();
  if (!imageId) {
    return;
  }

  for (const measurement of state.measurements) {
    if (measurement.imageId !== imageId) {
      continue;
    }
    const pts = measurement.points.map((world) => viewer.worldToViewport(world));
    if (pts.some((p) => !p || !Number.isFinite(p[0]) || !Number.isFinite(p[1]))) {
      continue;
    }
    if (measurement.type === 'distance') {
      addSvgLine(svg, pts[0], pts[1]);
      addSvgDot(svg, pts[0]);
      addSvgDot(svg, pts[1]);
      addSvgLabel(svg, (pts[0][0] + pts[1][0]) / 2, (pts[0][1] + pts[1][1]) / 2, measurement.text);
      continue;
    }

    addSvgLine(svg, pts[1], pts[0]);
    addSvgLine(svg, pts[1], pts[2]);
    const radius = 16;
    const a1 = Math.atan2(pts[0][1] - pts[1][1], pts[0][0] - pts[1][0]);
    const a2 = Math.atan2(pts[2][1] - pts[1][1], pts[2][0] - pts[1][0]);
    let delta = a2 - a1;
    while (delta > Math.PI) {
      delta -= 2 * Math.PI;
    }
    while (delta < -Math.PI) {
      delta += 2 * Math.PI;
    }
    const start = [pts[1][0] + Math.cos(a1) * radius, pts[1][1] + Math.sin(a1) * radius];
    const end = [pts[1][0] + Math.cos(a1 + delta) * radius, pts[1][1] + Math.sin(a1 + delta) * radius];
    svg.append(
      svgEl('path', {
        d: `M ${start[0]} ${start[1]} A ${radius} ${radius} 0 0 ${delta > 0 ? 1 : 0} ${end[0]} ${end[1]}`,
        fill: 'none',
        stroke: MEASURE_COLOR,
        'stroke-width': 1.6,
      }),
    );
    for (const point of pts) {
      addSvgDot(svg, point);
    }
    addSvgLabel(svg, pts[1][0], pts[1][1] - 8, measurement.text);
  }

  // Circular ROIs with mean/SD/min/max/area.
  const rois = state.rois.filter((roi) => roi.imageId === imageId);
  if (state.pendingRoi && state.pendingRoi.imageId === imageId) {
    rois.push({ ...state.pendingRoi, pending: true });
  }
  for (const roi of rois) {
    const rx = roi.rx ?? roi.radius ?? 1;
    const ry = roi.ry ?? roi.radius ?? rx;
    const center = viewer.indexToViewport([roi.cx, roi.cy]);
    const xEdge = viewer.indexToViewport([roi.cx + rx, roi.cy]);
    const yEdge = viewer.indexToViewport([roi.cx, roi.cy + ry]);
    if (!center || !xEdge || !yEdge) {
      continue;
    }
    const vx = [xEdge[0] - center[0], xEdge[1] - center[1]];
    const vy = [yEdge[0] - center[0], yEdge[1] - center[1]];
    const matrix = `matrix(${vx[0]} ${vx[1]} ${vy[0]} ${vy[1]} ${center[0]} ${center[1]})`;
    const extent = Math.max(Math.hypot(vx[0], vx[1]), Math.hypot(vy[0], vy[1]));
    svg.append(
      svgEl('ellipse', {
        cx: 0,
        cy: 0,
        rx: 1,
        ry: 1,
        transform: matrix,
        fill: 'rgba(45,212,191,0.08)',
        stroke: 'rgba(0,0,0,0.55)',
        'stroke-width': 4,
        'vector-effect': 'non-scaling-stroke',
      }),
    );
    const ring = {
      cx: 0,
      cy: 0,
      rx: 1,
      ry: 1,
      transform: matrix,
      fill: 'none',
      stroke: MEASURE_COLOR,
      'stroke-width': 2,
    };
    if (roi.pending) {
      ring['stroke-dasharray'] = '5 4';
    }
    svg.append(svgEl('ellipse', ring));
    if (roi.stats) {
      const unit = roi.stats.unit ? ` ${roi.stats.unit}` : '';
      const line1 = `ROI ${roi.stats.mean.toFixed(0)}${unit} ± ${roi.stats.sd.toFixed(0)}`;
      const line2 = `min ${roi.stats.min.toFixed(0)} · max ${roi.stats.max.toFixed(0)} · ${roi.stats.areaCm2.toFixed(2)} cm²`;
      addSvgLabel(svg, center[0], center[1] - extent - 4, line1);
      addSvgLabel(svg, center[0], center[1] - extent - 26, line2);
    }
  }

  // Pending points + live preview (mouse) for the current slice.
  const pending = state.pendingMeasure;
  if (pending.imageId === imageId && pending.points.length) {
    const ppts = pending.points.map((world) => viewer.worldToViewport(world)).filter(Boolean);
    for (let i = 1; i < ppts.length; i++) {
      addSvgLine(svg, ppts[i - 1], ppts[i], true);
    }
    for (const point of ppts) {
      addSvgDot(svg, point, true);
    }
    const last = ppts[ppts.length - 1];
    const hover = state.hoverWorld ? viewer.worldToViewport(state.hoverWorld) : null;
    if (last && hover) {
      addSvgLine(svg, last, hover, true);
    }
  }
}

function snapshotMarks() {
  return {
    measurements: state.measurements.map((m) => ({ ...m, points: m.points.map((p) => [...p]) })),
    rois: state.rois.map((r) => ({ ...r, stats: { ...r.stats } })),
  };
}

function pushMarksHistory() {
  if (state.mpr) {
    return;
  }
  state.undoStack.push(snapshotMarks());
  if (state.undoStack.length > 50) {
    state.undoStack.shift();
  }
  state.redoStack = [];
}

function restoreMarks(snapshot) {
  state.measurements = snapshot.measurements;
  state.rois = snapshot.rois;
  state.pendingMeasure = { imageId: '', points: [] };
  state.hoverWorld = null;
  state.pendingRoi = null;
  renderMeasurements();
}

function clearMeasurements() {
  if (state.mpr) {
    state.mpr.clearMeasurements();
  } else if (state.measurements.length || state.rois.length) {
    pushMarksHistory();
  }
  state.measurements = [];
  state.pendingMeasure = { imageId: '', points: [] };
  state.hoverWorld = null;
  state.rois = [];
  state.pendingRoi = null;
  renderMeasurements();
}

function undoLast() {
  if (state.mpr) {
    state.mpr.undoLastMeasurement();
    return;
  }
  if (state.mip) {
    return;
  }
  if (state.pendingMeasure.points.length) {
    state.pendingMeasure.points.pop();
    renderMeasurements();
    return;
  }
  if (!state.undoStack.length) {
    return;
  }
  state.redoStack.push(snapshotMarks());
  restoreMarks(state.undoStack.pop());
}

function redoLast() {
  if (state.mpr || state.mip || !state.redoStack.length) {
    return;
  }
  state.undoStack.push(snapshotMarks());
  restoreMarks(state.redoStack.pop());
}

function onRoiPointerDown(event) {
  if (!state.roiMode || state.mpr || state.mip) {
    return;
  }
  if (event.pointerType === 'mouse' && event.button !== 0) {
    return;
  }
  event.preventDefault();
  hideProbe();
  const index = viewer.clientToIndex(event.clientX, event.clientY);
  const imageId = viewer.getCurrentImageId();
  if (!index || !imageId) {
    return;
  }
  els.viewport.setPointerCapture?.(event.pointerId);
  state.pendingRoi = {
    imageId,
    cx: index[0],
    cy: index[1],
    rx: 1,
    ry: 1,
    pointerId: event.pointerId,
  };
  renderMeasurements();
}

function onRoiPointerMove(event) {
  const pending = state.pendingRoi;
  if (!pending || pending.pointerId !== event.pointerId) {
    return;
  }
  event.preventDefault();
  const index = viewer.clientToIndex(event.clientX, event.clientY);
  if (!index) {
    return;
  }
  pending.rx = Math.max(1, Math.abs(index[0] - pending.cx));
  pending.ry = Math.max(1, Math.abs(index[1] - pending.cy));
  renderMeasurements();
}

function onRoiPointerUp(event) {
  const pending = state.pendingRoi;
  if (!pending || pending.pointerId !== event.pointerId) {
    return;
  }
  state.pendingRoi = null;
  els.viewport.releasePointerCapture?.(event.pointerId);
  if (pending.rx >= 1.5 || pending.ry >= 1.5) {
    const stats = viewer.sampleEllipseStats(pending.cx, pending.cy, pending.rx, pending.ry);
    if (stats) {
      pushMarksHistory();
      state.rois.push({
        imageId: pending.imageId,
        cx: pending.cx,
        cy: pending.cy,
        rx: pending.rx,
        ry: pending.ry,
        stats,
      });
    }
  }
  renderMeasurements();
}

function onMeasurePointerDown(event) {
  if (!state.measureMode || state.mpr) {
    return;
  }
  if (event.pointerType === 'mouse' && event.button !== 0) {
    return;
  }
  event.preventDefault();
  hideProbe();
  const world = viewer.clientToWorld(event.clientX, event.clientY);
  const imageId = viewer.getCurrentImageId();
  if (!world || !imageId) {
    return;
  }
  if (state.pendingMeasure.imageId !== imageId) {
    state.pendingMeasure = { imageId, points: [] };
  }
  state.pendingMeasure.points.push(world);
  const needed = state.measureMode === 'distance' ? 2 : 3;
  if (state.pendingMeasure.points.length >= needed) {
    const points = state.pendingMeasure.points;
    pushMarksHistory();
    state.measurements.push({
      type: state.measureMode,
      imageId,
      points,
      text: measureText(state.measureMode, points),
    });
    state.pendingMeasure = { imageId, points: [] };
  }
  state.hoverWorld = null;
  renderMeasurements();
}

function onMeasurePointerMove(event) {
  if (!state.measureMode || state.mpr || !state.pendingMeasure.points.length) {
    return;
  }
  const world = viewer.clientToWorld(event.clientX, event.clientY);
  if (world) {
    state.hoverWorld = world;
    renderMeasurements();
  }
}

/* ---------- HU / signal probe (long press) ---------- */

function hideProbe() {
  els.probeTip.hidden = true;
  clearTimeout(state.probe.hideTimer);
  state.probe.hideTimer = null;
}

function cancelProbeHold() {
  clearTimeout(state.probe.holdTimer);
  state.probe.holdTimer = null;
  state.probe.start = null;
}

function showProbeAt(clientX, clientY) {
  if (state.mpr || state.measureMode) {
    return;
  }
  const result = viewer.probe(clientX, clientY);
  if (!result) {
    return;
  }
  els.probeTip.textContent =
    result.modality === 'CT' ? `HU ${Math.round(result.value)}` : t('probe.signal', { value: Math.round(result.value) });
  els.probeTip.hidden = false;
  const tip = els.probeTip.getBoundingClientRect();
  const left = Math.min(Math.max(8, clientX + 14), window.innerWidth - tip.width - 8);
  const top = Math.min(Math.max(8, clientY - tip.height - 12), window.innerHeight - tip.height - 8);
  els.probeTip.style.left = `${Math.round(left)}px`;
  els.probeTip.style.top = `${Math.round(top)}px`;
  state.probe.imageId = viewer.getCurrentImageId();
  clearTimeout(state.probe.hideTimer);
  state.probe.hideTimer = setTimeout(hideProbe, PROBE_HIDE_MS);
}

function onProbePointerDown(event) {
  if (state.mpr || state.mip || state.measureMode || state.roiMode) {
    return;
  }
  hideProbe();
  if (event.pointerType === 'mouse' && event.button !== 0) {
    return;
  }
  state.probe.start = { x: event.clientX, y: event.clientY, id: event.pointerId };
  clearTimeout(state.probe.holdTimer);
  state.probe.holdTimer = setTimeout(() => {
    state.probe.holdTimer = null;
    if (!state.probe.start || state.mpr || state.measureMode) {
      return;
    }
    showProbeAt(state.probe.start.x, state.probe.start.y);
  }, PROBE_HOLD_MS);
}

function onProbePointerMove(event) {
  const start = state.probe.start;
  if (!start || start.id !== event.pointerId) {
    return;
  }
  if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > PROBE_MOVE_TOLERANCE) {
    cancelProbeHold();
  }
}

function onProbePointerUp(event) {
  if (state.probe.start && state.probe.start.id === event.pointerId) {
    cancelProbeHold();
  }
}

/* ---------- Window presets, invert, rotate, flip ---------- */

function applyWindow(width, level) {
  if (state.mpr) {
    state.mpr.setWindow(width, level);
    updateMprOverlays();
    return;
  }
  if (state.mip) {
    state.mip.setWindow(width, level);
    updateMipOverlays();
    return;
  }
  activeSide = 'main';
  viewer.setWindow(width, level);
}

function getDefaultWindow() {
  const series = state.seriesList[state.activeSeries];
  if (state.mpr) {
    return state.mprDefaultWindow ?? state.mpr?.getWindow() ?? { width: 400, level: 40 };
  }
  if (state.mip) {
    return state.mipDefaultWindow ?? state.mip?.getWindow() ?? { width: 400, level: 40 };
  }
  return series?._defaultWindow ?? viewer.getWindow();
}

function openPresetsSheet() {
  const series = state.seriesList[state.activeSeries];
  if (!series) {
    showToast(t('toast.noStudy'));
    return;
  }
  openSheet(t('presets.sheet'), (body) => {
    const wrap = document.createElement('div');
    wrap.className = 'open-menu';
    const isCt = (series.modality || '').toUpperCase() === 'CT';
    const fallback = getDefaultWindow();
    const options = isCt
      ? CT_PRESETS
      : [
          { id: 'default', key: 'preset.default', auto: true },
          {
            id: 'contrast',
            key: 'preset.contrast',
            width: Math.max(1, fallback.width * 0.65),
            level: fallback.level,
          },
          {
            id: 'soft',
            key: 'preset.softer',
            width: Math.max(1, fallback.width * 1.5),
            level: fallback.level,
          },
        ];

    for (const preset of options) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'ghost-btn';
      button.dataset.preset = preset.id;
      button.textContent = t(preset.key);
      button.addEventListener('click', () => {
        if (preset.auto) {
          applyWindow(fallback.width, fallback.level);
        } else {
          applyWindow(preset.width, preset.level);
        }
        closeSheet();
      });
      wrap.append(button);
    }

    // Manual window/level entry.
    const current = state.mpr
      ? state.mpr.getWindow()
      : state.mip
        ? state.mip.getWindow()
        : viewer.getWindow();
    const custom = document.createElement('div');
    custom.className = 'wl-custom';
    const makeField = (id, labelKey, value) => {
      const field = document.createElement('label');
      field.className = 'wl-field';
      field.textContent = t(labelKey);
      const input = document.createElement('input');
      input.id = id;
      input.type = 'number';
      input.step = '10';
      input.inputMode = 'decimal';
      input.value = String(Math.round(value));
      field.append(input);
      return field;
    };
    const applyBtn = document.createElement('button');
    applyBtn.type = 'button';
    applyBtn.id = 'wl-apply-btn';
    applyBtn.className = 'primary-btn';
    applyBtn.textContent = t('preset.apply');
    applyBtn.addEventListener('click', () => {
      const width = parseFloat(widthInput.value);
      const level = parseFloat(levelInput.value);
      if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(level)) {
        return;
      }
      applyWindow(width, level);
      closeSheet();
    });
    const widthField = makeField('wl-width-input', 'preset.width', current.width);
    const levelField = makeField('wl-level-input', 'preset.level', current.level);
    const widthInput = widthField.querySelector('input');
    const levelInput = levelField.querySelector('input');
    custom.append(widthField, levelField, applyBtn);
    wrap.append(custom);
    body.append(wrap);
  });
}

function syncInvertButton() {
  els.invertBtn.classList.toggle('active', state.inverted);
  els.invertBtn.setAttribute('aria-pressed', String(state.inverted));
}

function toggleInvertAction() {
  if (state.mpr) {
    state.inverted = !state.mpr.getInvert();
    state.mpr.setInvert(state.inverted);
  } else if (state.mip) {
    state.inverted = !state.mip.getInvert();
    state.mip.setInvert(state.inverted);
  } else {
    state.inverted = viewer.toggleInvert();
    if (isComparing()) {
      viewer.compareSetInvert(state.inverted);
    }
  }
  syncInvertButton();
}

function rotateAction() {
  if (state.mpr || state.mip) {
    showToast(t('toast.rotateMpr'));
    return;
  }
  viewer.rotate90();
}

function flipAction() {
  if (state.mpr || state.mip) {
    showToast(t('toast.flipMpr'));
    return;
  }
  viewer.flipHorizontal();
}

/* ---------- Cine autoplay ---------- */

function updateCineButton() {
  const fps = state.cineFps;
  els.cineBtn.textContent = fps ? `Cine ${fps}` : 'Cine';
  els.cineBtn.classList.toggle('active', fps > 0);
  els.cineBtn.setAttribute('aria-pressed', String(fps > 0));
}

function setCine(fps) {
  clearInterval(state.cineTimer);
  state.cineTimer = null;
  state.cineFps = fps;
  updateCineButton();
  if (!fps) {
    return;
  }
  state.cineTimer = setInterval(() => {
    if (state.activeSeries < 0 || state.mpr) {
      setCine(0);
      return;
    }
    const view = viewer.getState();
    if (view.total <= 1) {
      return;
    }
    activeSide = 'main';
    viewer.setSlice(view.index >= view.total - 1 ? 0 : view.index + 1);
  }, Math.round(1000 / fps));
}

function stopCine() {
  if (state.cineFps) {
    setCine(0);
  }
}

function cycleCine() {
  if (state.mpr || state.mip) {
    showToast(t('toast.cineMpr'));
    return;
  }
  if (state.activeSeries < 0) {
    showToast(t('toast.noStudy'));
    return;
  }
  const next = CINE_FPS[(CINE_FPS.indexOf(state.cineFps) + 1) % CINE_FPS.length];
  setCine(next);
}

/* ---------- Focus mode (full-screen image) ---------- */

function setFocusMode(on) {
  state.focusMode = Boolean(on);
  document.body.classList.toggle('focus-mode', state.focusMode);
  hideTermTip();
  hideProbe();
}

/* ---------- PWA: install prompt, updates, offline status ---------- */

function setupInstallPrompt() {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    els.installBtn.hidden = false;
  });
  els.installBtn.addEventListener('click', async () => {
    if (!deferredInstallPrompt) {
      return;
    }
    deferredInstallPrompt.prompt();
    try {
      await deferredInstallPrompt.userChoice;
    } catch {
      // ignore
    }
    deferredInstallPrompt = null;
    els.installBtn.hidden = true;
  });
  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    els.installBtn.hidden = true;
  });
  if (window.matchMedia?.('(display-mode: standalone)').matches) {
    els.installBtn.hidden = true;
  }
}

function updateOnlineStatus() {
  document.body.classList.toggle('offline', !navigator.onLine);
}

function bindOnlineStatus() {
  updateOnlineStatus();
  window.addEventListener('offline', () => {
    updateOnlineStatus();
    showToast(t('status.offline'));
  });
  window.addEventListener('online', () => {
    updateOnlineStatus();
    showToast(t('status.online'));
  });
}

function setupPwa() {
  if (!('serviceWorker' in navigator)) {
    return;
  }
  const updateSW = registerSW({
    immediate: true,
    onNeedRefresh() {
      showToast(t('pwa.update'));
      setTimeout(() => updateSW(true), 1200);
    },
    onOfflineReady() {
      showToast(t('pwa.offlineReady'));
    },
    onRegisterError(error) {
      console.warn(PWA_REGISTER_ERROR, error);
    },
  });
}

/* ---------- Language (Greek / English) ---------- */

function updateLangButton() {
  const greek = getLang() === 'el';
  els.langBtn.textContent = greek ? 'EN' : 'ΕΛ';
  els.langBtn.title = t('lang.switch');
  els.langBtn.setAttribute('aria-label', t('lang.switch'));
  els.emptyLangBtn.textContent = greek ? 'English' : 'Ελληνικά';
  els.emptyLangBtn.setAttribute('aria-label', t('lang.switch'));
}

function applyTheme() {
  const resolved =
    themeMode === 'auto'
      ? window.matchMedia?.('(prefers-color-scheme: light)').matches
        ? 'light'
        : 'dark'
      : themeMode;
  document.documentElement.dataset.theme = resolved;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', resolved === 'light' ? '#f6f8fb' : '#0b1118');
  }
  updateThemeButton();
}

function updateThemeButton() {
  els.themeBtn.textContent = t(`theme.${themeMode}`);
  els.themeBtn.title = t('theme.title');
  els.themeBtn.setAttribute('aria-label', t('theme.title'));
}

function cycleTheme() {
  themeMode = THEME_MODES[(THEME_MODES.indexOf(themeMode) + 1) % THEME_MODES.length];
  try {
    localStorage.setItem(THEME_KEY, themeMode);
  } catch {
    // ignore
  }
  applyTheme();
}

function applyLanguage() {
  applyStaticTranslations();
  updateLangButton();
  updateThemeButton();
  updateCineButton();
  if (state.activeSeries >= 0) {
    const series = state.seriesList[state.activeSeries];
    if (series) {
      setStudyInfo(series);
    }
    renderOverlay();
  }
  state.mpr?.refreshLabels?.();
  updateMipLabel();
  if (state.mip) {
    fillMipPresetOptions();
    els.mipPresetSelect.value = state.mipPreset;
  }
  if (!els.sheet.hidden) {
    closeSheet();
  }
}

function toggleLanguage() {
  setLang(getLang() === 'el' ? 'en' : 'el');
  applyLanguage();
}

/* ---------- MPR (three-plane volume) ---------- */

function updateMprOverlays() {
  updateMeasureActions();
  if (!state.mpr) {
    return;
  }
  const cross = state.mpr.getCrosshair();
  const info = state.mpr.getVolumeInfo();
  const win = state.mpr.getWindow();
  els.counter.textContent = `${cross.z + 1} / ${info.slices}`;
  els.windowInfo.textContent = `W ${Math.round(win.width)}  L ${Math.round(win.level)}`;
  els.zoomInfo.textContent = 'MPR';
}

function teardownMpr() {
  state.mprToken++;
  if (!state.mpr) {
    document.body.classList.remove('mpr-mode');
    els.mprView.hidden = true;
    els.mprBtn.classList.remove('active');
    els.mprBtn.setAttribute('aria-pressed', 'false');
    return;
  }
  const mpr = state.mpr;
  state.mpr = null;
  const win = mpr.getWindow();
  const cross = mpr.getCrosshair();
  const invert = mpr.getInvert();
  mpr.destroy();
  els.mprView.hidden = true;
  document.body.classList.remove('mpr-mode');
  els.mprBtn.classList.remove('active');
  els.mprBtn.setAttribute('aria-pressed', 'false');
  state.gestures?.setEnabled(true);
  return { win, cross, invert };
}

function exitMpr(sync = true) {
  const snapshot = teardownMpr();
  if (sync && snapshot && state.activeSeries >= 0) {
    viewer.setWindow(snapshot.win.width, snapshot.win.level);
    viewer.setInvert(snapshot.invert);
    state.inverted = snapshot.invert;
    syncInvertButton();
    viewer.setSlice(snapshot.cross.z);
  }
  hideBusy();
  renderOverlay();
}

function enterMpr() {
  const series = state.seriesList[state.activeSeries];
  if (!series) {
    showToast(t('toast.noStudy'));
    return;
  }
  if (!canBuildVolume(series)) {
    showToast(t('toast.mprNeeds'));
    return;
  }
  stopCine();
  hideProbe();
  if (state.compare.active) {
    exitCompare();
  }
  if (state.mip) {
    teardownMip();
  }
  if (state.measureMode) {
    selectMode(Mode.SCROLL);
  }
  const token = ++state.mprToken;
  showBusy(t('busy.mpr', { pct: 0 }));
  state.inverted = viewer.getInvert();
  const initialWindow = viewer.getWindow();
  const startSlice = viewer.getState();

  loadVolume(series, {
    isCancelled: () => token !== state.mprToken,
    onProgress: (done, total) => {
      if (token === state.mprToken) {
        setBusyText(t('busy.mpr', { pct: Math.round((done / total) * 100) }));
      }
    },
  })
    .then((volume) => {
      if (token !== state.mprToken) {
        return;
      }
      state.mprDefaultWindow = series._defaultWindow ? { ...series._defaultWindow } : { ...initialWindow };
      els.mprView.hidden = false;
      document.body.classList.add('mpr-mode');
      els.mprBtn.classList.add('active');
      els.mprBtn.setAttribute('aria-pressed', 'true');
      state.mpr = createMprView({
        root: els.mprView,
        volume,
        window: initialWindow,
        invert: state.inverted,
        initialZ: startSlice.total > 1 ? startSlice.index : null,
        getMode: () => state.mode,
        getObliqueLabel: () => t('mpr.oblique'),
        onCrosshair: () => updateMprOverlays(),
        onWindowChange: () => updateMprOverlays(),
        onMeasureChange: () => updateMeasureActions(),
      });
      state.gestures?.setEnabled(false);
      hideBusy();
      updateMprOverlays();
    })
    .catch((error) => {
      if (token !== state.mprToken) {
        return;
      }
      hideBusy();
      if (String(error?.message) !== 'cancelled') {
        console.error(error);
        showToast(t('toast.mprFailed'));
      }
    });
}

/* ---------- 3D MIP view ---------- */

function updateMipOverlays() {
  if (!state.mip) {
    return;
  }
  const win = state.mip.getWindow();
  els.counter.textContent = '3D';
  els.windowInfo.textContent = `W ${Math.round(win.width)}  L ${Math.round(win.level)}`;
  els.zoomInfo.textContent = '3D';
}

// Each engine requests its own context type, so give every engine a fresh canvas element.
function resetMipCanvas() {
  const old = els.mipView.querySelector('canvas');
  if (!old) {
    return;
  }
  const fresh = document.createElement('canvas');
  fresh.id = old.id;
  old.replaceWith(fresh);
}

/* ---------- 3D presets & clip plane ---------- */

function currentSeriesIsCt() {
  return (state.seriesList[state.activeSeries]?.modality || '').toUpperCase() === 'CT';
}

function currentMipPresetIds() {
  return currentSeriesIsCt() ? MIP_PRESET_IDS : MR_PRESET_IDS;
}

// Sampled volume percentiles drive MR transfer functions without relying on arbitrary W/L.
function computeVolumeStats(volume) {
  const data = volume.data;
  const stride = Math.max(1, Math.floor(data.length / MR_STATS_STEP));
  const sample = [];
  for (let i = 0; i < data.length; i += stride) {
    sample.push(data[i]);
  }
  sample.sort((a, b) => a - b);
  const pick = (q) => sample[Math.min(sample.length - 1, Math.max(0, Math.floor(q * (sample.length - 1))))];
  return {
    p75: pick(0.75),
    p80: pick(0.8),
    p85: pick(0.85),
    p90: pick(0.9),
    p92: pick(0.92),
    p95: pick(0.95),
    p97: pick(0.97),
    p99: pick(0.99),
    max: sample[sample.length - 1],
  };
}

// CT presets are absolute Hounsfield ranges; MR presets use volume percentiles (fallback: display window).
function resolveMipPreset() {
  if (currentSeriesIsCt()) {
    return state.mipPreset === 'auto' ? null : MIP_PRESETS[state.mipPreset] ?? null;
  }
  const stats = state.mipVolume?.stats;
  if (stats) {
    if (state.mipPreset === 'auto') {
      return { low: stats.p85, high: stats.p99, opacity: 0.42, gamma: 0.55 };
    }
    if (state.mipPreset === 'soft') {
      return { low: stats.p75, high: stats.p97, opacity: 0.2, gamma: 0.6 };
    }
    if (state.mipPreset === 'bright') {
      return { low: stats.p90, high: stats.max, opacity: 0.5, gamma: 0.7 };
    }
    return null;
  }
  if (state.mipPreset === 'auto') {
    return null;
  }
  const relative = MR_PRESETS[state.mipPreset];
  if (!relative) {
    return null;
  }
  const series = state.seriesList[state.activeSeries];
  const base = series?._defaultWindow ?? state.mipDefaultWindow ?? state.mipWindow ?? { width: 400, level: 40 };
  const low = base.level - base.width / 2;
  return {
    low: low + relative.low * base.width,
    high: low + relative.high * base.width,
    opacity: relative.opacity,
  };
}

function fillMipPresetOptions() {
  const modality = (state.seriesList[state.activeSeries]?.modality || '').toUpperCase();
  const mode = modality === 'CT' ? 'ct' : 'mr';
  const select = els.mipPresetSelect;
  if (select.dataset.mode === mode && select.dataset.lang === getLang()) {
    return;
  }
  select.dataset.mode = mode;
  select.dataset.lang = getLang();
  select.replaceChildren();
  for (const id of mode === 'ct' ? MIP_PRESET_IDS : MR_PRESET_IDS) {
    const option = document.createElement('option');
    option.value = id;
    option.textContent = t(`mip.preset.${id}`);
    select.append(option);
  }
}

function syncMipTools() {
  const modality = (state.seriesList[state.activeSeries]?.modality || '').toUpperCase();
  els.mipPresetSelect.hidden = modality !== 'CT' && modality !== 'MR';
  fillMipPresetOptions();
  if (!currentMipPresetIds().includes(state.mipPreset)) {
    state.mipPreset = 'auto';
  }
  els.mipPresetSelect.value = state.mipPreset;
  const cut = Math.round(state.mipClip.cut * 100);
  els.mipClipRange.value = String(cut);
  els.mipClipValue.textContent = `${cut}%`;
  els.mipClipAxis.textContent = CLIP_AXIS_LABELS[state.mipClip.axis];
  els.mipClipBtn.classList.toggle('active', cut > 0);
  const slabPercent = Math.round(state.mipSlab * 100);
  els.mipSlabRange.value = String(slabPercent);
  els.mipSlabValue.textContent = `${slabPercent}%`;
  const engine = state.mip?.engine ?? mipEngine;
  const style = state.mip?.getStyle?.() ?? state.mipStyle;
  const showSlab = engine !== 'mesh' && style === 'mip';
  els.mipSlabBtn.hidden = !showSlab;
  els.mipSlabBtn.classList.toggle('active', showSlab && slabPercent < 100);
  if (!showSlab) {
    els.mipSlabPanel.hidden = true;
  }
}

function resetMipTools() {
  state.mipPreset = 'auto';
  state.mipClip = { axis: 2, cut: 0 };
  state.mipSlab = 1;
  els.mipClipPanel.hidden = true;
  els.mipSlabPanel.hidden = true;
  syncMipTools();
}

function teardownMip() {
  state.mipToken++;
  state.mipVolume = null;
  resetMipTools();
  if (!state.mip) {
    resetMipCanvas();
    document.body.classList.remove('mip-mode');
    els.mipView.hidden = true;
    els.mipBtn.classList.remove('active');
    els.mipBtn.setAttribute('aria-pressed', 'false');
    return undefined;
  }
  const mip = state.mip;
  state.mip = null;
  const snapshot = { win: mip.getWindow(), invert: mip.getInvert() };
  mip.destroy();
  resetMipCanvas();
  els.mipView.hidden = true;
  els.mipSpinBtn.classList.remove('active');
  document.body.classList.remove('mip-mode');
  els.mipBtn.classList.remove('active');
  els.mipBtn.setAttribute('aria-pressed', 'false');
  state.gestures?.setEnabled(true);
  return snapshot;
}

// Label reflects the active engine and, for the ray marchers, the current style.
function updateMipLabel() {
  const view = state.mip;
  const engine = view?.engine ?? mipEngine;
  if (engine === 'mesh') {
    els.mipLabel.textContent = t('mip.label.mesh');
    return;
  }
  const style = view?.getStyle?.() ?? state.mipStyle;
  els.mipLabel.textContent = style === 'volume' ? t('mip.label.volume') : t('mip.label.mip');
}

function createEngineView(engine, volume, windowValue, invert, style) {
  const callbacks = {
    getMode: () => state.mode,
    onWindowChange: () => updateMipOverlays(),
    onSpinChange: (active) => els.mipSpinBtn.classList.toggle('active', active),
    onStyleChange: (nextStyle) => {
      state.mipStyle = nextStyle;
      els.mipStyleBtn.textContent = nextStyle === 'volume' ? 'Volume' : 'MIP';
      updateMipLabel();
      syncMipTools();
    },
  };
  const initialPreset = resolveMipPreset();
  const initialClip = { ...state.mipClip };
  const initialProfile = currentSeriesIsCt() ? 'ct' : 'mr';
  if (engine === 'gpu') {
    return createGpuView({
      root: els.mipView,
      volume,
      window: windowValue,
      invert,
      initialStyle: style,
      initialPreset,
      initialClip,
      initialProfile,
      initialSlab: state.mipSlab,
      ...callbacks,
    });
  }
  if (engine === 'mesh') {
    return createMesh3dView({
      root: els.mipView,
      volume,
      window: windowValue,
      invert,
      initialPreset,
      initialClip,
      initialProfile,
      getMode: callbacks.getMode,
      onWindowChange: callbacks.onWindowChange,
      onSpinChange: callbacks.onSpinChange,
    });
  }
  return createMipView({
    root: els.mipView,
    volume,
    window: windowValue,
    invert,
    initialStyle: style,
    initialPreset,
    initialClip,
    initialProfile,
    initialSlab: state.mipSlab,
    ...callbacks,
  });
}

function mountMipEngine(engine) {
  const volume = state.mipVolume;
  if (!volume) {
    return false;
  }
  const prev = state.mip;
  const windowValue = prev ? prev.getWindow() : (state.mipWindow ?? { width: 400, level: 40 });
  const invert = prev ? prev.getInvert() : state.mipInvert;
  const style = prev?.getStyle?.() ?? state.mipStyle;
  if (prev) {
    prev.destroy();
    state.mip = null;
  }
  els.mipSpinBtn.classList.remove('active');
  resetMipCanvas();

  let view = null;
  try {
    view = createEngineView(engine, volume, windowValue, invert, style);
  } catch (error) {
    console.warn(error);
    view = null;
  }
  if (!view && engine !== 'classic') {
    showToast(t('toast.mipFailed'));
    mipEngine = 'classic';
    try {
      localStorage.setItem(MIP_ENGINE_KEY, mipEngine);
    } catch {
      // ignore
    }
    resetMipCanvas();
    view = createEngineView('classic', volume, windowValue, invert, style);
  }
  if (!view) {
    return false;
  }
  state.mip = view;
  state.mipWindow = view.getWindow();
  state.mipInvert = view.getInvert();
  state.mipStyle = view.getStyle?.() ?? style;
  const activeEngine = view.engine ?? mipEngine;
  els.mipStyleBtn.hidden = activeEngine === 'mesh';
  updateMipLabel();
  els.mipEngineSelect.value = activeEngine;
  syncMipTools();
  state.gestures?.setEnabled(false);
  updateMipOverlays();
  return true;
}

function exitMip(sync = true) {
  const snapshot = teardownMip();
  if (sync && snapshot && state.activeSeries >= 0) {
    viewer.setWindow(snapshot.win.width, snapshot.win.level);
    viewer.setInvert(snapshot.invert);
    state.inverted = snapshot.invert;
    syncInvertButton();
  }
  hideBusy();
  renderOverlay();
}

function enterMip() {
  const series = state.seriesList[state.activeSeries];
  if (!series) {
    showToast(t('toast.noStudy'));
    return;
  }
  if (!canBuildVolume(series)) {
    showToast(t('toast.mprNeeds'));
    return;
  }
  stopCine();
  hideProbe();
  if (state.compare.active) {
    exitCompare();
  }
  if (state.mpr) {
    teardownMpr();
  }
  if (state.measureMode) {
    selectMode(Mode.SCROLL);
  }
  const token = ++state.mipToken;
  showBusy(t('busy.mip', { pct: 0 }));
  state.inverted = viewer.getInvert();
  const initialWindow = viewer.getWindow();

  loadVolume(series, {
    isCancelled: () => token !== state.mipToken,
    onProgress: (done, total) => {
      if (token === state.mipToken) {
        setBusyText(t('busy.mip', { pct: Math.round((done / total) * 100) }));
      }
    },
  })
    .then((volume) => {
      if (token !== state.mipToken) {
        return;
      }
      volume.stats = computeVolumeStats(volume);
      state.mipDefaultWindow = series._defaultWindow ? { ...series._defaultWindow } : { ...initialWindow };
      state.mipVolume = volume;
      state.mipWindow = { ...initialWindow };
      state.mipInvert = state.inverted;
      // CT reads best as shaded volume; MR's arbitrary signal reads best as high-contrast MIP.
      state.mipStyle = currentSeriesIsCt() ? 'volume' : 'mip';
      resetMipTools();
      els.mipView.hidden = false;
      document.body.classList.add('mip-mode');
      els.mipBtn.classList.add('active');
      els.mipBtn.setAttribute('aria-pressed', 'true');
      if (!mountMipEngine(mipEngine)) {
        state.mipVolume = null;
        els.mipView.hidden = true;
        document.body.classList.remove('mip-mode');
        els.mipBtn.classList.remove('active');
        els.mipBtn.setAttribute('aria-pressed', 'false');
        hideBusy();
        showToast(t('toast.mipFailed'));
        return;
      }
      hideBusy();
      updateMipOverlays();
    })
    .catch((error) => {
      if (token !== state.mipToken) {
        return;
      }
      hideBusy();
      if (String(error?.message) !== 'cancelled') {
        console.error(error);
        showToast(t('toast.mipFailed'));
      }
    });
}

/* ---------- Export (PNG image + measurements JSON) ---------- */

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

// Records one full 360-degree spin of the active 3D canvas to a WebM file.
async function exportSpinVideo() {
  const view = state.mip;
  if (!view) {
    showToast(t('toast.videoNeeds3d'));
    return;
  }
  const canvas = view.getCanvas();
  if (typeof MediaRecorder === 'undefined' || typeof canvas.captureStream !== 'function') {
    showToast(t('toast.videoFailed'));
    return;
  }
  const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((type) =>
    MediaRecorder.isTypeSupported(type),
  );
  if (!mime) {
    showToast(t('toast.videoFailed'));
    return;
  }
  showToast(t('toast.videoRecording'));
  view.setSpin(true, (Math.PI * 2) / (SPIN_VIDEO_MS / 1000));
  // Let the first preview frame settle so the captured stream keeps one canvas size.
  const settleMs = 160;
  await new Promise((resolve) => setTimeout(resolve, settleMs));
  const stream = canvas.captureStream(VIDEO_FPS);
  const chunks = [];
  const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: VIDEO_BPS });
  recorder.ondataavailable = (event) => {
    if (event.data && event.data.size) {
      chunks.push(event.data);
    }
  };
  const stopped = new Promise((resolve) => {
    recorder.onstop = resolve;
  });
  recorder.start();
  await new Promise((resolve) => setTimeout(resolve, SPIN_VIDEO_MS - settleMs));
  recorder.stop();
  await stopped;
  stream.getTracks().forEach((track) => track.stop());
  if (state.mip === view) {
    view.setSpin(false);
  }
  if (!chunks.length) {
    showToast(t('toast.videoFailed'));
    return;
  }
  const series = state.seriesList[state.activeSeries];
  downloadBlob(new Blob(chunks, { type: 'video/webm' }), `dicom-3d-${series?.patientId || 'spin'}.webm`);
}

function surfaceMeshForExport() {
  const data = state.mip?.getMeshData?.();
  if (!data || !data.indices?.length) {
    showToast(t('toast.meshEmpty'));
    return null;
  }
  return data;
}

// Binary STL in millimetres from the exported indexed surface.
function exportSurfaceStl() {
  const mesh = surfaceMeshForExport();
  if (!mesh) {
    return;
  }
  const { positions, indices } = mesh;
  const tris = indices.length / 3;
  const s = meshExportScale;
  const buffer = new ArrayBuffer(84 + tris * 50);
  const view = new DataView(buffer);
  const header = `DICOM viewer surface (${s === 1 ? 'mm' : 'cm'})`;
  for (let i = 0; i < header.length && i < 79; i++) {
    view.setUint8(i, header.charCodeAt(i));
  }
  view.setUint32(80, tris, true);
  let offset = 84;
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t] * 3;
    const b = indices[t + 1] * 3;
    const c = indices[t + 2] * 3;
    const ax = positions[a] * s;
    const ay = positions[a + 1] * s;
    const az = positions[a + 2] * s;
    const bx = positions[b] * s;
    const by = positions[b + 1] * s;
    const bz = positions[b + 2] * s;
    const cx = positions[c] * s;
    const cy = positions[c + 1] * s;
    const cz = positions[c + 2] * s;
    const ux = bx - ax;
    const uy = by - ay;
    const uz = bz - az;
    const vx = cx - ax;
    const vy = cy - ay;
    const vz = cz - az;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    view.setFloat32(offset, nx, true);
    view.setFloat32(offset + 4, ny, true);
    view.setFloat32(offset + 8, nz, true);
    view.setFloat32(offset + 12, ax, true);
    view.setFloat32(offset + 16, ay, true);
    view.setFloat32(offset + 20, az, true);
    view.setFloat32(offset + 24, bx, true);
    view.setFloat32(offset + 28, by, true);
    view.setFloat32(offset + 32, bz, true);
    view.setFloat32(offset + 36, cx, true);
    view.setFloat32(offset + 40, cy, true);
    view.setFloat32(offset + 44, cz, true);
    view.setUint16(offset + 48, 0, true);
    offset += 50;
  }
  const series = state.seriesList[state.activeSeries];
  downloadBlob(
    new Blob([buffer], { type: 'model/stl' }),
    `dicom-3d-${series?.patientId || 'surface'}${s === 1 ? '' : '-cm'}.stl`,
  );
}

// Wavefront OBJ with shared vertices, smooth normals and outward faces.
function exportSurfaceObj() {
  const mesh = surfaceMeshForExport();
  if (!mesh) {
    return;
  }
  const { positions, normals, indices } = mesh;
  const s = meshExportScale;
  const lines = [`# DICOM viewer 3D surface (${s === 1 ? 'mm' : 'cm'})`, 'o surface'];
  for (let i = 0; i < positions.length; i += 3) {
    lines.push(`v ${(positions[i] * s).toFixed(3)} ${(positions[i + 1] * s).toFixed(3)} ${(positions[i + 2] * s).toFixed(3)}`);
  }
  for (let i = 0; i < normals.length; i += 3) {
    lines.push(`vn ${normals[i].toFixed(4)} ${normals[i + 1].toFixed(4)} ${normals[i + 2].toFixed(4)}`);
  }
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t] + 1;
    const b = indices[t + 1] + 1;
    const c = indices[t + 2] + 1;
    lines.push(`f ${a}//${a} ${b}//${b} ${c}//${c}`);
  }
  const series = state.seriesList[state.activeSeries];
  downloadBlob(
    new Blob([lines.join('\n')], { type: 'text/plain' }),
    `dicom-3d-${series?.patientId || 'surface'}${s === 1 ? '' : '-cm'}.obj`,
  );
}

function ellipsizeText(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) {
    return text;
  }
  let cut = text;
  while (cut.length > 4 && ctx.measureText(cut + '…').width > maxWidth) {
    cut = cut.slice(0, -1);
  }
  return cut + '…';
}

function composeExportCanvas(base) {
  const footerH = 56;
  const minWidth = 560;
  const width = Math.max(base.width, minWidth);
  const height = base.height + footerH;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(base, Math.round((width - base.width) / 2), 0);

  ctx.fillStyle = '#0b1118';
  ctx.fillRect(0, base.height, width, footerH);
  ctx.fillStyle = '#2dd4bf';
  ctx.fillRect(0, base.height, width, 2);

  const series = state.seriesList[state.activeSeries];
  const win = state.mpr
    ? state.mpr.getWindow()
    : state.mip
      ? state.mip.getWindow()
      : viewer.getWindow();
  const sliceInfo = state.mpr
    ? `MPR · Z ${state.mpr.getCrosshair().z + 1}/${state.mpr.getVolumeInfo().slices}`
    : state.mip
      ? '3D MIP'
      : `${viewer.getState().index + 1}/${viewer.getState().total}`;
  const line1 = [series?.patientName, formatDate(series?.studyDate), series?.patientId && `ID ${series.patientId}`]
    .filter(Boolean)
    .join(' · ');
  const line2 = [
    series?.modality,
    series?.description,
    sliceInfo,
    `W ${Math.round(win.width)} L ${Math.round(win.level)}`,
  ]
    .filter(Boolean)
    .join(' · ');

  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#e6edf5';
  ctx.font = '600 15px system-ui, sans-serif';
  ctx.fillText(ellipsizeText(ctx, line1, width - 24), 12, base.height + 18);
  ctx.fillStyle = '#8ea0b5';
  ctx.font = '13px system-ui, sans-serif';
  ctx.fillText(ellipsizeText(ctx, line2, width - 24), 12, base.height + 39);
  return canvas;
}

function mprExportCanvas() {
  const cells = [...els.mprView.querySelectorAll('.mpr-cell')]
    .map((cell) => ({
      canvas: cell.querySelector('canvas'),
      label: cell.querySelector('.mpr-label')?.textContent || '',
    }))
    .filter((item) => item.canvas && item.canvas.width > 0);
  if (!cells.length) {
    return null;
  }
  const gap = 4;
  const width = cells.reduce((sum, item) => sum + item.canvas.width, 0) + gap * (cells.length - 1);
  const height = Math.max(...cells.map((item) => item.canvas.height));
  const out = document.createElement('canvas');
  out.width = width;
  out.height = height;
  const ctx = out.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, width, height);
  const fontSize = Math.max(16, Math.round(height * 0.028));
  let x = 0;
  for (const item of cells) {
    ctx.drawImage(item.canvas, x, Math.round((height - item.canvas.height) / 2));
    if (item.label) {
      ctx.font = `700 ${fontSize}px system-ui, sans-serif`;
      ctx.fillStyle = '#2dd4bf';
      ctx.textBaseline = 'top';
      ctx.fillText(item.label, x + 10, 8);
    }
    x += item.canvas.width + gap;
  }
  return out;
}

// Map continuous image pixel indices -> exported canvas pixels (rotation/flip aware).
function createExportMapper(plane, presentation) {
  const { columns, rows } = plane;
  const angle = presentation.rotation;
  const swap = angle === 90 || angle === 270;
  const outW = swap ? rows : columns;
  const outH = swap ? columns : rows;
  const rad = (angle * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const fx = presentation.flipHorizontal ? -1 : 1;
  const fy = presentation.flipVertical ? -1 : 1;
  return (i, j) => {
    const dx = (i / columns - 0.5) * fx;
    const dy = (j / rows - 0.5) * fy;
    const rx = dx * cos - dy * sin;
    const ry = dx * sin + dy * cos;
    return [(rx + 0.5) * outW, (ry + 0.5) * outH];
  };
}

// Burn measurements and ROI statistics into the exported slice.
function drawBaseAnnotations(base) {
  const plane = viewer.getImagePlane();
  if (!plane) {
    return;
  }
  const map = createExportMapper(plane, viewer.getViewPresentation());
  const ctx = base.getContext('2d');
  const unit = Math.max(1.5, base.width / 260);
  const dotR = unit * 2.4;
  const fontSize = Math.max(14, Math.round(base.width / 30));
  const imageId = viewer.getCurrentImageId();

  const line = (a, b) => {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.strokeStyle = 'rgba(0,0,0,.55)';
    ctx.lineWidth = unit * 2;
    ctx.stroke();
    ctx.strokeStyle = '#2dd4bf';
    ctx.lineWidth = unit;
    ctx.stroke();
    ctx.restore();
  };
  const dot = (p) => {
    ctx.save();
    ctx.beginPath();
    ctx.arc(p[0], p[1], dotR, 0, Math.PI * 2);
    ctx.fillStyle = '#2dd4bf';
    ctx.fill();
    ctx.lineWidth = unit * 0.7;
    ctx.strokeStyle = '#000';
    ctx.stroke();
    ctx.restore();
  };
  const label = (x, y, text) => {
    ctx.save();
    ctx.font = `600 ${fontSize}px system-ui, sans-serif`;
    const w = ctx.measureText(text).width + fontSize * 0.8;
    const h = fontSize * 1.55;
    const lx = Math.min(Math.max(4, x - w / 2), Math.max(4, base.width - w - 4));
    const ly = Math.min(Math.max(4, y - h - 4), Math.max(4, base.height - h - 4));
    ctx.fillStyle = 'rgba(11,17,24,.88)';
    ctx.strokeStyle = 'rgba(45,212,191,.6)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(lx, ly, w, h, 5);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#e6edf5';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, lx + w / 2, ly + h / 2);
    ctx.restore();
  };
  const pointToCanvas = (world) => {
    const index = viewer.worldToImageIndex(world);
    return index ? map(index[0], index[1]) : null;
  };

  for (const measurement of state.measurements) {
    if (measurement.imageId !== imageId) {
      continue;
    }
    const pts = measurement.points.map(pointToCanvas);
    if (pts.some((p) => !p)) {
      continue;
    }
    if (measurement.type === 'distance') {
      line(pts[0], pts[1]);
      dot(pts[0]);
      dot(pts[1]);
      label((pts[0][0] + pts[1][0]) / 2, (pts[0][1] + pts[1][1]) / 2, measurement.text);
    } else {
      line(pts[1], pts[0]);
      line(pts[1], pts[2]);
      for (const p of pts) {
        dot(p);
      }
      label(pts[1][0], pts[1][1], measurement.text);
    }
  }

  for (const roi of state.rois) {
    if (roi.imageId !== imageId) {
      continue;
    }
    const rx = roi.rx ?? roi.radius ?? 1;
    const ry = roi.ry ?? roi.radius ?? rx;
    const center = map(roi.cx, roi.cy);
    const xEdge = map(roi.cx + rx, roi.cy);
    const yEdge = map(roi.cx, roi.cy + ry);
    const vx = [xEdge[0] - center[0], xEdge[1] - center[1]];
    const vy = [yEdge[0] - center[0], yEdge[1] - center[1]];
    const radiusX = Math.hypot(vx[0], vx[1]);
    const radiusY = Math.hypot(vy[0], vy[1]);
    if (!Number.isFinite(radiusX) || !Number.isFinite(radiusY) || radiusX < 1 || radiusY < 1) {
      continue;
    }
    const rotation = Math.atan2(vx[1], vx[0]);
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(center[0], center[1], radiusX, radiusY, rotation, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(45,212,191,0.08)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,.55)';
    ctx.lineWidth = unit * 2;
    ctx.stroke();
    ctx.strokeStyle = '#2dd4bf';
    ctx.lineWidth = unit;
    ctx.stroke();
    ctx.restore();
    const extent = Math.max(radiusX, radiusY);
    const unitText = roi.stats.unit ? ` ${roi.stats.unit}` : '';
    label(
      center[0],
      center[1] - extent - fontSize * 0.2,
      `ROI ${roi.stats.mean.toFixed(0)}${unitText} ± ${roi.stats.sd.toFixed(0)}`,
    );
    label(
      center[0],
      center[1] - extent - fontSize * 1.8,
      `min ${roi.stats.min.toFixed(0)} · max ${roi.stats.max.toFixed(0)} · ${roi.stats.areaCm2.toFixed(2)} cm²`,
    );
  }
}

function buildExportPng() {
  return new Promise((resolve) => {
    let base = null;
    let prefix = 'dicom';
    if (state.mpr) {
      base = mprExportCanvas();
      prefix = 'dicom_mpr';
    } else if (state.mip) {
      base = state.mip.getCanvas();
      prefix = 'dicom_3d';
    } else {
      const original = viewer.renderCurrentSliceCanvas();
      if (!original) {
        resolve(null);
        return;
      }
      base = document.createElement('canvas');
      base.width = original.width;
      base.height = original.height;
      base.getContext('2d').drawImage(original, 0, 0);
      drawBaseAnnotations(base);
    }
    if (!base) {
      resolve(null);
      return;
    }
    const composed = composeExportCanvas(base);
    const series = state.seriesList[state.activeSeries];
    const stamp = (series?.studyDate || '').replace(/[^\d]/g, '') || 'export';
    const viewTag = state.mpr
      ? `z${state.mpr.getCrosshair().z + 1}`
      : state.mip
        ? '3d'
        : `s${viewer.getState().index + 1}`;
    composed.toBlob((blob) => {
      if (!blob) {
        resolve(null);
        return;
      }
      resolve({ blob, filename: `${prefix}_${stamp}_${viewTag}.png` });
    }, 'image/png');
  });
}

async function exportImagePng() {
  const result = await buildExportPng();
  if (!result) {
    showToast(t('export.error'));
    return;
  }
  downloadBlob(result.blob, result.filename);
}

async function shareImagePng() {
  const result = await buildExportPng();
  if (!result) {
    showToast(t('export.error'));
    return;
  }
  const file = new File([result.blob], result.filename, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: 'DICOM image' });
      return;
    } catch (error) {
      if (error?.name === 'AbortError') {
        return;
      }
    }
  }
  downloadBlob(result.blob, result.filename);
}

function collectMeasurements() {
  if (state.mpr) {
    return state.mpr.getMeasurements().map((m) => ({ ...m, view: 'MPR' }));
  }
  return state.measurements.map((m) => ({
    type: m.type,
    view: 'stack',
    imageId: m.imageId,
    text: m.text,
    points: m.points,
  }));
}

function buildMeasurementsPayload() {
  const measurements = collectMeasurements();
  const rois = state.mpr ? [] : state.rois;
  const series = state.seriesList[state.activeSeries];
  return {
    exportedAt: new Date().toISOString(),
    patient: series?.patientName || '',
    patientId: series?.patientId || '',
    studyDate: series?.studyDate || '',
    studyDescription: series?.studyDescription || '',
    series: { modality: series?.modality || '', description: series?.description || '' },
    view: state.mpr ? 'MPR' : state.mip ? '3D MIP' : 'stack',
    notes: loadExamNotes(series),
    measurements: measurements.map((m) => ({
      type: m.type,
      value: m.text,
      plane: m.plane,
      slice: m.slice,
      imageId: m.imageId,
      sliceIndex: m.imageId ? (series?.imageIds?.indexOf(m.imageId) ?? null) : null,
      points: m.points,
    })),
    rois: rois.map((roi) => ({
      imageId: roi.imageId,
      sliceIndex: series?.imageIds?.indexOf(roi.imageId) ?? null,
      center: { x: Number(roi.cx.toFixed(2)), y: Number(roi.cy.toFixed(2)) },
      rxPx: Number((roi.rx ?? roi.radius ?? 1).toFixed(2)),
      ryPx: Number((roi.ry ?? roi.radius ?? roi.rx ?? 1).toFixed(2)),
      ...roi.stats,
    })),
  };
}

function exportMeasurementsJson() {
  const payload = buildMeasurementsPayload();
  if (!payload.measurements.length && !payload.rois.length) {
    showToast(t('export.noMeasurements'));
    return;
  }
  recordTimeline(state.seriesList[state.activeSeries], payload.measurements);
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const stamp = (payload.studyDate || '').replace(/[^\d]/g, '') || 'export';
  downloadBlob(blob, `dicom_measurements_${stamp}.json`);
}

// ZIP bundle for a doctor visit: annotated image + measurements JSON + notes + readme.
async function exportDoctorPackage() {
  const result = await buildExportPng();
  if (!result) {
    showToast(t('toast.packageEmpty'));
    return;
  }
  const series = state.seriesList[state.activeSeries];
  const payload = buildMeasurementsPayload();
  recordTimeline(series, payload.measurements);
  const notes = loadExamNotes(series);
  const readme = [
    t('report.title'),
    `${series?.patientName ?? ''} ${series?.patientId ?? ''}`.trim(),
    [formatDate(series?.studyDate), series?.modality, series?.description].filter(Boolean).join(' · '),
    '',
    `${t('info.notes')}:`,
    notes || '—',
    '',
    t('report.disclaimer'),
  ].join('\n');
  const files = {
    [result.filename]: new Uint8Array(await result.blob.arrayBuffer()),
    'measurements.json': strToU8(JSON.stringify(payload, null, 2)),
    'notes.txt': strToU8(notes || ''),
    'README.txt': strToU8(readme),
  };
  const zipped = zipSync(files);
  const stamp = (series?.studyDate || '').replace(/[^\d]/g, '') || 'export';
  downloadBlob(new Blob([zipped], { type: 'application/zip' }), `dicom_package_${stamp}.zip`);
}

// Printable summary (patient/series info + annotated image + measurements table).
async function printReport() {
  const series = state.seriesList[state.activeSeries];
  if (!series) {
    showToast(t('toast.noStudy'));
    return;
  }
  const result = await buildExportPng();
  const imageUrl = result ? URL.createObjectURL(result.blob) : '';
  const esc = (value) =>
    String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const infoPairs = [
    [t('info.patient'), series.patientName],
    [t('info.id'), series.patientId],
    [t('info.date'), formatDate(series.studyDate)],
    [t('info.study'), series.studyDescription],
    [t('info.modality'), series.modality],
    [t('info.series'), series.description],
    [t('info.images'), series.imageCount],
    [t('info.matrix'), series.columns && series.rows ? `${series.columns} × ${series.rows}` : ''],
    [t('info.thickness'), series.sliceThickness ? `${series.sliceThickness} mm` : ''],
    [t('info.tr'), series.repetitionTime ? `${series.repetitionTime} ms` : ''],
    [t('info.te'), series.echoTime ? `${series.echoTime} ms` : ''],
    [t('info.field'), series.fieldStrength ? `${series.fieldStrength} T` : ''],
    [t('info.kvp'), series.kvp ? `${series.kvp} kV` : ''],
    [t('info.kernel'), series.kernel],
    [t('info.scanner'), [series.manufacturer, series.model].filter(Boolean).join(' ')],
  ].filter(([, value]) => value !== undefined && value !== null && value !== '');

  const rows = [];
  for (const m of collectMeasurements()) {
    const slice = m.plane
      ? `${t(`plane.${m.plane}`)} · ${t('measure.slice', { n: m.slice + 1 })}`
      : series.imageIds?.indexOf(m.imageId) >= 0
        ? t('measure.slice', { n: series.imageIds.indexOf(m.imageId) + 1 })
        : '';
    rows.push([t(`measure.${m.type}`), m.text, slice]);
  }
  if (!state.mpr) {
    for (const roi of state.rois) {
      const sliceIndex = series.imageIds?.indexOf(roi.imageId) ?? -1;
      const unitText = roi.stats.unit ? ` ${roi.stats.unit}` : '';
      rows.push([
        t('measure.roi'),
        `${roi.stats.mean.toFixed(0)}${unitText} ± ${roi.stats.sd.toFixed(0)} · min ${roi.stats.min.toFixed(0)} · max ${roi.stats.max.toFixed(0)} · ${roi.stats.areaCm2.toFixed(2)} cm²`,
        sliceIndex >= 0 ? t('measure.slice', { n: sliceIndex + 1 }) : '',
      ]);
    }
  }

  const infoHtml = infoPairs
    .map(([key, value]) => `<div><b>${esc(key)}</b><span>${esc(value)}</span></div>`)
    .join('');
  const tableHtml = rows.length
    ? `<table><tbody>${rows
        .map((row) => `<tr>${row.map((cell, index) => (index === 1 ? `<td><strong>${esc(cell)}</strong></td>` : `<td>${esc(cell)}</td>`)).join('')}</tr>`)
        .join('')}</tbody></table>`
    : `<p class="empty">${esc(t('report.empty'))}</p>`;
  const notes = loadExamNotes(series);
  const notesHtml = notes ? `<h2>${esc(t('info.notes'))}</h2><p>${esc(notes)}</p>` : '';
  const generated = new Date().toLocaleString(getLang() === 'el' ? 'el-GR' : 'en-GB');
  const html = `<!doctype html><html lang="${getLang()}"><head><meta charset="utf-8"><title>${esc(t('report.title'))}</title><style>
    body{font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;color:#111827;margin:0;padding:16px;}
    h1{font-size:20px;margin:0 0 10px;} h2{font-size:15px;margin:16px 0 6px;}
    .meta{display:grid;grid-template-columns:1fr 1fr;gap:4px 16px;font-size:12px;margin-bottom:12px;}
    .meta div{display:flex;gap:8px;} .meta b{color:#4b5563;font-weight:600;min-width:108px;}
    .shot{width:100%;text-align:center;margin:10px 0;} .shot img{max-width:100%;max-height:15cm;object-fit:contain;border:1px solid #d1d5db;}
    table{width:100%;border-collapse:collapse;font-size:12px;} td{padding:5px 6px;border-bottom:1px solid #e5e7eb;}
    .empty{font-size:12px;color:#6b7280;} .foot{margin-top:16px;font-size:10px;color:#6b7280;}
    @media print{body{padding:0} .shot img{max-height:14cm;}}
  </style></head><body>
    <h1>${esc(t('report.title'))}</h1>
    <div class="meta">${infoHtml}</div>
    ${imageUrl ? `<div class="shot"><img src="${imageUrl}" alt=""></div>` : ''}
    <h2>${esc(t('report.measurements'))}</h2>
    ${tableHtml}
    ${notesHtml}
    <p class="foot">${esc(t('report.disclaimer'))} · ${esc(t('report.generated'))}: ${esc(generated)}</p>
  </body></html>`;

  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
  document.body.append(frame);
  await new Promise((resolve) => {
    frame.onload = resolve;
    frame.srcdoc = html;
  });
  const img = frame.contentDocument?.querySelector('img');
  if (img && !img.complete) {
    await new Promise((resolve) => {
      img.onload = resolve;
      img.onerror = resolve;
      setTimeout(resolve, 1500);
    });
  }
  frame.contentWindow?.focus();
  frame.contentWindow?.print();
  setTimeout(() => {
    if (imageUrl) {
      URL.revokeObjectURL(imageUrl);
    }
    frame.remove();
  }, 60000);
}

function openExportSheet() {
  if (state.activeSeries < 0) {
    showToast(t('toast.noStudy'));
    return;
  }
  openSheet(t('export.sheet'), (body) => {
    const wrap = document.createElement('div');
    wrap.className = 'open-menu';

    const png = document.createElement('button');
    png.type = 'button';
    png.id = 'export-png-btn';
    png.className = 'primary-btn';
    png.textContent = t('export.png');
    png.addEventListener('click', () => {
      closeSheet();
      try {
        exportImagePng();
      } catch (error) {
        console.error(error);
        showToast(t('export.error'));
      }
    });

    const json = document.createElement('button');
    json.type = 'button';
    json.id = 'export-json-btn';
    json.className = 'ghost-btn';
    json.textContent = t('export.json');
    json.addEventListener('click', () => {
      closeSheet();
      try {
        exportMeasurementsJson();
      } catch (error) {
        console.error(error);
        showToast(t('export.error'));
      }
    });
    const print = document.createElement('button');
    print.type = 'button';
    print.id = 'export-print-btn';
    print.className = 'ghost-btn';
    print.textContent = t('export.print');
    print.addEventListener('click', () => {
      closeSheet();
      printReport().catch((error) => {
        console.error(error);
        showToast(t('export.error'));
      });
    });
    wrap.append(png, json, print);
    const pack = document.createElement('button');
    pack.type = 'button';
    pack.id = 'export-package-btn';
    pack.className = 'ghost-btn';
    pack.textContent = t('export.package');
    pack.addEventListener('click', () => {
      closeSheet();
      exportDoctorPackage().catch((error) => {
        console.error(error);
        showToast(t('export.error'));
      });
    });
    const timeline = document.createElement('button');
    timeline.type = 'button';
    timeline.id = 'export-timeline-btn';
    timeline.className = 'ghost-btn';
    timeline.textContent = t('export.timeline');
    timeline.addEventListener('click', openTimelineSheet);
    wrap.append(pack, timeline);

    if (state.mip) {
      const video = document.createElement('button');
      video.type = 'button';
      video.id = 'export-video-btn';
      video.className = 'ghost-btn';
      video.textContent = t('export.video');
      video.addEventListener('click', () => {
        closeSheet();
        exportSpinVideo().catch((error) => {
          console.error(error);
          showToast(t('toast.videoFailed'));
        });
      });
      wrap.append(video);
    }

    if (state.mip?.engine === 'mesh') {
      const unitLabel = document.createElement('label');
      unitLabel.className = 'export-unit';
      unitLabel.textContent = t('export.unit');
      const unitSelect = document.createElement('select');
      unitSelect.id = 'export-unit-select';
      for (const unit of ['mm', 'cm']) {
        const option = document.createElement('option');
        option.value = unit;
        option.textContent = unit;
        unitSelect.append(option);
      }
      unitLabel.append(unitSelect);
      wrap.append(unitLabel);
      for (const [id, labelKey, handler] of [
        ['export-stl-btn', 'export.stl', exportSurfaceStl],
        ['export-obj-btn', 'export.obj', exportSurfaceObj],
      ]) {
        const meshBtn = document.createElement('button');
        meshBtn.type = 'button';
        meshBtn.id = id;
        meshBtn.className = 'ghost-btn';
        meshBtn.textContent = t(labelKey);
        meshBtn.addEventListener('click', () => {
          meshExportScale = unitSelect.value === 'cm' ? 0.1 : 1;
          closeSheet();
          try {
            handler();
          } catch (error) {
            console.error(error);
            showToast(t('export.error'));
          }
        });
        wrap.append(meshBtn);
      }
    }

    if (typeof navigator.share === 'function') {
      const share = document.createElement('button');
      share.type = 'button';
      share.id = 'export-share-btn';
      share.className = 'ghost-btn';
      share.textContent = t('export.share');
      share.addEventListener('click', () => {
        closeSheet();
        shareImagePng().catch((error) => {
          console.error(error);
          showToast(t('export.error'));
        });
      });
      wrap.append(share);
    }

    const hint = document.createElement('p');
    hint.className = 'open-hint';
    const active = state.seriesList[state.activeSeries];
    const hasPatientInfo = Boolean(active?.patientName || active?.patientId);
    hint.textContent = hasPatientInfo ? `${t('export.hint')} ${t('export.patientWarn')}` : t('export.hint');
    wrap.append(hint);
    body.append(wrap);
  });
}

/* ---------- PACS / DICOMweb (QIDO-RS + WADO-RS) ---------- */

const PACS_STORAGE_KEY = 'dicomViewerPacsUrl';

function dicomJsonFirst(item, tag) {
  const value = item?.[tag]?.Value;
  if (!Array.isArray(value) || !value.length) {
    return undefined;
  }
  const first = value[0];
  if (first && typeof first === 'object') {
    return 'Alphabetic' in first ? first.Alphabetic : undefined;
  }
  return first;
}

function prettyDicomName(raw) {
  const text = String(raw ?? '');
  return text.split('^').filter(Boolean).join(' ') || text;
}

function pacsHeaders() {
  return pacsAuthHeader ? { Authorization: pacsAuthHeader } : {};
}

function applyPacsAuth(raw) {
  const value = String(raw ?? '').trim();
  if (!value) {
    pacsAuthHeader = '';
    viewer.setAuthHeaders({});
    try {
      sessionStorage.removeItem(PACS_TOKEN_KEY);
    } catch {
      // ignore
    }
    return;
  }
  pacsAuthHeader = /^(Bearer|Basic)\s+/i.test(value) ? value : `Bearer ${value}`;
  try {
    sessionStorage.setItem(PACS_TOKEN_KEY, value);
  } catch {
    // ignore
  }
  viewer.setAuthHeaders({ Authorization: pacsAuthHeader });
}

function loadPacsHistory() {
  try {
    const list = JSON.parse(localStorage.getItem(PACS_HISTORY_KEY) || '[]');
    return Array.isArray(list) ? list.filter((item) => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

function savePacsHistory(url) {
  const list = [url, ...loadPacsHistory().filter((item) => item !== url)].slice(0, PACS_HISTORY_MAX);
  try {
    localStorage.setItem(PACS_HISTORY_KEY, JSON.stringify(list));
  } catch {
    // ignore
  }
  return list;
}

const PACS_TIMEOUT_MS = 20000;

async function fetchDicomJson(url, extraHeaders = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PACS_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      headers: { Accept: 'application/dicom+json, application/json', ...extraHeaders },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

function pacsErrorText(error) {
  const message = String(error?.message ?? error ?? '');
  if (/\b(401|403)\b/.test(message)) {
    return t('pacs.authError');
  }
  if (error?.name === 'AbortError') {
    return t('pacs.timeout');
  }
  return t('pacs.error');
}

function openPacsSheet() {
  openSheet(t('pacs.sheet'), (body) => {
    const wrap = document.createElement('div');
    wrap.className = 'open-menu';

    const input = document.createElement('input');
    input.id = 'pacs-url';
    input.type = 'url';
    input.placeholder = 'https://server/dicomweb';
    input.autocomplete = 'off';
    try {
      input.value = localStorage.getItem(PACS_STORAGE_KEY) || '';
    } catch {
      // storage unavailable
    }

    const tokenInput = document.createElement('input');
    tokenInput.id = 'pacs-token';
    tokenInput.type = 'password';
    tokenInput.placeholder = t('pacs.tokenPlaceholder');
    tokenInput.autocomplete = 'off';
    try {
      tokenInput.value = sessionStorage.getItem(PACS_TOKEN_KEY) || '';
    } catch {
      // ignore
    }

    const connect = document.createElement('button');
    connect.type = 'button';
    connect.id = 'pacs-connect-btn';
    connect.className = 'primary-btn';
    connect.textContent = t('pacs.connect');

    const historyBox = document.createElement('div');
    historyBox.className = 'pacs-history';
    const renderHistory = () => {
      historyBox.replaceChildren();
      for (const url of loadPacsHistory()) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'pacs-item';
        chip.textContent = url;
        chip.addEventListener('click', () => {
          input.value = url;
          input.focus();
        });
        historyBox.append(chip);
      }
    };
    renderHistory();

    const hint = document.createElement('p');
    hint.className = 'open-hint';
    hint.textContent = t('pacs.hint');

    const status = document.createElement('p');
    status.className = 'pacs-status';

    const list = document.createElement('div');
    list.className = 'pacs-list';

    wrap.append(input, tokenInput, connect, historyBox, hint, status, list);
    body.append(wrap);

    connect.addEventListener('click', async () => {
      const base = input.value.trim().replace(/\/+$/, '');
      if (!base) {
        input.focus();
        return;
      }
      try {
        localStorage.setItem(PACS_STORAGE_KEY, base);
      } catch {
        // ignore
      }
      applyPacsAuth(tokenInput.value);
      status.textContent = t('pacs.loadingStudies');
      list.replaceChildren();
      connect.disabled = true;
      try {
        const studies = await fetchDicomJson(`${base}/studies?limit=100`, pacsHeaders());
        status.textContent = '';
        savePacsHistory(base);
        renderHistory();
        renderPacsStudies(list, base, Array.isArray(studies) ? studies : []);
      } catch (error) {
        console.warn(error);
        status.textContent = pacsErrorText(error);
      } finally {
        connect.disabled = false;
      }
    });

    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        connect.click();
      }
    });
  });
}

function renderPacsStudies(list, base, studies) {
  list.replaceChildren();
  if (!studies.length) {
    const empty = document.createElement('p');
    empty.className = 'pacs-status';
    empty.textContent = t('pacs.noStudies');
    list.append(empty);
    return;
  }
  for (const study of studies) {
    const uid = dicomJsonFirst(study, '0020000D');
    if (!uid) {
      continue;
    }
    const date = formatDate(String(dicomJsonFirst(study, '00080020') || ''));
    const patient = prettyDicomName(dicomJsonFirst(study, '00100010'));
    const description = String(dicomJsonFirst(study, '00081030') || '');
    const modalities = Array.isArray(study?.['00080061']?.Value) ? study['00080061'].Value.join('/') : '';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'pacs-item';
    button.textContent = [date, modalities, patient, description].filter(Boolean).join(' · ') || uid;
    button.addEventListener('click', () => loadPacsSeries(list, base, study, uid));
    list.append(button);
  }
}

async function loadPacsSeries(list, base, study, studyUID) {
  list.replaceChildren();
  const loading = document.createElement('p');
  loading.className = 'pacs-status';
  loading.textContent = t('pacs.loadingStudies');
  list.append(loading);

  try {
    const seriesList = await fetchDicomJson(`${base}/studies/${encodeURIComponent(studyUID)}/series`, pacsHeaders());
    list.replaceChildren();
    const back = document.createElement('button');
    back.type = 'button';
    back.className = 'ghost-btn';
    back.textContent = t('pacs.back');
    back.addEventListener('click', () => document.getElementById('pacs-connect-btn')?.click());
    list.append(back);

    if (!Array.isArray(seriesList) || !seriesList.length) {
      const empty = document.createElement('p');
      empty.className = 'pacs-status';
      empty.textContent = t('pacs.seriesEmpty');
      list.append(empty);
      return;
    }

    const loadAll = document.createElement('button');
    loadAll.type = 'button';
    loadAll.id = 'pacs-load-study-btn';
    loadAll.className = 'ghost-btn';
    loadAll.textContent = t('pacs.loadStudy');
    loadAll.addEventListener('click', () => openRemoteStudy(base, study, studyUID, seriesList));
    list.append(loadAll);

    for (const item of seriesList) {
      const uid = dicomJsonFirst(item, '0020000E');
      if (!uid) {
        continue;
      }
      const modality = String(dicomJsonFirst(item, '00080060') || '');
      const description = String(dicomJsonFirst(item, '0008103E') || '');
      const count = dicomJsonFirst(item, '00201209') ?? '';
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'pacs-item';
      button.textContent = [modality, description, count ? `(${count})` : ''].filter(Boolean).join(' ') || uid;
      button.addEventListener('click', () => openRemoteSeries(base, study, item, studyUID, uid));
      list.append(button);
    }
  } catch (error) {
    console.warn(error);
    list.replaceChildren();
    const err = document.createElement('p');
    err.className = 'pacs-status';
    err.textContent = pacsErrorText(error);
    list.append(err);
  }
}

function remoteSeriesFromMetadata(base, studyMeta, seriesMeta, studyUID, seriesUID, metadata) {
  const instances = metadata
    .map((meta) => ({
      sop: dicomJsonFirst(meta, '00080018'),
      number: Number(dicomJsonFirst(meta, '00200013') ?? 0),
      frames: Math.max(1, Number(dicomJsonFirst(meta, '00280008') ?? 1) || 1),
      meta,
    }))
    .filter((inst) => inst.sop)
    .sort((a, b) => a.number - b.number);
  const imageIds = [];
  for (const inst of instances) {
    const url = `${base}/studies/${encodeURIComponent(studyUID)}/series/${encodeURIComponent(seriesUID)}/instances/${encodeURIComponent(inst.sop)}`;
    for (let frame = 1; frame <= inst.frames; frame++) {
      const imageId = `wadors:${url}/frames/${frame}`;
      imageIds.push(imageId);
      if (frame === 1) {
        wadors.metaDataManager.add(imageId, inst.meta);
      }
    }
  }
  const first = instances[0]?.meta || {};
  return {
    key: `remote|${seriesUID}`,
    studyUID,
    seriesUID,
    modality: String(dicomJsonFirst(seriesMeta, '00080060') || dicomJsonFirst(first, '00080060') || ''),
    description: String(dicomJsonFirst(seriesMeta, '0008103E') || dicomJsonFirst(first, '0008103E') || ''),
    seriesNumber: Number(dicomJsonFirst(seriesMeta, '00200011') ?? 0),
    studyDescription: String(dicomJsonFirst(studyMeta, '00081030') || dicomJsonFirst(first, '00081030') || ''),
    studyDate: String(dicomJsonFirst(studyMeta, '00080020') || dicomJsonFirst(first, '00080020') || ''),
    patientName: prettyDicomName(dicomJsonFirst(studyMeta, '00100010') || dicomJsonFirst(first, '00100010') || ''),
    patientId: String(dicomJsonFirst(studyMeta, '00100020') || dicomJsonFirst(first, '00100020') || ''),
    instances: [],
    imageIds,
    imageCount: imageIds.length,
    remote: true,
  };
}

async function buildRemoteSeries(base, studyMeta, seriesMeta, studyUID, seriesUID) {
  const metadata = await fetchDicomJson(
    `${base}/studies/${encodeURIComponent(studyUID)}/series/${encodeURIComponent(seriesUID)}/metadata`,
    pacsHeaders(),
  );
  if (!Array.isArray(metadata) || !metadata.length) {
    throw new Error('empty metadata');
  }
  const series = remoteSeriesFromMetadata(base, studyMeta, seriesMeta, studyUID, seriesUID, metadata);
  if (!series.imageIds.length) {
    throw new Error('no instances');
  }
  return series;
}

async function loadRemoteSeriesList(seriesList) {
  if (!seriesList.length) {
    throw new Error('no series');
  }
  state.activeSeries = -1;
  resetInteraction();
  viewer.purgeStudy();
  state.seriesList = seriesList;
  buildSeriesPanel();
  setBusyText(t('busy.loading'));
  await selectSeries(0);
}

async function openRemoteSeries(base, studyMeta, seriesMeta, studyUID, seriesUID) {
  closeSheet();
  showBusy(t('pacs.loading'));
  try {
    const series = await buildRemoteSeries(base, studyMeta, seriesMeta, studyUID, seriesUID);
    await loadRemoteSeriesList([series]);
  } catch (error) {
    console.warn(error);
    showToast(pacsErrorText(error));
  } finally {
    hideBusy();
  }
}

async function openRemoteStudy(base, studyMeta, studyUID, seriesList) {
  closeSheet();
  showBusy(t('pacs.loading'));
  try {
    const built = [];
    for (let i = 0; i < seriesList.length; i++) {
      const item = seriesList[i];
      const uid = dicomJsonFirst(item, '0020000E');
      if (!uid) {
        continue;
      }
      setBusyText(`${t('pacs.loading')} ${i + 1}/${seriesList.length}`);
      try {
        built.push(await buildRemoteSeries(base, studyMeta, item, studyUID, uid));
      } catch (error) {
        console.warn(error);
      }
    }
    await loadRemoteSeriesList(built);
  } catch (error) {
    console.warn(error);
    showToast(t('pacs.error'));
  } finally {
    hideBusy();
  }
}

/* ---------- Series loading ---------- */

async function selectSeries(index, token = state.loadToken) {
  const series = state.seriesList[index];
  if (!series) {
    return;
  }
  if (state.compare.active) {
    exitCompare();
  }

  state.activeSeries = index;
  markActiveCard(index);
  setStudyInfo(series);
  state.pendingMeasure = { imageId: '', points: [] };
  state.hoverWorld = null;

  try {
    await viewer.showSeries(series.imageIds);
    if (token !== state.loadToken) {
      return;
    }
    series._defaultWindow = viewer.getWindow();
    state.inverted = viewer.getInvert();
    syncInvertButton();
    state.gestures?.setEnabled(!state.measureMode && !state.mpr);
    document.body.classList.add('has-study');
    if (!state.thumbJob) {
      startThumbnails();
    }
    renderOverlay();
  } catch (error) {
    console.error(error);
    if (state.activeSeries === index) {
      state.activeSeries = -1;
      state.cards[index]?.card.classList.remove('active');
    }
    showToast(t('toast.loadSeriesFail'));
  }
}

function resetInteraction() {
  stopCine();
  exitCompare();
  teardownMpr();
  teardownMip();
  state.measureMode = null;
  state.measurements = [];
  state.pendingMeasure = { imageId: '', points: [] };
  state.undoStack = [];
  state.redoStack = [];
  state.hoverWorld = null;
  state.roiMode = false;
  state.rois = [];
  state.pendingRoi = null;
  state.mode = Mode.SCROLL;
  syncModeButtons();
  hideProbe();
  cancelProbeHold();
  els.measureLayer.replaceChildren();
  state.gestures?.setMode(Mode.SCROLL);
  state.gestures?.setEnabled(true);
  setFocusMode(false);
  updateMeasureActions();
}

async function handleFiles(fileList, options = {}) {
  const files = [...fileList];
  if (!files.length) {
    return;
  }

  const token = ++state.loadToken;
  showBusy(t('busy.reading'));

  try {
    setBusyText(t('busy.unzip', { pct: 0 }));
    const expanded = await expandInputs(files, {
      onProgress: (loaded, total) => {
        if (token === state.loadToken && total) {
          setBusyText(t('busy.unzip', { pct: Math.min(100, Math.round((loaded / total) * 100)) }));
        }
      },
    });
    if (token !== state.loadToken) {
      return;
    }

    let skipped = expanded.skipped;
    const parsed = await collectInstances(expanded.files, (done, total) => {
      if (token === state.loadToken) {
        setBusyText(t('busy.readingN', { done, total }));
      }
    });
    skipped += parsed.skipped;

    if (token !== state.loadToken) {
      return;
    }
    if (!parsed.instances.length) {
      showToast(t('toast.noValidDicom'));
      return;
    }

    // Fresh slate: release old pixel/dataset caches, then register new files.
    state.activeSeries = -1;
    resetInteraction();
    viewer.purgeStudy();
    state.seriesList = groupSeries(parsed.instances);
    for (const series of state.seriesList) {
      attachImageIds(series, viewer.addLocalFile);
    }
    buildSeriesPanel();

    setBusyText(t('busy.loading'));
    await selectSeries(0, token);
    if (!options.fromRecent && token === state.loadToken) {
      saveRecentExam(files, state.seriesList).catch(() => {});
    }
    if (skipped && token === state.loadToken) {
      showToast(t('toast.skipped', { n: skipped }));
    }
  } catch (error) {
    console.error(error);
    showToast(t('toast.readError'));
  } finally {
    if (token === state.loadToken) {
      hideBusy();
    }
  }
}

async function switchSeries(index) {
  if (index === state.activeSeries && document.body.classList.contains('has-study')) {
    return;
  }
  stopCine();
  if (state.mpr || document.body.classList.contains('mpr-mode')) {
    teardownMpr();
  }
  if (state.mip || document.body.classList.contains('mip-mode')) {
    teardownMip();
  }
  const token = ++state.loadToken;
  showBusy(t('busy.loading'));
  try {
    await selectSeries(index, token);
  } finally {
    if (token === state.loadToken) {
      hideBusy();
    }
  }
}

// Unload the current study and return to the start screen (no refresh needed).
function closeStudy() {
  state.loadToken++;
  state.thumbJob?.cancel();
  state.thumbJob = null;
  state.activeSeries = -1;
  state.seriesList = [];
  state.cards = [];
  resetInteraction();
  viewer.purgeStudy();

  document.body.classList.remove('has-study');
  els.seriesPanel.replaceChildren();
  els.patientName.textContent = '—';
  els.studyDesc.textContent = '';
  els.ovModality.replaceChildren();
  els.ovSeries.replaceChildren();
  els.counter.textContent = '0 / 0';
  els.windowInfo.textContent = 'W — L —';
  els.zoomInfo.textContent = '1.0×';
  clearTimeout(state.sliceTimer);
  state.sliceTimer = null;
  state.slicePending = null;
  state.sliceDragId = null;
  els.sliceSlider.classList.remove('dragging');
  els.sliceSlider.hidden = true;
  hideBusy();
  hideTermTip();
  if (!els.sheet.hidden) {
    closeSheet();
  }
}

/* ---------- Recent exams (local IndexedDB) ---------- */

const RECENT_DB_NAME = 'dicomViewerRecent';
const RECENT_STORE = 'exams';
const RECENT_LIMIT = 4;
const RECENT_MAX_BYTES = 400 * 1024 * 1024;

function recentDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(RECENT_DB_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(RECENT_STORE, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function recentTx(db, mode, action) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(RECENT_STORE, mode);
    const store = tx.objectStore(RECENT_STORE);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
    action(store);
  });
}

async function recentGetAll() {
  const db = await recentDb();
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction(RECENT_STORE, 'readonly').objectStore(RECENT_STORE).getAll();
      request.onsuccess = () => resolve(request.result ?? []);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

async function recentDelete(id) {
  const db = await recentDb();
  try {
    await recentTx(db, 'readwrite', (store) => store.delete(id));
  } finally {
    db.close();
  }
}

async function recentClear() {
  const db = await recentDb();
  try {
    await recentTx(db, 'readwrite', (store) => store.clear());
  } finally {
    db.close();
  }
}

function formatBytesCompact(bytes) {
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
  }
  if (bytes >= 1024 * 1024) {
    return `${Math.round(bytes / (1024 * 1024))} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

// Keep up to RECENT_LIMIT source uploads on-device so exams reopen without re-picking zips.
async function saveRecentExam(files, seriesList) {
  if (!('indexedDB' in window) || !files.length) {
    return;
  }
  const size = files.reduce((sum, file) => sum + (file.size || 0), 0);
  if (size > RECENT_MAX_BYTES) {
    return;
  }
  const first = seriesList[0] ?? {};
  const record = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: files.length === 1 ? files[0].name : `${files[0].name} +${files.length - 1}`,
    createdAt: Date.now(),
    size,
    patient: first.patientName ?? '',
    studyDate: first.studyDate ?? '',
    modality: first.modality ?? '',
    seriesCount: seriesList.length,
    files: files.map((file) => ({
      name: file.name,
      type: file.type || '',
      lastModified: file.lastModified || Date.now(),
      blob: file,
    })),
  };
  try {
    const db = await recentDb();
    try {
      await recentTx(db, 'readwrite', (store) => store.put(record));
      const all = await new Promise((resolve, reject) => {
        const request = db.transaction(RECENT_STORE, 'readonly').objectStore(RECENT_STORE).getAll();
        request.onsuccess = () => resolve(request.result ?? []);
        request.onerror = () => reject(request.error);
      });
      const stale = all.sort((a, b) => b.createdAt - a.createdAt).slice(RECENT_LIMIT);
      if (stale.length) {
        await recentTx(db, 'readwrite', (store) => {
          for (const old of stale) {
            store.delete(old.id);
          }
        });
      }
    } finally {
      db.close();
    }
  } catch (error) {
    console.warn('recent save failed', error);
    showToast(t('toast.recentFailed'));
  }
}

async function openRecentRecord(record) {
  const files = record.files.map(
    (item) => new File([item.blob], item.name, { type: item.type || '', lastModified: item.lastModified || Date.now() }),
  );
  await handleFiles(files, { fromRecent: true });
}

function renderRecentList(container) {
  const refresh = async () => {
    container.replaceChildren();
    const heading = document.createElement('h3');
    heading.className = 'recent-heading';
    heading.textContent = t('recent.title');
    container.append(heading);
    let records = [];
    try {
      records = (await recentGetAll()).sort((a, b) => b.createdAt - a.createdAt);
    } catch {
      records = [];
    }
    if (!records.length) {
      const empty = document.createElement('p');
      empty.className = 'open-hint';
      empty.textContent = t('recent.empty');
      container.append(empty);
      return;
    }
    for (const record of records) {
      const row = document.createElement('div');
      row.className = 'recent-row';
      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'ghost-btn recent-item';
      open.dataset.recent = record.id;
      open.textContent = [
        record.modality,
        record.patient,
        formatDate(record.studyDate),
        t('recent.series', { n: record.seriesCount }),
        formatBytesCompact(record.size),
      ]
        .filter(Boolean)
        .join(' · ');
      open.addEventListener('click', () => {
        closeSheet();
        openRecentRecord(record).catch((error) => {
          console.error(error);
          showToast(t('toast.readError'));
        });
      });
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'recent-del';
      del.textContent = '✕';
      del.title = t('recent.delete');
      del.setAttribute('aria-label', t('recent.delete'));
      del.addEventListener('click', async () => {
        try {
          await recentDelete(record.id);
        } catch {
          // ignore storage errors
        }
        await refresh();
      });
      row.append(open, del);
      container.append(row);
    }
    const clear = document.createElement('button');
    clear.type = 'button';
    clear.className = 'lang-link recent-clear';
    clear.textContent = t('recent.clear');
    clear.addEventListener('click', async () => {
      try {
        await recentClear();
      } catch {
        // ignore storage errors
      }
      await refresh();
    });
    const hint = document.createElement('p');
    hint.className = 'open-hint';
    hint.textContent = t('recent.hint');
    container.append(clear, hint);
  };
  refresh().catch(() => {});
}

// Open menu from the top-left button: files or folder can be picked again any time.
function openOpenMenu() {
  openSheet(t('open.sheet'), (body) => {
    const wrap = document.createElement('div');
    wrap.className = 'open-menu';

    const files = document.createElement('button');
    files.type = 'button';
    files.id = 'open-files-btn';
    files.className = 'primary-btn';
    files.textContent = t('open.files');
    files.addEventListener('click', () => {
      closeSheet();
      els.fileInput.click();
    });

    const folder = document.createElement('button');
    folder.type = 'button';
    folder.id = 'open-folder-btn';
    folder.className = 'ghost-btn';
    folder.textContent = t('open.folder');
    folder.addEventListener('click', () => {
      closeSheet();
      els.folderInput.click();
    });

    const pacs = document.createElement('button');
    pacs.type = 'button';
    pacs.id = 'open-pacs-btn';
    pacs.className = 'ghost-btn';
    pacs.textContent = t('open.pacs');
    pacs.addEventListener('click', () => {
      closeSheet();
      openPacsSheet();
    });

    const hint = document.createElement('p');
    hint.className = 'open-hint';
    hint.textContent = t('open.hint');

    const recentBox = document.createElement('div');
    recentBox.className = 'recent-list';
    renderRecentList(recentBox);

    wrap.append(files, folder, pacs, hint, recentBox);
    body.append(wrap);
  });
}

/* ---------- Toolbar / mode controls ---------- */

function syncModeButtons() {
  for (const button of document.querySelectorAll('.mode-btn[data-mode]')) {
    const active = button.dataset.mode === state.mode;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  }
}

function selectMode(mode) {
  if (MEASURE_MODES.includes(mode) && state.mip) {
    showToast(t('toast.measureMpr'));
    return;
  }
  if (mode === 'roi' && (state.mip || state.mpr)) {
    showToast(t('toast.measureMpr'));
    return;
  }
  state.mode = mode;
  activeSide = 'main';
  syncModeButtons();
  hideProbe();
  cancelProbeHold();

  if (mode === 'roi') {
    state.roiMode = true;
    state.measureMode = null;
    state.pendingMeasure = { imageId: '', points: [] };
    state.pendingRoi = null;
    state.hoverWorld = null;
    state.gestures?.setEnabled(false);
    state.compareGestures?.setEnabled(false);
    renderMeasurements();
    showToast(t('toast.roiHint'));
    return;
  }

  state.roiMode = false;
  state.pendingRoi = null;

  if (MEASURE_MODES.includes(mode)) {
    state.roiMode = false;
    state.measureMode = mode;
    state.pendingMeasure = { imageId: '', points: [] };
    state.hoverWorld = null;
    state.gestures?.setEnabled(false);
    state.compareGestures?.setEnabled(false);
    renderMeasurements();
    showToast(mode === 'distance' ? t('toast.distanceHint') : t('toast.angleHint'));
    return;
  }

  state.measureMode = null;
  state.pendingMeasure = { imageId: '', points: [] };
  state.hoverWorld = null;
  renderMeasurements();
  const gesturesOn = !state.mpr && !state.mip;
  state.gestures?.setEnabled(gesturesOn);
  state.gestures?.setMode(mode);
  if (state.compare.active) {
    state.compareGestures?.setEnabled(gesturesOn);
    state.compareGestures?.setMode(mode);
  } else {
    state.compareGestures?.setEnabled(false);
  }
}

function bindUi() {
  const openFiles = () => els.fileInput.click();
  const openFolder = () => els.folderInput.click();

  els.openBtn.addEventListener('click', openOpenMenu);
  els.emptyOpenBtn.addEventListener('click', openFiles);
  els.emptyFolderBtn.addEventListener('click', openFolder);
  els.emptyPacsBtn.addEventListener('click', openPacsSheet);
  els.resetBtn.addEventListener('click', () => {
    if (state.mpr) {
      const def = getDefaultWindow();
      state.mpr.setWindow(def.width, def.level);
      return;
    }
    if (state.mip) {
      const def = getDefaultWindow();
      state.mip.setWindow(def.width, def.level);
      return;
    }
    activeSide = 'main';
    viewer.resetView();
    state.inverted = viewer.getInvert();
    if (isComparing()) {
      viewer.compareResetView();
      viewer.compareSetInvert(state.inverted);
    }
    syncInvertButton();
  });
  els.closeBtn.addEventListener('click', closeStudy);
  els.compareBtn.addEventListener('click', () => {
    if (state.compare.active) {
      exitCompare();
      renderOverlay();
    } else {
      openCompareSheet();
    }
  });
  els.compareClose.addEventListener('click', () => {
    exitCompare();
    renderOverlay();
  });

  els.fileInput.addEventListener('change', () => {
    handleFiles(els.fileInput.files);
    els.fileInput.value = '';
  });
  els.folderInput.addEventListener('change', () => {
    handleFiles(els.folderInput.files);
    els.folderInput.value = '';
  });

  for (const button of document.querySelectorAll('.mode-btn[data-mode]')) {
    button.addEventListener('click', () => selectMode(button.dataset.mode));
  }

  els.mprBtn.addEventListener('click', () => {
    if (state.mpr) {
      exitMpr(true);
    } else {
      enterMpr();
    }
  });
  els.mipBtn.addEventListener('click', () => {
    if (state.mip) {
      exitMip(true);
    } else {
      enterMip();
    }
  });
  els.mipStyleBtn.addEventListener('click', () => state.mip?.toggleStyle());
  els.exportBtn.addEventListener('click', openExportSheet);
  els.cineBtn.addEventListener('click', cycleCine);
  els.presetsBtn.addEventListener('click', openPresetsSheet);
  els.invertBtn.addEventListener('click', toggleInvertAction);
  els.rotateBtn.addEventListener('click', rotateAction);
  els.flipBtn.addEventListener('click', flipAction);
  els.clearMeasureBtn.addEventListener('click', () => {
    clearMeasurements();
    showToast(t('toast.cleared'));
  });
  els.undoBtn.addEventListener('click', undoLast);
  els.redoBtn.addEventListener('click', redoLast);
  els.mipZoomIn.addEventListener('click', () => state.mip?.zoomBy(1.25));
  els.mipZoomOut.addEventListener('click', () => state.mip?.zoomBy(0.8));
  els.mipResetBtn.addEventListener('click', () => state.mip?.resetView());
  els.mipSpinBtn.addEventListener('click', () => state.mip?.toggleSpin());
  els.mipEngineSelect.addEventListener('change', () => {
    const next = MIP_ENGINES.includes(els.mipEngineSelect.value) ? els.mipEngineSelect.value : 'classic';
    mipEngine = next;
    try {
      localStorage.setItem(MIP_ENGINE_KEY, mipEngine);
    } catch {
      // ignore
    }
    if (state.mip && state.mipVolume) {
      mountMipEngine(mipEngine);
    }
  });
  els.mipPresetSelect.addEventListener('change', () => {
    const next = els.mipPresetSelect.value;
    state.mipPreset = currentMipPresetIds().includes(next) ? next : 'auto';
    state.mip?.setPreset?.(resolveMipPreset());
  });
  els.mipClipBtn.addEventListener('click', () => {
    els.mipClipPanel.hidden = !els.mipClipPanel.hidden;
    if (!els.mipClipPanel.hidden) {
      els.mipSlabPanel.hidden = true;
    }
  });
  els.mipSlabBtn.addEventListener('click', () => {
    els.mipSlabPanel.hidden = !els.mipSlabPanel.hidden;
    if (!els.mipSlabPanel.hidden) {
      els.mipClipPanel.hidden = true;
    }
  });
  els.mipSlabRange.addEventListener('input', () => {
    const percent = Math.min(100, Math.max(5, Number(els.mipSlabRange.value) || 100));
    state.mipSlab = percent / 100;
    els.mipSlabValue.textContent = `${percent}%`;
    els.mipSlabBtn.classList.toggle('active', percent < 100);
    state.mip?.setSlab?.(state.mipSlab);
  });
  els.mipClipAxis.addEventListener('click', () => {
    state.mipClip.axis = (state.mipClip.axis + 1) % 3;
    els.mipClipAxis.textContent = CLIP_AXIS_LABELS[state.mipClip.axis];
    state.mip?.setClip?.(state.mipClip.axis, state.mipClip.cut);
  });
  els.mipClipRange.addEventListener('input', () => {
    const cut = Math.min(CLIP_MAX_PERCENT, Math.max(0, Number(els.mipClipRange.value) || 0));
    state.mipClip.cut = cut / 100;
    els.mipClipValue.textContent = `${cut}%`;
    els.mipClipBtn.classList.toggle('active', cut > 0);
    state.mip?.setClip?.(state.mipClip.axis, state.mipClip.cut);
  });
  els.langBtn.addEventListener('click', toggleLanguage);
  els.emptyLangBtn.addEventListener('click', toggleLanguage);
  els.themeBtn.addEventListener('click', cycleTheme);
  els.focusBtn.addEventListener('click', () => setFocusMode(true));
  els.focusExit.addEventListener('click', () => setFocusMode(false));
  els.guideBtn.addEventListener('click', openGuideSheet);
  els.privacyBtn.addEventListener('click', () => applyPrivacy(!privacyOn));

  els.measureListBtn.addEventListener('click', openMeasureManagerSheet);
  els.measureUndoBtn.addEventListener('click', undoLast);
  els.measureRedoBtn.addEventListener('click', redoLast);
  els.measureClearBtn.addEventListener('click', () => {
    clearMeasurements();
    showToast(t('toast.cleared'));
  });

  els.viewport.addEventListener('contextmenu', (event) => event.preventDefault());
  els.viewport.addEventListener('pointerdown', onMeasurePointerDown);
  els.viewport.addEventListener('pointermove', onMeasurePointerMove);
  els.viewport.addEventListener('pointerdown', onRoiPointerDown);
  els.viewport.addEventListener('pointermove', onRoiPointerMove);
  els.viewport.addEventListener('pointerup', onRoiPointerUp);
  els.viewport.addEventListener('pointercancel', onRoiPointerUp);
  els.viewport.addEventListener('pointerdown', onProbePointerDown);
  els.viewport.addEventListener('pointermove', onProbePointerMove);
  els.viewport.addEventListener('pointerup', onProbePointerUp);
  els.viewport.addEventListener('pointercancel', onProbePointerUp);

  els.sliceSlider.addEventListener('pointerdown', slicePointerDown);
  els.sliceSlider.addEventListener('pointermove', slicePointerMove);
  els.sliceSlider.addEventListener('pointerup', slicePointerUp);
  els.sliceSlider.addEventListener('pointercancel', slicePointerCancel);
  els.sliceSlider.addEventListener('keydown', sliceKeyDown);

  // Desktop convenience: drag & drop files or whole folders onto the window.
  window.addEventListener('dragover', (event) => event.preventDefault());
  window.addEventListener('drop', async (event) => {
    event.preventDefault();
    const files = await collectDroppedFiles(event.dataTransfer);
    handleFiles(files);
  });

  window.addEventListener('keydown', onWindowKeyDown);
}

async function readDroppedEntry(entry, out) {
  if (!entry) {
    return;
  }
  if (entry.isFile) {
    const file = await new Promise((resolve, reject) => entry.file(resolve, reject));
    out.push(file);
    return;
  }
  if (entry.isDirectory) {
    const reader = entry.createReader();
    let batch;
    do {
      batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
      for (const child of batch) {
        await readDroppedEntry(child, out);
      }
    } while (batch.length);
  }
}

async function collectDroppedFiles(dataTransfer) {
  const items = [...(dataTransfer?.items ?? [])];
  const entries = items.map((item) => item.webkitGetAsEntry?.()).filter(Boolean);
  if (!entries.length) {
    return [...(dataTransfer?.files ?? [])];
  }
  const out = [];
  for (const entry of entries) {
    await readDroppedEntry(entry, out);
  }
  return out;
}

// Keyboard shortcuts for desktop (ignored while typing or while a sheet is open).
function onWindowKeyDown(event) {
  const target = event.target;
  const typing =
    target instanceof HTMLElement &&
    (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);
  if (typing || event.ctrlKey || event.metaKey || event.altKey) {
    return;
  }
  const key = event.key;
  if (!els.sheet.hidden) {
    return;
  }

  if (key === 'ArrowDown' || key === 'ArrowRight') {
    if (state.activeSeries >= 0 && !state.mpr && !state.mip && !state.measureMode && !state.roiMode) {
      activeSide = 'main';
      viewer.scrollBy(1);
    }
    return;
  }
  if (key === 'ArrowUp' || key === 'ArrowLeft') {
    if (state.activeSeries >= 0 && !state.mpr && !state.mip && !state.measureMode && !state.roiMode) {
      activeSide = 'main';
      viewer.scrollBy(-1);
    }
    return;
  }
  if (key === '?') {
    openHelpSheet();
    return;
  }
  if (key === 'Escape') {
    return;
  }
  const resetAction = () => {
    if (state.mpr) {
      const def = getDefaultWindow();
      state.mpr.setWindow(def.width, def.level);
    } else if (state.mip) {
      const def = getDefaultWindow();
      state.mip.setWindow(def.width, def.level);
    } else {
      viewer.resetView();
      state.inverted = viewer.getInvert();
      syncInvertButton();
    }
  };
  const shortcuts = {
    1: () => selectMode(Mode.SCROLL),
    2: () => selectMode(Mode.WINDOW),
    3: () => selectMode(Mode.ZOOM),
    4: () => selectMode(Mode.PAN),
    5: () => selectMode('distance'),
    6: () => selectMode('angle'),
    7: () => selectMode('roi'),
    0: resetAction,
    m: () => (state.mpr ? exitMpr(true) : enterMpr()),
    v: () => (state.mip ? exitMip(true) : enterMip()),
    c: cycleCine,
    p: openPresetsSheet,
    i: toggleInvertAction,
    e: openExportSheet,
    f: () => setFocusMode(!state.focusMode),
    t: cycleTheme,
  };
  const action = shortcuts[key.toLowerCase()];
  if (action) {
    event.preventDefault();
    action();
  }
}

async function boot() {
  applyStaticTranslations();
  els.mipEngineSelect.value = mipEngine;
  applyTheme();
  try {
    applyPrivacy(localStorage.getItem(PRIVACY_KEY) === '1');
  } catch {
    applyPrivacy(false);
  }
  window.matchMedia?.('(prefers-color-scheme: light)').addEventListener?.('change', () => {
    if (themeMode === 'auto') {
      applyTheme();
    }
  });
  updateLangButton();
  updateCineButton();
  bindGlossary();
  setupInstallPrompt();
  bindOnlineStatus();
  setupPwa();
  try {
    await viewer.initViewer(els.viewport, renderOverlay);
    viewer.initCompareView(els.compareView, onCompareChange);
  } catch (error) {
    console.error(error);
    showToast(t('toast.webgl'));
    return;
  }
  try {
    const savedToken = sessionStorage.getItem(PACS_TOKEN_KEY);
    if (savedToken) {
      applyPacsAuth(savedToken);
    }
  } catch {
    // ignore
  }
  state.gestures = attachGestures(els.viewport, Mode.SCROLL, makeMainTarget());
  state.compareGestures = attachGestures(els.compareView, Mode.SCROLL, makeCompareTarget());
  state.compareGestures.setEnabled(false);
  bindUi();
}

boot();
