import { ALL_FORMATS, AudioBufferSink, BlobSource, CanvasSink, Input } from 'mediabunny';
import { mixWindow } from './audio';
import type { BeatGrid } from './beat';
import { exportVideo, exportWebm } from './encode';
import type { FrameDrawer } from './exportSupport';
import type { RacerView } from './render';
import type { Recording } from './recording';
import { bakeRush, FPS as RUSH_FPS, type Rush } from './rush';
import { RushRenderer } from './renderRush';

const FPS = 30, W = 180, H = 320;

interface ClipInfo {
  duration: number;
  frames: number;
  width: number;
  height: number;
  audioSeconds: number;
  audioHz: number;
  audioRms: number;
  size: number;
}

interface RushClipInfo {
  duration: number;
  frames: number;
  meanDiff: number;
  worstPixel: number;
  audioSeconds: number;
  audioRatio: number;
  audioHz: number;
}

interface Result {
  ok: boolean;
  error?: string;
  log: string[];
  mp4?: ClipInfo;
  webm?: ClipInfo;
  rush?: RushClipInfo;
}

const log: string[] = [];
const note = (message: string): void => {
  log.push(message);
  const el = document.getElementById('log');
  if (el) el.textContent = log.join('\n');
};
function check(ok: unknown, message: string): asserts ok { if (!ok) throw new Error(message); }
const round = (n: number): string => n.toFixed(3);

/** A deterministic clip: red left, blue right, and a white bar that moves across the frame. */
class CheckDrawer implements FrameDrawer {
  readonly canvas = document.createElement('canvas');
  private readonly c: CanvasRenderingContext2D;
  constructor(private readonly frames: number) {
    this.canvas.width = W;
    this.canvas.height = H;
    this.c = this.canvas.getContext('2d')!;
    document.body.append(this.canvas);
  }
  draw(f: number): void {
    const c = this.c;
    c.fillStyle = '#d81e2a'; c.fillRect(0, 0, W / 2, H);
    c.fillStyle = '#1e3fd8'; c.fillRect(W / 2, 0, W / 2, H);
    c.fillStyle = '#fff';
    c.fillRect(Math.round((f / Math.max(1, this.frames - 1)) * (W - 16)), 40, 16, H - 80);
  }
}

function recording(frames: number): Recording {
  return {
    fps: FPS, frames, n: 1, pos: new Float32Array(frames * 3), leader: new Int16Array(frames),
    winner: 0, winnerFrame: 0,
  };
}

const RUSH_COLORS = ['#ff4d6d', '#ff9f1c', '#ffd166', '#2ec4b6'];

/** A steady 120 BPM grid, the same shape beatGrid() returns. */
function rushGrid(seconds: number): BeatGrid {
  const beats: number[] = [];
  for (let t = 0; t < seconds; t += 0.5) beats.push(t);
  return { bpm: 120, period: 0.5, offset: 0, beats: Float32Array.from(beats), onsets: Float32Array.from(beats), segments: [] };
}

/** The floor pulse the page hands the renderer: a spike on every beat that fades over 24 frames. */
function rushPulse(beats: Float32Array, frames: number): Float32Array {
  const pulse = new Float32Array(frames);
  for (const beat of beats) {
    const start = Math.round(beat * RUSH_FPS);
    for (let f = start; f < Math.min(frames, start + 24); f++) pulse[f] = Math.max(pulse[f]!, 1 - (f - start) / 24);
  }
  return pulse;
}

/** Two seconds of 440 Hz, so the encoded AAC can be checked for presence, level and pitch. */
function tone(seconds: number): AudioBuffer {
  const sr = 48000, audio = new AudioBuffer({ length: Math.round(sr * seconds), sampleRate: sr, numberOfChannels: 2 });
  for (let c = 0; c < audio.numberOfChannels; c++) {
    const data = audio.getChannelData(c);
    for (let i = 0; i < data.length; i++) data[i] = 0.3 * Math.sin((2 * Math.PI * 440 * i) / sr);
  }
  return audio;
}

async function inspect(blob: Blob, seconds: number): Promise<ClipInfo> {
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  const duration = await input.computeDuration();
  const video = await input.getPrimaryVideoTrack();
  const audio = await input.getPrimaryAudioTrack();
  check(video, 'the file has no video track');
  check(audio, 'the file has no audio track');

  const width = await video.getDisplayWidth();
  const height = await video.getDisplayHeight();
  check(width === W && height === H, `video is ${width}x${height}, expected ${W}x${H}`);
  check(Math.abs(duration - seconds) < 0.2, `duration is ${round(duration)}s, expected ${seconds}s`);

  // Count the decoded frames, and inspect two of them to prove the picture is not black or frozen.
  const canvases = new CanvasSink(video, { width: W, height: H, fit: 'fill' });
  let frames = 0;
  for await (const _ of canvases.canvases()) frames++;
  check(frames >= Math.round(seconds * FPS) - 2, `only ${frames} video frames decoded`);

  const pixel = (canvas: HTMLCanvasElement, x: number, y: number): number[] => {
    const d = canvas.getContext('2d')!.getImageData(x, y, 1, 1).data;
    return [d[0]!, d[1]!, d[2]!];
  };
  // Find the white bar rather than assuming a recorder's exact frame timestamps. It must appear and move.
  const locateBar = (canvas: HTMLCanvasElement): number => {
    const data = canvas.getContext('2d')!.getImageData(0, H / 2, W, 1).data;
    let start = -1, bestStart = -1, bestLen = 0;
    for (let x = 0; x < W; x++) {
      const i = x * 4;
      const white = data[i]! > 190 && data[i + 1]! > 190 && data[i + 2]! > 190;
      if (white && start < 0) start = x;
      if (!white && start >= 0) {
        if (x - start > bestLen) { bestLen = x - start; bestStart = start; }
        start = -1;
      }
    }
    if (start >= 0 && W - start > bestLen) { bestStart = start; bestLen = W - start; }
    return bestLen >= 6 ? bestStart : -1;
  };
  const bars: number[] = [];
  for (const t of [seconds * 0.25, seconds * 0.75]) {
    const wrapped = await canvases.getCanvas(t);
    check(wrapped, `no frame at ${round(t)}s`);
    const canvas = wrapped.canvas as HTMLCanvasElement;
    const [lr, lg, lb] = pixel(canvas, 8, H / 2);
    check(lr > 120 && lg < 110 && lb < 110, `left half is not red at ${round(t)}s (${lr},${lg},${lb})`);
    const [rr, rg, rb] = pixel(canvas, W - 8, H / 2);
    check(rb > 120 && rr < 110 && rg < 110, `right half is not blue at ${round(t)}s (${rr},${rg},${rb})`);
    const bar = locateBar(canvas);
    check(bar >= 0, `white bar is missing at ${round(t)}s`);
    bars.push(bar);
  }
  check(bars[1]! - bars[0]! > 20, `white bar did not move (${bars[0]} to ${bars[1]})`);

  // The audio must be present, at the right length and still 440 Hz after AAC/Opus.
  const sr = await audio.getSampleRate();
  const sink = new AudioBufferSink(audio);
  let samples = 0, sum = 0, crossings = 0, prev = 0;
  for await (const { buffer } of sink.buffers()) {
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      const v = data[i]!;
      sum += v * v;
      if ((v >= 0) !== (prev >= 0)) crossings++;
      prev = v;
    }
    samples += data.length;
  }
  const audioSeconds = samples / sr;
  const audioHz = audioSeconds ? crossings / 2 / audioSeconds : 0;
  const audioRms = Math.sqrt(sum / Math.max(1, samples));
  check(Math.abs(audioSeconds - seconds) < 0.2, `audio is ${round(audioSeconds)}s, expected ${seconds}s`);
  check(audioHz > 410 && audioHz < 470, `audio tone measured ${Math.round(audioHz)} Hz, expected 440 Hz`);
  check(audioRms > 0.05 && audioRms < 0.5, `audio RMS is ${round(audioRms)}, expected a clear tone`);
  check(blob.size > 10_000, `file is only ${blob.size} bytes`);

  return { duration, frames, width, height, audioSeconds, audioHz, audioRms, size: blob.size };
}

/**
 * Reads a real Rush export back and holds it against the preview it was rendered from: decoded frames must show the
 * same arena as the renderer draws for that frame, and the AAC track must be the same mix at the same level.
 */
async function inspectRush(
  blob: Blob, seconds: number, renderer: RushRenderer, battle: Rush, mixed: AudioBuffer,
): Promise<RushClipInfo> {
  const W = renderer.canvas.width, H = renderer.canvas.height;
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  const duration = await input.computeDuration();
  const video = await input.getPrimaryVideoTrack();
  const audio = await input.getPrimaryAudioTrack();
  check(video, 'the Rush export has no video track');
  check(audio, 'the Rush export has no audio track');
  const width = await video.getDisplayWidth(), height = await video.getDisplayHeight();
  check(width === W && height === H, `Rush video is ${width}x${height}, expected ${W}x${H}`);
  check(Math.abs(duration - seconds) < 0.2, `Rush video is ${round(duration)}s, expected ${seconds}s`);

  const canvases = new CanvasSink(video, { width: W, height: H, fit: 'fill' });
  let frames = 0;
  for await (const _ of canvases.canvases()) frames++;
  check(frames >= battle.frames - 2, `only ${frames} Rush video frames decoded, expected ${battle.frames}`);

  // Draw the two preview frames the export should contain, then decode those same frames out of the file.
  const at = [Math.round(battle.frames * 0.3), Math.round(battle.frames * 0.7)];
  const previewAt = (f: number): Uint8ClampedArray => {
    renderer.draw(f);
    return renderer.canvas.getContext('2d')!.getImageData(0, 0, W, H).data;
  };
  const want = at.map(previewAt);
  const got: Uint8ClampedArray[] = [];
  let mean = 0, worst = 0, count = 0;
  for (let k = 0; k < at.length; k++) {
    const wrapped = await canvases.getCanvas((at[k]! + 0.5) / RUSH_FPS);
    check(wrapped, `the Rush export has no frame near ${(at[k]! / RUSH_FPS).toFixed(2)}s`);
    const data = (wrapped.canvas as HTMLCanvasElement).getContext('2d')!.getImageData(0, 0, W, H).data;
    got.push(data);
    for (let y = 40; y < H - 40; y += 32) {
      for (let x = 20; x < W - 20; x += 24) {
        const i = (y * W + x) * 4;
        const d = (Math.abs(data[i]! - want[k]![i]!) + Math.abs(data[i + 1]! - want[k]![i + 1]!)
          + Math.abs(data[i + 2]! - want[k]![i + 2]!)) / 3;
        mean += d; count++;
        if (d > worst) worst = d;
      }
    }
  }
  mean /= count;
  check(mean < 8, `the Rush export is not the preview (mean pixel difference ${mean.toFixed(1)})`);
  check(worst < 90, `a preview pixel differs by ${worst.toFixed(0)} levels in the Rush export`);

  // The preview must have moved between the two frames, so identical-but-frozen is not mistaken for a match.
  let moved = 0, movedCount = 0;
  for (let y = 40; y < H - 40; y += 32) {
    for (let x = 20; x < W - 20; x += 24) {
      const i = (y * W + x) * 4;
      moved += (Math.abs(got[0]![i]! - got[1]![i]!) + Math.abs(got[0]![i + 1]! - got[1]![i + 1]!)
        + Math.abs(got[0]![i + 2]! - got[1]![i + 2]!)) / 3;
      movedCount++;
    }
  }
  check(moved / movedCount > 1, 'the Rush export is the same frame twice');

  // The soundtrack: same mix, same level in the body of the clip, and still the 440 Hz song.
  const sr = await audio.getSampleRate();
  const chunks: Float32Array[] = [];
  let total = 0;
  for await (const { buffer } of new AudioBufferSink(audio).buffers()) {
    const data = buffer.getChannelData(0).slice();
    chunks.push(data);
    total += data.length;
  }
  const all = new Float32Array(total);
  let atSample = 0;
  for (const chunk of chunks) { all.set(chunk, atSample); atSample += chunk.length; }
  const audioSeconds = total / sr;
  check(Math.abs(audioSeconds - seconds) < 0.2, `Rush audio is ${round(audioSeconds)}s, expected ${seconds}s`);

  const rms = (data: Float32Array, rate: number, from: number, to: number): number => {
    const a = Math.max(0, Math.round(from * rate)), b = Math.min(data.length, Math.round(to * rate));
    let sum = 0;
    for (let i = a; i < b; i++) sum += data[i]! * data[i]!;
    return Math.sqrt(sum / Math.max(1, b - a));
  };
  const exportedRms = rms(all, sr, 1, 2);
  const previewRms = rms(mixed.getChannelData(0), mixed.sampleRate, 1, 2);
  check(previewRms > 0.05, 'the mixed Rush soundtrack is silent');
  const audioRatio = exportedRms / previewRms;
  check(audioRatio > 0.85 && audioRatio < 1.15, `the Rush export's audio is ${(audioRatio * 100).toFixed(0)}% of the preview mix`);

  let crossings = 0, prev = 0;
  for (let i = 0; i < all.length; i++) {
    const v = all[i]!;
    if ((v >= 0) !== (prev >= 0)) crossings++;
    prev = v;
  }
  const audioHz = crossings / 2 / Math.max(1e-6, audioSeconds);
  check(audioHz > 400 && audioHz < 480, `the Rush export's song measured ${Math.round(audioHz)} Hz, expected 440 Hz`);

  return { duration, frames, meanDiff: mean, worstPixel: worst, audioSeconds, audioRatio, audioHz };
}

function finish(result: Result): void {
  const w = window as unknown as { __exportCheck?: Result };
  w.__exportCheck = result;
  document.title = result.ok ? 'PASS' : 'FAIL';
  const el = document.getElementById('log');
  if (el) el.textContent = `${result.ok ? 'PASS' : `FAIL: ${result.error}`}\n${log.join('\n')}`;
}

async function run(): Promise<void> {
  note('Exporting a deterministic 2 s MP4 through the production chooser…');
  const drawer = new CheckDrawer(Math.round(2 * FPS));
  const audio = tone(2);
  const mp4 = await exportVideo(drawer, recording(Math.round(2 * FPS)), audio, () => {});
  check(mp4.ext === 'mp4', `this browser chose ${mp4.ext}, expected the WebCodecs MP4 path`);
  check(mp4.blob.type.includes('mp4'), `MP4 blob is ${mp4.blob.type}`);
  note(`MP4 written: ${(mp4.blob.size / 1024).toFixed(0)} kB. Reading it back…`);
  const mp4Info = await inspect(mp4.blob, 2);
  note(`MP4 read back: ${mp4Info.frames} frames, ${round(mp4Info.duration)}s, audio ${Math.round(mp4Info.audioHz)} Hz.`);

  note('Recording the 1 s WebM fallback in real time…');
  const fallbackFrames = Math.round(1 * FPS);
  const webm = await exportWebm(new CheckDrawer(fallbackFrames), recording(fallbackFrames), tone(1), () => {});
  note(`WebM written: ${(webm.blob.size / 1024).toFixed(0)} kB (${webm.ext}). Reading it back…`);
  const webmInfo = await inspect(webm.blob, 1);
  note(`WebM read back: ${webmInfo.frames} frames, ${round(webmInfo.duration)}s, audio ${Math.round(webmInfo.audioHz)} Hz.`);

  // A real game clip, end to end: bake Rush, mix its soundtrack, render and export it, then compare the file with
  // the preview frame by frame and the mix sample by sample.
  note('Baking a 4 s Rush clip and mixing its soundtrack…');
  const rushSeconds = 4;
  const battle = bakeRush({ seed: 5, racers: 4, seconds: rushSeconds, grid: rushGrid(rushSeconds), pressure: 'rush' });
  const views: RacerView[] = RUSH_COLORS.map((color, i) => ({ name: `MC ${i + 1}`, color, face: null }));
  const renderer = new RushRenderer(document.createElement('canvas'));
  renderer.setBattle(battle, views, rushPulse(battle.beats, battle.frames));
  renderer.setOverlay('Rush check');
  const mixed = await mixWindow({
    song: tone(rushSeconds), voices: [null, null, null, null], presets: ['clean', 'clean', 'clean', 'clean'],
    songPreset: 'clean', volumes: [1, 1, 1, 1], leader: battle.leader, fps: RUSH_FPS, start: 0,
    seconds: rushSeconds, backing: 1,
  });
  note('Exporting that Rush clip through the production chooser…');
  const rushExport = await exportVideo(renderer, battle, mixed, () => {});
  check(rushExport.ext === 'mp4', `the Rush clip exported as ${rushExport.ext}, expected the WebCodecs MP4 path`);
  note(`Rush MP4 written: ${(rushExport.blob.size / 1024).toFixed(0)} kB. Comparing it with the preview…`);
  const rush = await inspectRush(rushExport.blob, rushSeconds, renderer, battle, mixed);
  note(`Rush read back: ${rush.frames} frames, ${round(rush.duration)}s, mean pixel difference ${rush.meanDiff.toFixed(1)}, ` +
    `audio ${(rush.audioRatio * 100).toFixed(0)}% of the mix at ${Math.round(rush.audioHz)} Hz.`);

  finish({ ok: true, log, mp4: mp4Info, webm: webmInfo, rush });
}

void run().catch((error: unknown) => {
  console.error(error);
  finish({ ok: false, error: error instanceof Error ? error.message : String(error), log });
});
