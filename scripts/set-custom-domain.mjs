#!/usr/bin/env node
/**
 * Switches source URLs between GitHub Pages, a custom domain and a renamed repo.
 *
 * site.config.json holds the current origin and repo URL, so the command can be run again for a
 * later domain or repo change. It is dry-run by default; public/CNAME is written only when the
 * target is a custom domain and --apply is passed.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const OWNER = 'rahimmoz';
const ROOT = resolve(process.cwd());
const CONFIG_PATH = resolve(ROOT, 'site.config.json');

function fail(message) {
  console.error(`Error: ${message}`);
  process.exit(1);
}

function help() {
  console.log(`
Usage:
  npm run domain:switch -- --domain chorusarcade.me [--repo chorus-arcade] [--dry-run]
  npm run domain:switch -- --repo chorus-arcade --apply

Options:
  --domain <host>  Custom domain for the site (writes public/CNAME).
  --repo <slug>    New GitHub repo slug for canonical GitHub links.
  --dry-run        Print the changes without writing anything (the default).
  --apply          Write the changes. Review the dry run first.
  --force          Overwrite a CNAME that does not match site.config.json.

The current state is read from site.config.json and updated after every --apply, so repeated
domain and repo switches work. Without --domain, an existing custom domain is kept; on GitHub
Pages the origin follows the new repo name.

After --apply:
  npm run ogimage
  npm run build
  npm run smoketest
  commit and push when ready; a custom-domain target also needs DNS and Pages set first
`);
}

function normalizeDomain(value) {
  const input = String(value ?? '').trim().toLowerCase();
  const withoutScheme = input.replace(/^https?:\/\//, '').replace(/\/+$/, '');
  if (
    !withoutScheme ||
    withoutScheme.includes('/') ||
    withoutScheme.includes(':') ||
    withoutScheme.length > 253 ||
    !/^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(withoutScheme)
  ) {
    fail(`not a bare domain: ${value}. Use something like chorusarcade.me (no https:// or path).`);
  }
  if (withoutScheme === 'github.io' || withoutScheme.endsWith('.github.io')) {
    fail('GitHub Pages is not a custom domain; use --repo for a Pages URL change.');
  }
  return withoutScheme;
}

function normalizeRepo(value) {
  const repo = String(value ?? '')
    .trim()
    .replace(/^https?:\/\/github\.com\/[^/]+\//i, '')
    .replace(/^\/+|\/+$/g, '');
  if (!repo || repo.includes('/') || !/^[A-Za-z0-9._-]+$/.test(repo)) {
    fail(`not a GitHub repo slug: ${value}. Use the repo name only, for example chorus-arcade.`);
  }
  return repo;
}

function customDomain(origin) {
  try {
    const host = new URL(origin).hostname;
    return host.endsWith('.github.io') ? '' : host;
  } catch {
    return '';
  }
}

function readConfig() {
  if (!existsSync(CONFIG_PATH)) {
    fail('site.config.json is missing. Restore it before switching; it is the switch state.');
  }

  let data;
  try {
    data = JSON.parse(readFileSync(CONFIG_PATH, 'utf8'));
  } catch {
    fail('site.config.json is not valid JSON.');
  }

  const origin = String(data.origin ?? '').trim().replace(/\/+$/, '');
  const repoUrl = String(data.repoUrl ?? '').trim().replace(/\/+$/, '');
  let originUrl;
  try {
    originUrl = new URL(origin);
  } catch {
    fail('site.config.json origin is not a valid URL.');
  }
  if (originUrl.protocol !== 'https:' || originUrl.search || originUrl.hash) {
    fail('site.config.json origin must be an https URL without a query or fragment.');
  }
  if (!/^https:\/\/github\.com\/[^/]+\/[^/]+$/.test(repoUrl)) {
    fail('site.config.json repoUrl must be a GitHub repo URL.');
  }

  return { data, origin, repoUrl };
}

const args = process.argv.slice(2);
const flags = new Map();

for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  if (arg === '--help' || arg === '-h') {
    help();
    process.exit(0);
  }
  if (arg === '--apply') {
    flags.set('apply', true);
    continue;
  }
  if (arg === '--dry-run') {
    flags.set('dry-run', true);
    continue;
  }
  if (arg === '--force') {
    flags.set('force', true);
    continue;
  }
  if (arg === '--domain' || arg === '--repo') {
    const value = args[i + 1];
    if (!value || value.startsWith('--')) fail(`${arg} needs a value.`);
    flags.set(arg.slice(2), value);
    i += 1;
    continue;
  }
  fail(`unknown argument: ${arg}`);
}

if (flags.get('apply') && flags.get('dry-run')) fail('use either --apply or --dry-run, not both.');
if (!flags.get('domain') && !flags.get('repo')) {
  help();
  fail('pass --domain, --repo, or both.');
}

const requestedDomain = flags.get('domain') ? normalizeDomain(flags.get('domain')) : '';
const requestedRepo = flags.get('repo') ? normalizeRepo(flags.get('repo')) : '';
const current = readConfig();
const currentCustomDomain = customDomain(current.origin);
const indexPath = resolve(ROOT, 'index.html');
if (!existsSync(indexPath)) fail('index.html is missing; cannot verify the current site state.');
const indexSource = readFileSync(indexPath, 'utf8');
if (!indexSource.includes(current.origin) && !indexSource.includes(current.repoUrl)) {
  fail(
    'index.html does not contain the current origin or repo from site.config.json. ' +
      'Fix the state and run the dry run again before switching.'
  );
}

const targetRepoUrl = requestedRepo
  ? `https://github.com/${OWNER}/${requestedRepo}`
  : current.repoUrl;
let targetOrigin = current.origin;
if (requestedDomain) {
  targetOrigin = `https://${requestedDomain}`;
} else if (requestedRepo && !currentCustomDomain) {
  targetOrigin = `https://${OWNER}.github.io/${requestedRepo}`;
}
const targetCustomDomain = customDomain(targetOrigin);
const targetLabel = targetOrigin.replace(/^https:\/\//, '');
const currentLabel = current.origin.replace(/^https:\/\//, '');

const cnamePath = resolve(ROOT, 'public/CNAME');
const existingCname = existsSync(cnamePath) ? readFileSync(cnamePath, 'utf8').trim() : '';
const force = Boolean(flags.get('force'));

if (currentCustomDomain) {
  if (existingCname !== currentCustomDomain && !force) {
    fail(
      `public/CNAME is ${existingCname || 'missing'}, but site.config.json says the site uses ` +
        `${currentCustomDomain}. Fix the drift or pass --force deliberately.`
    );
  }
} else if (existingCname && !force) {
  fail(
    `public/CNAME exists (${existingCname}) while site.config.json says the site is on GitHub Pages. ` +
      'Fix the drift or pass --force deliberately.'
  );
}

if (!targetCustomDomain && existingCname) {
  fail('The target is GitHub Pages, but public/CNAME exists. Remove it deliberately before switching.');
}

const originChanged = targetOrigin !== current.origin;
const repoChanged = targetRepoUrl !== current.repoUrl;
const cnameChanged = Boolean(targetCustomDomain) && existingCname !== targetCustomDomain;
const configChanged = originChanged || repoChanged;

if (!originChanged && !repoChanged && !cnameChanged) {
  console.log(`Already up to date: ${targetOrigin}`);
  console.log(`Repo: ${targetRepoUrl}`);
  process.exit(0);
}

const htmlFiles = readdirSync(ROOT)
  .filter((file) => file.endsWith('.html'))
  .sort();
const textFiles = [
  ...htmlFiles,
  'public/sitemap.xml',
  'public/robots.txt',
  'README.md',
  'scripts/ogimage.ts',
  'src/feedback.ts',
];

const apply = Boolean(flags.get('apply'));
const changedFiles = [];

for (const file of textFiles) {
  const absolute = resolve(ROOT, file);
  if (!existsSync(absolute)) {
    console.warn(`skip: ${file} does not exist`);
    continue;
  }

  const before = readFileSync(absolute, 'utf8');
  let after = before.split(current.origin).join(targetOrigin);
  // The OG generator is the only place that carries the bare label rather than a full URL.
  // Replace it once, in that file, so a target whose label contains the old one cannot be rewritten twice.
  if (file === 'scripts/ogimage.ts') after = after.replace(currentLabel, targetLabel);
  after = after.split(current.repoUrl).join(targetRepoUrl);

  if (after !== before) {
    changedFiles.push(file);
    if (apply) writeFileSync(absolute, after);
  }
}

if (apply) {
  if (cnameChanged) {
    mkdirSync(resolve(ROOT, 'public'), { recursive: true });
    writeFileSync(cnamePath, `${targetCustomDomain}\n`);
  }
  if (configChanged) {
    writeFileSync(
      CONFIG_PATH,
      `${JSON.stringify(
        { ...current.data, origin: targetOrigin, repoUrl: targetRepoUrl },
        null,
        2
      )}\n`
    );
  }
}

const details = [
  `${changedFiles.length} file(s)`,
  cnameChanged ? `CNAME → ${targetCustomDomain}` : '',
  configChanged ? 'site.config.json' : '',
].filter(Boolean);

console.log(`${apply ? 'Applied' : 'Dry run'} — ${details.join(', ')}`);
for (const file of changedFiles) console.log(`  ${file}`);
if (cnameChanged) console.log(`  public/CNAME: ${targetCustomDomain}`);
if (configChanged) console.log(`  site.config.json: ${targetOrigin}`);

if (!apply) {
  console.log('\nNothing was written. Re-run with --apply after DNS and GitHub Pages are ready.');
} else {
  console.log('\nNext: npm run ogimage && npm run build && npm run smoketest');
  console.log(
    targetCustomDomain
      ? 'Then commit and push only when the domain is registered and DNS is live.'
      : 'Then commit and push when ready; this changes the GitHub Pages URL, not the domain.'
  );
}
