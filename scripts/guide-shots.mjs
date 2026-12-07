// Makes the screenshots used by how-to-make-a-marble-race-video.html from the real app. Run it after a panel or
// stage change so the guide never shows an old UI: `npm run guideshots`.
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

let server;
let browser;
try {
  server = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
  await server.listen();
  const base = server.resolvedUrls?.local?.[0];
  if (!base) throw new Error('Vite did not report a local development URL.');

  browser = await chromium.launch({ channel: 'chrome' });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

  await page.goto(new URL('race.html', base).href, { waitUntil: 'load', timeout: 30000 });
  await page.waitForFunction(() => document.querySelectorAll('#racers li').length > 0, undefined, { timeout: 15000 });

  // A generated 15-second click track: the guide needs a real waveform and race, not a mocked one.
  await page.evaluate((seconds) => {
    const sr = 44100, n = Math.round(sr * seconds), ab = new ArrayBuffer(44 + n * 2), dv = new DataView(ab);
    const w = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); dv.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
    dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
    dv.setUint32(24, sr, true); dv.setUint32(28, sr * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
    w(36, 'data'); dv.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) {
      const t = i / sr, env = Math.max(0, 1 - (t % 0.5) / 0.12);
      dv.setInt16(44 + i * 2, (Math.sin(2 * Math.PI * 120 * t) * 0.6 + Math.sin(2 * Math.PI * 7000 * t) * 0.12) * env * 32767, true);
    }
    const input = document.getElementById('songFile');
    if (!input) throw new Error('the race page has no song file input');
    const dt = new DataTransfer();
    dt.items.add(new File([ab], 'my-song.wav', { type: 'audio/wav' }));
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, 15);
  await page.waitForFunction(() => (document.getElementById('songLabel')?.textContent ?? '').includes('my-song'), undefined, { timeout: 30000 });
  await page.selectOption('#len', '15');
  await page.fill('#title', 'My First Race');
  await page.waitForTimeout(600);

  await mkdir('public/guide', { recursive: true });
  const shot = async (selector, name) => {
    const el = page.locator(selector).first();
    await el.scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    await el.screenshot({ path: `public/guide/${name}.jpg`, type: 'jpeg', quality: 85 });
    console.log(`wrote public/guide/${name}.jpg`);
  };

  await shot('#panel > section:nth-of-type(1)', '1-pick-a-song');
  await shot('#panel > section:nth-of-type(2)', '2-name-the-lineup');

  await page.evaluate(() => { const c = document.querySelector('main.controls'); if (c) c.scrollTop = 0; });
  await page.waitForTimeout(200);
  await page.click('#build');
  await page.waitForFunction(() => {
    const exportButton = document.getElementById('export');
    return !!exportButton && !exportButton.disabled;
  }, undefined, { timeout: 120000 });
  await page.waitForTimeout(900);
  await page.locator('.stage').screenshot({ path: 'public/guide/3-build.jpg', type: 'jpeg', quality: 85 });
  console.log('wrote public/guide/3-build.jpg');

  await page.click('#export');
  await page.waitForFunction(() => /^Done\. Your (MP4|WEBM) downloaded\./.test(document.getElementById('status')?.textContent ?? ''), undefined, { timeout: 120000 });
  await page.waitForTimeout(400);
  await page.locator('.stage').screenshot({ path: 'public/guide/4-export.jpg', type: 'jpeg', quality: 85 });
  console.log('wrote public/guide/4-export.jpg');
  console.log(`export status: ${await page.evaluate(() => document.getElementById('status')?.textContent)}`);

  if (errors.length) throw new Error(`the page logged errors:\n${errors.join('\n')}`);
} finally {
  if (browser) await browser.close().catch(() => {});
  if (server) await server.close().catch(() => {});
}
