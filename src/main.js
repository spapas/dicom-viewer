import './style.css';
import * as viewer from './viewer.js';
import { attachGestures, Mode } from './gestures.js';
import { expandInputs, collectInstances, groupSeries, attachImageIds } from './dicom.js';
import { CANVAS_SIZE, queueThumbnails } from './thumbs.js';
import { GLOSSARY, tokenizeTerms } from './glossary.js';
import { GLOSSARY_EN } from './glossary-en.js';
import { t, getLang, setLang, applyStaticTranslations } from './i18n.js';
import { canBuildVolume, loadVolume, createMprView } from './mpr.js';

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
  seriesPanel: $('series-panel'),
  viewport: $('viewport'),
  measureLayer: $('measure-layer'),
  mprView: $('mpr-view'),
  focusExit: $('focus-exit'),
  toolbarScroll: $('toolbar-scroll'),
  mprBtn: $('mpr-btn'),
  cineBtn: $('cine-btn'),
  presetsBtn: $('presets-btn'),
  invertBtn: $('invert-btn'),
  rotateBtn: $('rotate-btn'),
  flipBtn: $('flip-btn'),
  clearMeasureBtn: $('clear-measure-btn'),
  langBtn: $('lang-btn'),
  focusBtn: $('focus-btn'),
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
  hoverWorld: null,
  mpr: null,
  mprToken: 0,
  mprDefaultWindow: null,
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
  viewer.setSlice(target);
}

function previewSlice(zeroBased, total) {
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

function bindGlossary() {
  els.glossaryBtn.addEventListener('click', () => openGlossarySheet());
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

function renderMeasurements() {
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

function clearMeasurements() {
  state.measurements = [];
  state.pendingMeasure = { imageId: '', points: [] };
  state.hoverWorld = null;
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
  if (state.mpr || state.measureMode) {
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
  viewer.setWindow(width, level);
}

function getDefaultWindow() {
  const series = state.seriesList[state.activeSeries];
  if (state.mpr) {
    return state.mprDefaultWindow ?? state.mpr?.getWindow() ?? { width: 400, level: 40 };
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
  } else {
    state.inverted = viewer.toggleInvert();
  }
  syncInvertButton();
}

function rotateAction() {
  if (state.mpr) {
    showToast(t('toast.rotateMpr'));
    return;
  }
  viewer.rotate90();
}

function flipAction() {
  if (state.mpr) {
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
    viewer.setSlice(view.index >= view.total - 1 ? 0 : view.index + 1);
  }, Math.round(1000 / fps));
}

function stopCine() {
  if (state.cineFps) {
    setCine(0);
  }
}

function cycleCine() {
  if (state.mpr) {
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

/* ---------- Language (Greek / English) ---------- */

function updateLangButton() {
  const greek = getLang() === 'el';
  els.langBtn.textContent = greek ? 'EN' : 'ΕΛ';
  els.langBtn.title = t('lang.switch');
  els.langBtn.setAttribute('aria-label', t('lang.switch'));
  els.emptyLangBtn.textContent = greek ? 'English' : 'Ελληνικά';
  els.emptyLangBtn.setAttribute('aria-label', t('lang.switch'));
}

function applyLanguage() {
  applyStaticTranslations();
  updateLangButton();
  updateCineButton();
  if (state.activeSeries >= 0) {
    const series = state.seriesList[state.activeSeries];
    if (series) {
      setStudyInfo(series);
    }
    renderOverlay();
  }
  state.mpr?.refreshLabels?.();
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
  if (state.measureMode) {
    selectMode(Mode.SCROLL);
  }
  const token = ++state.mprToken;
  showBusy(t('busy.mpr', { pct: 0 }));
  state.inverted = viewer.getInvert();
  const initialWindow = viewer.getWindow();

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
        getMode: () => state.mode,
        getObliqueLabel: () => t('mpr.oblique'),
        onCrosshair: () => updateMprOverlays(),
        onWindowChange: () => updateMprOverlays(),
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

/* ---------- Series loading ---------- */

async function selectSeries(index, token = state.loadToken) {
  const series = state.seriesList[index];
  if (!series) {
    return;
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
  teardownMpr();
  state.measureMode = null;
  state.measurements = [];
  state.pendingMeasure = { imageId: '', points: [] };
  state.hoverWorld = null;
  state.mode = Mode.SCROLL;
  syncModeButtons();
  hideProbe();
  cancelProbeHold();
  els.measureLayer.replaceChildren();
  state.gestures?.setMode(Mode.SCROLL);
  state.gestures?.setEnabled(true);
  setFocusMode(false);
}

async function handleFiles(fileList) {
  const files = [...fileList];
  if (!files.length) {
    return;
  }

  const token = ++state.loadToken;
  showBusy(t('busy.reading'));

  try {
    const expanded = await expandInputs(files);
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

    const hint = document.createElement('p');
    hint.className = 'open-hint';
    hint.textContent = t('open.hint');

    wrap.append(files, folder, hint);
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
  if (MEASURE_MODES.includes(mode) && state.mpr) {
    showToast(t('toast.measureMpr'));
    return;
  }
  state.mode = mode;
  syncModeButtons();
  hideProbe();
  cancelProbeHold();

  if (MEASURE_MODES.includes(mode)) {
    state.measureMode = mode;
    state.pendingMeasure = { imageId: '', points: [] };
    state.hoverWorld = null;
    state.gestures?.setEnabled(false);
    renderMeasurements();
    showToast(mode === 'distance' ? t('toast.distanceHint') : t('toast.angleHint'));
    return;
  }

  state.measureMode = null;
  state.pendingMeasure = { imageId: '', points: [] };
  state.hoverWorld = null;
  renderMeasurements();
  state.gestures?.setEnabled(!state.mpr);
  state.gestures?.setMode(mode);
}

function bindUi() {
  const openFiles = () => els.fileInput.click();
  const openFolder = () => els.folderInput.click();

  els.openBtn.addEventListener('click', openOpenMenu);
  els.emptyOpenBtn.addEventListener('click', openFiles);
  els.emptyFolderBtn.addEventListener('click', openFolder);
  els.resetBtn.addEventListener('click', () => {
    if (state.mpr) {
      const def = getDefaultWindow();
      state.mpr.setWindow(def.width, def.level);
      return;
    }
    viewer.resetView();
    state.inverted = viewer.getInvert();
    syncInvertButton();
  });
  els.closeBtn.addEventListener('click', closeStudy);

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
  els.cineBtn.addEventListener('click', cycleCine);
  els.presetsBtn.addEventListener('click', openPresetsSheet);
  els.invertBtn.addEventListener('click', toggleInvertAction);
  els.rotateBtn.addEventListener('click', rotateAction);
  els.flipBtn.addEventListener('click', flipAction);
  els.clearMeasureBtn.addEventListener('click', () => {
    clearMeasurements();
    showToast(t('toast.cleared'));
  });
  els.langBtn.addEventListener('click', toggleLanguage);
  els.emptyLangBtn.addEventListener('click', toggleLanguage);
  els.focusBtn.addEventListener('click', () => setFocusMode(true));
  els.focusExit.addEventListener('click', () => setFocusMode(false));

  els.viewport.addEventListener('contextmenu', (event) => event.preventDefault());
  els.viewport.addEventListener('pointerdown', onMeasurePointerDown);
  els.viewport.addEventListener('pointermove', onMeasurePointerMove);
  els.viewport.addEventListener('pointerdown', onProbePointerDown);
  els.viewport.addEventListener('pointermove', onProbePointerMove);
  els.viewport.addEventListener('pointerup', onProbePointerUp);
  els.viewport.addEventListener('pointercancel', onProbePointerUp);

  els.sliceSlider.addEventListener('pointerdown', slicePointerDown);
  els.sliceSlider.addEventListener('pointermove', slicePointerMove);
  els.sliceSlider.addEventListener('pointerup', slicePointerUp);
  els.sliceSlider.addEventListener('pointercancel', slicePointerCancel);
  els.sliceSlider.addEventListener('keydown', sliceKeyDown);

  // Desktop convenience: drag & drop files onto the window.
  window.addEventListener('dragover', (event) => event.preventDefault());
  window.addEventListener('drop', (event) => {
    event.preventDefault();
    handleFiles(event.dataTransfer?.files ?? []);
  });

  // Desktop convenience: arrow keys page through slices.
  window.addEventListener('keydown', (event) => {
    if (state.activeSeries < 0 || state.mpr || state.measureMode) {
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
      viewer.scrollBy(1);
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
      viewer.scrollBy(-1);
    }
  });
}

async function boot() {
  applyStaticTranslations();
  updateLangButton();
  updateCineButton();
  bindGlossary();
  try {
    await viewer.initViewer(els.viewport, renderOverlay);
  } catch (error) {
    console.error(error);
    showToast(t('toast.webgl'));
    return;
  }
  state.gestures = attachGestures(els.viewport, Mode.SCROLL);
  bindUi();
}

boot();
