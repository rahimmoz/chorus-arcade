import { Output, Mp4OutputFormat, BufferTarget, CanvasSource, AudioBufferSource, QUALITY_HIGH } from 'mediabunny';
import type { Recording } from './recording';

/** The exporter needs a canvas and a way to draw frame `f`: any game's renderer fits, not just the marble race. */
export interface FrameDrawer {
  canvas: HTMLCanvasElement;
  draw(frame: number): void;
}

export type ExportFormat = 'mp4' | 'webm';

/** MP4 is encoded frame by frame with WebCodecs. Browsers without it can record the canvas and mix in real time. */
export function exportFormat(): ExportFormat | null {
  if (typeof VideoEncoder !== 'undefined' && typeof AudioEncoder !== 'undefined') return 'mp4';
  if (typeof MediaRecorder !== 'undefined' && typeof AudioContext !== 'undefined'
    && typeof HTMLCanvasElement !== 'undefined'
    && typeof HTMLCanvasElement.prototype.captureStream === 'function') return 'webm';
  return null;
}

/** True when this browser can save a video at all, by MP4 or by the real-time WebM recorder. */
export function canExport(): boolean {
  return exportFormat() !== null;
}

/** Labels the page's export button with the format this browser will actually produce. */
export function labelExportButton(button: HTMLButtonElement): void {
  const format = exportFormat();
  button.textContent = format === 'webm' ? 'Export WebM' : format === 'mp4' ? 'Export MP4' : 'Export video';
  button.title = format === 'webm' ? 'Records a WebM clip in real time; keep this tab visible.' : '';
}

/** Downloads a finished clip. */
export function downloadExport(blob: Blob, filename: string): void {
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: filename });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

export interface ExportedVideo {
  blob: Blob;
  ext: ExportFormat;
}

/** Renders every frame to the canvas, encodes H.264 + AAC with WebCodecs and muxes an MP4. All client-side. */
export async function exportMp4(
  renderer: FrameDrawer, race: Recording, audio: AudioBuffer, onProgress: (p: number) => void,
): Promise<Blob> {
  const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() });
  const video = new CanvasSource(renderer.canvas, { codec: 'avc', quality: QUALITY_HIGH });
  const sound = new AudioBufferSource({ codec: 'aac', quality: QUALITY_HIGH });
  output.addVideoTrack(video, { frameRate: race.fps });
  output.addAudioTrack(sound);

  let lock: WakeLockSentinel | null = null;
  try { lock = (await navigator.wakeLock?.request('screen')) ?? null; } catch { /* optional */ }
  try {
    await output.start();
    await sound.add(audio);
    for (let f = 0; f < race.frames; f++) {
      renderer.draw(f);
      await video.add(f / race.fps, 1 / race.fps);
      if (f % 6 === 0) { onProgress(f / race.frames); await new Promise((r) => setTimeout(r)); }
    }
    await output.finalize();
  } finally {
    await lock?.release();
  }
  onProgress(1);
  return new Blob([output.target.buffer!], { type: 'video/mp4' });
}

/** The recorder mime this browser supports, best first. */
function recorderMime(): string {
  const types = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
  return types.find((type) => typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(type)) ?? '';
}

/**
 * The fallback for browsers without WebCodecs: plays the mix and draws the clip in real time while MediaRecorder
 * captures the canvas and audio, then returns a WebM. Slower than the frame-by-frame MP4 path, but it needs no codecs.
 */
export async function exportWebm(
  renderer: FrameDrawer, race: Recording, audio: AudioBuffer, onProgress: (p: number) => void,
): Promise<ExportedVideo> {
  const ac = new AudioContext();
  try {
    await Promise.race([
      ac.resume(),
      new Promise<never>((_, reject) => setTimeout(
        () => reject(new Error('The browser blocked audio playback. Click Export again.')), 3000,
      )),
    ]);
    if (ac.state !== 'running') throw new Error('The browser blocked audio playback. Click Export again.');
  } catch (e) {
    await ac.close();
    throw e;
  }
  const stream = renderer.canvas.captureStream(race.fps);
  const dest = ac.createMediaStreamDestination();
  const sound = ac.createBufferSource();
  sound.buffer = audio;
  sound.connect(dest);
  for (const track of dest.stream.getAudioTracks()) stream.addTrack(track);

  const mime = recorderMime();
  const recorder = new MediaRecorder(stream, mime
    ? { mimeType: mime, videoBitsPerSecond: 8_000_000, audioBitsPerSecond: 192_000 }
    : undefined);
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  const stopped = new Promise<void>((resolve, reject) => {
    recorder.onstop = () => resolve();
    recorder.onerror = () => reject(new Error('The browser stopped recording unexpectedly.'));
  });

  renderer.draw(0);
  const start = ac.currentTime;
  sound.start(start);
  recorder.start(250);
  try {
    await new Promise<void>((resolve) => {
      const tick = () => {
        const elapsed = ac.currentTime - start;
        const f = Math.min(race.frames - 1, Math.max(0, Math.floor(elapsed * race.fps)));
        renderer.draw(f);
        onProgress(Math.min(1, elapsed * race.fps / race.frames));
        if (elapsed >= race.frames / race.fps) resolve();
        else requestAnimationFrame(tick);
      };
      tick();
    });
    // Let the recorder take the last frame before stopping.
    await new Promise((r) => setTimeout(r, 1000 / race.fps));
    recorder.stop();
    await stopped;
  } finally {
    stream.getTracks().forEach((track) => track.stop());
    await ac.close();
  }
  const blob = new Blob(chunks, { type: recorder.mimeType || mime || 'video/webm' });
  onProgress(1);
  return { blob, ext: blob.type.includes('mp4') ? 'mp4' : 'webm' };
}

/** Exports with whichever backend this browser has: MP4 when WebCodecs is available, otherwise the WebM recorder. */
export async function exportVideo(
  renderer: FrameDrawer, race: Recording, audio: AudioBuffer, onProgress: (p: number) => void,
): Promise<ExportedVideo> {
  const format = exportFormat();
  if (format === 'mp4') return { blob: await exportMp4(renderer, race, audio, onProgress), ext: 'mp4' };
  if (format === 'webm') return exportWebm(renderer, race, audio, onProgress);
  throw new Error('This browser cannot save video.');
}
