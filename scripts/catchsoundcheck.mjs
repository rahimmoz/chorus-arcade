// Headless check for Hot Mic's Catch sound switch (npm run catchsoundcheck).
//
// For a plain song and for a song with a character voice on every dancer, it builds a 15 s clip through the real page
// with Catch sound unticked, records the buffer the page hands to the speakers, exports through the production path and
// decodes the file back. It then ticks the box on the same clip and proves nothing rebuilt.
//
// The regression it guards: a soundtrack whose quietest 100 ms window is far below its median has the catch duck in
// it (stopForCuts), and that is the same call that writes the scratch. Unticked playback and export must leave that
// profile alone; ticking the box must bring the duck back, so the measurement cannot pass by accident.
import { Buffer } from 'node:buffer';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const CLIP_SECONDS = 15;
/** Unticked: no duck at all, so the quietest window should sit close to the median. */
const NO_DUCK = 0.5;
/** Ticked: the duck falls to 4% of the song, so anything under a third proves the control is live. */
const DUCKED = 0.35;
/** Chrome's canvas text rasterisation can move a few glyph-edge samples between paints; whole shapes would move more. */
const MAX_FRAME_NOISE = 1000; // of 1080x1920
const SAMPLE_RATE = 48000;

const failures = [];
function check(ok, message) {
  if (!ok) failures.push(message);
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${message}`);
}
const round = (n) => Math.round(n * 1000) / 1000;

/** Writes mono float samples as a 16-bit stereo WAV, so the page decodes it with the browser's own decoder. */
function wav(samples, sr = SAMPLE_RATE) {
  const n = samples.length;
  const bytes = 44 + n * 4;
  const buf = Buffer.alloc(bytes);
  buf.write('RIFF', 0); buf.writeUInt32LE(bytes - 8, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(n * 4, 40);
  let at = 44;
  for (let i = 0; i < n; i++) {
    const v = Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32767)));
    buf.writeInt16LE(v, at); buf.writeInt16LE(v, at + 2); at += 4;
  }
  return buf;
}

/**
 * The song: a steady 220 Hz tone with a click on every beat at 120 BPM. A constant bed makes a duck unmistakable —
 * anything that dips far below the median is the catch effect, not the music.
 */
function songBed(seconds = 20) {
  const n = Math.round(seconds * SAMPLE_RATE);
  const out = new Float32Array(n);
  let seed = 12345;
  for (let i = 0; i < n; i++) {
    const t = i / SAMPLE_RATE, phase = t % 0.5;
    let v = 0.26 * Math.sin(2 * Math.PI * 220 * t);
    if (phase < 0.06) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      v += (0.55 * Math.sin(2 * Math.PI * 1000 * phase) + 0.2 * (seed / 4294967296 * 2 - 1)) * Math.exp(-phase * 55);
    }
    out[i] = v;
  }
  return wav(out);
}

/** A character voice: a quiet steady tone, so the mix keeps one level whether a dancer sings or not. */
function voiceBed(hz) {
  const n = Math.round(10 * SAMPLE_RATE);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SAMPLE_RATE;
    out[i] = 0.1 * Math.sin(2 * Math.PI * hz * t) * (1 + 0.1 * Math.sin(2 * Math.PI * 3 * t));
  }
  return wav(out);
}

let server, browser, code = 0;
try {
  server = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
  await server.listen();
  const base = server.resolvedUrls?.local?.[0];
  if (!base) throw new Error('Vite did not report a local development URL.');
  const pageUrl = new URL('hotmic.html', base).href;

  const options = { headless: true, args: ['--autoplay-policy=no-user-gesture-required'] };
  for (const candidate of [{ ...options, channel: 'chrome' }, { ...options, channel: 'msedge' }]) {
    try { browser = await chromium.launch(candidate); break; } catch { /* try the next browser */ }
  }
  if (!browser) throw new Error('No Chrome or Edge found. Set CHROME_PATH to a Chromium binary.');

  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error(`[page] ${e.message}`));

  // Record the buffers the page actually plays, and the blob it hands to the download link. Runs in every document,
  // so each scenario starts with empty counters.
  await page.addInitScript(() => {
    window.__played = [];
    window.__srcs = [];
    window.__snaps = {};
    window.__exports = [];
    window.__downloadName = '';
    const create = AudioContext.prototype.createBufferSource;
    AudioContext.prototype.createBufferSource = function patched() {
      const src = create.call(this);
      const start = src.start.bind(src);
      src.start = (...args) => {
        const record = { ended: false };
        window.__srcs.push(record);
        src.onended = () => { record.ended = true; }; // the clip's real end, not a bar estimate
        try { if (src.buffer) window.__played.push(src.buffer); } catch { /* capture is best effort */ }
        return start(...args);
      };
      return src;
    };
    const createUrl = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (obj) => {
      try { if (obj instanceof Blob && obj.type.startsWith('video/')) window.__exports.push(obj); } catch { /* not a blob */ }
      return createUrl(obj);
    };
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function patched() {
      if (this.download) { window.__downloadName = this.download; return; } // do not write files in a check
      return click.call(this);
    };
  });

  /** Loads a voice track on racer `index` through the panel's own picker, as a person would. */
  async function loadVoice(index, hz) {
    const row = page.locator('#racers > li').nth(index);
    await row.locator('button.chip').nth(1).click(); // colour, name, Face chip, Voice chip
    await page.waitForSelector('#picker[open]', { timeout: 15000 });
    const chooser = page.waitForEvent('filechooser', { timeout: 15000 });
    await page.click('#voiceFile');
    const picked = await chooser;
    await picked.setFiles({ name: `voice-${hz}.wav`, mimeType: 'audio/wav', buffer: voiceBed(hz) });
    await page.waitForFunction(() => /has a voice now/.test(document.querySelector('#status').textContent), undefined, { timeout: 30000 });
  }

  async function runScenario({ label, voices }) {
    console.log(`\n${label}`);
    await page.goto(pageUrl, { waitUntil: 'load', timeout: 30000 });
    await page.waitForSelector('#catchSound', { timeout: 15000 });
    await page.waitForSelector('#racers > li', { timeout: 15000 });

    await page.setInputFiles('#songFile', { name: 'catch-bed.wav', mimeType: 'audio/wav', buffer: songBed() });
    await page.waitForFunction(() => document.querySelector('#songLabel').textContent.includes('catch-bed.wav'), undefined, { timeout: 30000 });
    await page.selectOption('#len', String(CLIP_SECONDS));

    const rows = await page.locator('#racers > li').count();
    for (let i = 0; i < voices; i++) await loadVoice(i, 330 + i * 55);
    const loaded = await page.locator('#racers > li button.chip').allTextContents();
    if (voices) check(loaded.some((t) => /^voice-\d+\.wav$/.test(t.trim())), `a character voice is loaded on the lineup (${voices} of ${rows})`);

    check(await page.isChecked('#catchSound'), 'Catch sound mounts ticked by default');
    await page.uncheck('#catchSound');
    check(!(await page.isChecked('#catchSound')), 'Catch sound is unticked for this build');

    await page.click('#build');
    await page.waitForFunction(() => /^Built:|^Could not|^Build cancelled|settings changed/.test(document.querySelector('#status').textContent),
      undefined, { timeout: 180000 });
    const built = (await page.textContent('#status')).trim();
    console.log(`  built: ${built}`);
    check(built.startsWith('Built:'), `the clip built with catches (${built})`);
    const caught = +(/· (\d+) caught/.exec(built)?.[1] ?? 0);
    check(caught > 0, `the built clip has catches to test (${caught})`);
    check(voices ? !built.includes('no voices loaded') : built.includes('no voices loaded'),
      voices ? 'the build mixed the character voices' : 'the build used the plain song');

    const state = () => page.evaluate(() => ({
      seed: document.querySelector('#seed').value,
      winner: document.querySelector('#winner').value,
      status: document.querySelector('#status').textContent,
    }));
    const builtState = await state();

    // The stage bitmap, kept whole, so two moments can be compared pixel for pixel.
    const snap = (key) => page.evaluate((k) => {
      const canvas = document.querySelector('#stage');
      window.__snaps[k] = new Uint8ClampedArray(canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data);
    }, key);
    const diff = (key) => page.evaluate((k) => {
      const a = window.__snaps[k];
      const canvas = document.querySelector('#stage');
      const b = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      const w = canvas.width;
      let max = 0, over8 = 0, x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
      for (let i = 0; i < a.length; i += 4) {
        const d = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]));
        if (d > max) max = d;
        if (d > 8) {
          over8++;
          const p = i / 4, x = p % w, y = Math.floor(p / w);
          if (x < x0) x0 = x; if (x > x1) x1 = x;
          if (y < y0) y0 = y; if (y > y1) y1 = y;
        }
      }
      return { max, over8, total: a.length / 4, box: over8 ? [x0, y0, x1, y1] : null };
    }, key);

    const waitForPlayback = async (index) => {
      await page.waitForFunction((i) => window.__srcs[i]?.ended, index, { timeout: 90000 });
      await page.waitForTimeout(400); // the render loop paints the last frame on the next tick after the audio ends
    };

    await page.waitForFunction(() => window.__srcs.length >= 1, undefined, { timeout: 30000 });
    await waitForPlayback(0);
    await snap('built');

    await page.click('#export');
    await page.waitForFunction(() => /^Done\.|^Export failed/.test(document.querySelector('#status').textContent),
      undefined, { timeout: 540000 });
    const exportStatus = (await page.textContent('#status')).trim();
    check(exportStatus.startsWith('Done.'), `the export finished (${exportStatus})`);
    await snap('export');
    const builtVsExport = await diff('built');
    check(builtVsExport.over8 <= MAX_FRAME_NOISE,
      `the export ends on the built clip's last frame (${builtVsExport.over8} pixels differ by more than 8/255 of ${builtVsExport.total})`);

    await page.check('#catchSound');
    await page.waitForFunction(() => window.__srcs.length >= 2, undefined, { timeout: 60000 });
    await waitForPlayback(1);
    const remixedState = await state();
    const builtVsRemix = await diff('built');
    const exportVsRemix = await diff('export');

    const report = await page.evaluate(async ([clipSeconds, probe]) => {
      const mod = await import(/* @vite-ignore */ probe);
      const from = 1, to = clipSeconds - 1;
      const played = window.__played.slice(0, 2).map((b) => mod.audioStats(b.getChannelData(0), b.sampleRate, from, to));
      const exported = window.__exports.length ? await mod.probeExport(window.__exports[0], from, to) : null;
      return { played, exported, downloadName: window.__downloadName, exports: window.__exports.length };
    }, [CLIP_SECONDS, '/src/catchsoundprobe.ts']);

    const [off, on] = report.played;
    const e = report.exported;
    console.log(`  unticked mix: quietest window ${round(off.minRatio)} of the median, peak ${round(off.maxAbs)}, ${off.windows} windows`);
    console.log(`  ticked mix:   quietest window ${round(on.minRatio)} of the median, peak ${round(on.maxAbs)}`);
    if (e) console.log(`  export:       ${e.duration.toFixed(2)}s ${e.width}x${e.height}, quietest window ${round(e.minRatio)} of the median, peak ${round(e.maxAbs)}`);

    check(off.windows > 100, 'the unticked soundtrack was long enough to measure');
    check(off.minRatio > NO_DUCK, `unticked playback has no duck (${round(off.minRatio)} of the median)`);
    check(on.minRatio < DUCKED, `the same clip with the box ticked does duck, so the measurement is live (${round(on.minRatio)} of the median)`);

    check(report.exports === 1, 'one export blob was produced');
    check(!!e, 'the export was captured for decoding');
    if (e) {
      check(Math.abs(e.duration - CLIP_SECONDS) < 0.5, `the export is ${CLIP_SECONDS}s long (${e.duration.toFixed(2)}s)`);
      check(e.width === 1080 && e.height === 1920, `the export is the full stage (${e.width}x${e.height})`);
      check(e.minRatio > NO_DUCK, `the exported audio has no duck (${round(e.minRatio)} of the median)`);
      // AAC overshoot adds a few hundredths at the peak; a scratch adds ~0.6 before the mix's peak limiter.
      check(e.maxAbs <= off.maxAbs + 0.06, `the exported audio has no added transient (peak ${round(e.maxAbs)} vs played ${round(off.maxAbs)})`);
      check(new RegExp(`^hotmic-${builtState.seed}\\.(mp4|webm)$`).test(report.downloadName),
        `the export is named for the built seed (${report.downloadName})`);
    }

    check(remixedState.seed === builtState.seed, `the seed is unchanged after the toggle (${builtState.seed})`);
    check(remixedState.winner === builtState.winner, `the winner is unchanged after the toggle (${builtState.winner})`);
    check(!remixedState.status.startsWith('Built:'), 'ticking Catch sound did not rebuild the clip');
    check(exportVsRemix.over8 <= MAX_FRAME_NOISE,
      `the last frame after the toggle is the exported last frame (${exportVsRemix.over8} pixels differ by more than 8/255)`);
    check(builtVsRemix.over8 <= MAX_FRAME_NOISE,
      `the last frame after the toggle is the built last frame (${builtVsRemix.over8} pixels differ by more than 8/255)`);
  }

  await runScenario({ label: 'Plain song (no voices)', voices: 0 });
  await runScenario({ label: 'Song with a character voice on every dancer', voices: 4 });
} catch (error) {
  code = 1;
  console.error(error instanceof Error ? error.message : error);
} finally {
  if (browser) await browser.close().catch(() => {});
  if (server) await server.close().catch(() => {});
}
if (failures.length) {
  code = 1;
  console.error(`\n${failures.length} catch sound check(s) failed:`);
  for (const f of failures) console.error(`  - ${f}`);
} else {
  console.log('\ncatch sound ok: no duck or scratch in playback or the export, with and without character voices, ' +
    'and the built clip is untouched');
}
process.exitCode = code;
