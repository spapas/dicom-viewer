import './style.css';
import * as viewer from './viewer.js';
import { attachGestures, Mode } from './gestures.js';
import { expandInputs, collectInstances, groupSeries, attachImageIds } from './dicom.js';
import { CANVAS_SIZE, queueThumbnails } from './thumbs.js';
import { GLOSSARY, tokenizeTerms } from './glossary.js';

const TOAST_MS = 2800;
const UNKNOWN_PATIENT = 'Άγνωστος ασθενής';
const DEFAULT_SERIES_LABEL = 'Σειρά';
const THUMB_CONCURRENCY = 2;
const SLICE_DEBOUNCE_MS = 50;
const FALLBACK_THUMB_H = 46;

const $ = (id) => document.getElementById(id);
const els = {
  fileInput: $('file-input'),
  folderInput: $('folder-input'),
  openBtn: $('open-btn'),
  glossaryBtn: $('glossary-btn'),
  resetBtn: $('reset-btn'),
  closeBtn: $('close-btn'),
  termTip: $('term-tip'),
  sheet: $('sheet'),
  sheetTitle: $('sheet-title'),
  sheetBody: $('sheet-body'),
  sheetClose: $('sheet-close'),
  sheetBackdrop: $('sheet-backdrop'),
  emptyOpenBtn: $('empty-open-btn'),
  emptyFolderBtn: $('empty-folder-btn'),
  seriesPanel: $('series-panel'),
  viewport: $('viewport'),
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
  const view = viewer.getState();
  els.counter.textContent = view.total ? `${view.index + 1} / ${view.total}` : '0 / 0';
  els.windowInfo.textContent = `W ${Math.round(view.width)}  L ${Math.round(view.level)}`;
  els.zoomInfo.textContent = `${view.zoom.toFixed(1)}×`;

  // While scrubbing the slider, the preview stays under the finger until release.
  if (state.sliceDragId === null) {
    updateSliceSlider(view.index + 1, view.total);
  }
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
  if (total <= 1 || (event.pointerType === 'mouse' && event.button !== 0)) {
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
  els.patientName.textContent = series.patientName || UNKNOWN_PATIENT;
  els.studyDesc.textContent = [
    formatDate(series.studyDate),
    series.studyDescription,
    series.patientId && `ID ${series.patientId}`,
  ]
    .filter(Boolean)
    .join(' · ');
  renderTermText(els.ovModality, series.modality || '');
  renderTermText(els.ovSeries, series.description || DEFAULT_SERIES_LABEL);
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
    button.title = part.entry.title;
    const entry = part.entry;
    button.addEventListener('pointerenter', (event) => {
      if (event.pointerType === 'mouse') {
        showTermTip(entry, button);
      }
    });
    button.addEventListener('pointerleave', hideTermTip);
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      hideTermTip();
      openTermSheet(entry);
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
    keys.textContent = `Γραφές: ${entry.keys.join(' · ')}`;

    const all = document.createElement('button');
    all.type = 'button';
    all.className = 'sheet-link';
    all.textContent = 'Όλοι οι όροι →';
    all.addEventListener('click', () => openGlossarySheet(entry.keys[0]));

    body.append(category, text, keys, all);
  });
}

function renderGlossaryList(list, query) {
  const needle = foldText(query);
  const titleHas = (entry) => foldText([entry.title, entry.keys.join(' ')].join(' ')).includes(needle);
  // Entries matched by name/abbreviation come before entries that only mention the word in their text.
  const matches = needle
    ? sortedGlossary
        .filter((entry) => foldText([entry.title, entry.text, entry.keys.join(' ')].join(' ')).includes(needle))
        .sort((a, b) => Number(titleHas(b)) - Number(titleHas(a)))
    : sortedGlossary;

  list.replaceChildren();
  if (!matches.length) {
    const empty = document.createElement('p');
    empty.className = 'glossary-empty';
    empty.textContent = 'Δεν βρέθηκε όρος. Δοκίμασε π.χ. STIR, FSE, T1, HU.';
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
  openSheet('Λεξικό ιατρικών όρων', (body) => {
    const search = document.createElement('input');
    search.id = 'glossary-search';
    search.type = 'search';
    search.placeholder = 'Αναζήτηση: π.χ. STIR, T2, HU, Doppler';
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
  name.textContent = series.description || DEFAULT_SERIES_LABEL;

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

/* ---------- Series loading ---------- */

async function selectSeries(index, token = state.loadToken) {
  const series = state.seriesList[index];
  if (!series) {
    return;
  }

  state.activeSeries = index;
  markActiveCard(index);
  setStudyInfo(series);

  try {
    await viewer.showSeries(series.imageIds);
    if (token !== state.loadToken) {
      return;
    }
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
    showToast('Αποτυχία φόρτωσης σειράς — πιθανώς μη υποστηριζόμενη συμπίεση');
  }
}

async function handleFiles(fileList) {
  const files = [...fileList];
  if (!files.length) {
    return;
  }

  const token = ++state.loadToken;
  showBusy('Ανάγνωση αρχείων…');

  try {
    const expanded = await expandInputs(files);
    if (token !== state.loadToken) {
      return;
    }

    let skipped = expanded.skipped;
    const parsed = await collectInstances(expanded.files, (done, total) => {
      if (token === state.loadToken) {
        setBusyText(`Ανάγνωση ${done}/${total}`);
      }
    });
    skipped += parsed.skipped;

    if (token !== state.loadToken) {
      return;
    }
    if (!parsed.instances.length) {
      showToast('Δεν βρέθηκαν έγκυρα αρχεία DICOM');
      return;
    }

    // Fresh slate: release old pixel/dataset caches, then register new files.
    state.activeSeries = -1;
    viewer.purgeStudy();
    state.seriesList = groupSeries(parsed.instances);
    for (const series of state.seriesList) {
      attachImageIds(series, viewer.addLocalFile);
    }
    buildSeriesPanel();

    setBusyText('Φόρτωση εικόνων…');
    await selectSeries(0, token);
    if (skipped && token === state.loadToken) {
      showToast(`Παραλείφθηκαν ${skipped} μη-DICOM αρχεία`);
    }
  } catch (error) {
    console.error(error);
    showToast('Σφάλμα ανάγνωσης αρχείων');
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
  const token = ++state.loadToken;
  showBusy('Φόρτωση εικόνων…');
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
  openSheet('Άνοιγμα εξέτασης', (body) => {
    const wrap = document.createElement('div');
    wrap.className = 'open-menu';

    const files = document.createElement('button');
    files.type = 'button';
    files.id = 'open-files-btn';
    files.className = 'primary-btn';
    files.textContent = 'Αρχεία ή .zip';
    files.addEventListener('click', () => {
      closeSheet();
      els.fileInput.click();
    });

    const folder = document.createElement('button');
    folder.type = 'button';
    folder.id = 'open-folder-btn';
    folder.className = 'ghost-btn';
    folder.textContent = 'Φάκελος';
    folder.addEventListener('click', () => {
      closeSheet();
      els.folderInput.click();
    });

    const hint = document.createElement('p');
    hint.className = 'open-hint';
    hint.textContent =
      'Ο φάκελος ανοίγει κατευθείαν σε desktop Chrome. Στο κινητό διάλεξε .zip ή πολλά αρχεία μαζί.';

    wrap.append(files, folder, hint);
    body.append(wrap);
  });
}

/* ---------- Controls ---------- */

function setMode(mode) {
  state.gestures?.setMode(mode);
  for (const button of document.querySelectorAll('.mode-btn')) {
    const active = button.dataset.mode === mode;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  }
}

function bindUi() {
  const openFiles = () => els.fileInput.click();
  const openFolder = () => els.folderInput.click();

  els.openBtn.addEventListener('click', openOpenMenu);
  els.emptyOpenBtn.addEventListener('click', openFiles);
  els.emptyFolderBtn.addEventListener('click', openFolder);
  els.resetBtn.addEventListener('click', () => viewer.resetView());
  els.closeBtn.addEventListener('click', closeStudy);

  els.fileInput.addEventListener('change', () => {
    handleFiles(els.fileInput.files);
    els.fileInput.value = '';
  });
  els.folderInput.addEventListener('change', () => {
    handleFiles(els.folderInput.files);
    els.folderInput.value = '';
  });

  for (const button of document.querySelectorAll('.mode-btn')) {
    button.addEventListener('click', () => setMode(button.dataset.mode));
  }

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
    if (state.activeSeries < 0) {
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
  bindGlossary();
  try {
    await viewer.initViewer(els.viewport, renderOverlay);
  } catch (error) {
    console.error(error);
    showToast('Το WebGL δεν είναι διαθέσιμο σε αυτόν τον browser');
    return;
  }
  state.gestures = attachGestures(els.viewport, Mode.SCROLL);
  bindUi();
}

boot();
