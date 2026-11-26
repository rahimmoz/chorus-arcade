// Runs the deterministic worker-vs-main build check in headless Chrome (or Edge).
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
  const url = new URL('buildcheck.html', base).href;

  const options = { headless: true };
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
  await page.waitForFunction(() => window.__buildCheck !== undefined, undefined, { timeout: 180000 });
  const result = await page.evaluate(() => window.__buildCheck);

  if (!result?.ok) {
    code = 1;
    console.error(`build check FAILED: ${result?.error ?? 'the page returned no result'}`);
    for (const line of result?.log ?? []) console.error(`  ${line}`);
  } else {
    console.log(`build ok: ${result.checks.length} deterministic checks passed across race, Onbeat, Mic Clash and Hot Mic, plus cancel/recovery`);
  }
} catch (e) {
  code = 1;
  console.error(e instanceof Error ? e.message : e);
} finally {
  if (browser) await browser.close().catch(() => {});
  if (server) await server.close().catch(() => {});
}
process.exitCode = code;
