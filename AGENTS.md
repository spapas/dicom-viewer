# AGENTS.md — Architecture & contributor guide

DICOM viewer PWA (CT/MR) for phones and desktops. No backend; everything runs in the browser on local files (plus optional PACS/DICOMweb). Vanilla ES modules + Vite; no UI framework.

## Commands

```bash
npm install
npm run dev          # Vite dev server
npm run build        # production build -> dist/
npm run preview      # serve dist/
npm run icons        # regenerate PWA icons (no dependencies)
npm run test:unit    # node scripts/test-dicom.mjs && node scripts/test-glossary.mjs
node scripts/smoke.mjs <sample-dir> [shot-dir]   # headless Playwright Chromium smoke test
npm run test:visual -- <sample-dir>              # visual regression + image-quality baselines
node scripts/visual-check.mjs <sample-dir> [--update]  # canvas visual regression + image-quality metrics (needs CT_small.dcm + series24/)
node scripts/make-test-series.mjs <source.dcm> <out-dir> [count]  # synthetic multi-slice series
node scripts/pack-folder.mjs <source-root> <out-dir> [level]      # clean per-exam zips from disc exports
```

- `smoke.mjs` expects a folder with fixture files (`CT_small.dcm`, `MR_small.dcm`, `rtdose.dcm`, `sample.zip`, `series24/`, optionally `compressed/`). Fixtures are not committed.
- Deploy: push to `main` → `.github/workflows/deploy.yml` builds and publishes `dist/` to GitHub Pages (`https://spapas.github.io/dicom-viewer/`).
- `vite.config.js` uses `base: './'` so the build works from any sub-path.

## Module map (src/)

| Module | Responsibility | Depends on |
|---|---|---|
| `dicom.js` | **Pure** parsing/grouping (+ browser worker for zips): `expandInputs` (streams zips via `src/zip-worker.js` module Worker with `new URL('./zip-worker.js', import.meta.url)` literal — keep static for Vite — progress `(loaded,total)`, skips nested zip inside folders; falls back to `unzipSync` when `Worker` is unavailable; worker drains junk entries by calling `start()` with a no-op `ondata`), `collectInstances` (fast DICM-magic reject, `PROBE_BYTES = 256 KB` header-prefix parse with full-file fallback, yields every `YIELD_EVERY = 24` files, progress), `groupSeries` (dedupe by `seriesUID + SOPInstanceUID`, anatomical sort via slice-normal projection), `attachImageIds` (`?frame=N` for multi-frame), `isCandidate`. | `dicom-parser`, `fflate` |
| `viewer.js` | **Only** module touching Cornerstone3D `StackViewport`: init (`coreInit` with `webGlContextCount: 2`), `purgeStudy`, `addLocalFile`, `showSeries`, `scrollBy`, `setSlice`, W/L (`getWindow`/`setWindow`), invert/rotate/flip (`getInvert`/`setInvert`/`toggleInvert`/`rotate90`/`flipHorizontal`), camera snapshots/pan/zoom (`snapshotCamera`/`applyCamera`/`resetView`), coordinate transforms (`clientToWorld`/`worldToViewport`/`clientToIndex`/`indexToViewport`/`worldToImageIndex`/`imageIndexToWorld`/`getImagePlane`/`getViewPresentation`), `probe` (HU/signal), `sampleEllipseStats(cx, cy, rx, ry)` (with `sampleCircleStats` wrapper; elliptical mask + area), `renderCurrentSliceCanvas`, `setAuthHeaders`, `getState`. Also owns the second comparison viewport in the same RenderingEngine: `initCompareView`, `enableCompare`/`disableCompare` (`enableElement`/`disableElement`), `showCompareSeries`, `compareScrollBy`, `compareSetSlice`, `compareSetWindow`/`compareGetWindow`, `compareSnapshotCamera`/`compareApplyCamera`/`compareResetView`, `compareGetState`, `compareGetInvert`/`compareSetInvert`, `isCompareReady`. Shared internals `windowOf`/`setWindowOn`, `cameraSnapshotOf`/`applyCameraOn`, `stateOf`, `setSliceOn`. | `@cornerstonejs/core`, `@cornerstonejs/dicom-image-loader` |
| `gestures.js` | Pointer/pinch/wheel → a gesture `target` adapter (defaults to `viewer`; main passes `makeMainTarget()` and compare pane passes `makeCompareTarget()`). Four modes (`scroll`, `window`, `zoom`, `pan`); `setEnabled` used by measure/ROI modes and MPR/3D. Ignores pointerdown on inner `button/input/select/textarea/a` so pane controls stay clickable. | `viewer.js` (default target) |
| `thumbs.js` | Background thumbnail queue (concurrency 2) using `imageLoader.loadImage`; paints grayscale/color frames to canvas, honors pre-scaled pixels and window center/width. | `@cornerstonejs/core` |
| `mpr.js` | `canBuildVolume` (≥4 single-frame slices with geometry + ascending slice coordinates), `loadVolume` (loads all slices via `imageLoader.loadImage` into one compact typed array; slices can arrive with different concrete types — e.g. an empty MR edge slice decoded as `Uint8Array` — so `PIXEL_KINDS`/`pixelKindFor`/`mergePixelKinds` widen the buffer instead of truncating, and modality scaling uses `Float32Array`), `createMprView` (three 2D canvases, crosshair, W/L drag, invert, plane measurements, `jumpToPlaneSlice`, `removeMeasurementAt`, `undoLastMeasurement`, `getMeasurements`). | `@cornerstonejs/core` |
| `mip.js` | Classic 3D engine (`createMipView`): downsample volume (anisotropic binning + central-difference gradients), CPU ray marcher with **volume** (shaded opacity) and **MIP** styles, progressive low/high quality, rotate/pan/zoom/pinch/spin, W/L + invert, presets (smoothstep alpha) and clip (`clipMax` on one axis); same `initialProfile` CT/MR auto transfer (MR uses `volLow = low - MR_VOLUME_LOW_SHIFT * width` only in Volume mode). Returns `engine: 'classic'`. | none (pure canvas) |
| `gpu3d.js` | GPU 3D engine (`createGpuView`): WebGL2 ray marcher over a half-float 3D texture (`R16F`, `UNPACK_ALIGNMENT=2`, grid picked adaptively from `GRID_CANDIDATES = [512, 384, 320, 256, 208, 160, 128, 96]`: largest ≤ preferred (512 fine / 256 coarse) fitting `MAX_3D_TEXTURE_SIZE` and byte budget (96 MB fine / 24 MB coarse, `BYTES_PER_VOXEL = 2`), always including 96; candidates are downsampled and uploaded via `uploadVolume()` until one succeeds, else `null` → Classic fallback), same Volume/MIP styles and controls; returns `null` when WebGL2/3D upload is unavailable so main falls back to Classic. Rays are centered on the origin, so texture lookup must add `0.5` (`rel / (dims * spacing) + 0.5`); forgetting it clamps to the box faces and shows gray slabs. Canvas renders at device pixels (`finalScale = clamp(dpr, 1.25, 2)`); `schedule(true)` draws a half-resolution preview with a coarser step while dragging/spinning and `armRefine()` redraws full quality after `REFINE_DELAY_MS` (cancelled on pointerup/stop). Final frames accumulate `SAMPLES_FINE = 4` (desktop) / `SAMPLES_COARSE = 2` (coarse) passes into an RGBA8 FBO with additive blending (`uSampleScale = 1/samples`), rotated-grid `uJitter` pixel offsets and per-sample `uRayJitter = (s * GOLDEN_RATIO) % 1` ray start offset, then resolve through the `blitProgram` fullscreen copy; preview draws directly to the default framebuffer. Volume shading: smoothstep opacity, key + fill light, 24-pow specular, depth cueing, warm/cool tint, soft AO from 3 density probes toward the key light. `uMode` 1 = MIP, 0 = Volume (`if (uMode > 0.5)` MIP branch — do not invert). `initialProfile` is `'ct'` or `'mr'`: CT auto (no preset) uses `VOLUME_T0/T1/OPACITY`; the `MR_VOLUME_*` auto constants are only a stats-less fallback. Presets override `uLow/uInvWidth/uT0/uT1/uOpacity` (T0=0, T1=1) and `uBaseGamma` (`pow(base, gamma)`) brightens mid intensities for MR volume shading; clip shortens `uClipMax` on one axis in the slab test; MIP slab (`uSlab` 0.05..1, `setSlab`) narrows the MIP ray span around its midpoint. Returns `engine: 'gpu'`. | WebGL2 |
| `mesh3d.js` | Surface 3D engine (`createMesh3dView`): coarse field (96 fine / 76 coarse) + 3x3x3 smoothing + marching tetrahedra iso-surface at `low + MESH_T0 * width` (or `preset.low + MESH_PRESET_T0 * range`), shared indexed vertices keyed by grid edge (`lo * total + hi`, welded because all tets share cube diagonal 0–7), `filterSmallComponents()` union-find drop of disconnected noise islands (<2% of largest component, e.g. MR air noise), voxel-aligned vertex-cluster decimation when triangles > `DECIMATE_ABOVE` (130k), Taubin λ/μ smoothing passes, gradient normals with triangles oriented outward via face-vs-vertex-normal dot, GPU drawn non-indexed from indices; vertex shader centres `aPos` with `uHalfBox` (also feeds depth z) so the box frames correctly for anisotropic volumes; MR auto threshold uses `MESH_MR_T0=0.22`; `getMeshData()` returns `{ positions, normals, indices }` for exports. WebGL1 mesh shading (zoom/rotate/pan/spin/W-L/invert/preset; rebuild debounced on W/L/preset; clip via fragment discard `dot(vObjPos, uClipNormal) > uClipOffset`). Returns `engine: 'mesh'`, `null` without WebGL. | WebGL |
| `glossary.js` | Greek glossary data (`GLOSSARY`, 79 entries), `Category`, `lookupTerm`, `tokenizeTerms` (longest-first regex with alphanumeric boundary lookarounds so separators like `_ + / -` match but inside words do not). | none |
| `glossary-en.js` | `GLOSSARY_EN` map keyed by each entry's **first key**. `test-glossary.mjs` enforces key parity. | none |
| `i18n.js` | `MESSAGES` (`el`/`en`), `t(key, vars)`, `getLang`, `setLang` (localStorage `dicomViewerLang`, default `el`), `applyStaticTranslations` for `data-i18n`, `data-i18n-title`, `data-i18n-aria`, `data-i18n-placeholder`. | none |
| `main.js` | App state + UI orchestration: file inputs/drag-drop, series panel, selection, loading flow, overlays, glossary/help/info/measure-list/presets/export/PACS/open sheets, measurement & ROI state + SVG overlay, HU probe, cine, focus mode, MPR/3D lifecycle, export PNG/JSON/print/doctor ZIP package (`exportDoctorPackage` via `zipSync`)/share/3D rotation video (mesh STL/OBJ honour `meshExportScale` from `#export-unit-select` mm/cm), exam notes (`dicomViewerNotes`), measurement timeline (`dicomViewerTimeline`, recorded by JSON/package exports), guide sheet (`openGuideSheet`), privacy blur toggle (`dicomViewerPrivacy`, `body.privacy-mode`), recent exams (IndexedDB `dicomViewerRecent`/`exams`, `RECENT_LIMIT=4`, `RECENT_MAX_BYTES=400MB`, `saveRecentExam`/`openRecentRecord`/`recentDelete`/`recentClear`, `handleFiles(fileList, { fromRecent })` skips re-saving restored exams), PACS QIDO/WADO helpers (`fetchDicomJson` 20 s AbortController timeout, `pacsErrorText` auth/timeout/generic messages), PWA install/update/offline, theme + language cycling, keyboard shortcuts. | all modules |
| `style.css` | Layout + theme variables. Dark default, `html[data-theme='light']` overrides, viewer area always black. Mobile breakpoint moves thumbnails to a bottom filmstrip. | — |

Scripts: `scripts/test-dicom.mjs`, `scripts/test-glossary.mjs`, `scripts/smoke.mjs`, `scripts/make-icons.mjs`, `scripts/make-test-series.mjs`, `scripts/pack-folder.mjs`, `scripts/open-study.mjs` (dev helper that opens a visible Chrome with a zip preloaded).

## Data flow

```text
<input file/folder>  drag&drop  PACS(DICOMweb)
        │                 │          │
        ▼                 ▼          ▼
 expandInputs ──► collectInstances ──► groupSeries ──► attachImageIds
 (unzip)          (File → tags)        (dedupe+sort)    (fileManager.add → dicomfile:N[?frame=N])
                                                          │ (PACS path builds wadors: imageIds + metadata)
                                                          ▼
                             state.seriesList ──► buildSeriesPanel() (cards + thumbnail queue)
                                                          │
                             selectSeries(i) ──► viewer.showSeries(series.imageIds)
                                                          │
                                                          ▼
                 StackViewport (single view), MPR view, or 3D MIP view
```

- Local files live in Cornerstone's `wadouri.fileManager` (index → `File`). `viewer.purgeStudy()` clears fileManager, dataSetCacheManager and image cache when a new study loads.
- `dicomfile:` imageIds are reused after purge, which is safe because the cache is purged together.
- PACS series bypass `dicom.js`: QIDO-RS gives studies/series, WADO-RS `/metadata` gives DICOM JSON per instance; `wadors.metaDataManager.add(imageId, metadata)` registers it and imageIds are `wadors:.../instances/<sop>/frames/<n>`.
- **Legacy metadata provider is required**: `dicomLoaderInit({ useLegacyMetadataProvider: true })`. Cornerstone v5's "naturalized" stream reader misparses headers of some Siemens MR files (buffer overrun / missing pixel data). Do not switch back without testing real Siemens MR data.

## State ownership (main.js)

Single `state` object: `seriesList`, `cards`, `activeSeries`, `gestures`, `loadToken` (stale async cancellation), `thumbJob`, `mode`, `measureMode`, `measurements`, `pendingMeasure`, `undoStack`, `redoStack` (stack-mark snapshots: `snapshotMarks`/`pushMarksHistory`/`restoreMarks`; `undoLast`/`redoLast`; cleared in `resetInteraction`; MPR keeps its own undo), `hoverWorld`, `roiMode`, `rois`, `pendingRoi`, `mpr`, `mprToken`, `mprDefaultWindow`, `mip`, `mipToken`, `mipDefaultWindow`, `mipVolume`, `mipWindow`, `mipInvert`, `mipStyle`, `mipPreset`, `mipClip`, `inverted`, `cineFps`, `cineTimer`, `focusMode`, `slice*`, `probe`.

- `loadToken` guards async study/series loads; `mprToken`/`mipToken` guard volume loads and cancel stale ones (`loadVolume` checks `isCancelled`).
- Comparison (`state.compare = { active, index }`, `state.compareGestures`): `isComparing()`; sync is one-directional from `activeSide` (`'main' | 'compare'`, set by the gesture adapters, slider, presets, keyboard, cine, selectMode) — `renderOverlay()` calls `syncCompareFromMain()` only when `activeSide === 'main'`; `onCompareChange()` calls `syncMainFromCompare()` only when `activeSide === 'compare'`, so events cannot ping-pong. Slice sync maps proportionally (`comparableIndex`); W/L uses a 0.5 epsilon. Camera sync stores both baseline snapshots at gesture start (`camBaseMain`/`camBaseCompare`) and scales pan by pane width/height ratios. `startCompare()` stops MPR/3D/measures, enables the viewport, loads the series, copies invert and syncs from main; `exitCompare()` tears it down. `selectSeries`, `resetInteraction`, `enterMpr`, `enterMip` exit compare; tapping a series card while comparing exits compare and switches the main series.
- Switching series or closing a study calls `resetInteraction()` → stops cine, tears down MPR/3D, clears measurements/ROI/measure modes, focus mode.
- Leaving MPR/3D syncs final window/invert (and MPR crosshair z slice) back to the stack view.

## Coordinate & export mapping

- `viewer.worldToViewport(world)` returns CSS px relative to the viewport element; the SVG `#measure-layer` shares the viewport's geometry (same left/bottom offsets) and uses a dynamic `viewBox`.
- ROI stats are stored in **image pixel indices** (`cx, cy, rx, ry`) + computed stats; drawing uses `indexToViewport` for the two axis vectors and an SVG `matrix(...)` on a unit ellipse (handles rotation/flip/zoom); PNG export uses `ctx.ellipse(center, |vx|, |vy|, atan2(vx))`; JSON exports `rxPx`/`ryPx`; manager sheet shows `radius`-era fallback via `roi.rx ?? roi.radius`.
- Stack PNG export renders pixels directly (`renderCurrentSliceCanvas`, honoring W/L, invert, rotation, flip), then `drawBaseAnnotations` maps world → image index (`worldToImageIndex`) → export pixel via `createExportMapper(plane, presentation)`. **If you change the transform in `renderCurrentSliceCanvas`, update `createExportMapper` to match** (both use translate → rotate(angle) → scale(flipH, flipV)).
- MPR export composites the three live 2D canvases (measurements are already drawn on them).
- Surface exports: `#export-stl-btn` / `#export-obj-btn` are only added in the Export sheet when `state.mip?.engine === 'mesh'`. `surfaceMeshForExport()` reads `state.mip.getMeshData()` (toast `toast.meshEmpty` if empty). STL is binary: 84-byte header + 50 bytes/triangle (normal + 3 vertices + attr), mm units; OBJ is text with shared `v`/`vn` and `f a//a b//b c//c`, mm units.
- Anti-aliasing / grid gotchas (`gpu3d.js`): preview frames use 1 sample direct to screen; final frames bind `accumFbo` (RGBA8 texture recreated on canvas size change), additively blend `samples` passes and blit to the canvas — `uSampleScale` must be `1/samples` so accumulated alpha reaches 1, and `gl.disable(gl.BLEND)` before the blit. Adding a grid candidate must keep `smallest` (96) as last resort; `gridDims()` must stay in sync with `downsample()`.
- 3D rotation video: `#export-video-btn` is only added to the Export sheet while `state.mip` exists. `exportSpinVideo()` starts `view.setSpin(true, 2π / (SPIN_VIDEO_MS/1000))`, waits `settleMs` for the preview-resolution canvas to settle, then records `canvas.captureStream(VIDEO_FPS)` with `MediaRecorder` (vp9 → vp8 → webm fallback) for the rest of the 360° turn, stops the recorder, then the spin, and downloads `dicom-3d-<patientId>.webm`. Engines' `setSpin(next, speed = SPIN_SPEED)` accepts a custom angular speed; the UI toggle always uses the default speed.

## MPR & 3D rules

- `canBuildVolume(series)` requires ≥4 slices, each instance single-frame (`imageIds.length === instances.length`), consistent rows/cols, `imagePosition` + `imageOrientation`, strictly increasing `sliceCoord`. Remote/PACS series have `instances: []` so MPR/3D are disabled (toast).
- `dicom.js` extracts `PixelSpacing` (`pixelSpacing: [row, column]`), `SliceThickness`, `TR`, `TE`, `MagneticFieldStrength`, `KVP`, `ConvolutionKernel`, `BodyPart`, institution/manufacturer/model — used by MPR spacing, study info sheet and print report.
- MPR plane labels (`AX/COR/SAG`) come from the dominant patient axis of each plane normal; `oblique` suffix when the dominant component is < 0.9 of the vector length. Label via `getObliqueLabel()` so language switching works (`refreshLabels()`). `createMprView({ initialZ })` seeds `crosshair.z` from the stack slice passed by `enterMpr` (`startSlice.index` when total > 1); exiting MPR syncs `crosshair.z` back to the stack (`exitMpr`).
- `mip.js` downsample factor is anisotropic: in-plane factor = ceil(max(cols,rows)/maxDim); z factor matches physical spacing (and caps slices at 200) to keep side views smooth. `pixelWorld` uses the projected bounding box (`halfU/halfV`) for tight auto-fit. Spin/pinch/wheel update `yaw/pitch/zoom/panU/panV`; `schedule(false)` renders interactive resolution then refines to full resolution after `REFINE_DELAY_MS`.
- 3D engine selection (`MIP_ENGINES = ['classic','gpu','mesh']`, `localStorage['dicomViewer3dEngine']`, default `classic`) is mounted by `mountMipEngine()` in `main.js`; `state.mipVolume/mipWindow/mipInvert/mipStyle` survive engine switches so window, invert and style carry over. Each engine creates its own GL context type, so `resetMipCanvas()` swaps in a fresh `<canvas id="mip-canvas">` before mounting; `teardownMip()` clears `mipVolume`. `createEngineView` returns `null` for a failed GPU/mesh attempt and main falls back to Classic with a toast. Surface hides `#mip-style-btn` and labels itself `3D Surface` (`mip.label.*` i18n keys; `updateMipLabel()`). Mesh cube split must be the 6-tet monotone path decomposition sharing diagonal 0–7, or surfaces show gaps/stripes.
- 3D presets: `MIP_PRESETS` in `main.js` (bone/soft/lung/angio, absolute CT HU `{ low, high, opacity }`). For MR, `computeVolumeStats(volume)` attaches `volume.stats` (percentiles p75..p99 and max from ≤20k samples) in `enterMip`; `resolveMipPreset()` maps MR presets to percentile ranges: **auto** `{ p85, p99, opacity .42, gamma .55 }`, **soft** `{ p75, p97, opacity .2, gamma .6 }`, **bright** `{ p90, max, opacity .5, gamma .7 }`; `MR_PRESETS` window fractions are only the fallback when stats are missing. `currentSeriesIsCt()`/`currentMipPresetIds()` choose the set; `fillMipPresetOptions()` rebuilds `#mip-preset-select` options per modality and language (dataset `mode`/`lang`) and is re-run from `applyLanguage()` when 3D is active. `#mip-preset-select` is hidden only for modalities other than CT/MR. `createEngineView` passes `initialProfile: 'ct' | 'mr'`. Default 3D style: `volume` for CT, `mip` for MR. `state.mipPreset`/`state.mipClip` survive engine switches (passed as `initialPreset`/`initialClip`), and are reset by `resetMipTools()` on 3D enter and teardown; `syncMipTools()` mirrors state into the select, clip slider (0–95%), axis label and active button. Clip cut fraction c removes the + side of the chosen axis: corner-space limit `size * (1 - c)`, GPU centered limit `half * (1 - 2c)`.

## i18n & glossary rules

- Any new UI string must be added to **both** `MESSAGES.el` and `MESSAGES.en` in `i18n.js`; use `t('key', { var })`. Static HTML labels use `data-i18n*` attributes.
- Any new glossary entry needs Greek fields in `GLOSSARY` (keys/title/category/text) **and** an entry in `GLOSSARY_EN` keyed by the first key; `npm run test:unit` fails otherwise. Category names are mapped to English in `CATEGORY_EN` (main.js).
- `applyLanguage()` re-applies static strings, updates dynamic labels (`updateLangButton`, `updateThemeButton`, `updateCineButton`), re-renders study info/overlay, refreshes MPR labels and closes any open sheet.
- `foldText()` (NFD + strip diacritics + ς→σ + lowercase) powers Greek/English search.

## Theme rules

- Theme mode (`auto|light|dark`) in `localStorage['dicomViewerTheme']`; an inline script in `index.html` sets `document.documentElement.dataset.theme` before CSS paints (must stay in sync with `THEME_KEY`/`THEME_MODES` in main.js). `applyTheme()` updates the `<meta name="theme-color">`.
- Chrome uses CSS variables (`--bg`, `--chrome`, `--chrome-2`, `--line`, `--text`, `--muted`, `--accent`, `--accent-ink`, `--hover`, `--surface`, `--body-text`, `--glossary-text`, `--empty-bg-*`, `--danger`, `--toast-bg`, `--backdrop`).
- Elements drawn **over the black image viewport** (overlays, slider bubble, probe tip, measure actions pill, MIP controls, focus exit, busy text) must use `--glass-*` / `--viewer-accent` variables, not light-theme chrome colors.

## PWA

- `vite-plugin-pwa`: `registerType: 'prompt'`, `injectRegister: null`; registration happens in `main.js` via `virtual:pwa-register` (`setupPwa`) — shows toast, then `updateSW(true)` after 1.2 s. Offline status toggles `body.offline` + `#offline-badge`.
- Install button appears on `beforeinstallprompt` and is hidden in standalone display mode.
- Manifest icons are generated by `scripts/make-icons.mjs` (no deps). Vite config details:
  - `optimizeDeps.exclude: ['@cornerstonejs/dicom-image-loader']` — its worker uses `new URL('./decodeImageFrameWorker.js', import.meta.url)`, which breaks if pre-bundled.
  - `optimizeDeps.include` lists CJS/wasm deps + subpaths (`codec-*/decodewasmjs`, `comlink`, `pako`, `loglevel`, `@cornerstonejs/metadata`, …) so dev ESM imports resolve and metadata is a single shared instance.
  - `resolve.alias.events = 'events'` for vtk.js.
  - `worker.format: 'es'`.

## UI / DOM contracts

- Keep existing element IDs: smoke tests and `main.js` depend on `#file-input`, `#folder-input`, `#series-panel`, `.series-card[data-index]`, `#viewport`, `#slice-slider` (`#slice-thumb`, `#slice-bubble`), `#mpr-view`/`.mpr-cell[data-plane]`, `#mip-view`/`#mip-canvas`/`#mip-style-btn`/`#mip-spin-btn`/`#mip-engine-select`/`#mip-preset-select`/`#mip-clip-btn`/`#mip-clip-panel`/`#mip-clip-axis`/`#mip-clip-range`/`#mip-clip-value`, `#compare-btn`/`#compare-view`/`#compare-label`/`#compare-overlay`/`#compare-close`/`.compare-pick` (with `data-series`, `data-count`), `#measure-layer`, `#measure-actions` (`#measure-list-btn`, `#measure-undo-btn`, `#measure-redo-btn`, `#measure-clear-btn`), `#undo-btn`/`#redo-btn`, `#sheet`, `#glossary-search`, `#presets-btn`/`[data-preset]`, `#wl-width-input`/`#wl-level-input`/`#wl-apply-btn`, `#export-btn`/`#export-png-btn`/`#export-json-btn`/`#export-print-btn`/`#export-video-btn` (3D only)/`#export-stl-btn`/`#export-obj-btn` (Surface only), `#overlay-tr` (counter), `#overlay-bl` (W/L), `#overlay-br` (zoom/MPR/3D), `#lang-btn`, `#theme-btn`, `#help-btn`, `#study-info`, `#close-btn`, `#open-btn`/`#open-folder-btn`/`#open-pacs-btn`, `#pacs-url`/`#pacs-token`/`#pacs-connect-btn`.
- Toolbar is horizontally scrollable (`#toolbar-scroll`); buttons with `data-mode` are gesture/measure modes (`scroll|window|zoom|pan|distance|angle|roi`) and are synced by `syncModeButtons()`.
- Dynamic mode/gesture updates call `renderOverlay()` (coalesced via Cornerstone events → `scheduleChange` rAF), which updates overlays, slice slider (skipped while dragging), hides stale probe, and redraws the measurement/ROI SVG.
- `updateMeasureActions()` toggles the floating bar + `body.has-measure`.

## Testing invariants (smoke.mjs)

The smoke test (390×844 phone viewport, `isMobile`, `hasTouch`) asserts, among others:
- thumbnails/filmstrip layout (`panelTop >= vpBottom`, compact height), slider drag/tap/touch, W/L drag/reset, zoom/pinch, W/L bone preset, manual W/L inputs, side-by-side comparison (pick multi-slice second series, pane renders with label/overlay, synced manual W/L, scroll from second pane, close), measurements (distance/angle/ellipse ROI labels & stats), undo (restores deleted, removes ROI), redo (restores ROI), clear, measure list delete, export JSON fields (`measurements`, `rois`), annotated PNG validity, print iframe contents, HU probe (CT), cine fps cycling, focus mode exit, theme cycle + auto resolution, MPR labels/crosshair/W-L/measurements/export, 3D render/rotate/W-L/style toggle/zoom/spin/engine switching (Classic → GPU → Surface → Classic), 3D transfer preset change, clip panel open/slider/axis cycle, MIP slab slider, rotation video webm download, recent exam listed in open menu, Surface STL (header triangle count + byte size) and OBJ (v/vn/f lines) downloads, PACS sheet fields, keyboard shortcuts, English switch + glossary explanation, close/reopen folder flow, and zero console errors.
- Keep selectors/classes asserted there stable or update the test carefully.

## Visual regression (`scripts/visual-check.mjs`)

- Captures canvas-only PNGs (no UI text): `mobile-stack-ct`, `mobile-stack-series24`, `mobile-mpr-axial`, `mobile-3d-gpu-volume`, `mobile-3d-gpu-mip`, `mobile-3d-mesh` (mobile context: 390×844, dpr 2.5, coarse pointer) and `desktop-3d-gpu-volume`, `desktop-3d-gpu-mip` (desktop context: 900×640, dpr 1, fine pointer → exercises the adaptive full-grid + 4-sample AA path). Baselines live in `scripts/visual-baselines/` (synthetic/public sample images only — never add patient data).
- Per image it checks **quality metrics** (`litFrac`, luminance `std`, dominant 16-level bucket share) to catch all-black/flat-colour regressions like the old missing-`+0.5` GPU slab bug, then compares against the baseline in-browser via `createImageBitmap` + canvas (`meanDiff ≤ 4`, `diffFrac ≤ 4%` at channel diff > 24; size must match). This runs locally, not in CI.
- After an intentional rendering change, regenerate with `--update` and inspect the new baselines. `resetProperties()` / font rendering never affect these screenshots because only canvases are captured.
- Real-device and clinical validation are still manual/out of scope; this tooling catches regressions, not diagnostic correctness.

## Change recipes & gotchas

- **New toolbar action**: add button in `index.html` (with `data-i18n-title`), add `t()` keys in both languages, bind in `bindUi`, add to help guide (`HELP_SECTIONS` + `help.<section>.title/text`) if user-facing, extend smoke.
- **New format/parser behavior**: keep `dicom.js` DOM-free/pure so unit tests can import it in Node.
- **Volume pixel types**: never size the volume buffer from the first slice's constructor — Cornerstone may return `Uint8Array` for some slices (e.g. an empty 3D MR edge slice) and `Uint16Array` for others; `loadVolume()` widens via `mergePixelKinds()`. Symptoms of truncation: MR 3D looks like a flat noisy blob and values cap at 255.
- **New measurement type**: update `selectMode` (`MEASURE_MODES` or special-case like `roi`), pointer handlers, `renderMeasurements`, `undoLast`, `clearMeasurements`, `openMeasureManagerSheet`, `exportMeasurementsJson`, `drawBaseAnnotations`, and MPR if supported.
- **MPR measurement change**: `mpr.js` owns MPR measurements; notify main via `onMeasureChange` so the floating bar updates; export JSON uses `mpr.getMeasurements()`.
- **W/L presets & reset** must route through `applyWindow`/`getDefaultWindow` so MPR and 3D stay in sync. `series._defaultWindow` is captured after `showSeries`.
- Compare mode layout: `body.compare-mode #viewport { right: 50% }`, `#compare-view` occupies the right half (`left: calc(50% + var(--panel-w)/2)`), overlays/slider/measure-layer are shifted by `calc(50% - var(--panel-w)/2)`; keep these offsets in sync if stage geometry changes. `compareViewport.resetProperties()` right after `setStack` can throw if the first image is not ready — `showCompareSeries` catches it; main's initial `syncCompareFromMain()` still applies W/L and slice.
- Android Chrome has no folder picker: recommend zip or multi-select. Desktop supports folder picker and folder drag-drop (`webkitGetAsEntry` recursion).
- Don't rename `localStorage` keys (`dicomViewerLang`, `dicomViewerTheme`, `dicomViewer3dEngine`, `dicomViewerPacsUrl`, `dicomViewerPacsHistory`) or session key (`dicomViewerPacsToken`) without migration.
- PACS frame requests get auth via `viewer.setAuthHeaders()` → `dicomInternal.setOptions({ beforeSend })`; QIDO/metadata fetches use `pacsHeaders()`.
- No patient data or test DICOMs are committed; `dist/` and `node_modules/` are ignored.

## Known limitations

- MPR/3D need multi-slice single-frame geometry; PACS series are stack-only.
- ROI only in single view; rotate/flip only single view; measurements not available in 3D.
- PACS: single Authorization header, no client certificates/QR/DIMSE; server must allow CORS (and expose metadata/frames per WADO-RS).
- Not a medical device; no clinical validation; personal viewing only.
