#!/usr/bin/env node
/** Headless stand-in for yt-dlp: answers --version, or streams a short WAV to stdout for the helper test. */
const args = process.argv.slice(2);

if (args.includes('--version')) {
  process.stdout.write('2026.11.23-fake\n');
  process.exit(0);
}

const output = args.indexOf('-o');
if (output < 0 || args[output + 1] !== '-' || !args.some((arg) => arg.startsWith('https://www.youtube.com/'))) {
  process.stderr.write(`fake yt-dlp: unexpected arguments: ${args.join(' ')}\n`);
  process.exit(2);
}

const rate = 8000;
const samples = 4000;
const wav = Buffer.alloc(44 + samples * 2);
wav.write('RIFF', 0);
wav.writeUInt32LE(36 + samples * 2, 4);
wav.write('WAVE', 8);
wav.write('fmt ', 12);
wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20);
wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(rate, 24);
wav.writeUInt32LE(rate * 2, 28);
wav.writeUInt16LE(2, 32);
wav.writeUInt16LE(16, 34);
wav.write('data', 36);
wav.writeUInt32LE(samples * 2, 40);
for (let i = 0; i < samples; i++) wav.writeInt16LE(Math.round(Math.sin(i / 10) * 5000), 44 + i * 2);
process.stdout.write(wav);
