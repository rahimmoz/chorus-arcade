// Runs the real browser export check in headless Chrome (or Edge), then reports the decoded clip.
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

let server;
let browser;
let code = 0;
try {
  server = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
  await server.listen();
  const base = server.resolvedUrls?.local?.[0];
  if (!base) throw new Error('Vite did not report a local development URL.');
  const url = new URL('exportcheck.html', base).href;

  const options = { headless: true, args: ['--autoplay-policy=no-user-gesture-required'] };
  const candidates = [
    process.env.CHROME_PATH ? { ...options, executablePath: process.env.CHROME_PATH } : null,
    { ...options, channel: 'chrome' },
    { ...options, channel: 'msedge' },
  ].filter(Boolean);
  const failures = [];
  for (const candidate of candidates) {
    try { browser = await chromium.launch(candidate); break; } catch (e) {
      failures.push(`${candidate.channel ?? candidate.executablePath}: ${e instanceof Error ? e.message.split('\n')[0] : e}`);
    }
  }
  if (!browser) throw new Error(`No Chrome or Edge found. Set CHROME_PATH to a Chromium binary.\n${failures.join('\n')}`);

  const page = await browser.newPage();
  page.on('console', (msg) => { if (msg.type() === 'error') console.error(`[browser] ${msg.text()}`); });
  page.on('pageerror', (err) => console.error(`[page] ${err.message}`));
  await page.goto(url, { waitUntil: 'load', timeout: 30000 });
  await page.waitForFunction(() => window.__exportCheck !== undefined, undefined, { timeout: 180000 });
  const result = await page.evaluate(() => window.__exportCheck);

  if (!result?.ok) {
    code = 1;
    console.error(`export check FAILED: ${result?.error ?? 'the page returned no result'}`);
    for (const line of result?.log ?? []) console.error(`  ${line}`);
  } else {
    const { mp4, webm, rush } = result;
    console.log(`export ok: MP4 ${mp4.duration.toFixed(2)} s, ${mp4.frames} frames, ${mp4.width}x${mp4.height}, ` +
      `audio ${mp4.audioSeconds.toFixed(2)} s @ ${Math.round(mp4.audioHz)} Hz, ${(mp4.size / 1024).toFixed(0)} kB; ` +
      `WebM ${webm.duration.toFixed(2)} s, ${webm.frames} frames, audio ${webm.audioSeconds.toFixed(2)} s @ ${Math.round(webm.audioHz)} Hz; ` +
      `Rush clip ${rush.duration.toFixed(2)} s, ${rush.frames} frames, mean pixel difference ${rush.meanDiff.toFixed(1)} ` +
      `from the preview, audio ${(rush.audioRatio * 100).toFixed(0)}% of the mix @ ${Math.round(rush.audioHz)} Hz`);
  }
} catch (e) {
  code = 1;
  console.error(e instanceof Error ? e.message : e);
} finally {
  if (browser) await browser.close().catch(() => {});
  if (server) await server.close().catch(() => {});
}
process.exitCode = code;
