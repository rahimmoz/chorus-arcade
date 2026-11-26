#!/usr/bin/env node
/**
 * TypeScript 7 ships its compiler as a signed native binary in an optional platform package. Security software can
 * quarantine that one file while leaving the rest of the package intact, which makes every `tsc` run fail with
 * "Executable not found". Restore just that package from npm without touching package.json or the lockfile.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

let tsPkg;
try {
  tsPkg = JSON.parse(readFileSync(require.resolve('typescript/package.json'), 'utf8'));
} catch {
  console.error('[ensure-tsc] TypeScript is not installed. Run npm install first.');
  process.exit(1);
}

const platformPkg = `@typescript/typescript-${process.platform}-${process.arch}`;
const version = tsPkg.optionalDependencies?.[platformPkg];
if (!version) {
  console.error(`[ensure-tsc] TypeScript ${tsPkg.version} has no native package for ${process.platform}-${process.arch}.`);
  process.exit(1);
}

let pkgDir;
try {
  pkgDir = path.dirname(require.resolve(`${platformPkg}/package.json`));
} catch {
  pkgDir = path.join(root, 'node_modules', ...platformPkg.split('/'));
}
const binary = path.join(pkgDir, 'lib', process.platform === 'win32' ? 'tsc.exe' : 'tsc');
if (existsSync(binary)) process.exit(0);

console.warn(`[ensure-tsc] Missing ${path.relative(root, binary)}; restoring ${platformPkg}@${version} locally.`);
rmSync(pkgDir, { recursive: true, force: true });
const args = [
  'install', '--no-save', '--package-lock=false', '--ignore-scripts', '--prefer-offline', '--no-audit', '--no-fund',
  `${platformPkg}@${version}`,
];
try {
  // npm runs this script with its own CLI path; using it avoids spawning a .cmd through a shell on Windows.
  const npmCli = process.env.npm_execpath;
  if (npmCli) execFileSync(process.env.npm_node_execpath || process.execPath, [npmCli, ...args], { cwd: root, stdio: 'inherit' });
  else execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });
} catch { /* the check below explains what is still wrong */ }

if (!existsSync(binary)) {
  console.error(`[ensure-tsc] Could not restore ${binary}.`);
  console.error('[ensure-tsc] Security software may be quarantining the Microsoft-signed compiler. Exclude this project');
  console.error('[ensure-tsc] folder (or that file) in your antivirus, then run npm run typecheck again.');
  process.exit(1);
}
console.log(`[ensure-tsc] Restored ${path.relative(root, binary)}.`);
