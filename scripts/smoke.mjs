// Headless smoke test: serves dist/ and drives the app on a phone-sized viewport.
// Usage: node scripts/smoke.mjs <sample-dir> [screenshot-dir]
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIST = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const SAMPLE_DIR = process.argv[2];
const SHOT_DIR = process.argv[3] ?? process.env.TEMP ?? '.';
const PORT = 4179;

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
        let path = join(DIST, url.pathname === '/' ? 'index.html' : url.pathname);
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

const chrome = CHROME_CANDIDATES.find((p) => existsSync(p));
if (!chrome) {
  throw new Error('No Chrome/Edge found');
}
if (!SAMPLE_DIR) {
  throw new Error('Pass sample dir: node scripts/smoke.mjs <dir>');
}

// BASE_URL targets an already running server (e.g. `npm run dev`); otherwise dist/ is served.
const BASE_URL = process.env.BASE_URL ?? `http://localhost:${PORT}/`;
const server = process.env.BASE_URL ? null : await serveDist();
const browser = await chromium.launch({ executablePath: chrome, headless: true });
const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2.5,
  isMobile: true,
  hasTouch: true,
});
const page = await context.newPage();
const errors = [];
page.on('console', (msg) => {
  if (process.env.DEBUG) {
    console.log(`[console.${msg.type()}]`, msg.text());
  }
  if (msg.type() === 'error') {
    errors.push(msg.text());
  }
});
page.on('pageerror', (err) => {
  console.log('[pageerror]', err.stack ?? String(err));
  errors.push(String(err));
});
page.on('requestfailed', (req) => console.log('[requestfailed]', req.url(), req.failure()?.errorText));

try {
  await page.goto(BASE_URL, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);

  assert(await page.locator('#empty-state').isVisible(), 'empty state visible on boot');

  // Load sample files through the real file picker input.
  const available = (await readdir(SAMPLE_DIR)).filter((f) => /\.(dcm|zip)$/i.test(f));
  const dcmFiles = available.filter((f) => f.toLowerCase().endsWith('.dcm')).map((f) => join(SAMPLE_DIR, f));
  const zipFiles = available.filter((f) => f.toLowerCase().endsWith('.zip')).map((f) => join(SAMPLE_DIR, f));
  assert(dcmFiles.length > 0, 'sample DICOM files exist');

  await page.setInputFiles('#file-input', dcmFiles);
  try {
    await page.waitForSelector('body.has-study', { timeout: 20000 });
  } catch (err) {
    console.log('DEBUG state:', await page.evaluate(() => ({
      toast: document.getElementById('toast').textContent,
      busy: document.getElementById('busy').hidden,
      busyText: document.getElementById('busy-text').textContent,
      bodyClass: document.body.className,
    })));
    throw err;
  }
  await page.waitForFunction(() => /\d+ \/ \d+/.test(document.getElementById('overlay-tr').textContent), { timeout: 20000 });
  await page.waitForTimeout(1200);

  // --- Recent exam saved locally (IndexedDB) ---
  await page.locator('#open-btn').click();
  await page.waitForSelector('#sheet:not([hidden])');
  await page.waitForSelector('.recent-item', { timeout: 5000 });
  const recentText = (await page.locator('.recent-item').first().textContent()) ?? '';
  assert(recentText.includes('σειρές') || recentText.includes('series'), `recent exam listed (${recentText.trim()})`);
  console.log('ok - recent exam saved locally and listed');
  await page.locator('#sheet-close').click();
  await page.waitForFunction(() => document.getElementById('sheet').hidden, null, { timeout: 3000 });

  const listSeries = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('#series-panel .series-card')].map((card) => ({
        i: Number(card.dataset.index),
        modality: card.dataset.modality,
        count: Number(card.dataset.count),
        description: card.dataset.description,
        text: card.innerText.replace(/\s+/g, ' ').trim(),
      })),
    );
  const activeCardIndex = () =>
    page.evaluate(() => document.querySelector('#series-panel .series-card.active')?.dataset.index ?? null);
  const openSeriesCard = async (index) => {
    await page.locator(`#series-panel .series-card[data-index="${index}"]`).click();
    await page.waitForFunction(
      (idx) =>
        document.querySelector('#series-panel .series-card.active')?.dataset.index === String(idx) &&
        document.getElementById('busy').hidden,
      index,
      { timeout: 20000 },
    );
  };
  const pickSeries = async (modality) => {
    const found = (await listSeries()).find((o) => o.modality === modality);
    assert(Boolean(found), `series ${modality} present`);
    await openSeriesCard(found.i);
    await page.waitForFunction((mod) => document.getElementById('ov-modality').textContent === mod, modality, {
      timeout: 20000,
    });
    await page.waitForTimeout(1200);
  };

  const initial = await page.evaluate(() => ({
    counter: document.getElementById('overlay-tr').textContent,
    modality: document.getElementById('ov-modality').textContent,
    cards: [...document.querySelectorAll('#series-panel .series-card')].map((c) =>
      c.innerText.replace(/\s+/g, ' ').trim(),
    ),
    active: document.querySelector('#series-panel .series-card.active')?.dataset.index ?? null,
  }));
  console.log('initial state:', JSON.stringify(initial));
  assert(/\d+ \/ \d+/.test(initial.counter), 'initial series renders');
  assert(initial.cards.length >= 3 && initial.active === '0', 'sidebar shows thumbnails for every series');
  if (initial.modality === 'RTDOSE') {
    assert(initial.counter.endsWith('/ 15'), 'multi-frame RTDOSE expanded to 15 slices');
  }

  await pickSeries('CT');
  const info = await page.evaluate(() => ({
    counter: document.getElementById('overlay-tr').textContent,
    wl: document.getElementById('overlay-bl').textContent,
    zoom: document.getElementById('overlay-br').textContent,
    modality: document.getElementById('ov-modality').textContent,
    patient: document.getElementById('patient-name').textContent,
    canvas: (() => {
      const c = document.querySelector('#viewport canvas');
      return c ? { w: c.width, h: c.height, cw: c.clientWidth, ch: c.clientHeight } : null;
    })(),
  }));
  console.log('CT state:', JSON.stringify(info));
  assert(info.counter === '1 / 1', 'CT series shows 1 slice');
  assert(await page.locator('#slice-slider').isHidden(), 'slice slider hidden for single-slice series');
  assert(info.canvas && info.canvas.w > 0 && info.canvas.h > 0, 'canvas has size');
  assert(/W \d+/.test(info.wl) && /L -?\d+/.test(info.wl), 'W/L overlay numeric');
  await page.screenshot({ path: join(SHOT_DIR, 'shot-ct.png') });

  // --- Glossary: inline term, hover tip, detail sheet, searchable list ---
  const modalityTerm = page.locator('#ov-modality .term');
  assert((await modalityTerm.count()) > 0, 'modality is a tappable glossary term');
  await modalityTerm.hover();
  await page.waitForTimeout(150);
  const tipVisible = await page.locator('#term-tip').isVisible();
  const tipText = tipVisible ? await page.locator('#term-tip').innerText() : '';
  console.log('hover tip:', JSON.stringify(tipText.slice(0, 90)));
  assert(tipVisible && /Υπολογιστική Τομογραφία/.test(tipText), 'hover shows term explanation');

  await modalityTerm.click();
  await page.waitForSelector('#sheet:not([hidden])');
  const termSheet = await page.evaluate(() => ({
    title: document.getElementById('sheet-title').textContent,
    body: document.getElementById('sheet-body').innerText,
  }));
  assert(/CT/.test(termSheet.title) && /ακτίνες Χ/.test(termSheet.body), 'tap opens term detail sheet');
  await page.screenshot({ path: join(SHOT_DIR, 'shot-term.png') });
  await page.locator('#sheet-close').click();
  await page.waitForSelector('#sheet', { state: 'hidden' });

  await page.locator('#glossary-btn').click();
  await page.waitForSelector('#sheet:not([hidden])');
  await page.fill('#glossary-search', 'STIR');
  await page.waitForTimeout(100);
  const gloss = await page.evaluate(() => ({
    items: document.querySelectorAll('.glossary-item').length,
    first: document.querySelector('.glossary-item')?.innerText ?? '',
    text: document.getElementById('sheet-body').innerText,
  }));
  console.log('glossary search:', gloss.items, gloss.first.replace(/\s+/g, ' ').slice(0, 70));
  assert(gloss.items >= 1 && /Short Tau Inversion Recovery/.test(gloss.first), 'glossary search ranks STIR entry first');
  await page.fill('#glossary-search', 'zzz-no-such-term');
  assert(await page.locator('.glossary-empty').isVisible(), 'glossary empty state');
  await page.locator('#sheet-close').click();
  await page.waitForSelector('#sheet', { state: 'hidden' });

  // --- W/L drag ---
  const box = await page.locator('#viewport').boundingBox();
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.locator('.mode-btn[data-mode="window"]').click();
  const wlBefore = await page.locator('#overlay-bl').textContent();
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 120, cy + 40, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  const wlAfter = await page.locator('#overlay-bl').textContent();
  console.log('WL:', wlBefore, '->', wlAfter);
  assert(wlBefore !== wlAfter, 'W/L drag changes window/level');
  await page.screenshot({ path: join(SHOT_DIR, 'shot-wl.png') });

  // --- Reset ---
  await page.locator('#reset-btn').click();
  await page.waitForTimeout(500);
  const wlReset = await page.locator('#overlay-bl').textContent();
  assert(wlReset === wlBefore, `reset restores W/L (${wlReset} vs ${wlBefore})`);

  // --- Zoom drag ---
  await page.locator('.mode-btn[data-mode="zoom"]').click();
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx, cy - 120, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  const zoomAfter = await page.locator('#overlay-br').textContent();
  console.log('zoom:', zoomAfter);
  assert(parseFloat(zoomAfter) > 1.5, 'zoom drag increases zoom');
  await page.screenshot({ path: join(SHOT_DIR, 'shot-zoom.png') });

  // --- Pan drag ---
  await page.locator('.mode-btn[data-mode="pan"]').click();
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 80, cy + 30, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(SHOT_DIR, 'shot-pan.png') });

  // --- Pinch zoom via CDP touch events ---
  await page.locator('.mode-btn[data-mode="scroll"]').click();
  await page.locator('#reset-btn').click();
  await page.waitForTimeout(300);
  const cdp = await context.newCDPSession(page);
  const touch = (type, pts) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: pts.map((p, i) => ({ x: p.x, y: p.y, id: i })),
    });
  await touch('touchStart', [{ x: cx - 40, y: cy }, { x: cx + 40, y: cy }]);
  for (let i = 1; i <= 6; i++) {
    await touch('touchMove', [{ x: cx - 40 - i * 12, y: cy }, { x: cx + 40 + i * 12, y: cy }]);
    await page.waitForTimeout(20);
  }
  await touch('touchEnd', []);
  await page.waitForTimeout(300);
  const zoomPinch = await page.locator('#overlay-br').textContent();
  console.log('pinch zoom:', zoomPinch);
  assert(parseFloat(zoomPinch) > 1.5, 'pinch zooms in');

  // --- Reset + series switch ---
  await page.locator('#reset-btn').click();
  await page.waitForTimeout(200);
  await pickSeries('MR');
  const after = await page.evaluate(() => ({
    modality: document.getElementById('ov-modality').textContent,
    counter: document.getElementById('overlay-tr').textContent,
    wl: document.getElementById('overlay-bl').textContent,
    zoom: document.getElementById('overlay-br').textContent,
  }));
  console.log('series switch:', JSON.stringify(after));
  assert(after.modality === 'MR', 'series switch changes modality');
  assert(after.counter === '1 / 1', 'MR series shows 1 slice');
  assert(after.zoom === '1.0×', 'series switch resets zoom');
  assert(/W 1(599|600)\s+L 600/.test(after.wl), `MR default W/L from DICOM tags (${after.wl})`);
  await page.screenshot({ path: join(SHOT_DIR, 'shot-series2.png') });

  // --- Side-by-side comparison (synced W/L + scroll) ---
  await page.locator('#compare-btn').click();
  await page.waitForSelector('#sheet:not([hidden])');
  await page.waitForSelector('.compare-pick');
  await page.locator('.compare-pick:not([data-count="1"])').first().click();
  await page.waitForFunction(
    () => document.body.classList.contains('compare-mode') && !document.getElementById('compare-view').hidden,
    null,
    { timeout: 15000 },
  );
  await page.waitForTimeout(900);
  const cmpInit = await page.evaluate(() => ({
    label: document.getElementById('compare-label').textContent,
    overlay: document.getElementById('compare-overlay').textContent,
    canvas: document.querySelector('#compare-view canvas')?.width ?? 0,
    main: document.getElementById('overlay-tr').textContent,
  }));
  assert(
    cmpInit.label.length > 0 && /\d+ \/ \d+ · W \d+\s+L -?\d+/.test(cmpInit.overlay) && cmpInit.canvas > 1,
    `comparison pane shows second series (${cmpInit.label} · ${cmpInit.overlay})`,
  );
  await page.locator('#presets-btn').click();
  await page.waitForSelector('#sheet:not([hidden])');
  await page.fill('#wl-width-input', '1200');
  await page.fill('#wl-level-input', '300');
  await page.locator('#wl-apply-btn').click();
  await page.waitForTimeout(500);
  const cmpWl = await page.evaluate(() => ({
    main: document.getElementById('overlay-bl').textContent,
    compare: document.getElementById('compare-overlay').textContent,
  }));
  assert(
    /W 1200\s+L 300/.test(cmpWl.main) && cmpWl.compare.includes('W 1200  L 300'),
    `comparison syncs W/L (${cmpWl.main} | ${cmpWl.compare})`,
  );
  const cmpOverlayBefore = cmpWl.compare;
  const cmpBox = await page.locator('#compare-view').boundingBox();
  await page.mouse.move(cmpBox.x + cmpBox.width / 2, cmpBox.y + cmpBox.height * 0.7);
  await page.mouse.down();
  await page.mouse.move(cmpBox.x + cmpBox.width / 2, cmpBox.y + cmpBox.height * 0.2, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(500);
  const cmpOverlayAfter = await page.locator('#compare-overlay').textContent();
  assert(cmpOverlayAfter !== cmpOverlayBefore, 'comparison scrolls from the second pane');
  await page.locator('#compare-close').click();
  await page.waitForFunction(
    () => !document.body.classList.contains('compare-mode') && document.getElementById('compare-view').hidden,
    null,
    { timeout: 5000 },
  );
  console.log('ok - side-by-side comparison syncs W/L and scroll, closes cleanly');

  // --- Zip upload ---
  if (zipFiles.length) {
    await page.setInputFiles('#file-input', zipFiles);
    await page.waitForTimeout(2500);
    const counter = await page.locator('#overlay-tr').textContent();
    console.log('zip load counter:', counter);
    assert(/\d+ \/ \d+/.test(counter), 'zip loads');
  }

  // --- Folder upload: synthetic 24-slice series ---
  const seriesDir = join(SAMPLE_DIR, 'series24');
  if (existsSync(seriesDir)) {
    await page.setInputFiles('#folder-input', seriesDir);
    await page.waitForFunction(
      () => {
        const card = document.querySelector('#series-panel .series-card.active');
        return (
          document.getElementById('ov-modality').textContent === 'CT' &&
          card &&
          card.dataset.description === 'AXIAL TEST' &&
          card.dataset.count === '24' &&
          /\/ 24$/.test(document.getElementById('overlay-tr').textContent)
        );
      },
      null,
      { timeout: 30000 },
    );
    await page.waitForTimeout(800);
    const sliceInfo = await page.evaluate(() => {
      const card = document.querySelector('#series-panel .series-card.active');
      return {
        counter: document.getElementById('overlay-tr').textContent,
        option: card ? card.innerText.replace(/\s+/g, ' ').trim() : '',
        count: card?.dataset.count,
        patient: document.getElementById('patient-name').textContent,
        wl: document.getElementById('overlay-bl').textContent,
      };
    });
    console.log('series24:', JSON.stringify(sliceInfo));
    assert(sliceInfo.counter === '13 / 24', 'multi-slice series starts on middle slice');
    assert(sliceInfo.count === '24' && sliceInfo.option.includes('24'), 'slice count shown on thumbnail card');
    assert(sliceInfo.option.includes('AXIAL TEST'), 'thumbnail card shows series description');
    assert(sliceInfo.patient === 'Test Multi Slice', 'PN formatted');

    const mobileLayout = await page.evaluate(() => {
      const panel = document.getElementById('series-panel').getBoundingClientRect();
      const viewport = document.getElementById('viewport').getBoundingClientRect();
      const card = document.querySelector('.series-card').getBoundingClientRect();
      return {
        panelTop: panel.top,
        panelLeft: panel.left,
        panelW: panel.width,
        panelH: panel.height,
        vpBottom: viewport.bottom,
        cardW: card.width,
        cardH: card.height,
      };
    });
    console.log('mobile layout:', JSON.stringify(mobileLayout));
    assert(
      mobileLayout.panelTop >= mobileLayout.vpBottom - 1 &&
        mobileLayout.panelH <= 170 &&
        mobileLayout.panelW > 300 &&
        mobileLayout.panelLeft === 0,
      'mobile layout moves thumbnails to a bottom filmstrip',
    );

    // Slider visible on multi-slice series with matching bubble position.
    const sliderInfo = await page.evaluate(() => {
      const slider = document.getElementById('slice-slider');
      return {
        hidden: slider.hidden,
        bubble: document.getElementById('slice-bubble').textContent,
        valueNow: slider.getAttribute('aria-valuenow'),
        valueMax: slider.getAttribute('aria-valuemax'),
      };
    });
    console.log('slider:', JSON.stringify(sliderInfo));
    assert(
      !sliderInfo.hidden && sliderInfo.bubble === '13/24' && sliderInfo.valueNow === '13' && sliderInfo.valueMax === '24',
      'slice slider shows current position on multi-slice series',
    );

    // Scroll mode drag up -> advances exactly 10 slices (step size depends on viewport height).
    const vpBoxNow = await page.locator('#viewport').boundingBox();
    const dragCx = vpBoxNow.x + vpBoxNow.width / 2;
    const dragCy = vpBoxNow.y + vpBoxNow.height / 2;
    const sliceStepPx = Math.max(4, Math.round(vpBoxNow.height / 90));
    await page.locator('.mode-btn[data-mode="scroll"]').click();
    await page.mouse.move(dragCx, dragCy);
    await page.mouse.down();
    await page.mouse.move(dragCx, dragCy - 10 * sliceStepPx, { steps: 10 });
    await page.mouse.up();
    await page.waitForFunction(
      () =>
        document.getElementById('overlay-tr').textContent === '23 / 24' &&
        document.getElementById('slice-bubble').textContent === '23/24',
      null,
      { timeout: 10000 },
    );
    console.log('ok - drag scroll advances slices to 23 / 24');

    // Mouse wheel up (headless scales delta to 60 per notch) -> goes back 4 slices.
    for (let i = 0; i < 4; i++) {
      await page.mouse.wheel(0, -150);
    }
    await page.waitForFunction(
      () =>
        document.getElementById('overlay-tr').textContent === '19 / 24' &&
        document.getElementById('slice-bubble').textContent === '19/24',
      null,
      { timeout: 10000 },
    );
    console.log('ok - wheel scroll goes back to 19 / 24');

    // Slider drag -> jump directly to slice 15/24.
    const THUMB_H = 46;
    const sliderBox = await page.locator('#slice-slider').boundingBox();
    const sx = sliderBox.x + sliderBox.width / 2;
    const yForSlice = (oneBased, total) =>
      sliderBox.y + THUMB_H / 2 + ((oneBased - 1) / (total - 1)) * (sliderBox.height - THUMB_H);
    await page.mouse.move(sx, yForSlice(19, 24));
    await page.mouse.down();
    await page.mouse.move(sx, yForSlice(15, 24), { steps: 8 });
    const midDrag = await page.evaluate(() => document.getElementById('slice-bubble').textContent);
    await page.mouse.up();
    await page.waitForFunction(
      () =>
        document.getElementById('overlay-tr').textContent === '15 / 24' &&
        document.getElementById('slice-bubble').textContent === '15/24',
      null,
      { timeout: 10000 },
    );
    console.log('ok - slider drag jumps to 15 / 24 (preview:', midDrag + ')');

    // Tap near top of track -> slice 1/24.
    await page.mouse.click(sx, yForSlice(1, 24));
    await page.waitForFunction(
      () =>
        document.getElementById('overlay-tr').textContent === '1 / 24' &&
        document.getElementById('slice-bubble').textContent === '1/24',
      null,
      { timeout: 10000 },
    );
    console.log('ok - slider tap jumps to 1 / 24');

    // Touch drag on the slider via CDP (mobile path).
    const cdpSlider = await context.newCDPSession(page);
    const sendTouch = (type, x, y) =>
      cdpSlider.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }],
      });
    await sendTouch('touchStart', sx, yForSlice(1, 24));
    for (let i = 1; i <= 5; i++) {
      await sendTouch('touchMove', sx, yForSlice(1 + i * 2, 24));
      await page.waitForTimeout(25);
    }
    await sendTouch('touchEnd', sx, yForSlice(11, 24));
    await page.waitForFunction(
      () =>
        document.getElementById('overlay-tr').textContent === '11 / 24' &&
        document.getElementById('slice-bubble').textContent === '11/24',
      null,
      { timeout: 10000 },
    );
    console.log('ok - touch drag on slider jumps to 11 / 24');

    // --- Theme cycle: auto -> light -> dark -> auto ---
    const themeBefore = await page.evaluate(() => document.documentElement.dataset.theme);
    await page.locator('#theme-btn').click();
    assert((await page.evaluate(() => document.documentElement.dataset.theme)) === 'light', 'theme switches to light');
    await page.locator('#theme-btn').click();
    assert((await page.evaluate(() => document.documentElement.dataset.theme)) === 'dark', 'theme switches to dark');
    await page.screenshot({ path: join(SHOT_DIR, 'shot-dark-theme.png') });
    await page.locator('#theme-btn').click();
    const themeAuto = await page.evaluate(() => ({
      theme: document.documentElement.dataset.theme,
      stored: localStorage.getItem('dicomViewerTheme'),
      expected: matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark',
    }));
    console.log('theme:', themeBefore, '-> auto ->', JSON.stringify(themeAuto));
    assert(
      themeAuto.stored === 'auto' && themeAuto.theme === themeAuto.expected,
      'auto theme follows prefers-color-scheme',
    );

    // --- Presets / invert / rotate / flip ---
    await page.locator('#presets-btn').click();
    await page.waitForSelector('#sheet:not([hidden])');
    await page.locator('[data-preset="bone"]').click();
    await page.waitForFunction(() => /W 2000\s+L 400/.test(document.getElementById('overlay-bl').textContent), null, {
      timeout: 5000,
    });
    console.log('ok - CT bone preset applies W/L');
    await page.locator('#invert-btn').click();
    assert(
      await page.locator('#invert-btn').evaluate((b) => b.classList.contains('active')),
      'invert toggles on',
    );
    await page.locator('#invert-btn').click();
    assert(
      !(await page.locator('#invert-btn').evaluate((b) => b.classList.contains('active'))),
      'invert toggles off',
    );
    await page.locator('#rotate-btn').click();
    await page.locator('#flip-btn').click();
    await page.waitForTimeout(250);
    await page.locator('#reset-btn').click();
    await page.waitForFunction(() => /W 2063\s+L 136/.test(document.getElementById('overlay-bl').textContent), null, {
      timeout: 5000,
    });
    console.log('ok - reset restores default window after preset');
    await page.locator('#presets-btn').click();
    await page.waitForSelector('#sheet:not([hidden])');
    await page.fill('#wl-width-input', '1200');
    await page.fill('#wl-level-input', '300');
    await page.locator('#wl-apply-btn').click();
    await page.waitForFunction(() => /W 1200\s+L 300/.test(document.getElementById('overlay-bl').textContent), null, {
      timeout: 5000,
    });
    console.log('ok - manual W/L numeric entry applies values');
    await page.locator('#reset-btn').click();
    await page.waitForFunction(() => /W 2063\s+L 136/.test(document.getElementById('overlay-bl').textContent), null, {
      timeout: 5000,
    });

    // --- Measurements (distance + angle) ---
    const vpBox = await page.locator('#viewport').boundingBox();
    const pt = (fx, fy) => [vpBox.x + vpBox.width * fx, vpBox.y + vpBox.height * fy];
    await page.locator('.mode-btn[data-mode="distance"]').click();
    await page.mouse.click(...pt(0.35, 0.4));
    await page.mouse.click(...pt(0.6, 0.55));
    await page.waitForFunction(() => document.querySelectorAll('#measure-layer text').length === 1, null, {
      timeout: 5000,
    });
    const distText = await page.locator('#measure-layer text').first().textContent();
    assert(/^\d+(\.\d+)? mm$/.test(distText), `distance measurement shows mm (${distText})`);
    await page.locator('.mode-btn[data-mode="angle"]').click();
    await page.mouse.click(...pt(0.4, 0.45));
    await page.mouse.click(...pt(0.5, 0.55));
    await page.mouse.click(...pt(0.62, 0.42));
    await page.waitForFunction(() => document.querySelectorAll('#measure-layer text').length === 2, null, {
      timeout: 5000,
    });
    const angleText = await page.locator('#measure-layer text').nth(1).textContent();
    assert(/^\d+°$/.test(angleText), `angle measurement shows degrees (${angleText})`);

    // --- Circular ROI with HU statistics ---
    await page.locator('.mode-btn[data-mode="roi"]').click();
    const roiCenter = pt(0.5, 0.52);
    const roiEdge = pt(0.6, 0.58);
    await page.mouse.move(...roiCenter);
    await page.mouse.down();
    await page.mouse.move(...roiEdge, { steps: 6 });
    await page.mouse.up();
    await page.waitForFunction(() => document.querySelectorAll('#measure-layer text').length >= 4, null, {
      timeout: 5000,
    });
    const roiLabels = (await page.locator('#measure-layer text').allTextContents()).filter((t) => /ROI/.test(t) || /cm²/.test(t));
    console.log('ROI labels:', JSON.stringify(roiLabels));
    assert(
      roiLabels.length === 2 &&
        /^ROI -?\d+( HU)? ± \d+$/.test(roiLabels[0]) &&
        /^min -?\d+ · max -?\d+ · \d+\.\d+ cm²$/.test(roiLabels[1]),
      'ellipse ROI shows mean/SD/min/max/area',
    );
    assert((await page.locator('#measure-layer ellipse').count()) >= 2, 'ROI ellipse drawn on overlay');
    assert(
      (await page.locator('#measure-actions').isVisible()) &&
        (await page.locator('#measure-count').textContent()) === '3',
      'floating measure actions bar shows undo/clear with count',
    );
    await page.screenshot({ path: join(SHOT_DIR, 'shot-measurements.png') });

    // --- Export measurements JSON + image PNG (stack view) ---
    await page.locator('#export-btn').click();
    await page.waitForSelector('#sheet:not([hidden])');
    const [jsonDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('#export-json-btn').click(),
    ]);
    const jsonPath = await jsonDownload.path();
    const exported = JSON.parse(await readFile(jsonPath, 'utf8'));
    console.log(
      'exported json:',
      jsonDownload.suggestedFilename(),
      exported.view,
      exported.measurements.length,
      'rois:',
      exported.rois?.length,
    );
    assert(
      exported.view === 'stack' &&
        exported.measurements.length === 2 &&
        exported.measurements[0].type === 'distance' &&
        /mm$/.test(exported.measurements[0].value) &&
        exported.measurements[1].type === 'angle' &&
        /°$/.test(exported.measurements[1].value) &&
        exported.rois?.length === 1 &&
        Number.isFinite(exported.rois[0].mean) &&
        exported.rois[0].areaCm2 > 0,
      'export JSON contains stack measurements and ROI stats',
    );
    await page.locator('#export-btn').click();
    await page.waitForSelector('#sheet:not([hidden])');
    const [pngDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('#export-png-btn').click(),
    ]);
    const pngPath = await pngDownload.path();
    const pngBytes = await readFile(pngPath);
    console.log('exported png:', pngDownload.suggestedFilename(), pngBytes.length, 'bytes');
    assert(
      /\.png$/.test(pngDownload.suggestedFilename()) && pngBytes.length > 2000 && pngBytes[1] === 0x50,
      'export PNG downloads a valid image',
    );

    // --- Print / PDF summary (built into a hidden print frame) ---
    await page.locator('#export-btn').click();
    await page.waitForSelector('#sheet:not([hidden])');
    await page.locator('#export-print-btn').click();
    await page.waitForFunction(
      () => {
        const frame = document.querySelector('iframe');
        return !!frame && (frame.srcdoc || '').includes('Σύνοψη εξέτασης');
      },
      null,
      { timeout: 5000 },
    );
    const report = await page.evaluate(() => {
      const frame = document.querySelector('iframe');
      return { hasImage: (frame.srcdoc || '').includes('<img'), hasDistance: (frame.srcdoc || '').includes('mm') };
    });
    assert(report.hasImage && report.hasDistance, 'print report includes annotated image and measurements');
    await page.evaluate(() => document.querySelectorAll('iframe').forEach((f) => f.remove()));

    // --- Doctor package (ZIP) + measurement history ---
    await page.locator('#export-btn').click();
    await page.waitForSelector('#sheet:not([hidden])');
    const [pkgDownload] = await Promise.all([
      page.waitForEvent('download', { timeout: 15000 }),
      page.locator('#export-package-btn').click(),
    ]);
    const pkgBytes = await readFile(await pkgDownload.path());
    assert(
      pkgDownload.suggestedFilename().endsWith('.zip') &&
        pkgBytes.length > 1000 &&
        pkgBytes[0] === 0x50 &&
        pkgBytes[1] === 0x4b,
      `doctor ZIP package downloads (${pkgBytes.length} bytes)`,
    );
    await page.locator('#export-btn').click();
    await page.waitForSelector('#sheet:not([hidden])');
    await page.locator('#export-timeline-btn').click();
    await page.waitForSelector('#sheet:not([hidden])');
    const timelineRows = await page.locator('.timeline-row').count();
    assert(timelineRows >= 1, `measurement history records the export (${timelineRows} row)`);
    console.log('ok - doctor ZIP package and measurement history');
    await page.locator('#sheet-close').click();
    await page.waitForSelector('#sheet', { state: 'hidden' });

    // --- Measurement list sheet: list + delete individual ---
    await page.locator('#measure-list-btn').click();
    await page.waitForSelector('#sheet:not([hidden])');
    const listBefore = await page.evaluate(() => ({
      rows: document.querySelectorAll('.measure-row').length,
      titles: [...document.querySelectorAll('.measure-title')].map((el) => el.textContent),
      hasJump: !!document.querySelector('.measure-row .measure-btn:not(.danger)'),
    }));
    console.log('measure list:', JSON.stringify(listBefore));
    assert(
      listBefore.rows === 3 &&
        listBefore.titles.some((x) => /mm$/.test(x)) &&
        listBefore.titles.some((x) => /°$/.test(x)) &&
        listBefore.titles.some((x) => /^ROI/.test(x)) &&
        listBefore.hasJump,
      'measurement manager lists distance, angle and ROI with jump/delete',
    );
    await page.locator('.measure-row .measure-btn.danger').first().click();
    await page.waitForFunction(() => document.querySelectorAll('.measure-row').length === 2, null, { timeout: 5000 });
    await page.locator('#sheet-close').click();
    await page.waitForSelector('#sheet', { state: 'hidden' });
    assert((await page.locator('#measure-layer text').count()) === 3, 'deleting from list removes that measurement');

    // --- Undo restores the deleted measurement, then removes overlays; redo brings them back ---
    await page.locator('#undo-btn').click();
    await page.waitForFunction(() => document.querySelectorAll('#measure-layer text').length === 4, null, {
      timeout: 5000,
    });
    console.log('ok - undo restores deleted measurement');
    await page.locator('#undo-btn').click();
    await page.waitForFunction(() => document.querySelectorAll('#measure-layer ellipse').length === 0, null, {
      timeout: 5000,
    });
    console.log('ok - undo removes ROI');
    await page.locator('#redo-btn').click();
    await page.waitForFunction(() => document.querySelectorAll('#measure-layer ellipse').length === 2, null, {
      timeout: 5000,
    });
    console.log('ok - redo restores ROI');
    await page.locator('#measure-clear-btn').click();
    await page.waitForFunction(() => document.getElementById('measure-actions').hidden, null, { timeout: 5000 });
    await page.locator('.mode-btn[data-mode="scroll"]').click();
    assert(await page.locator('#measure-actions').isHidden(), 'measure actions bar hides when empty');

    // --- Help guide + study info sheets ---
    await page.locator('#help-btn').click();
    await page.waitForSelector('#sheet:not([hidden])');
    const helpState = await page.evaluate(() => ({
      title: document.getElementById('sheet-title').textContent,
      body: document.getElementById('sheet-body').innerText,
    }));
    assert(
      helpState.title === 'Οδηγός χρήσης' && /MPR/.test(helpState.body) && /Ασφάλεια/.test(helpState.body),
      'help guide explains the tools in plain language',
    );
    await page.locator('#sheet-close').click();
    await page.locator('#study-info').click();
    await page.waitForSelector('#sheet:not([hidden])');
    const infoState = await page.evaluate(() => ({
      title: document.getElementById('sheet-title').textContent,
      body: document.getElementById('sheet-body').innerText,
    }));
    assert(
      infoState.title === 'Πληροφορίες εξέτασης' &&
        /Test Multi Slice/.test(infoState.body) &&
        /128 × 128/.test(infoState.body),
      'study info sheet shows exam details',
    );
    await page.locator('#study-notes').fill('Ερώτηση για τον γιατρό');
    await page.locator('#sheet-close').click();
    await page.waitForSelector('#sheet', { state: 'hidden' });
    const noteSaved = await page.evaluate(() => (localStorage.getItem('dicomViewerNotes') || '').includes('Ερώτηση'));
    assert(noteSaved, 'exam notes are saved locally');

    // --- Guide sheet + privacy toggle ---
    await page.locator('#guide-btn').click();
    await page.waitForSelector('#sheet:not([hidden])');
    const guideTitle = await page.locator('#sheet-title').textContent();
    const guideCards = await page.locator('.guide-step').count();
    assert(guideTitle === 'Ξεναγός για μη-γιατρούς' && guideCards === 5, 'plain-language guide sheet opens with 5 steps');
    await page.locator('#sheet-close').click();
    await page.waitForSelector('#sheet', { state: 'hidden' });
    await page.locator('#privacy-btn').click();
    assert(await page.evaluate(() => document.body.classList.contains('privacy-mode')), 'privacy mode blurs patient info');
    await page.locator('#privacy-btn').click();
    assert(!(await page.evaluate(() => document.body.classList.contains('privacy-mode'))), 'privacy mode toggles off');

    // --- HU probe on long press ---
    await page.locator('.mode-btn[data-mode="scroll"]').click();
    await page.mouse.move(...pt(0.5, 0.5));
    await page.mouse.down();
    await page.waitForTimeout(700);
    const probeVisible = await page.locator('#probe-tip').isVisible();
    const probeText = probeVisible ? await page.locator('#probe-tip').textContent() : '';
    await page.mouse.up();
    assert(probeVisible && /HU -?\d+/.test(probeText), `long press shows HU value (${probeText})`);

    // --- Cine autoplay ---
    await page.locator('#cine-btn').click();
    await page.waitForTimeout(100);
    assert((await page.locator('#cine-btn').textContent()) === 'Cine 8', 'cine starts at 8 fps');
    const beforeCine = await page.locator('#overlay-tr').textContent();
    await page.waitForTimeout(650);
    const afterCine = await page.locator('#overlay-tr').textContent();
    assert(beforeCine !== afterCine, `cine advances slices (${beforeCine} -> ${afterCine})`);
    await page.locator('#cine-btn').click();
    await page.locator('#cine-btn').click();
    assert((await page.locator('#cine-btn').textContent()) === 'Cine', 'cine stops after cycling off');

    // --- Focus mode ---
    await page.locator('#focus-btn').click();
    await page.waitForTimeout(300);
    assert(
      await page.evaluate(
        () =>
          document.body.classList.contains('focus-mode') &&
          getComputedStyle(document.getElementById('toolbar')).display === 'none' &&
          document.getElementById('focus-exit').offsetParent !== null,
      ),
      'focus mode hides chrome and shows exit',
    );
    await page.locator('#focus-exit').click();
    await page.waitForTimeout(300);
    assert(
      await page.evaluate(
        () =>
          !document.body.classList.contains('focus-mode') &&
          getComputedStyle(document.getElementById('toolbar')).display !== 'none',
      ),
      'focus exit restores chrome',
    );

    // --- MPR on the 24-slice volume ---
    await page.locator('#mpr-btn').click();
    await page.waitForFunction(
      () => document.body.classList.contains('mpr-mode') && document.getElementById('busy').hidden,
      null,
      { timeout: 60000 },
    );
    await page.waitForFunction(
      () => [...document.querySelectorAll('.mpr-label')].every((l) => l.textContent.length > 3),
      null,
      { timeout: 10000 },
    );
    const mprInfo = await page.evaluate(() => ({
      labels: [...document.querySelectorAll('.mpr-label')].map((l) => l.textContent),
      counter: document.getElementById('overlay-tr').textContent,
      zoom: document.getElementById('overlay-br').textContent,
      canvases: [...document.querySelectorAll('#mpr-view canvas')].map((c) => ({ w: c.width, h: c.height })),
    }));
    console.log('mpr:', JSON.stringify(mprInfo.labels), mprInfo.counter, mprInfo.zoom);
    assert(mprInfo.labels.length === 3 && mprInfo.zoom === 'MPR', 'MPR shows three planes');
    assert(mprInfo.canvases.every((c) => c.w > 0 && c.h > 0), 'MPR canvases have size');
    assert(/\/ 24$/.test(mprInfo.counter), 'MPR overlay shows axial slice counter');
    await page.screenshot({ path: join(SHOT_DIR, 'shot-mpr.png') });

    const axBox = await page.locator('.mpr-cell[data-plane="axial"]').boundingBox();
    const sagBefore = await page.locator('.mpr-cell[data-plane="sagittal"] .mpr-label').textContent();
    await page.mouse.move(axBox.x + axBox.width * 0.3, axBox.y + axBox.height * 0.4);
    await page.mouse.down();
    await page.mouse.move(axBox.x + axBox.width * 0.7, axBox.y + axBox.height * 0.6, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    const sagAfter = await page.locator('.mpr-cell[data-plane="sagittal"] .mpr-label').textContent();
    assert(sagBefore !== sagAfter, `MPR crosshair drag updates other planes (${sagBefore} -> ${sagAfter})`);

    await page.locator('.mode-btn[data-mode="window"]').click();
    const corBox = await page.locator('.mpr-cell[data-plane="coronal"]').boundingBox();
    const wlBeforeMpr = await page.locator('#overlay-bl').textContent();
    await page.mouse.move(corBox.x + corBox.width / 2, corBox.y + corBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(corBox.x + corBox.width / 2 + 60, corBox.y + corBox.height / 2 + 20, { steps: 5 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    assert((await page.locator('#overlay-bl').textContent()) !== wlBeforeMpr, 'MPR window drag changes W/L');

    // --- Measurements inside MPR ---
    await page.locator('.mode-btn[data-mode="distance"]').click();
    await page.mouse.click(axBox.x + axBox.width * 0.35, axBox.y + axBox.height * 0.42);
    await page.mouse.click(axBox.x + axBox.width * 0.65, axBox.y + axBox.height * 0.58);
    await page.waitForTimeout(250);
    assert(
      (await page.locator('#measure-actions').isVisible()) &&
        (await page.locator('#measure-count').textContent()) === '1',
      'measure actions bar tracks MPR measurements',
    );
    await page.screenshot({ path: join(SHOT_DIR, 'shot-mpr-measure.png') });
    await page.locator('#export-btn').click();
    await page.waitForSelector('#sheet:not([hidden])');
    const [mprJsonDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('#export-json-btn').click(),
    ]);
    const mprJson = JSON.parse(await readFile(await mprJsonDownload.path(), 'utf8'));
    console.log('MPR export json:', mprJsonDownload.suggestedFilename(), mprJson.view, JSON.stringify(mprJson.measurements[0]?.value));
    assert(
      mprJson.view === 'MPR' &&
        mprJson.measurements.length === 1 &&
        mprJson.measurements[0].plane === 'axial' &&
        /mm$/.test(mprJson.measurements[0].value),
      'distance measurement works inside MPR and exports',
    );
    await page.locator('#export-btn').click();
    await page.waitForSelector('#sheet:not([hidden])');
    const [mprPngDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('#export-png-btn').click(),
    ]);
    const mprPng = await readFile(await mprPngDownload.path());
    assert(
      /^dicom_mpr_.*\.png$/.test(mprPngDownload.suggestedFilename()) && mprPng.length > 3000,
      'MPR PNG export downloads a composite image',
    );
    await page.locator('.mode-btn[data-mode="scroll"]').click();

    await page.locator('#mpr-btn').click();
    await page.waitForFunction(() => !document.body.classList.contains('mpr-mode'), null, { timeout: 10000 });
    await page.locator('.mode-btn[data-mode="scroll"]').click();
    await page.waitForTimeout(400);
    assert(await page.locator('#slice-slider').isVisible(), 'slice slider returns after MPR exit');

    // --- 3D MIP view ---
    await page.locator('#mip-btn').click();
    await page.waitForFunction(
      () => document.body.classList.contains('mip-mode') && document.getElementById('busy').hidden,
      null,
      { timeout: 60000 },
    );
    await page.waitForTimeout(700);
    const mipBefore = await page.evaluate(() => document.getElementById('mip-canvas').toDataURL());
    const mipBox = await page.locator('#mip-view').boundingBox();
    await page.mouse.move(mipBox.x + mipBox.width / 2, mipBox.y + mipBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(mipBox.x + mipBox.width / 2 + 120, mipBox.y + mipBox.height / 2 + 50, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(700);
    const mipAfter = await page.evaluate(() => document.getElementById('mip-canvas').toDataURL());
    const mipCounter = await page.locator('#overlay-tr').textContent();
    const mipWl = await page.locator('#overlay-bl').textContent();
    console.log('3D MIP:', mipCounter, mipWl, 'changed:', mipBefore !== mipAfter);
    assert(mipBefore.length > 2000 && mipBefore !== mipAfter, '3D view renders and rotates on drag');
    assert(mipCounter === '3D' && /W \d+\s+L -?\d+/.test(mipWl), '3D shows 3D + W/L overlays');
    await page.screenshot({ path: join(SHOT_DIR, 'shot-3d.png') });
    await page.locator('.mode-btn[data-mode="window"]').click();
    const wlBefore3d = mipWl;
    await page.mouse.move(mipBox.x + mipBox.width / 2, mipBox.y + mipBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(mipBox.x + mipBox.width / 2 + 70, mipBox.y + mipBox.height / 2 + 25, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    assert((await page.locator('#overlay-bl').textContent()) !== wlBefore3d, '3D window drag changes W/L');
    const styleBefore = await page.locator('#mip-style-btn').textContent();
    await page.locator('#mip-style-btn').click();
    await page.waitForTimeout(700);
    const styleAfter = await page.locator('.mip-label').textContent();
    assert(
      styleBefore === 'Volume' && styleAfter === '3D MIP',
      `3D style toggles between shaded volume and MIP (${styleBefore} -> ${styleAfter})`,
    );
    const zoomBefore = await page.evaluate(() => document.getElementById('mip-canvas').toDataURL());
    await page.locator('#mip-zoom-in').click();
    await page.waitForTimeout(600);
    const zoomAfter = await page.evaluate(() => document.getElementById('mip-canvas').toDataURL());
    assert(zoomBefore !== zoomAfter, '3D zoom button changes the view');
    await page.locator('#mip-reset-btn').click();
    await page.waitForTimeout(400);
    const spinBefore = await page.evaluate(() => document.getElementById('mip-canvas').toDataURL());
    await page.locator('#mip-spin-btn').click();
    await page.waitForTimeout(700);
    const spinAfter = await page.evaluate(
      (before) => ({
        changed: document.getElementById('mip-canvas').toDataURL() !== before,
        active: document.getElementById('mip-spin-btn').classList.contains('active'),
      }),
      spinBefore,
    );
    assert(spinAfter.changed && spinAfter.active, '3D auto-rotate spins the volume');
    await page.locator('#mip-spin-btn').click();
    assert(
      !(await page.locator('#mip-spin-btn').evaluate((b) => b.classList.contains('active'))),
      '3D auto-rotate stops',
    );

    // --- 3D engine switch: GPU (WebGL) and Surface (mesh) ---
    const dragCanvas = async () => {
      const before = await page.evaluate(() => document.getElementById('mip-canvas').toDataURL());
      await page.mouse.move(mipBox.x + mipBox.width / 2, mipBox.y + mipBox.height / 2);
      await page.mouse.down();
      await page.mouse.move(mipBox.x + mipBox.width / 2 + 90, mipBox.y + mipBox.height / 2 + 20, { steps: 6 });
      await page.mouse.up();
      await page.waitForTimeout(500);
      const after = await page.evaluate(() => document.getElementById('mip-canvas').toDataURL());
      return before.length > 2000 && before !== after;
    };
    await page.selectOption('#mip-engine-select', 'gpu');
    await page.waitForTimeout(900);
    const gpuState = await page.evaluate(() => ({
      engine: document.getElementById('mip-engine-select').value,
      w: document.getElementById('mip-canvas').width,
    }));
    assert(gpuState.engine === 'gpu' && gpuState.w > 1, `3D GPU engine mounts (${gpuState.engine})`);
    assert(await dragCanvas(), '3D GPU view renders and rotates on drag');

    // --- 3D presets + clip plane (CT) ---
    const gpuAuto = await page.evaluate(() => document.getElementById('mip-canvas').toDataURL());
    await page.selectOption('#mip-preset-select', 'bone');
    await page.waitForTimeout(800);
    const gpuBone = await page.evaluate(() => document.getElementById('mip-canvas').toDataURL());
    assert(gpuAuto !== gpuBone, '3D preset changes rendering');
    await page.locator('#mip-clip-btn').click();
    await page.waitForFunction(() => !document.getElementById('mip-clip-panel').hidden, null, { timeout: 3000 });
    await page.locator('#mip-clip-range').evaluate((el) => {
      el.value = '40';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.waitForTimeout(600);
    assert(
      await page.locator('#mip-clip-btn').evaluate((b) => b.classList.contains('active')),
      'clip slider marks clip button active',
    );
    const gpuClip = await page.evaluate(() => document.getElementById('mip-canvas').toDataURL());
    assert(gpuClip !== gpuBone, 'clip plane cuts the 3D volume');
    const axisBefore = await page.locator('#mip-clip-axis').textContent();
    await page.locator('#mip-clip-axis').click();
    assert(
      (await page.locator('#mip-clip-axis').textContent()) !== axisBefore,
      'clip axis cycles X/Y/Z',
    );
    await page.locator('#mip-clip-range').evaluate((el) => {
      el.value = '0';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.locator('#mip-clip-btn').click();
    await page.selectOption('#mip-preset-select', 'auto');
    await page.waitForTimeout(400);

    // --- 3D rotation video export ---
    await page.locator('#export-btn').click();
    await page.waitForSelector('#sheet:not([hidden])');
    await page.waitForSelector('#export-video-btn');
    const [videoDownload] = await Promise.all([
      page.waitForEvent('download', { timeout: 30000 }),
      page.locator('#export-video-btn').click(),
    ]);
    assert(
      videoDownload.suggestedFilename().endsWith('.webm'),
      `3D rotation video downloads as webm (${videoDownload.suggestedFilename()})`,
    );
    await page.waitForFunction(
      () => !document.getElementById('mip-spin-btn').classList.contains('active'),
      null,
      { timeout: 5000 },
    );

    await page.selectOption('#mip-engine-select', 'mesh');
    await page.waitForTimeout(1200);
    const meshState = await page.evaluate(() => ({
      engine: document.getElementById('mip-engine-select').value,
      label: document.querySelector('.mip-label').textContent,
      styleHidden: document.getElementById('mip-style-btn').hidden,
    }));
    assert(
      meshState.engine === 'mesh' && meshState.label.includes('Επιφάνεια') && meshState.styleHidden,
      `3D Surface engine mounts (${meshState.label})`,
    );
    assert(await dragCanvas(), '3D Surface mesh renders and rotates on drag');

    // --- Surface mesh exports: binary STL + OBJ ---
    await page.locator('#export-btn').click();
    await page.waitForSelector('#sheet:not([hidden])');
    const [stlDl] = await Promise.all([
      page.waitForEvent('download', { timeout: 15000 }),
      page.locator('#export-stl-btn').click(),
    ]);
    const stl = await readFile(await stlDl.path());
    const stlTris = stl.readUInt32LE(80);
    assert(
      stlDl.suggestedFilename().endsWith('.stl') &&
        stlTris > 0 &&
        stl.length === 84 + stlTris * 50,
      `3D surface STL export is valid (${stlTris} triangles)`,
    );
    await page.locator('#export-btn').click();
    await page.waitForSelector('#sheet:not([hidden])');
    const [objDl] = await Promise.all([
      page.waitForEvent('download', { timeout: 15000 }),
      page.locator('#export-obj-btn').click(),
    ]);
    const objText = await readFile(await objDl.path(), 'utf8');
    assert(
      objDl.suggestedFilename().endsWith('.obj') &&
        objText.includes('\nv ') &&
        objText.includes('\nvn ') &&
        objText.includes('\nf '),
      '3D surface OBJ export has vertices, normals and faces',
    );

    await page.selectOption('#mip-engine-select', 'classic');
    await page.waitForTimeout(700);
    const classicState = await page.evaluate(() => ({
      engine: document.getElementById('mip-engine-select').value,
      label: document.querySelector('.mip-label').textContent,
      styleHidden: document.getElementById('mip-style-btn').hidden,
    }));
    assert(
      classicState.engine === 'classic' && !classicState.styleHidden && /3D MIP|3D Όγκος/.test(classicState.label),
      `3D Classic engine restores (${classicState.label})`,
    );

    // --- MIP slab thickness ---
    await page.locator('#mip-engine-select').selectOption('gpu');
    await page.waitForTimeout(900);
    const slabBefore = await page.evaluate(() => document.getElementById('mip-canvas').toDataURL());
    await page.locator('#mip-slab-btn').click();
    await page.waitForFunction(() => !document.getElementById('mip-slab-panel').hidden, null, { timeout: 3000 });
    await page.locator('#mip-slab-range').evaluate((el) => {
      el.value = '25';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.waitForTimeout(700);
    const slabAfter = await page.evaluate(() => document.getElementById('mip-canvas').toDataURL());
    assert(slabBefore !== slabAfter, 'MIP slab slider changes the projection');
    assert(
      await page.locator('#mip-slab-btn').evaluate((b) => b.classList.contains('active')),
      'MIP slab marks slab button active',
    );
    await page.locator('#mip-slab-range').evaluate((el) => {
      el.value = '100';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.locator('#mip-slab-btn').click();
    await page.locator('#mip-engine-select').selectOption('classic');
    await page.waitForTimeout(700);
    await page.locator('#mip-btn').click();
    await page.waitForFunction(() => !document.body.classList.contains('mip-mode'), null, { timeout: 10000 });
    await page.locator('.mode-btn[data-mode="scroll"]').click();
    await page.waitForTimeout(400);
    assert(await page.locator('#slice-slider').isVisible(), 'slice slider returns after 3D exit');

    await page.screenshot({ path: join(SHOT_DIR, 'shot-series24.png') });
  }

  // --- Compressed transfer syntaxes (JPEG-LS, JPEG2000) ---
  const compressedNames = [
    'MR_small_jpeg_ls_lossless.dcm',
    'MR_small_jp2klossless.dcm',
    'JPEG2000.dcm',
    '693_J2KI.dcm',
  ];
  const compressedFiles = compressedNames
    .map((n) => join(SAMPLE_DIR, 'compressed', n))
    .filter((p) => existsSync(p));
  if (compressedFiles.length === compressedNames.length) {
    await page.setInputFiles('#file-input', compressedFiles);
    await page.waitForFunction(
      () => document.querySelectorAll('#series-panel .series-card').length === 3 && document.getElementById('busy').hidden,
      null,
      { timeout: 30000 },
    );
    const compressedSeries = await listSeries();
    console.log('compressed series:', compressedSeries.map((o) => o.text).join(' | '));
    for (let i = 0; i < compressedSeries.length; i++) {
      await openSeriesCard(i);
      await page.waitForTimeout(1200);
      const rendered = await page.evaluate(() => ({
        counter: document.getElementById('overlay-tr').textContent,
        active: document.querySelector('#series-panel .series-card.active')?.dataset.index,
        toast: document.getElementById('toast').classList.contains('show') ? document.getElementById('toast').textContent : '',
      }));
      console.log(`compressed[${i}]:`, JSON.stringify(rendered));
      assert(rendered.active === String(i), `compressed series ${i} selected`);
      assert(/\d+ \/ \d+/.test(rendered.counter), `compressed series ${i} counter`);
      assert(!/Αποτυχία/.test(rendered.toast), `compressed series ${i} loads (${rendered.toast})`);
      await page.screenshot({ path: join(SHOT_DIR, `shot-compressed-${i}.png`) });
    }
  }

  // --- Close study + reopen folder from the top-left menu (no refresh) ---
  await page.locator('#close-btn').click();
  await page.waitForFunction(
    () =>
      !document.body.classList.contains('has-study') &&
      getComputedStyle(document.getElementById('empty-state')).display !== 'none' &&
      document.querySelectorAll('#series-panel .series-card').length === 0,
    null,
    { timeout: 10000 },
  );
  const closed = await page.evaluate(() => ({
    cards: document.querySelectorAll('#series-panel .series-card').length,
    panelVisibility: getComputedStyle(document.getElementById('series-panel')).visibility,
    patient: document.getElementById('patient-name').textContent,
  }));
  assert(
    closed.cards === 0 && closed.panelVisibility === 'hidden' && closed.patient === '—',
    'close button returns to start screen',
  );
  await page.screenshot({ path: join(SHOT_DIR, 'shot-closed.png') });

  await page.locator('#open-btn').click();
  await page.waitForSelector('#sheet:not([hidden])');
  assert(
    (await page.locator('#open-files-btn').count()) === 1 && (await page.locator('#open-folder-btn').count()) === 1,
    'top-left menu offers files and folder',
  );
  if (existsSync(seriesDir)) {
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.locator('#open-folder-btn').click(),
    ]);
    await chooser.setFiles(seriesDir);
    await page.waitForFunction(
      () =>
        document.body.classList.contains('has-study') &&
        document.querySelector('#series-panel .series-card.active')?.dataset.count === '24' &&
        document.getElementById('busy').hidden &&
        /\/ 24$/.test(document.getElementById('overlay-tr').textContent),
      null,
      { timeout: 30000 },
    );
    console.log('ok - folder picked again from top-left menu after closing');
  }

  // --- PACS / DICOMweb entry point ---
  await page.locator('#open-btn').click();
  await page.waitForSelector('#sheet:not([hidden])');
  assert((await page.locator('#open-pacs-btn').count()) === 1, 'open menu offers PACS/DICOMweb');
  await page.locator('#open-pacs-btn').click();
  await page.waitForSelector('#pacs-url');
  assert(
    (await page.locator('#pacs-connect-btn').count()) === 1 &&
      (await page.locator('#pacs-token').count()) === 1 &&
      (await page.locator('#pacs-url').getAttribute('placeholder')) === 'https://server/dicomweb',
    'PACS sheet exposes URL, token input and search button',
  );
  await page.locator('#sheet-close').click();
  await page.waitForSelector('#sheet', { state: 'hidden' });

  // --- Keyboard shortcuts (desktop) ---
  await page.keyboard.press('?');
  await page.waitForSelector('#sheet:not([hidden])');
  assert(
    (await page.locator('#sheet-title').textContent()) === 'Οδηγός χρήσης',
    'keyboard ? opens the help guide',
  );
  await page.keyboard.press('Escape');
  await page.waitForSelector('#sheet', { state: 'hidden' });
  await page.keyboard.press('2');
  assert(
    await page.locator('.mode-btn[data-mode="window"]').evaluate((b) => b.classList.contains('active')),
    'keyboard 2 selects W/L mode',
  );
  await page.keyboard.press('i');
  assert(
    await page.locator('#invert-btn').evaluate((b) => b.classList.contains('active')),
    'keyboard i toggles invert',
  );
  await page.keyboard.press('i');
  await page.keyboard.press('1');
  assert(
    await page.locator('.mode-btn[data-mode="scroll"]').evaluate((b) => b.classList.contains('active')),
    'keyboard 1 returns to scroll mode',
  );

  // --- English UI switch ---
  await page.locator('#lang-btn').click();
  await page.waitForTimeout(300);
  const enState = await page.evaluate(() => ({
    lang: document.documentElement.lang,
    langBtn: document.getElementById('lang-btn').textContent,
    scroll: document.querySelector('.mode-btn[data-mode="scroll"]').textContent,
    resetTitle: document.getElementById('reset-btn').title,
    glossaryTitle: document.getElementById('glossary-btn').title,
  }));
  assert(
    enState.lang === 'en' &&
      enState.scroll === 'Scroll' &&
      enState.resetTitle === 'Reset view' &&
      enState.glossaryTitle === 'Medical glossary' &&
      enState.langBtn === 'ΕΛ',
    'language switches UI to English',
  );
  await page.locator('#ov-modality .term').click();
  await page.waitForSelector('#sheet:not([hidden])');
  const enTerm = await page.evaluate(() => ({
    title: document.getElementById('sheet-title').textContent,
    body: document.getElementById('sheet-body').innerText,
  }));
  assert(
    /CT — Computed Tomography/.test(enTerm.title) && /X-ray images/.test(enTerm.body),
    'glossary term explanation switches to English',
  );
  await page.locator('#sheet-close').click();
  await page.waitForSelector('#sheet', { state: 'hidden' });
  await page.locator('#glossary-btn').click();
  await page.waitForSelector('#sheet:not([hidden])');
  const enGlossary = await page.evaluate(() => ({
    title: document.getElementById('sheet-title').textContent,
    placeholder: document.getElementById('glossary-search').placeholder,
  }));
  assert(
    enGlossary.title === 'Medical glossary' && /Search:/.test(enGlossary.placeholder),
    'glossary sheet shown in English',
  );
  await page.locator('#sheet-close').click();
  await page.locator('#lang-btn').click();
  await page.waitForTimeout(200);
  assert(
    (await page.locator('.mode-btn[data-mode="scroll"]').textContent()) === 'Κύλιση',
    'language switches back to Greek',
  );

  // --- PWA bits (production build only) ---
  if (!process.env.BASE_URL) {
    const manifest = await page.evaluate(async () => {
      const link = document.querySelector('link[rel="manifest"]');
      if (!link) return null;
      const res = await fetch(link.href);
      return res.json();
    });
    assert(manifest && manifest.icons?.length >= 2, 'manifest with icons present');
    const sw = await page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) return 'unsupported';
      const reg = await navigator.serviceWorker.getRegistration();
      return reg ? 'registered' : 'missing';
    });
    console.log('service worker:', sw);
  }

  const realErrors = errors.filter((e) => !/favicon|Failed to load resource.*404/.test(e));
  if (realErrors.length) {
    console.log('console errors:', realErrors);
  }
  assert(realErrors.length === 0, 'no console errors');
  console.log('SMOKE PASSED');
} finally {
  await browser.close();
  server?.close();
}
