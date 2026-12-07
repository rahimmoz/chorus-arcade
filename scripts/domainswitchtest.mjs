#!/usr/bin/env node
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('./set-custom-domain.mjs', import.meta.url));
const CURRENT_ORIGIN = 'https://rahimmoz.github.io/chorus-arcade';
const CURRENT_REPO = 'https://github.com/rahimmoz/chorus-arcade';
const DOMAIN = 'https://chorusarcade.me';
const NEXT_DOMAIN = 'https://chorusarcade.com';
const REPO = 'https://github.com/rahimmoz/chorus-renamed';

function makeFixture() {
  const dir = mkdtempSync(join(tmpdir(), 'chorus-domain-'));
  mkdirSync(join(dir, 'public'), { recursive: true });
  mkdirSync(join(dir, 'scripts'), { recursive: true });
  mkdirSync(join(dir, 'src'), { recursive: true });

  writeFileSync(
    join(dir, 'site.config.json'),
    `${JSON.stringify({ origin: CURRENT_ORIGIN, repoUrl: CURRENT_REPO }, null, 2)}\n`
  );
  writeFileSync(
    join(dir, 'index.html'),
    [
      '<!doctype html>',
      `<link rel="canonical" href="${CURRENT_ORIGIN}/">`,
      `<meta property="og:url" content="${CURRENT_ORIGIN}/">`,
      `<meta property="og:image" content="${CURRENT_ORIGIN}/og.png">`,
      `<a href="${CURRENT_REPO}">GitHub</a>`,
    ].join('\n')
  );
  writeFileSync(join(dir, 'README.md'), `**Live:** ${CURRENT_ORIGIN}/\n\nRepo: ${CURRENT_REPO}\n`);
  writeFileSync(join(dir, 'public/sitemap.xml'), `<url><loc>${CURRENT_ORIGIN}/</loc></url>\n`);
  writeFileSync(join(dir, 'public/robots.txt'), `Sitemap: ${CURRENT_ORIGIN}/sitemap.xml\n`);
  writeFileSync(
    join(dir, 'scripts/ogimage.ts'),
    `c.fillText('${CURRENT_ORIGIN.replace(/^https:\/\//, '')}', 72, 578);\n`
  );
  writeFileSync(join(dir, 'src/feedback.ts'), `const BUG_LINK = '${CURRENT_REPO}/issues/new';\n`);

  return dir;
}

function run(dir, args) {
  return execFileSync(process.execPath, [SCRIPT, ...args], { cwd: dir, encoding: 'utf8' });
}

function read(dir, file) {
  return readFileSync(join(dir, file), 'utf8');
}

function config(dir) {
  return JSON.parse(read(dir, 'site.config.json'));
}

function has(text, value, label) {
  assert.ok(text.includes(value), `${label}: expected ${value}`);
}

function lacks(text, value, label) {
  assert.ok(!text.includes(value), `${label}: did not expect ${value}`);
}

function cname(dir) {
  const path = join(dir, 'public/CNAME');
  return existsSync(path) ? readFileSync(path, 'utf8').trim() : '';
}

const fixtures = [];

try {
  // Path 1: custom domain first, then a repo rename, then a repeat domain switch.
  const domainFirst = makeFixture();
  fixtures.push(domainFirst);

  run(domainFirst, ['--domain', 'chorusarcade.me', '--dry-run']);
  assert.equal(cname(domainFirst), '', 'dry run must not write a CNAME');
  assert.equal(config(domainFirst).origin, CURRENT_ORIGIN, 'dry run must not change the config');

  run(domainFirst, ['--domain', 'chorusarcade.me', '--apply']);
  assert.equal(cname(domainFirst), 'chorusarcade.me');
  assert.equal(config(domainFirst).origin, DOMAIN);
  let page = read(domainFirst, 'index.html');
  has(page, `${DOMAIN}/`, 'domain-first page origin');
  lacks(page, CURRENT_ORIGIN, 'domain-first old origin');
  has(read(domainFirst, 'public/sitemap.xml'), DOMAIN, 'domain-first sitemap');
  has(read(domainFirst, 'scripts/ogimage.ts'), 'chorusarcade.me', 'domain-first OG label');

  run(domainFirst, ['--repo', 'chorus-renamed', '--apply']);
  assert.equal(cname(domainFirst), 'chorusarcade.me', 'repo rename must keep the custom domain');
  assert.equal(config(domainFirst).origin, DOMAIN);
  assert.equal(config(domainFirst).repoUrl, REPO);
  page = read(domainFirst, 'index.html');
  has(page, REPO, 'domain-first new repo');
  lacks(page, CURRENT_REPO, 'domain-first old repo');
  has(read(domainFirst, 'src/feedback.ts'), REPO, 'domain-first feedback repo');
  lacks(read(domainFirst, 'src/feedback.ts'), CURRENT_REPO, 'domain-first feedback old repo');

  run(domainFirst, ['--domain', 'chorusarcade.com', '--apply']);
  assert.equal(cname(domainFirst), 'chorusarcade.com', 'repeat domain changes the CNAME');
  assert.equal(config(domainFirst).origin, NEXT_DOMAIN);
  page = read(domainFirst, 'index.html');
  has(page, `${NEXT_DOMAIN}/`, 'repeat domain page origin');
  lacks(page, DOMAIN, 'repeat domain old domain');
  has(page, REPO, 'repeat domain keeps the new repo');

  const noop = run(domainFirst, ['--domain', 'chorusarcade.com', '--apply']);
  assert.match(noop, /already up to date/i, 'switching to the current target must be a no-op');
  assert.equal(cname(domainFirst), 'chorusarcade.com');
  assert.equal(config(domainFirst).origin, NEXT_DOMAIN);

  // Path 2: repo rename first (changing the Pages origin), then the custom domain.
  const repoFirst = makeFixture();
  fixtures.push(repoFirst);

  run(repoFirst, ['--repo', 'chorus-renamed', '--apply']);
  assert.equal(cname(repoFirst), '', 'repo-only switch must not write a CNAME');
  assert.equal(config(repoFirst).origin, 'https://rahimmoz.github.io/chorus-renamed');
  assert.equal(config(repoFirst).repoUrl, REPO);
  page = read(repoFirst, 'index.html');
  has(page, 'https://rahimmoz.github.io/chorus-renamed/', 'repo-first Pages origin');
  lacks(page, CURRENT_ORIGIN, 'repo-first old Pages origin');
  has(page, REPO, 'repo-first new repo');
  lacks(page, CURRENT_REPO, 'repo-first old repo');

  run(repoFirst, ['--domain', 'chorusarcade.me', '--apply']);
  assert.equal(cname(repoFirst), 'chorusarcade.me');
  assert.equal(config(repoFirst).origin, DOMAIN);
  assert.equal(config(repoFirst).repoUrl, REPO);
  page = read(repoFirst, 'index.html');
  has(page, `${DOMAIN}/`, 'repo-first domain origin');
  lacks(page, 'https://rahimmoz.github.io/chorus-arcade', 'repo-first old Pages origin');
  has(page, REPO, 'repo-first keeps the new repo');
  lacks(page, CURRENT_REPO, 'repo-first old repo');

  console.log('domain switch test: domain → repo and repo → domain sequences, repeat domain, and no-op pass');
} finally {
  for (const dir of fixtures) rmSync(dir, { recursive: true, force: true });
}
