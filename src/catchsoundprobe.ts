// Measurement half of the Catch sound check: the exported file and any raw mix are reduced to the same windowed
// loudness statistics, so a duck (and the scratch that comes with it) shows up as a number rather than a picture.
import { ALL_FORMATS, AudioBufferSink, BlobSource, Input } from 'mediabunny';

export interface AudioStats {
  seconds: number;
  windows: number;
  medianRms: number;
  minRms: number;
  /** quietest window as a fraction of the median: a ducked catch drops far below 1 */
  minRatio: number;
  maxAbs: number;
}

/** Windowed RMS (100 ms windows, 50 ms hop) over a slice of a track, plus its peak. */
export function audioStats(x: Float32Array, sr: number, from = 0, to = x.length / sr): AudioStats {
  const a = Math.max(0, Math.round(from * sr));
  const b = Math.min(x.length, Math.round(to * sr));
  const win = Math.max(1, Math.round(sr * 0.1)), hop = Math.max(1, Math.round(win / 2));
  const rms: number[] = [];
  let maxAbs = 0;
  for (let i = a; i < b; i++) maxAbs = Math.max(maxAbs, Math.abs(x[i]!));
  for (let s = a; s + win <= b; s += hop) {
    let sum = 0;
    for (let i = s; i < s + win; i++) sum += x[i]! * x[i]!;
    rms.push(Math.sqrt(sum / win));
  }
  const sorted = [...rms].sort((p, q) => p - q);
  const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
  const min = sorted[0] ?? 0;
  return {
    seconds: (b - a) / sr,
    windows: rms.length,
    medianRms: median,
    minRms: min,
    minRatio: median ? min / median : 1,
    maxAbs,
  };
}

export interface ExportProbe extends AudioStats {
  duration: number;
  width: number;
  height: number;
}

/** Reads an exported clip back: duration, video size, and the audio's loudness profile. */
export async function probeExport(blob: Blob, from: number, to: number): Promise<ExportProbe> {
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  const duration = await input.computeDuration();
  const video = await input.getPrimaryVideoTrack();
  if (!video) throw new Error('the export has no video track');
  const audio = await input.getPrimaryAudioTrack();
  if (!audio) throw new Error('the export has no audio track');
  const width = await video.getDisplayWidth();
  const height = await video.getDisplayHeight();
  const sr = await audio.getSampleRate();
  const sink = new AudioBufferSink(audio);
  let total = 0;
  const chunks: Float32Array[] = [];
  for await (const { buffer } of sink.buffers()) {
    const d = buffer.getChannelData(0);
    chunks.push(new Float32Array(d));
    total += d.length;
  }
  const mono = new Float32Array(total);
  let at = 0;
  for (const c of chunks) { mono.set(c, at); at += c.length; }
  return { duration, width, height, ...audioStats(mono, sr, from, Math.min(to, total / sr)) };
}
