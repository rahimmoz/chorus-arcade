// Headless smoke: the shelf and every game must load with no console error and no 4xx/5xx, and each game must build a
// preview from a song. Runs the real pages in headless Chrome (or Edge), the same way a player would.
import { readFile } from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { build, createServer } from 'vite';
import { checkSupportPage } from './supportpage.mjs';

let server;
let browser;
let code = 0;
try {
  server = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
  await server.listen();
  const base = server.resolvedUrls?.local?.[0];
  if (!base) throw new Error('Vite did not report a local development URL.');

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

  const SECONDS = 12;
  const log = [];
  const startedAll = Date.now();
  const hub = new URL('/', base);

  /** Watches one page for anything the smoke test treats as a failure. */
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

  const check = (ok, message) => {
    if (!ok) throw new Error(message);
  };

  /** The tour card must stay inside the viewport and clear of the control it is spotlighting. */
  const tourLayout = (page) => page.evaluate(() => {
    const tip = document.querySelector('.tour-tip')?.getBoundingClientRect();
    const spot = document.querySelector('.tour-spot')?.getBoundingClientRect();
    if (!tip || !spot) return { inside: false, overlap: true, step: '' };
    return {
      inside: tip.left >= -0.5 && tip.top >= -0.5 && tip.right <= innerWidth + 0.5 && tip.bottom <= innerHeight + 0.5,
      overlap: !(tip.right <= spot.left || tip.left >= spot.right || tip.bottom <= spot.top || tip.top >= spot.bottom),
      step: document.querySelector('.tour-count')?.textContent?.trim() ?? '',
    };
  });

  /**
   * A page meant to be shared has to carry its preview tags. Nothing in the dev server or the build enforces them, so
   * without this a new page would ship as a bare link, which no other check here would notice.
   */
  const checkPreviewTags = async (page, label, absolute = true) => {
    const tags = await page.evaluate(() => ({
      ogTitle: document.querySelector('meta[property="og:title"]')?.getAttribute('content')?.trim() ?? '',
      card: document.querySelector('meta[name="twitter:card"]')?.getAttribute('content')?.trim() ?? '',
      theme: document.querySelector('meta[name="theme-color"]')?.getAttribute('content')?.trim() ?? '',
      ogUrl: document.querySelector('meta[property="og:url"]')?.getAttribute('content')?.trim() ?? '',
      ogImage: document.querySelector('meta[property="og:image"]')?.getAttribute('content')?.trim() ?? '',
      twitterImage: document.querySelector('meta[name="twitter:image"]')?.getAttribute('content')?.trim() ?? '',
      canonical: document.querySelector('link[rel="canonical"]')?.getAttribute('href')?.trim() ?? '',
    }));
    const required = [
      ['og:title', tags.ogTitle],
      ['twitter:card', tags.card],
      ['theme-color', tags.theme],
    ];
    // The 404 is deliberately not a shareable page: it keeps its own inline head and has no canonical URL.
    if (absolute) required.push(
      ['og:url', tags.ogUrl],
      ['og:image', tags.ogImage],
      ['twitter:image', tags.twitterImage],
      ['link rel=canonical', tags.canonical],
    );
    const missing = required.filter(([, value]) => !value).map(([name]) => name);
    check(missing.length === 0, `${label}: missing share-preview tags (${missing.join(', ')})`);
    if (!absolute) return;
    check(tags.card === 'summary_large_image', `${label}: twitter:card is "${tags.card}", not summary_large_image`);
    check(/^https:\/\//.test(tags.ogUrl), `${label}: og:url is not absolute (${tags.ogUrl})`);
    check(/^https:\/\//.test(tags.ogImage), `${label}: og:image is not absolute (${tags.ogImage})`);
    check(tags.canonical === tags.ogUrl, `${label}: canonical (${tags.canonical}) and og:url (${tags.ogUrl}) disagree`);
  };

  // The shelf is the list of games: whatever cards the hub renders is what this test covers, so a new game in
  // src/games.ts is picked up without editing this file.
  const games = [];
  {
    const page = await browser.newPage();
    const errors = watch(page, 'hub');
    await page.goto(hub.href, { waitUntil: 'load', timeout: 30000 });
    await page.waitForFunction(() => document.querySelectorAll('#shelf li a.thumb').length > 0, undefined, { timeout: 15000 });
    const cards = await page.evaluate(() => [...document.querySelectorAll('#shelf li a.thumb')].map((a) => ({
      href: a.getAttribute('href'),
      name: a.querySelector('.name')?.textContent?.trim() ?? '',
    })));
    const supportHref = await page.evaluate(() => document.querySelector('a.support-link')?.getAttribute('href') ?? '');
    const footerHrefs = await page.evaluate(() => [...document.querySelectorAll('.site-foot a')].map((a) => a.getAttribute('href') ?? ''));
    const guideLinks = await page.evaluate(() => [...document.querySelectorAll('a[href*="how-to-make-a-marble-race-video.html"]')].length);
    await checkPreviewTags(page, 'hub');
    await page.close();
    check(errors.length === 0, errors.join('\n'));
    check(cards.length > 0, 'the shelf has no game cards');
    for (const card of cards) {
      check(!!card.href, `the shelf card "${card.name}" has no link`);
      const url = new URL(card.href, hub);
      check(/\.html$/i.test(url.pathname), `the shelf card "${card.name || card.href}" does not link to a page (${url.href})`);
      check(url.origin === hub.origin, `the shelf card "${card.name || card.href}" leaves the arcade (${url.href})`);
      const label = url.pathname.replace(/^\//, '').replace(/\.html$/i, '') || 'game';
      if (!games.some((g) => g.href === url.href)) games.push({ href: url.href, label });
    }
    // The donation page and the small print have to be reachable from the shelf itself, not only from a game's footer.
    for (const wanted of ['support.html', 'privacy.html', 'terms.html']) {
      check(footerHrefs.some((href) => href.endsWith(wanted)), `the shelf footer does not link to ${wanted}`);
    }
    check(guideLinks >= 2, `the shelf links to the guide ${guideLinks} time(s); expected the steps and the FAQ`);
    log.push(`hub: ${games.length} games on the shelf, guide linked from steps and FAQ`);

    // The Support page is not a game, so the shelf's cards do not cover it: it gets its own pass. Every tip it lists
    // has to be a real https link, and with none configured the page has to say so instead of offering a dead card.
    const support = await browser.newPage();
    const supportErrors = watch(support, 'support');
    await support.goto(new URL(supportHref, hub).href, { waitUntil: 'load', timeout: 30000 });
    check(supportHref.endsWith('support.html'), `the shelf does not link to the Support page (${supportHref})`);
    await checkPreviewTags(support, 'support');
    const tips = await checkSupportPage(support, check);
    check(supportErrors.length === 0, supportErrors.join('\n'));
    await support.close();
    log.push(`support: ${tips.cards.length} tip link(s)${tips.empty ? ', empty note shown' : ''}`);

    // The legal pages and the 404 are where a stale shared link or a curious visitor lands: load them, so they cannot
    // 404, and require each to lead back into the arcade.
    for (const legal of ['privacy.html', 'terms.html', '404.html']) {
      const legalPage = await browser.newPage();
      const legalErrors = watch(legalPage, legal);
      await legalPage.goto(new URL(legal, hub).href, { waitUntil: 'load', timeout: 30000 });
      await checkPreviewTags(legalPage, legal, legal !== '404.html');
      const back = await legalPage.evaluate(() => [...document.querySelectorAll('a')]
        .some((a) => ['/', './', './index.html'].includes(a.getAttribute('href') ?? '')));
      check(back, `${legal}: no way back to the arcade`);
      check(legalErrors.length === 0, legalErrors.join('\n'));
      await legalPage.close();
      log.push(`${legal}: loaded, share tags, links back`);
    }

    // The how-to guide is a share entry point of its own: it has to load, carry the preview tags, show its real
    // screenshots and open the feedback dialog. No other check visits this page, so a broken image or a dialog that
    // never opens would otherwise ship silently.
    {
      const page = await browser.newPage();
      const errors = watch(page, 'guide');
      await page.goto(new URL('how-to-make-a-marble-race-video.html', base).href, { waitUntil: 'load', timeout: 30000 });
      await checkPreviewTags(page, 'guide');
      const title = await page.title();
      check(/marble race video/i.test(title), `guide: the title does not name the marble race video (${title})`);
      const structure = await page.evaluate(() => ({
        steps: document.querySelectorAll('article .step').length,
        shots: document.querySelectorAll('article .shot img').length,
        faq: document.querySelectorAll('.snags details').length,
        cta: document.querySelector('.guide-cta a[href$="race.html"]')?.getAttribute('href') ?? '',
      }));
      check(structure.steps >= 4, `guide: only ${structure.steps} steps`);
      check(structure.shots >= 4, `guide: only ${structure.shots} screenshots`);
      check(structure.faq >= 4, `guide: only ${structure.faq} common-snag answers`);
      check(structure.cta.endsWith('race.html'), 'guide: the closing CTA does not open Marble Race');

      // Lazy images load only as they approach the viewport, so walk the page before requiring them.
      const height = await page.evaluate(() => document.body.scrollHeight);
      for (let y = 0; y < height; y += 700) {
        await page.evaluate((y) => window.scrollTo(0, y), y);
        await page.waitForTimeout(120);
      }
      await page.waitForFunction(() => [...document.querySelectorAll('article .shot img')]
        .every((img) => img.complete && img.naturalWidth > 0), undefined, { timeout: 15000 });
      const images = await page.evaluate(() => [...document.querySelectorAll('article .shot img')].map((img) => ({
        src: new URL(img.src).pathname,
        width: img.naturalWidth,
        height: img.naturalHeight,
      })));
      const broken = images.filter((img) => img.width === 0);
      check(broken.length === 0, `guide: screenshots did not load: ${broken.map((i) => i.src).join(', ')}`);

      await page.evaluate(() => window.scrollTo(0, 0));
      await page.click('.feedback-fab');
      await page.waitForSelector('.feedback-dialog[open]', { timeout: 5000 });
      const feedback = await page.evaluate(() => ({
        title: document.querySelector('.feedback-dialog h2')?.textContent?.trim() ?? '',
        tabs: [...document.querySelectorAll('.feedback-tab')].map((button) => button.textContent?.trim() ?? ''),
        message: !!document.querySelector('.feedback-message'),
        copy: !!document.querySelector('.feedback-copy'),
        github: document.querySelector('.feedback-github')?.getAttribute('href') ?? '',
      }));
      check(/send feedback/i.test(feedback.title), 'guide: the Feedback dialog did not open');
      check(feedback.tabs.length === 2 && /bug/i.test(feedback.tabs[0]) && /idea/i.test(feedback.tabs[1]), `guide: the feedback types are missing (${feedback.tabs.join(', ')})`);
      check(feedback.message, 'guide: the Feedback dialog has no note field');
      check(feedback.copy, 'guide: the Feedback dialog has no copy button');
      check(feedback.github.includes('bug_report.yml'), `guide: the bug destination is wrong (${feedback.github})`);
      await page.click('.feedback-tab[data-kind="idea"]');
      const ideaDestination = await page.evaluate(() => document.querySelector('.feedback-github')?.getAttribute('href') ?? '');
      check(ideaDestination.includes('feature_request.yml'), `guide: the idea destination is still a bug form (${ideaDestination})`);
      await page.fill('.feedback-message', 'A test suggestion from the smoke pass.');
      await page.click('.feedback-copy');
      await page.waitForFunction(() => {
        const note = document.querySelector('.feedback-copied')?.textContent ?? '';
        const fallback = document.querySelector('.feedback-debug');
        return /copied|copy the details/i.test(note) || (!!fallback && !fallback.hasAttribute('hidden'));
      }, undefined, { timeout: 3000 });
      await page.click('.feedback-close');
      await page.waitForFunction(() => !document.querySelector('.feedback-dialog[open]'), undefined, { timeout: 3000 });

      await page.setViewportSize({ width: 390, height: 844 });
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForTimeout(250);
      const phone = await page.evaluate(() => {
        const fab = document.querySelector('.feedback-fab')?.getBoundingClientRect();
        return {
          sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          fabOnScreen: !!fab && fab.left >= 0 && fab.top >= 0 && fab.right <= innerWidth + 0.5 && fab.bottom <= innerHeight + 0.5,
        };
      });
      check(phone.sideways <= 1, `guide: the page scrolls ${phone.sideways} px sideways at 390 px`);
      check(phone.fabOnScreen, 'guide: the Feedback button is off screen at 390 px');

      await page.close();
      check(errors.length === 0, errors.join('\n'));
      log.push(`guide: ${structure.steps} steps, ${structure.shots} screenshots, ${structure.faq} snags, feedback dialog, 390 px pass`);
    }

    // GitHub Pages answers a missing URL with 404.html but leaves the address as the visitor typed it, so './support.html'
    // resolves inside a folder that does not exist. The dev server cannot show that, so build the site and serve dist/
    // the way Pages does — the built 404 at a depth no page here is written for — and require it to reach the arcade.
    {
      await build({ logLevel: 'error' });
      const dist = join(process.cwd(), 'dist');
      const notFoundHtml = await readFile(join(dist, '404.html'), 'utf8');
      check(!notFoundHtml.includes('/assets/'), 'the built 404.html points at a hashed asset (/assets/…), which resolves inside the missing folder');
      check(!/type\s*=\s*["']module["']/.test(notFoundHtml), 'the built 404.html loads a module script, which resolves inside the missing folder');

      const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
      const mock = createHttpServer(async (request, response) => {
        const pathname = decodeURIComponent((request.url ?? '/').split('?')[0]);
        const prefix = '/arcade/';
        if (!pathname.startsWith(prefix)) { response.writeHead(404, { 'content-type': 'text/plain' }); response.end('outside the arcade'); return; }
        const file = join(dist, pathname.endsWith('/') ? `${pathname.slice(prefix.length)}index.html` : pathname.slice(prefix.length));
        let body;
        try {
          body = await readFile(file);
          response.writeHead(200, { 'content-type': types[/\.[a-z0-9]+$/i.exec(file)?.[0] ?? ''] ?? 'application/octet-stream' });
        } catch {
          body = await readFile(join(dist, '404.html'));
          response.writeHead(404, { 'content-type': 'text/html; charset=utf-8' });
        }
        response.end(request.method === 'HEAD' ? undefined : body);
      });
      await new Promise((resolve, reject) => {
        mock.once('error', reject);
        mock.listen(0, '127.0.0.1', () => resolve());
      });
      const origin = `http://127.0.0.1:${mock.address().port}`;

      try {
        const page = await browser.newPage();
        const misses = [];
        page.on('response', (res) => { if (res.status() === 404) misses.push(new URL(res.url()).pathname); });
        const missing = '/arcade/deep/missing/page';
        const arrival = await page.goto(origin + missing, { waitUntil: 'load', timeout: 30000 });
        check(arrival?.status() === 404, `GitHub Pages would answer 404 here; this server answered ${arrival?.status()}`);
        // The page finds its root with a few HEAD requests, so wait for that before reading the hrefs; if it never
        // resolves, the assertions below say why instead of this wait timing out with no useful message.
        await page.waitForFunction(() => {
          const icon = document.querySelector('link[rel="icon"]');
          return !!icon && new URL(icon.href).pathname === '/arcade/favicon.svg';
        }, undefined, { timeout: 5000 }).catch(() => {});
        const landed = await page.evaluate(() => {
          const icon = document.querySelector('link[rel="icon"]');
          return {
            links: [...document.querySelectorAll('a[data-page]')].map((a) => new URL(a.href).pathname),
            icon: icon ? new URL(icon.href).pathname : '',
            title: document.title,
            painted: getComputedStyle(document.body).backgroundColor,
          };
        });
        await page.close();
        check(landed.title.includes('not found'), `the 404 did not render its own page (title "${landed.title}")`);
        check(landed.painted !== 'rgba(0, 0, 0, 0)' && landed.painted !== 'rgb(255, 255, 255)', `the 404 lost its own styles (body was ${landed.painted})`);
        check(landed.links.length >= 5, `the 404 offers only ${landed.links.length} way(s) onward`);
        const lost = landed.links.filter((href) => !href.startsWith('/arcade/'));
        check(lost.length === 0, `from a sub-path the 404 links point inside the missing folder: ${lost.join(', ')}`);
        check(landed.icon === '/arcade/favicon.svg', `the 404 icon resolves to ${landed.icon || 'nothing'}, not /arcade/favicon.svg`);
        for (const href of new Set([...landed.links, landed.icon])) {
          const answer = await fetch(origin + href, { method: 'HEAD' });
          check(answer.ok, `the 404 links to ${href}, which answers ${answer.status}`);
        }
        // Only the probe's own guesses (a favicon in a folder that does not exist) may miss; nothing else should be asked for.
        const stray = misses.filter((pathname) => pathname !== missing && !pathname.endsWith('/favicon.svg'));
        check(stray.length === 0, `from a sub-path the 404 asked for ${stray.join(', ')}, which the site does not have`);
        log.push(`404 at a sub-path: ${landed.links.length} links and the icon stay inside /arcade/, ${misses.length} probe(s)`);
      } finally {
        await new Promise((resolve) => mock.close(resolve));
      }
    }
  }

  /** Loads a click track of `seconds` into a page, the way a player drops a song on the picker. */
  const loadSong = async (page, seconds) => {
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
      dt.items.add(new File([ab], 'smoke.wav', { type: 'audio/wav' }));
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }, seconds);
    await page.waitForFunction(() => (document.getElementById('songLabel')?.textContent ?? '').includes('smoke'), undefined, { timeout: 30000 });
  };

  /** Clicks Build and waits until the page has finished, or refused, that clip. */
  const buildClip = async (page) => {
    await page.click('#build');
    await page.waitForFunction(() => {
      const exportButton = document.getElementById('export');
      const status = document.getElementById('status')?.textContent ?? '';
      return !!(exportButton && !exportButton.disabled) || /wrong|cancel|failed|empty/i.test(status);
    }, undefined, { timeout: 120000 });
    await page.waitForTimeout(400);
  };

  // Every game: load a short click track, build it, and check the preview is a real 1080x1920 picture.
  for (const { href, label: game } of games) {
    const page = await browser.newPage();
    const errors = watch(page, game);
    const started = Date.now();
    await page.goto(href, { waitUntil: 'load', timeout: 30000 });
    await checkPreviewTags(page, game);
    // A visitor who arrives on a shared game link must still find the tip page from that page.
    const gameSupport = await page.evaluate(() => [...document.querySelectorAll('.site-foot a')]
      .some((a) => (a.getAttribute('href') ?? '').includes('support.html')));
    check(gameSupport, `${game}: the footer has no Support link`);
    const gameFeedback = await page.evaluate(() => ({
      present: !!document.querySelector('.feedback-foot'),
      floating: !!document.querySelector('.feedback-fab'),
    }));
    check(gameFeedback.present, `${game}: the footer has no Feedback button`);
    check(!gameFeedback.floating, `${game}: the floating Feedback button would cover the action bar`);
    const hasTour = await page.evaluate(() => !!document.querySelector('#tourOpen'));
    check(hasTour, `${game}: the panel has no tour button`);
    if (game === 'race') {
      check(await page.evaluate(() => document.querySelector('.tour-layer')?.hasAttribute('hidden') ?? false), 'race: the tour opened by itself');
      await page.click('#tourOpen');
      await page.waitForSelector('.tour-tip', { timeout: 5000 });
      const tourFirst = await page.evaluate(() => ({
        title: document.querySelector('.tour-tip h2')?.textContent?.trim() ?? '',
        count: document.querySelector('.tour-count')?.textContent?.trim() ?? '',
        next: document.querySelector('.tour-next')?.textContent?.trim() ?? '',
      }));
      check(/start with a song/i.test(tourFirst.title), `race: the tour starts with “${tourFirst.title}”`);
      check(/1 of 5/i.test(tourFirst.count), `race: the tour starts at “${tourFirst.count}”`);
      check(tourFirst.next === 'Next', `race: the tour next button says “${tourFirst.next}”`);
      await page.waitForTimeout(400);
      const firstLayout = await tourLayout(page);
      check(firstLayout.inside, 'race: the tour card does not fit on step 1 at the desktop size');
      check(!firstLayout.overlap, 'race: the tour card covers the highlighted control on step 1');
      await page.click('.tour-next');
      await page.waitForFunction(() => /cast the lineup/i.test(document.querySelector('.tour-tip h2')?.textContent ?? ''), undefined, { timeout: 3000 });
      await page.waitForTimeout(400);
      const secondLayout = await tourLayout(page);
      check(secondLayout.inside, 'race: the tour card does not fit on step 2 at the desktop size');
      check(!secondLayout.overlap, 'race: the tour card covers the highlighted control on step 2');
      await page.click('.tour-next');
      await page.waitForFunction(() => /tune the run/i.test(document.querySelector('.tour-tip h2')?.textContent ?? ''), undefined, { timeout: 3000 });
      await page.waitForTimeout(400);
      const thirdLayout = await tourLayout(page);
      check(thirdLayout.inside, 'race: the tour card does not fit on step 3 at the desktop size');
      check(!thirdLayout.overlap, 'race: the tour card covers the highlighted control on step 3');
      await page.click('.tour-skip');
      await page.waitForFunction(() => document.querySelector('.tour-layer')?.hasAttribute('hidden') ?? false, undefined, { timeout: 3000 });
      log.push('race: optional tour opened, steps 1–3 stayed clear and in frame, then skipped');
    }
    await loadSong(page, SECONDS);
    await buildClip(page);
    const extras = [];
    const preview = await page.evaluate(() => {
      const canvas = document.getElementById('stage');
      if (!canvas) return { status: 'the page has no stage canvas' };
      const data = canvas.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height).data;
      if (!data) return { status: 'the stage canvas cannot be read back' };
      let min = 255, max = 0;
      for (let i = 0; i < data.length; i += 4 * 97) {
        const v = (data[i] + data[i + 1] + data[i + 2]) / 3;
        if (v < min) min = v;
        if (v > max) max = v;
      }
      return {
        width: canvas.width, height: canvas.height, spread: max - min,
        status: document.getElementById('status')?.textContent ?? '',
        exporting: document.getElementById('export')?.disabled === false,
      };
    });
    check(preview.width === 1080 && preview.height === 1920, `${game}: stage canvas is ${preview.width}x${preview.height}`);
    check(!/wrong|cancel|failed|empty/i.test(preview.status), `${game}: ${preview.status}`);
    check(preview.exporting, `${game}: the build did not finish (${preview.status})`);
    check(preview.spread > 20, `${game}: the preview canvas is a flat picture`);

    // Onbeat's 12 s clip never reaches a ship section, so it gets a second build: 30 s in the Portals & flight style,
    // then this waits for the page to draw a flight frame. The stage marks the mode it drew, so seeing `ship` proves
    // the level, the portals, the blocks and the bot's flight all made it through the worker and onto the canvas.
    if (game === 'onbeat') {
      await loadSong(page, 30);
      await page.selectOption('#len', '30');
      await page.selectOption('#style', 'flight');
      await buildClip(page);
      const flightStatus = await page.evaluate(() => document.getElementById('status')?.textContent ?? '');
      check(/ship section/.test(flightStatus), `onbeat: a 30 s flight level built no ship section (${flightStatus})`);
      check(!/wrong|cancel|failed|empty/i.test(flightStatus), `onbeat: ${flightStatus}`);
      await page.waitForFunction(() => document.getElementById('stage')?.dataset.mode === 'ship', undefined, { timeout: 32000 });
      const ship = await page.evaluate(() => {
        const canvas = document.getElementById('stage');
        const data = canvas.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height).data;
        if (!data) return { mode: canvas.dataset.mode, spread: 0 };
        let min = 255, max = 0;
        for (let i = 0; i < data.length; i += 4 * 97) {
          const v = (data[i] + data[i + 1] + data[i + 2]) / 3;
          if (v < min) min = v;
          if (v > max) max = v;
        }
        return { mode: canvas.dataset.mode, spread: max - min };
      });
      check(ship.mode === 'ship', `onbeat: the stage is not drawing a ship section (${ship.mode})`);
      check(ship.spread > 20, 'onbeat: the ship frame is a flat picture');
      extras.push(', 30 s flight pass drew a ship frame');
    }

    // The build above always uses a game's default floor, so the two games with a second one rebuild on it here: Mic
    // Clash in The pit, Rush on the pulse grid. The status line has to name the variant that was baked, which proves the
    // choice survived the page, the worker and the recording — not just that the select exists in the markup.
    if (game === 'clash' || game === 'rush') {
      const [select, value, expected] = game === 'clash'
        ? ['#venue', 'pit', 'The pit']
        : ['#arena', 'pulse', 'Pulse grid'];
      await page.selectOption(select, value);
      await buildClip(page);
      const variantStatus = await page.evaluate(() => document.getElementById('status')?.textContent ?? '');
      check(!/wrong|cancel|failed|empty/i.test(variantStatus), `${game}: ${variantStatus}`);
      check(variantStatus.includes(expected), `${game}: the ${value} build did not report "${expected}" (${variantStatus})`);
      extras.push(`, ${value} pass reported ${expected}`);
    }

    // Phone pass: at the top of a 390 px screen the build buttons must be on screen and clickable without
    // scrolling, and nothing may push the page sideways. Both have failed here before: the action row used to sit
    // at the bottom of the long control column, and a too-wide racer row gave the page a horizontal scrollbar.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(250);
    const phone = await page.evaluate(() => {
      const buttons = [...document.querySelectorAll('.actions button')].filter((b) => !b.hidden);
      const outside = buttons.filter((b) => {
        const r = b.getBoundingClientRect();
        return r.width === 0 || r.height === 0 || r.top < 0 || r.left < 0
          || r.bottom > innerHeight + 0.5 || r.right > innerWidth + 0.5;
      }).map((b) => b.textContent.trim());
      const build = document.getElementById('build');
      const r = build.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return {
        size: `${innerWidth}x${innerHeight}`,
        buttons: buttons.length,
        outside,
        covered: !(hit === build || build.contains(hit)),
        sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });
    check(phone.buttons > 0, `${game}: the phone pass found no action buttons`);
    check(phone.outside.length === 0, `${game}: on a ${phone.size} screen these buttons are off screen: ${phone.outside.join(', ')}`);
    check(!phone.covered, `${game}: on a ${phone.size} screen the build button is covered by something else`);
    check(phone.sideways <= 1, `${game}: the page scrolls ${phone.sideways} px sideways on a ${phone.size} screen`);
    if (game === 'race') {
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.click('#tourOpen');
      await page.waitForSelector('.tour-tip', { timeout: 5000 });
      for (let step = 0; step < 5; step++) {
        await page.waitForTimeout(400);
        const box = await tourLayout(page);
        check(box.inside, `race: the tour card does not fit at 390 px on ${box.step || `step ${step + 1}`}`);
        check(!box.overlap, `race: the tour card covers the highlighted control at 390 px on ${box.step || `step ${step + 1}`}`);
        if (step < 4) await page.click('.tour-next');
      }
      await page.click('.tour-skip');
      log.push('race: the tour stayed in frame and clear of its target at 390 px across five steps');
    }

    await page.close();
    check(errors.length === 0, errors.join('\n'));
    log.push(`${game}: built ${SECONDS} s, ${preview.width}x${preview.height}, ${((Date.now() - started) / 1000).toFixed(1)} s${extras.join('')}; phone pass at ${phone.size}, ${phone.buttons} buttons on screen`);
  }

  console.log(`smoke ok: hub + ${games.length} games, no console errors, no failed requests, previews built, 404 survives a sub-path.\n  ${log.join('\n  ')}`);
  console.log(`  total ${((Date.now() - startedAll) / 1000).toFixed(1)} s`);
} catch (e) {
  code = 1;
  console.error(`smoke FAILED: ${e instanceof Error ? e.message : e}`);
} finally {
  if (browser) await browser.close().catch(() => {});
  if (server) await server.close().catch(() => {});
}
process.exitCode = code;
