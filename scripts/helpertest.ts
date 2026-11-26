import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

const ORIGIN = 'http://127.0.0.1:5173';
const helperPath = fileURLToPath(new URL('./audio-helper.mjs', import.meta.url));
const fakePath = fileURLToPath(new URL('./fake-ytdlp.mjs', import.meta.url));

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

async function main(): Promise<void> {
  const port = await freePort();
  const child = spawn(process.execPath, [helperPath], {
    env: {
      ...process.env,
      AUDIO_HELPER_PORT: String(port),
      AUDIO_HELPER_ORIGINS: ORIGIN,
      AUDIO_HELPER_YTDLP: fakePath,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let logs = '';
  child.stdout?.on('data', (chunk) => { logs += chunk; });
  child.stderr?.on('data', (chunk) => { logs += chunk; });
  let exited = false;
  child.on('exit', () => { exited = true; });

  try {
    let health: Response | null = null;
    for (let i = 0; i < 80 && !health; i++) {
      try {
        const response = await fetch(`http://127.0.0.1:${port}/health`, { headers: { Origin: ORIGIN } });
        if (response.ok) health = response;
      } catch { /* not listening yet */ }
      if (!health) {
        assert.equal(exited, false, `helper exited before becoming ready:\n${logs}`);
        await delay(100);
      }
    }
    assert.ok(health, `helper did not become ready:\n${logs}`);
    const healthBody = await health.json() as { ok?: boolean; version?: string };
    assert.equal(healthBody.ok, true);
    assert.match(healthBody.version ?? '', /fake/);

    const audio = await fetch(`http://127.0.0.1:${port}/audio?url=${encodeURIComponent('https://www.youtube.com/watch?v=dQw4w9WgXcQ')}`, {
      headers: { Origin: ORIGIN },
    });
    assert.equal(audio.status, 200, logs);
    assert.equal(audio.headers.get('access-control-allow-origin'), ORIGIN);
    const bytes = Buffer.from(await audio.arrayBuffer());
    assert.ok(bytes.length > 44, `expected a WAV body, got ${bytes.length} bytes`);
    assert.equal(bytes.subarray(0, 4).toString(), 'RIFF');
    assert.equal(bytes.subarray(8, 12).toString(), 'WAVE');

    const anonymous = await fetch(`http://127.0.0.1:${port}/audio?url=${encodeURIComponent('https://www.youtube.com/watch?v=dQw4w9WgXcQ')}`);
    assert.equal(anonymous.status, 403);

    console.log('helpertest: fake yt-dlp streamed a WAV through the helper OK');
  } finally {
    if (child.exitCode === null && !exited) child.kill();
    await Promise.race([
      new Promise<void>((resolve) => (exited ? resolve() : child.once('close', () => resolve()))),
      delay(3000),
    ]);
    if (child.exitCode === null && !exited) child.kill('SIGKILL');
  }
}

main().catch((error) => { console.error(error); process.exit(1); });
