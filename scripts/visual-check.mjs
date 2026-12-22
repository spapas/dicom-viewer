// Visual regression + image-quality check for the DICOM viewer.
// Captures canvas-only screenshots (no UI text) in mobile and desktop Chromium,
// verifies basic image quality metrics and compares against golden baselines.
//
// Usage:
//   node scripts/visual-check.mjs <sample-dir> [--update]
//   <sample-dir> needs CT_small.dcm and series24/ (like smoke.mjs).
// Set BASE_URL to test an already running server; otherwise dist/ is served.
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { extname, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'dist');
const BASELINES = join(ROOT, 'scripts', 'visual-baselines');
const SAMPLE_DIR = process.argv[2];
const UPDATE = process.argv.includes('--update');
const PORT = 4180;
const MEAN_DIFF_LIMIT = 4; // mean absolute channel difference (0..255)
const DIFF_FRAC_LIMIT = 0.04; // share of pixels differing by more than 24 levels

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
  '.json': 'application/json',
};

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].filter(Boolean);

function serveDist() {
  return new Promise((resolve) => {
    const server = createServer(async (req, res) => {
      try {
        const url = new URL(req.url, `http://localhost:${PORT}`);
        const path = join(DIST, url.pathname === '/' ? 'index.html' : url.pathname);
        const body = await readFile(path);
        res.writeHead(200, { 'content-type': MIME[extname(path)] ?? 'application/octet-stream' });
        res.end(body);
      } catch {
        res.writeHead(404);
        res.end();
      }
    });
    server.listen(PORT, () => resolve(server));
  });
}

function assert(cond, message) {
  if (!cond) {
    throw new Error(`ASSERT: ${message}`);
  }
  console.log(`ok - ${message}`);
}

async function analyze(page, actualB64, baselineB64) {
  return page.evaluate(
    async ({ actual, baseline }) => {
      const load = async (b64) => {
        const response = await fetch(`data:image/png;base64,${b64}`);
        return createImageBitmap(await response.blob());
      };
      const a = await load(actual);
      const canvas = document.createElement('canvas');
      canvas.width = a.width;
      canvas.height = a.height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(a, 0, 0);
      const data = ctx.getImageData(0, 0, a.width, a.height).data;
      let sum = 0;
      let sumSq = 0;
      let lit = 0;
      const buckets = new Uint32Array(16);
      const pixels = a.width * a.height;
      for (let i = 0; i < data.length; i += 4) {
        const lum = (data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114) | 0;
        sum += lum;
        sumSq += lum * lum;
        if (lum > 12) {
          lit++;
        }
        buckets[lum >> 4]++;
      }
      const mean = sum / pixels;
      const std = Math.sqrt(Math.max(0, sumSq / pixels - mean * mean));
      let dominant = 0;
      for (const count of buckets) {
        if (count > dominant) {
          dominant = count;
        }
      }
      let result = {
        width: a.width,
        height: a.height,
        mean: Number(mean.toFixed(1)),
        std: Number(std.toFixed(1)),
        litFrac: Number((lit / pixels).toFixed(3)),
        dominantFrac: Number((dominant / pixels).toFixed(3)),
      };
      if (baseline) {
        const b = await load(baseline);
        if (b.width !== a.width || b.height !== a.height) {
          return { ...result, diffError: `size ${a.width}x${a.height} vs baseline ${b.width}x${b.height}` };
        }
        const canvasB = document.createElement('canvas');
        canvasB.width = b.width;
        canvasB.height = b.height;
        const ctxB = canvasB.getContext('2d', { willReadFrequently: true });
        ctxB.drawImage(b, 0, 0);
        const base = ctxB.getImageData(0, 0, b.width, b.height).data;
        let sumAbs = 0;
        let changed = 0;
        for (let i = 0; i < data.length; i += 4) {
          const d = Math.max(
            Math.abs(data[i] - base[i]),
            Math.abs(data[i + 1] - base[i + 1]),
            Math.abs(data[i + 2] - base[i + 2]),
          );
          sumAbs += d;
          if (d > 24) {
            changed++;
          }
        }
        result = {
          ...result,
          meanDiff: Number((sumAbs / pixels).toFixed(2)),
          diffFrac: Number((changed / pixels).toFixed(4)),
        };
      }
      return result;
    },
    { actual: actualB64, baseline: baselineB64 },
  );
}

async function capture(page, name, selector, checks = {}) {
  await page.waitForTimeout(checks.settle ?? 700);
  const locator = page.locator(selector).first();
  const buffer = await locator.screenshot({ type: 'png' });
  const actualB64 = buffer.toString('base64');
  const baselinePath = join(BASELINES, `${name}.png`);
  let baselineB64 = null;
  if (!UPDATE && existsSync(baselinePath)) {
    baselineB64 = (await readFile(baselinePath)).toString('base64');
  }
  const result = await analyze(page, actualB64, baselineB64);
  const { minLit = 0.02, minStd = 6, maxDominant = 0.8 } = checks;
  assert(
    result.width > 4 && result.height > 4 && result.litFrac >= minLit && result.std >= minStd && result.dominantFrac <= maxDominant,
    `${name} quality (${result.width}x${result.height}, mean ${result.mean}, std ${result.std}, lit ${result.litFrac}, dominant ${result.dominantFrac})`,
  );
  if (UPDATE || !baselineB64) {
    mkdirSync(BASELINES, { recursive: true });
    writeFileSync(baselinePath, buffer);
    console.log(`ok - ${name} baseline written`);
    return;
  }
  assert(!result.diffError, `${name} matches baseline size${result.diffError ? ` (${result.diffError})` : ''}`);
  assert(
    result.meanDiff <= MEAN_DIFF_LIMIT && result.diffFrac <= DIFF_FRAC_LIMIT,
    `${name} matches baseline (meanDiff ${result.meanDiff}, changed ${(result.diffFrac * 100).toFixed(2)}%)`,
  );
}

async function openPage(browser, contextOptions) {
  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(String(err)));
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !/favicon|404/.test(msg.text())) {
      errors.push(msg.text());
    }
  });
  await page.goto(BASE_URL, { waitUntil: 'networkidle' });
  await page.waitForTimeout(700);
  return { page, errors };
}

const chrome = CHROME_CANDIDATES.find((p) => existsSync(p));
if (!chrome) {
  throw new Error('No Chrome/Edge found');
}
if (!SAMPLE_DIR) {
  throw new Error('Pass sample dir: node scripts/visual-check.mjs <dir> [--update]');
}
const seriesDir = join(SAMPLE_DIR, 'series24');
const ctSmall = join(SAMPLE_DIR, 'CT_small.dcm');
if (!existsSync(seriesDir) || !existsSync(ctSmall)) {
  throw new Error('sample dir needs CT_small.dcm and series24/');
}

const BASE_URL = process.env.BASE_URL ?? `http://localhost:${PORT}/`;
const server = process.env.BASE_URL ? null : await serveDist();
const browser = await chromium.launch({ executablePath: chrome, headless: true });
let failed = false;

try {
  // --- Mobile (pointer: coarse, dpr 2.5) ---
  {
    const { page, errors } = await openPage(browser, {
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2.5,
      isMobile: true,
      hasTouch: true,
    });
    await page.setInputFiles('#file-input', [ctSmall]);
    await page.waitForFunction(() => document.body.classList.contains('has-study') && document.getElementById('busy').hidden, null, {
      timeout: 30000,
    });
    await capture(page, 'mobile-stack-ct', '#viewport canvas', { settle: 1200, minLit: 0.01 });

    await page.setInputFiles('#folder-input', seriesDir);
    await page.waitForFunction(
      () => {
        const card = document.querySelector('#series-panel .series-card.active');
        return document.getElementById('busy').hidden && card?.dataset.description === 'AXIAL TEST' && card.dataset.count === '24';
      },
      null,
      { timeout: 30000 },
    );
    await capture(page, 'mobile-stack-series24', '#viewport canvas', { settle: 1000 });

    await page.locator('#mpr-btn').click();
    await page.waitForFunction(() => document.body.classList.contains('mpr-mode') && document.getElementById('busy').hidden, null, {
      timeout: 20000,
    });
    await capture(page, 'mobile-mpr-axial', '.mpr-cell[data-plane="axial"] canvas', { settle: 1200 });
    await page.locator('#mpr-btn').click();
    await page.waitForFunction(() => !document.body.classList.contains('mpr-mode'), null, { timeout: 10000 });

    await page.locator('#mip-btn').click();
    await page.waitForFunction(() => document.body.classList.contains('mip-mode') && document.getElementById('busy').hidden, null, {
      timeout: 30000,
    });
    await page.locator('#mip-engine-select').selectOption('gpu');
    await page.waitForFunction(() => document.getElementById('mip-engine-select').value === 'gpu', null, { timeout: 10000 });
    await capture(page, 'mobile-3d-gpu-volume', '#mip-canvas', { settle: 2600, minStd: 7 });
    await page.locator('#mip-style-btn').click();
    await page.waitForFunction(() => document.querySelector('.mip-label').textContent.includes('MIP'), null, { timeout: 5000 });
    await capture(page, 'mobile-3d-gpu-mip', '#mip-canvas', { settle: 2200, minStd: 7 });
    await page.locator('#mip-engine-select').selectOption('mesh');
    await page.waitForFunction(() => document.getElementById('mip-engine-select').value === 'mesh', null, { timeout: 10000 });
    await capture(page, 'mobile-3d-mesh', '#mip-canvas', { settle: 1800, minStd: 7 });
    assert(errors.length === 0, `mobile visual run has no console errors (${errors.join(' | ')})`);
    await page.context().close();
  }

  // --- Desktop (fine pointer, dpr 1: full adaptive grid + 4x anti-aliasing path) ---
  {
    const { page, errors } = await openPage(browser, { viewport: { width: 900, height: 640 }, deviceScaleFactor: 1 });
    await page.setInputFiles('#folder-input', seriesDir);
    await page.waitForFunction(
      () => {
        const card = document.querySelector('#series-panel .series-card.active');
        return document.getElementById('busy').hidden && card?.dataset.description === 'AXIAL TEST';
      },
      null,
      { timeout: 30000 },
    );
    await page.locator('#mip-btn').click();
    await page.waitForFunction(() => document.body.classList.contains('mip-mode') && document.getElementById('busy').hidden, null, {
      timeout: 30000,
    });
    await page.locator('#mip-engine-select').selectOption('gpu');
    await page.waitForFunction(() => document.getElementById('mip-engine-select').value === 'gpu', null, { timeout: 15000 });
    await capture(page, 'desktop-3d-gpu-volume', '#mip-canvas', { settle: 3000, minStd: 7 });
    await page.locator('#mip-style-btn').click();
    await page.waitForFunction(() => document.querySelector('.mip-label').textContent.includes('MIP'), null, { timeout: 5000 });
    await capture(page, 'desktop-3d-gpu-mip', '#mip-canvas', { settle: 2600, minStd: 7 });
    assert(errors.length === 0, `desktop visual run has no console errors (${errors.join(' | ')})`);
    await page.context().close();
  }
} catch (error) {
  failed = true;
  console.error(error.stack ?? String(error));
} finally {
  await browser.close();
  server?.close();
}
if (failed) {
  process.exit(1);
}
console.log('VISUAL CHECK PASSED');
