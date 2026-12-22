# DICOM Viewer

[![Deploy to GitHub Pages](https://github.com/spapas/dicom-viewer/actions/workflows/deploy.yml/badge.svg)](https://github.com/spapas/dicom-viewer/actions/workflows/deploy.yml)

A local-first DICOM (CT / MR) viewer for phones and desktops, built as an installable PWA.
Files stay on your device — nothing is uploaded anywhere.

**Live:** https://spapas.github.io/dicom-viewer/

> For personal viewing and information only. Not a certified medical device and not a substitute for a doctor.

---

## Contents

- [Features](#features)
- [Controls](#controls)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Getting started](#getting-started)
- [Testing](#testing)
- [Deployment](#deployment)
- [Architecture](#architecture)
- [Limitations](#limitations)

---

## Features

### Open studies
- **Files or `.zip`** (multi-select works on phones), **whole folders** on desktop, or **drag & drop** files/folders onto the window.
- **PACS / DICOMweb** (QIDO-RS + WADO-RS): enter a server URL, optional Bearer/Basic token, recent URLs history, load a single series or the **whole study**. Requires a CORS-enabled DICOMweb server. Requests time out after 20 s with distinct messages for auth (401/403), timeout and generic connection/CORS failures.
- **Recent exams (on-device)**: the last 4 uploads (≤400 MB each) are kept in **IndexedDB** on your device and listed in the open menu for one-tap reopening — remove single entries or clear all; nothing leaves the device. CD/folder exports work by recursive scan (`DICOMDIR` itself is ignored safely) — either pick the whole CD folder or its `.zip`.
- **Fast streaming load**: `.zip` archives are extracted chunk-by-chunk in a **Web Worker** (`src/zip-worker.js`, streaming `fflate` `Unzip`) with a progress percentage — the UI stays responsive and memory stays low on 200+ MB zips; DICOM headers are read from a 256 KB prefix (full file only when needed) and parsing yields periodically. Synchronous unzip remains as fallback.
- Automatic junk filtering: installers, documents, `DICOMDIR`, `__MACOSX`, non-DICOM files inside CD exports are skipped.
- Duplicate instances (`SOPInstanceUID`) are dropped, so duplicate discs or zips do not double slices.
- Multi-frame instances and compressed transfer syntaxes (JPEG Lossless, JPEG-LS, JPEG 2000, JPEG XL, RLE, HTJ2K via Cornerstone codecs).
- Mixed pixel types inside one series (e.g. edge slices decoded compactly as 8-bit in a 16-bit MR series) are widened automatically when the 3D volume is assembled, so no slice is truncated.

### Series browsing
- **Thumbnail sidebar** (desktop) / **bottom filmstrip** (phones ≤760px) with a real preview of every series.
- Slices sorted anatomically from `ImagePositionPatient` / `ImageOrientationPatient` (fallback: `InstanceNumber`, natural filename order).
- Multi-study loading (e.g. a whole disc folder): date group headers, newest study first, series grouped by DICOM series number.
- **Slice scrubber** on the right edge with an `n/N` bubble: drag or tap to jump directly to any slice; synced with swipe, wheel and keyboard.
- **Side-by-side comparison**: toolbar **Compare** opens a sheet listing the other loaded series (including a second exam loaded together via multi-select/zips) and shows it in a second pane. Scroll (proportional across differing slice counts), W/L, invert and zoom/pan stay synchronized from whichever pane you touch; the compare pane has its own label, `n/N · W/L` overlay and close button.

### Viewing
- One-finger gesture modes from the bottom toolbar: **Scroll**, **W/L**, **Zoom**, **Pan**; pinch-to-zoom always works.
- **W/L presets** for CT (Bone, Soft tissue, Lung, Brain, Wide, Automatic) and relative presets for MR.
- **Manual W/L** numeric entry (Width / Level) inside the Presets sheet.
- **Invert**, **Rotate 90°**, **Flip**, and full reset (camera + window + invert + rotation/flip).
- **Cine** autoplay: click cycles 8 fps → 15 fps → off.
- **Focus mode** (`Full`): hides the chrome, floating exit button (or `Esc`).
- **Theme**: Dark / Light / Auto (follows `prefers-color-scheme`), persisted on the device; light theme keeps the image viewport black.
- **Languages**: Greek / English for the entire UI, presets, toasts, help and glossary.
- Medical image viewport stays local; patient/study info shows in the top bar and opens an **exam info sheet** on tap (scanner, field strength, TR/TE, kV, kernel, matrix, spacing, slice thickness…).

### Measurements & annotations
- **Distance (mm)**: tap 2 points.
- **Angle (°)**: tap 3 points (start, vertex, end).
- **ROI (CT/MR)**: drag from the centre to draw an ellipse (or circle) → mean ± SD, min/max, area in cm²; exported JSON carries `rxPx`/`ryPx`.
- **HU / signal probe**: long-press on the image (CT shows HU, MR shows signal).
- Works on every slice; distance/angle/ROI are kept per image and re-projected when you zoom/pan/rotate.
- Distance and angle also work on all three **MPR** planes (per plane + slice, physical mm/° scale).
- **Measurement manager**: floating pill with count + *List*, *Undo*, *Redo*, *Clear*; snapshot history also undoes/redoes deletes and clears; the list has jump-to-slice/plane and per-item delete.
- Burned-in **PNG export** of the current slice with measurements/ROI, mapped through rotation/flip.

### MPR (Multiplanar Reconstruction)
- Three synchronized planes from a multi-slice stack: **AX** (axial), **COR** (coronal), **SAG** (sagittal); oblique planes labelled *oblique*. MPR opens at the slice currently shown in the single view, and exiting syncs the crosshair slice back to the stack.
- Crosshair shared across planes: drag/tap on a panel to move, mouse wheel steps slices.
- Shared W/L, presets and invert; exiting syncs window and slice back to the single view.
- Built in-house by sampling the slice volume directly (no Cornerstone volume viewports).

### 3D (Volume, MIP & Surface)
- **Three selectable engines** from a dropdown inside the 3D view (choice saved on the device; unsupported engines fall back to Classic):
  - **Classic** — in-house CPU ray marcher; works on any device.
  - **GPU** — WebGL2 ray marcher uploading the volume as a half-float 3D texture. The grid is **adaptive**: up to the full 512×512 in-plane grid on desktop (96 MB budget) and 256 on phones (24 MB budget), limited by `MAX_3D_TEXTURE_SIZE`, with automatic step-down to smaller grids if an upload fails. Rendered in device pixels with half-resolution preview while dragging/spinning and full-resolution refinement when idle. Final frames use **anti-aliasing**: 2 (mobile) or 4 (desktop) rotated-grid subpixel passes with per-sample ray jitter accumulated offscreen, which also removes ray-march banding. Volume style adds soft opacity ramp, key/fill lights, soft ambient occlusion (density probes toward the key light for self-shadowing), specular highlight, depth cueing and a warm tint for dense tissue.
  - **Surface** — marching-tetrahedra iso-surface on a finer 96³ (76³ mobile) grid with welded indexed vertices, small-island removal (MR air noise), voxel-cluster decimation for heavy meshes, Taubin smoothing (removes staircase facets without shrinking) and outward-oriented smooth normals; Volume box is centred correctly in the viewport; follows the window or preset as threshold, lightly bone-tinted.
- **Volume** style (shaded opacity rendering with gradient shading) is the default for **CT**; **MIP** style (maximum intensity projection) is the default for **MR**, where arbitrary signal values read best as a high-contrast projection. Both styles stay one tap away (Classic & GPU).
- **Transfer presets**: top-right dropdown, modality-aware. **CT**: **Auto** (follows W/L), **Bone**, **Soft tissue**, **Lung**, **Vessels** — absolute HU ranges with their own opacity. **MR**: **Auto**, **Soft tissue**, **Bright** — computed from sampled **volume percentiles** (e.g. p85→p99) instead of W/L, with a brightness gamma for volume shading and a display-window fallback. Applied across all three engines (Surface uses the preset to pick its iso-threshold).
- **Clip plane**: **✂** button in the right button column opens a panel with an axis button (**X / Y / Z**) and a cut slider (0–95%) that slices away one side of the volume so you can look inside; works on Classic, GPU and Surface.
- **MIP slab**: in MIP style (Classic & GPU) a **◫** button adds a thickness slider (5–100%) that limits the maximum-intensity projection to a central slab instead of the full volume.
- Drag to rotate, pinch to zoom + pan, wheel and +/− buttons to zoom, reset button, **auto-rotate** toggle.
- Progressive quality: fast low-resolution while interacting, full-resolution refinement when idle (Classic).
- Anisotropic volume binning keeps side views smooth; auto-fit framing fills the screen.

### Medical glossary
- Inline tappable/hoverable terms in the modality and series description (e.g. `T1`, `STIR`, `ME3D`, `Br64`, `HU`, `Doppler`).
- 79 entries (104 keys) with Greek and English explanations; hover tooltip on desktop, bottom sheet on tap.
- Searchable glossary sheet (accent-insensitive Greek + English). Word-boundary aware tokenizer avoids false positives.

### Help & onboarding
- **User guide (`?`)** written in plain language (no medical jargon) for every feature.
- Tooltips on every toolbar button.
- Plain-language hints for measure modes and ROI.

### Export, print & sharing
- **PNG** export: current slice (window/level, invert, rotation/flip, caption bar, burned-in measurements & ROI), composite MPR image, or 3D view.
- **JSON** export: measurements and ROI statistics.
- **Print / PDF** summary: exam info + annotated image + measurements table, opened in the browser print dialog.
- **Rotation video (WebM)**: in 3D, records one full 360° spin of the current engine to a `.webm` file (via `canvas.captureStream` + `MediaRecorder`).
- **3D surface STL / OBJ**: in the Surface engine, downloads the iso-surface mesh in **mm or cm** (unit selector) — binary **STL** or indexed **OBJ** (vertices, smooth normals, outward faces) — ready for 3D printing/slicers.
- **Doctor package (ZIP)**: bundles the annotated image, measurements JSON (incl. exam notes) and a README; also records the export in a local **measurement history** sheet.
- **Exam notes** (study info sheet) and a **measurement history** sheet are kept in `localStorage`.
- **Guide for non-doctors** button: 5 plain-language cards (what series are, moving around, bright/dark, measurements, what to ask your doctor).
- **Privacy mode** button blurs patient name/study description on screen.
- **Share image** via the native share sheet where supported. The export sheet warns when the study carries patient details.

### PWA
- Installable (install button appears when the browser offers it), offline precache, update toast with automatic reload, offline indicator badge.
- Local files never leave the device.

---

## Controls

| Gesture / input | Action |
|---|---|
| One finger drag (Scroll mode) | Change slice; slider bubble follows |
| One finger drag (W/L mode) | Horizontal = contrast, vertical = brightness |
| One finger drag (Zoom mode) | Vertical drag zooms |
| One finger drag (Pan mode) | Move image |
| Pinch (two fingers) | Zoom + pan image (always) |
| Tap on distance / angle / ROI mode | Place points / drag circle from centre |
| Long press on image | Show HU / signal at that point |
| Right-edge slider | Drag/tap to jump to any slice |
| MPR panels | Drag crosshair, wheel = step slice, W/L mode = window/level |
| 3D view | Drag = rotate, pinch = zoom + pan, wheel = zoom, W/L mode = window/level |

---

## Keyboard shortcuts

| Key | Action |
|---|---|
| `1`–`7` | Scroll / W/L / Zoom / Pan / Distance / Angle / ROI |
| `0` | Reset view (or default window in MPR/3D) |
| `M` | Toggle MPR |
| `V` | Toggle 3D |
| `C` | Cycle Cine speed |
| `P` | Open Presets |
| `I` | Toggle Invert |
| `E` | Open Export sheet |
| `F` | Toggle focus (full) mode |
| `T` | Cycle theme (Auto → Light → Dark) |
| `?` | Open user guide |
| Arrows | Change slice (single view) |
| `Esc` | Close sheet / exit focus mode |

Shortcuts are ignored while typing in inputs or while a bottom sheet is open.

---

## Getting started

Requirements: Node.js 20.19+ / 22+ (Node 22 LTS recommended).

```bash
cd dicom-viewer
npm install
npm run dev        # http://localhost:5173
npm run build      # production build in dist/
npm run preview    # serve the production build
```

Install icons (already committed) can be regenerated with `npm run icons`.

### Install on Android

The PWA needs HTTPS. Open the live URL (or any HTTPS host of `dist/`) in Chrome on Android → ⋮ → **Add to Home screen / Install app**. After the first load it works offline.

---

## Testing

```bash
npm run test:unit
node scripts/smoke.mjs <sample-dir> [screenshot-dir]
```

- `test:unit` runs `scripts/test-dicom.mjs` (grouping, geometric sorting, duplicate SOP removal, multi-frame image IDs) and `scripts/test-glossary.mjs` (tokenizer, boundaries, unique keys, English parity).
- `scripts/smoke.mjs` drives a phone-sized Chromium viewport with the real file picker inputs: loading DICOM files, zip, folders, compressed transfer syntaxes, thumbnails, gestures (W/L, zoom, pinch), scrubber, presets, manual W/L, measurements, ROI, undo, measurement list, side-by-side comparison (synced W/L and scroll, close), exports (JSON/PNG-annotated/print report), theme cycle, HU probe, cine, focus mode, MPR crosshair + measurements, 3D render/rotate/zoom/style/spin/engine switching (Classic/GPU/Surface) with transfer presets, clip plane, rotation video and Surface STL/OBJ exports, PACS entry point, language switch and PWA bits. It expects Chrome or Edge installed (`CHROME_PATH` overrides) and exits non-zero on assertion failure.
- `npm run test:visual -- <sample-dir>` (i.e. `node scripts/visual-check.mjs <sample-dir> [--update]`) captures **canvas-only** screenshots in mobile (390×844, coarse pointer, dpr 2.5) and desktop (900×640, fine pointer, full-grid 4× AA path) Chromium — stack, MPR axial, 3D GPU Volume/MIP and Surface mesh — checks image-quality metrics (lit fraction, contrast std, dominant flat-colour share; rejects all-black/flat slabs) and compares pixels against golden baselines in `scripts/visual-baselines/` (mean abs diff ≤ 4, changed pixels ≤ 4%). `--update` regenerates baselines after intentional visual changes. Set `BASE_URL` to test a running server; otherwise `dist/` is served.
- Sample fixtures are not committed: pass a folder containing `CT_small.dcm`, `MR_small.dcm`, `rtdose.dcm`, `sample.zip`, `series24/` (create with `scripts/make-test-series.mjs`) and optionally `compressed/` with JPEG-LS/JPEG 2000 files. (`test:visual` needs `CT_small.dcm` + `series24/`.)
- `node scripts/pack-folder.mjs <source-root> <out-dir>` turns a disc/CD export tree into clean per-exam `.zip` files (DICOM only, deduplicated).

---

## Deployment

- Live at **https://spapas.github.io/dicom-viewer/** (GitHub Pages).
- Workflow: `.github/workflows/deploy.yml` — on every push to `main`: `npm ci && npm run build`, upload `dist/`, deploy with `actions/deploy-pages`.
- Repo setting: Settings → Pages → Source: **GitHub Actions**.
- `vite.config.js` sets `base: './'`, so the same build also works from any sub-path on another HTTPS static host.

---

## Architecture

See [`AGENTS.md`](AGENTS.md) for the full module map, data flow, invariants and contribution notes.
Short version:

```
dicom.js (pure parsing/grouping)
        │
main.js (UI state, sheets, measurements, export, PACS, PWA)
   ├── viewer.js  ── Cornerstone3D StackViewport adapter (window, camera, probe, export canvas, auth headers)
   ├── gestures.js ── pointer / pinch / wheel → viewer
   ├── thumbs.js  ── background thumbnail queue
   ├── mpr.js     ── volume load from slices + 3-plane renderer + MPR measurements
   ├── mip.js     ── 3D Classic engine: CPU volume/MIP ray marcher + zoom/pan/spin/clip
   ├── gpu3d.js   ── 3D GPU engine: WebGL2 3D-texture ray marcher + presets/clip
   ├── mesh3d.js  ── 3D Surface engine: marching tetrahedra mesh + WebGL shading/clip
   ├── glossary.js / glossary-en.js / i18n.js ── pure data + tokenizer + translations
   └── style.css  ── responsive layout + dark/light CSS variables
```

Built with [Cornerstone3D](https://github.com/cornerstonejs/cornerstone3D) (`@cornerstonejs/core`, `@cornerstonejs/dicom-image-loader`), `dicom-parser`, `fflate`, Vite and `vite-plugin-pwa`.

---

## Limitations

- MPR and 3D need a multi-slice single-frame series with consistent geometry (`ImagePositionPatient`, `ImageOrientationPatient`, pixel spacing) — not single images, scouts or multi-frame instances.
- ROI statistics are available in the single view only; measurements in the single view and MPR (not 3D).
- Rotate/Flip apply to the single view; 3D offers its own rotation.
- PACS/DICOMweb requires a CORS-enabled server (no custom auth flow beyond an Authorization header; no DICOM TLS/QR).
- No volume fusion, segmentation, ultrasound cine loops or structured-report (SR) viewer.
- Not a medical device; no clinical validation.
