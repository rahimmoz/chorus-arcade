// Headless export check, in two halves, in Chrome (or Edge), Firefox or WebKit: `node scripts/lazyexport.mjs firefox` runs
// the same pass in Playwright's Firefox, where there is no WebCodecs and the real-time WebM recorder has to carry the
// export. `node scripts/lazyexport.mjs webkit` runs it in Playwright's WebKit, whose Windows build has neither backend, so
// there the promise to keep is the degraded one. The
// dev half opens every game page and the Support page (not a game, so nothing else would load it) and fails if any game
// fetches the encoder,
// then builds a clip on Rush and clicks Export once: the encoder must not be fetched before that click, and the export
// must reach its done status. The production half builds the site, serves dist/ and asserts that no page references the
// encoder chunk and that a built page does not fetch it on load, so the built-chunk side of the split cannot regress
// either. The node suites never load a page and the smoke test never presses Export, so this is the only check that can
// see it.
import { readdir } from 'node:fs/promises';
import { chromium, firefox, webkit } from 'playwright-core';
import { build, createServer, preview } from 'vite';
import { checkSupportPage } from './supportpage.mjs';

/** The encoder: its module in dev, its built chunk, or the muxer it pulls in. */
const ENCODER = /\/src\/encode\.ts|\/assets\/encode-|mediabunny/;

let dev;
let site;
let browser;
let code = 0;
try {
  const engine = (process.argv[2] ?? 'chrome').toLowerCase();
  if (engine !== 'chrome' && engine !== 'firefox' && engine !== 'webkit') {
    throw new Error(`unknown engine "${engine}": use chrome, firefox or webkit`);
  }
  if (engine === 'firefox') {
    // Playwright's own Firefox build, not a system install: `npx playwright-core install firefox` fetches it.
    try {
      browser = await firefox.launch({
        headless: true,
        firefoxUserPrefs: { 'media.autoplay.default': 0, 'media.autoplay.blocking_policy': 0 },
      });
    } catch (e) {
      throw new Error(`No Playwright Firefox found. Run: npx playwright-core install firefox\n${e instanceof Error ? e.message.split('\n')[0] : e}`);
    }
  } else if (engine === 'webkit') {
    // Playwright's own WebKit build, not a system Safari: `npx playwright-core install webkit` fetches it. On Windows it
    // ships without WebCodecs, MediaRecorder and canvas.captureStream, which is why this pass checks both outcomes.
    try {
      browser = await webkit.launch({ headless: true });
    } catch (e) {
      throw new Error(`No Playwright WebKit found. Run: npx playwright-core install webkit\n${e instanceof Error ? e.message.split('\n')[0] : e}`);
    }
  } else {
    const options = { headless: true, args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'] };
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
  }

  const check = (ok, message) => { if (!ok) throw new Error(message); };

  /** Watches one page for anything this check treats as a failure. */
  const watch = (page, label) => {
    const errors = [];
    page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`${label} console: ${msg.text()}`); });
    page.on('pageerror', (err) => errors.push(`${label} pageerror: ${err.message}`));
    page.on('response', (res) => {
      // Some Chrome builds still ask for /favicon.ico; a 404 on that one path is not an app failure.
      if (res.url().endsWith('/favicon.ico')) return;
      if (res.status() >= 400) errors.push(`${label} http ${res.status()}: ${res.url()}`);
    });
    return errors;
  };

  /**
   * One page. On Firefox the WebCodecs APIs are removed before any script runs: Firefox ships them now, so the WebM
   * fallback only happens in browsers without them — and this pass is here to run that fallback on real Firefox
   * MediaRecorder, canvas capture and WebAudio rather than on a branch inside Chrome. WebKit is not touched: the build
   * this runs has no export backend at all, and the pass asserts that path rather than inventing one.
   */
  const newPage = async () => {
    const made = await browser.newPage();
    if (engine === 'firefox') {
      await made.addInitScript(() => { delete window.VideoEncoder; delete window.AudioEncoder; });
    }
    return made;
  };

  // ---------- every game page ----------
  dev = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
  await dev.listen();
  const devBase = dev.resolvedUrls?.local?.[0];
  if (!devBase) throw new Error('Vite did not report a local development URL.');

  // Rush comes last because it carries the export half too, so a page that quietly imports the muxer is caught on any
  // game, not only on the one that happens to be exported here.
  const quiet = [];
  for (const game of ['race', 'onbeat', 'clash', 'hotmic']) {
    const other = await newPage();
    const otherErrors = watch(other, game);
    const fetched = [];
    other.on('request', (req) => { if (ENCODER.test(req.url())) fetched.push(req.url()); });
    await other.goto(new URL(`${game}.html`, devBase).href, { waitUntil: 'load', timeout: 30000 });
    await other.waitForFunction(() => !!document.getElementById('build'), undefined, { timeout: 15000 });
    await other.waitForTimeout(250);
    check(fetched.length === 0, `${game}.html fetched the encoder on load: ${fetched.join(', ')}`);
    check(otherErrors.length === 0, otherErrors.join('\n'));
    await other.close();
    quiet.push(game);
  }

  // ---------- the Support page ----------
  // It is not a game, so the loop above never touches it: a typo in src/support.ts (a renamed element, a missing card,
  // a broken import) would ship unnoticed. Loading it here puts it in the gate.
  {
    const support = await newPage();
    const supportErrors = watch(support, 'support');
    await support.goto(new URL('support.html', devBase).href, { waitUntil: 'load', timeout: 30000 });
    const tips = await checkSupportPage(support, check);
    check(supportErrors.length === 0, supportErrors.join('\n'));
    await support.close();
    console.log(`  support page ok: ${tips.cards.length} tip link(s)${tips.empty ? ', empty note shown' : ''}`);
  }

  // ---------- Rush, which also exports ----------
  const page = await newPage();
  const errors = watch(page, 'rush');
  // Every fetch of the encoder, tagged with what the page was doing, so one before the click and one after it can be
  // told apart.
  const encoderFetches = [];
  let doing = 'loading';
  page.on('request', (req) => { if (ENCODER.test(req.url())) encoderFetches.push(`${doing}: ${req.url()}`); });

  const started = Date.now();
  await page.goto(new URL('rush.html', devBase).href, { waitUntil: 'load', timeout: 30000 });
  check(encoderFetches.length === 0, `opening Rush fetched the encoder: ${encoderFetches.join(', ')}`);

  // The page names the format it will produce as it loads, before anything is built, so an engine with no export backend
  // is caught before it is asked to decode a song it may not even have the audio stack for.
  const label = await page.evaluate(() => document.getElementById('export')?.textContent?.trim() ?? '');
  const format = label === 'Export MP4' ? 'MP4' : label === 'Export WebM' ? 'WEBM' : null;
  let finished;

  if (!format) {
    // Only WebKit may reach here: Playwright's WebKit ships no WebCodecs, no MediaRecorder and no canvas.captureStream,
    // and on Windows not even WebAudio, so no export can run there. The promise left to keep is the degraded one — the
    // button is disabled and the page says why — rather than a button that silently does nothing.
    check(engine === 'webkit', `the export button says "${label}" instead of naming a format`);
    check(await page.evaluate(() => document.getElementById('export')?.disabled === true),
      `a browser with no export backend left its Export button enabled ("${label}")`);
    const why = await page.evaluate(() => document.getElementById('status')?.textContent?.trim() ?? '');
    check(/cannot save video/i.test(why),
      `a browser with no export backend says "${why}" instead of saying it cannot save video`);
    check(encoderFetches.length === 0, `a browser that cannot export fetched the encoder: ${encoderFetches.join(', ')}`);
    finished = 'Export disabled (this engine has no WebCodecs, MediaRecorder or WebAudio, so nothing was built)';
  } else {
    // A click track, so the page has a song to build and export from.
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
      if (!input) throw new Error('the page has no song file input');
      const dt = new DataTransfer();
      dt.items.add(new File([ab], 'lazy.wav', { type: 'audio/wav' }));
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }, 12);
    await page.waitForFunction(() => (document.getElementById('songLabel')?.textContent ?? '').includes('lazy'), undefined, { timeout: 30000 });

    doing = 'building';
    await page.click('#build');
    await page.waitForFunction(() => {
      const button = document.getElementById('export');
      const status = document.getElementById('status')?.textContent ?? '';
      return !!(button && !button.disabled) || /wrong|cancel|failed|empty/i.test(status);
    }, undefined, { timeout: 120000 });
    const builtStatus = await page.evaluate(() => document.getElementById('status')?.textContent ?? '');
    check(!/wrong|cancel|failed|empty/i.test(builtStatus), `Rush did not build: ${builtStatus}`);
    check(encoderFetches.length === 0, `building a Rush clip fetched the encoder: ${encoderFetches.join(', ')}`);

    if (engine === 'firefox') {
      check(format === 'WEBM', `with WebCodecs removed, Firefox should offer Export WebM, not "${label}"`);
    }
    if (engine === 'webkit') {
      check(format === 'MP4', `WebKit has WebCodecs, so it should offer Export MP4, not "${label}"`);
    }

    doing = 'exporting';
    await page.click('#export');
    const handle = await page.waitForFunction(() => {
      const status = document.getElementById('status')?.textContent?.trim() ?? '';
      return /^Done\. Your (MP4|WEBM) downloaded\./.test(status) || /^Export failed/.test(status) ? status : false;
    }, undefined, { timeout: 180000 });
    finished = await handle.jsonValue();
    const done = /^Done\. Your (MP4|WEBM) downloaded\./.exec(finished);
    check(!!done, `the export did not finish: ${finished}`);
    const made = done[1];
    // The button has to name what the visitor is about to get. WebCodecs alone is not an encoder — a Linux Chrome has it
    // with no H.264 or AAC behind it (and GitHub's ubuntu runners are that Chrome) — so there the page must offer WebM
    // rather than promise an MP4 and deliver a WebM. Reading the label after the export lets the probe that asks the
    // encoders settle; the label read before the click may still be the optimistic one.
    const shown = await page.evaluate(() => document.getElementById('export')?.textContent?.trim() ?? '');
    const wanted = made === 'MP4' ? 'Export MP4' : 'Export WebM';
    check(shown === wanted, `the export produced ${made}, so the button should say "${wanted}", but it says "${shown}"`);
    if (made !== format) {
      check(made === 'WEBM', `the button offered ${format} but the export produced ${made}`);
      console.log(`  read as ${format} before the encoder probe answered, so the page recorded WebM; the button now says "${shown}".`);
    }

    const progress = await page.evaluate(() => document.getElementById('bar')?.value ?? -1);
    if (made === 'WEBM') console.log('  no MP4 encoder in this browser: the page offers and records WebM, as it should.');
    check(progress === 1, `the page said "${finished}" but its progress bar stopped at ${progress}`);
    check(encoderFetches.length > 0, 'the export finished without fetching the encoder, so it is bundled into the page again');
    const early = encoderFetches.filter((entry) => !entry.startsWith('exporting: '));
    check(early.length === 0, `the encoder was fetched before Export was clicked: ${early.join(', ')}`);
  }
  check(errors.length === 0, errors.join('\n'));
  await page.close();
  const liveSecs = (Date.now() - started) / 1000;

  // ---------- the production build ----------
  const builtAt = Date.now();
  const bundle = await build({ logLevel: 'error' });
  const chunks = (Array.isArray(bundle) ? bundle : [bundle])
    .flatMap((out) => out.output)
    .filter((out) => out.type === 'chunk');
  // The build's own module graph names the encoder chunk, so nothing has to guess it from a marker string.
  const encoderChunk = chunks.find((chunk) => Object.keys(chunk.modules).some((id) => /encode\.ts$/.test(id)));
  check(!!encoderChunk, 'the production build has no encode.ts chunk, so the encoder is bundled into a page again');
  const encoderFile = encoderChunk.fileName;

  site = await preview({ preview: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
  const href = site.resolvedUrls?.local?.[0];
  if (!href) throw new Error('Vite preview did not report a local URL.');

  const pages = (await readdir('dist')).filter((name) => name.endsWith('.html'));
  check(pages.length >= 6, `dist/ has only ${pages.length} page(s) to serve`);
  for (const name of pages) {
    const res = await fetch(new URL(name, href));
    check(res.ok, `${name} did not load from dist/ (HTTP ${res.status})`);
    const html = await res.text();
    check(!html.includes(encoderFile), `${name} references the encoder chunk ${encoderFile}`);
  }

  // An HTML scan would miss a page that prefetches the chunk from script, so open one built page for real.
  const builtPage = await newPage();
  const builtErrors = watch(builtPage, 'built rush');
  const builtFetches = [];
  builtPage.on('request', (req) => { if (ENCODER.test(req.url()) || req.url().includes(encoderFile)) builtFetches.push(req.url()); });
  await builtPage.goto(new URL('rush.html', href).href, { waitUntil: 'load', timeout: 30000 });
  await builtPage.waitForTimeout(500);
  check(builtFetches.length === 0, `the built Rush page fetched the encoder on load: ${builtFetches.join(', ')}`);
  check(builtErrors.length === 0, builtErrors.join('\n'));
  await builtPage.close();

  const note = engine === 'firefox' ? ' with WebCodecs removed' : '';
  const outcome = format
    ? `${finished} after ${liveSecs.toFixed(1)} s on the dev page, ${encoderFetches.length} encoder request(s) only at the click, progress 1`
    : `${finished}; the encoder was never fetched`;
  console.log(`lazy export ok on ${engine}${note}: ${outcome}; `
    + `${quiet.length + 1} game pages opened without fetching it.`);
  console.log(`  built in ${((Date.now() - builtAt) / 1000).toFixed(1)} s: ${pages.length} pages served, none references `
    + `${encoderFile} (${Math.round(encoderChunk.code.length / 1024)} kB), and the built Rush page does not fetch it.`);
} catch (e) {
  code = 1;
  console.error(`lazy export FAILED: ${e instanceof Error ? e.message : e}`);
} finally {
  if (browser) await browser.close().catch(() => {});
  if (site) await new Promise((done) => site.httpServer.close(done));
  if (dev) await dev.close().catch(() => {});
}
process.exitCode = code;
