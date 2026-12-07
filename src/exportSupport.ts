/**
 * The export flow, kept apart from the encoder so a game page can label its Export button without pulling the MP4
 * muxer in: mediabunny only loads when a clip is actually saved.
 */
import type { Recording } from './recording';

export type ExportFormat = 'mp4' | 'webm';

/** What an export needs from a renderer: the canvas it draws into, and a way to draw frame `f`. */
export interface FrameDrawer {
  canvas: HTMLCanvasElement;
  draw(frame: number): void;
}

/**
 * MP4 is encoded frame by frame with WebCodecs. Browsers without it can record the canvas and mix in real time. This
 * only sees whether the WebCodecs objects exist: Chrome on Linux has them but no H.264 or AAC encoder, which is why an
 * MP4 attempt may still throw and fall back to the recorder (see exportVideo).
 */
export function exportFormat(): ExportFormat | null {
  if (typeof VideoEncoder !== 'undefined' && typeof AudioEncoder !== 'undefined') return 'mp4';
  if (canRecord()) return 'webm';
  return null;
}

/** True when the real-time recorder can run here: canvas capture, MediaRecorder and WebAudio. */
export function canRecord(): boolean {
  return typeof MediaRecorder !== 'undefined' && typeof AudioContext !== 'undefined'
    && typeof HTMLCanvasElement !== 'undefined'
    && typeof HTMLCanvasElement.prototype.captureStream === 'function';
}

/** True when this browser can save a video at all, by MP4 or by the real-time WebM recorder. */
export function canExport(): boolean {
  return exportFormat() !== null;
}

/** The line a page shows when Export is going to record in real time instead of encoding an MP4. */
const RECORDING_NOTE = 'No MP4 encoder here, so Export records a WebM clip in real time. Keep this tab visible.';

/** The AVC profiles the muxer may ask for at this size: baseline and high. */
const AVC_CONFIGS: VideoEncoderConfig[] = [
  { codec: 'avc1.42001f', width: 1080, height: 1920, bitrate: 12_000_000, framerate: 60 },
  { codec: 'avc1.640028', width: 1080, height: 1920, bitrate: 12_000_000, framerate: 60 },
];

/**
 * What this browser can really make. The WebCodecs objects are not an encoder: Chrome on Linux has them with no H.264 or
 * AAC encoder behind them, so a page that trusted them would offer an MP4 and then hand over a WebM. This asks the
 * encoders themselves and answers the recorder when they say no.
 */
async function detectFormat(): Promise<ExportFormat | null> {
  if (exportFormat() !== 'mp4') return exportFormat();
  try {
    const video = await Promise.all(AVC_CONFIGS.map((config) => VideoEncoder.isConfigSupported(config)));
    const audio = await AudioEncoder.isConfigSupported({
      codec: 'mp4a.40.2', sampleRate: 44100, numberOfChannels: 2, bitrate: 192_000,
    });
    if (audio.supported && video.some((result) => result.supported)) return 'mp4';
  } catch {
    // An encoder that cannot answer the question is an encoder that cannot encode.
  }
  return canRecord() ? 'webm' : null;
}

let probed: Promise<ExportFormat | null> | null = null;

/** detectFormat, asked once per page: the button label and saveClip's wording both come from this answer. */
export function probedFormat(): Promise<ExportFormat | null> {
  probed ??= detectFormat();
  return probed;
}

/** Downloads a finished clip. */
function download(blob: Blob, filename: string): void {
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: filename });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

/**
 * Labels the page's Export button and says what pressing it will do in this browser, then returns the backend so a
 * page can word its idle status the same way. `noEncoder` is the page's own sentence for a browser that can do
 * neither, because what still works there differs (Onbeat keeps its autoplay).
 */
export function prepareExportButton(
  button: HTMLButtonElement,
  say: (line: string) => void,
  noEncoder = 'This browser cannot save video. Previews still work; use Chrome, Edge, Safari or Firefox to export.',
): ExportFormat | null {
  const label = (format: ExportFormat | null) => {
    button.textContent = format === 'webm' ? 'Export WebM' : format === 'mp4' ? 'Export MP4' : 'Export video';
    button.title = format === 'webm'
      ? 'Records a WebM clip in real time; keep this tab visible.'
      : format === 'mp4'
        ? 'Encodes a 1080×1920 MP4 on this device.'
        : 'This browser cannot save video.';
  };
  const format = exportFormat();
  label(format);
  if (format === 'webm') say(RECORDING_NOTE);
  else if (!format) say(noEncoder);
  else void probedFormat().then((real) => {
    // WebCodecs but no encoder underneath it, as on Linux Chrome: relabel before the first click, so the button never
    // promises a format this browser cannot make, and say why the file will be a WebM.
    if (real === 'mp4') return;
    label(real);
    say(real === 'webm' ? RECORDING_NOTE : noEncoder);
  });
  return format;
}

export interface ClipExport {
  renderer: FrameDrawer;
  clip: Recording;
  /** Brings back the clip's soundtrack: the page says what it is mixing, and caches the result. */
  mix: () => Promise<AudioBuffer>;
  bar: HTMLProgressElement;
  status: (line: string) => void;
  /** Without an extension: whichever format this browser can produce decides it. */
  filename: string;
}

/**
 * Saves one built clip: the mix, then every frame through the encoder, on the page's progress bar and status line.
 * The encoder is fetched here, so browsing, building or replaying a clip never loads it.
 */
export async function saveClip(o: ClipExport): Promise<void> {
  const format = await probedFormat();
  const verb = format === 'webm' ? 'Recording' : 'Rendering';
  o.bar.hidden = false;
  try {
    const audio = await o.mix();
    const { exportVideo } = await import('./encode');
    const { blob, ext } = await exportVideo(o.renderer, o.clip, audio, (p) => {
      o.bar.value = p;
      o.status(`${verb} video… ${Math.round(p * 100)}%`);
    });
    download(blob, `${o.filename}.${ext}`);
    o.status(ext === 'webm' && format !== 'webm'
      ? 'Done. Your WEBM downloaded. This browser has no MP4 encoder, so it recorded the clip in real time.'
      : `Done. Your ${ext.toUpperCase()} downloaded.`);
  } catch (e) {
    console.error(e);
    o.status('Export failed. Try a shorter clip, or use a recent Chrome, Edge, Safari or Firefox.');
  }
  o.bar.hidden = true;
}
