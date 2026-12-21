// Opens a visible browser window on the viewer with a study preloaded (keeps running until closed).
import { chromium } from 'playwright-core';

const zip = process.argv[2];
const url = process.argv[3] ?? 'http://localhost:5173/';
const seriesIndex = Number(process.argv[4] ?? 2);

const browser = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: false,
  args: ['--start-maximized'],
});
const context = await browser.newContext({ viewport: null });
const page = await context.newPage();
await page.goto(url, { waitUntil: 'networkidle' });
await page.waitForTimeout(800);
await page.setInputFiles('#file-input', zip);
await page.waitForFunction(
  () =>
    document.body.classList.contains('has-study') &&
    document.getElementById('busy').hidden &&
    /\d+ \/ \d+/.test(document.getElementById('overlay-tr').textContent),
  null,
  { timeout: 120000 },
);
await page.waitForTimeout(800);
const count = await page.locator('#series-select option').count();
if (seriesIndex < count) {
  await page.selectOption('#series-select', String(seriesIndex));
}
await page.waitForTimeout(2000);
console.log('READY', await page.locator('#overlay-tr').textContent(), await page.locator('#ov-series').textContent());
await new Promise((resolve) => browser.on('disconnected', resolve));
