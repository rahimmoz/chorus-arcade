#!/usr/bin/env node
/**
 * Backup 3: a localhost-only yt-dlp bridge. The browser cannot run yt-dlp, so this streams the best audio track
 * straight to stdout; the page decodes it in memory and never writes a file. Only YouTube URLs are accepted, and
 * only the local Vite origins may call it, so a random web page cannot use your machine as a downloader.
 */
import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';

const HOST = '127.0.0.1';
const PORT = Number(process.env.AUDIO_HELPER_PORT ?? 8787);
// A project-local yt-dlp (and Deno) keeps this checkout self-contained. The env var overrides it for other installs
// and for the headless test's .mjs stand-in.
const LOCAL_TOOLS = fileURLToPath(new URL('../tools', import.meta.url));
const LOCAL_YTDLP = fileURLToPath(new URL(`../tools/yt-dlp${process.platform === 'win32' ? '.exe' : ''}`, import.meta.url));
const YTDLP = process.env.AUDIO_HELPER_YTDLP ?? (existsSync(LOCAL_YTDLP) ? LOCAL_YTDLP : 'yt-dlp');
const YTDLP_NODE = /\.(?:mjs|cjs|js)$/i.test(YTDLP);
const YTDLP_ENV = { ...process.env, PATH: [LOCAL_TOOLS, process.env.PATH].filter(Boolean).join(delimiter) };
const ORIGINS = new Set((process.env.AUDIO_HELPER_ORIGINS
  ?? 'http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173,http://127.0.0.1:4173,http://localhost:3000,http://127.0.0.1:3000')
  .split(',').map((s) => s.trim()).filter(Boolean));

function cors(req) {
  const origin = req.headers.origin;
  return origin && ORIGINS.has(origin) ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : { Vary: 'Origin' };
}

function sendJson(req, res, status, body) {
  res.writeHead(status, { ...cors(req), 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function youtubeUrl(raw) {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    const host = url.hostname.toLowerCase();
    const allowed = host === 'youtu.be' || host === 'youtube.com' || host.endsWith('.youtube.com')
      || host === 'youtube-nocookie.com' || host.endsWith('.youtube-nocookie.com');
    return allowed ? url : null;
  } catch {
    return null;
  }
}

function ytdlpCommand(args) {
  return YTDLP_NODE
    ? { command: process.execPath, args: [YTDLP, ...args] }
    : { command: YTDLP, args };
}

function ytdlpVersion() {
  const { command, args } = ytdlpCommand(['--version']);
  return new Promise((resolve) => {
    execFile(command, args, { timeout: 5000, windowsHide: true, env: YTDLP_ENV }, (error, stdout) => {
      resolve(error ? null : String(stdout).trim());
    });
  });
}

const server = createServer(async (req, res) => {
  // CORS already stops a browser reading the reply; this also stops a foreign page making the helper spawn yt-dlp.
  const origin = req.headers.origin;
  if (origin && !ORIGINS.has(origin)) {
    sendJson(req, res, 403, { problem: 'Origin not allowed. Start the app from one of the local Vite origins.' });
    return;
  }
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      ...cors(req),
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '600',
    });
    res.end();
    return;
  }

  const url = new URL(req.url ?? '/', `http://${HOST}:${PORT}`);
  if (req.method !== 'GET') { sendJson(req, res, 405, { problem: 'Only GET is supported.' }); return; }

  if (url.pathname === '/health') {
    const version = await ytdlpVersion();
    if (!version) {
      sendJson(req, res, 503, {
        ok: false,
        problem: 'yt-dlp is not installed or not on PATH. Install it, then start this helper again.',
      });
      return;
    }
    sendJson(req, res, 200, { ok: true, version });
    return;
  }

  if (url.pathname !== '/audio') { sendJson(req, res, 404, { problem: 'Use /health or /audio?url=…' }); return; }
  // A request without Origin could be an <img> from any page; the audio route must be a real local fetch.
  if (!origin) { sendJson(req, res, 403, { problem: 'The audio route needs an allowed local Origin header.' }); return; }
  const target = youtubeUrl(url.searchParams.get('url') ?? '');
  if (!target) { sendJson(req, res, 400, { problem: 'Only a YouTube video URL is accepted.' }); return; }

  const downloader = ytdlpCommand([
    '-f', 'bestaudio/best',
    '--no-playlist', '--no-warnings', '--no-progress',
    '-o', '-', target.href,
  ]);
  const child = spawn(downloader.command, downloader.args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env: YTDLP_ENV });
  let started = false;
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr = (stderr + chunk.toString()).slice(-2000); });
  child.stdout.once('data', (chunk) => {
    started = true;
    res.writeHead(200, { ...cors(req), 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.write(chunk);
    child.stdout.pipe(res);
  });
  child.on('error', () => {
    if (!started) sendJson(req, res, 503, { problem: 'Could not start yt-dlp. Is it installed and on PATH?' });
    else res.destroy();
  });
  child.on('close', (code) => {
    if (started) { if (!res.writableEnded) res.end(); return; }
    sendJson(req, res, 502, {
      problem: code === 0 ? 'yt-dlp produced no audio.' : (stderr.trim() || `yt-dlp exited with code ${code}.`),
    });
  });
  res.on('close', () => {
    if (child.exitCode === null && !child.killed) child.kill('SIGTERM');
  });
});

server.listen(PORT, HOST, () => {
  console.log(`Chorus Arcade audio helper on http://${HOST}:${PORT}`);
  console.log(`Allowed browser origins: ${[...ORIGINS].join(', ')}`);
  console.log('Run "yt-dlp --version" to check the downloader; the helper only accepts YouTube URLs.');
});
