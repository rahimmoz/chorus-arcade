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
  const format = exportFormat();
  button.textContent = format === 'webm' ? 'Export WebM' : format === 'mp4' ? 'Export MP4' : 'Export video';
  button.title = format === 'webm' ? 'Records a WebM clip in real time; keep this tab visible.' : '';
  if (format === 'webm') say('No MP4 encoder here, so Export records a WebM clip in real time. Keep this tab visible.');
  else if (!format) say(noEncoder);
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
  const verb = exportFormat() === 'webm' ? 'Recording' : 'Rendering';
  o.bar.hidden = false;
  try {
    const audio = await o.mix();
    const { exportVideo } = await import('./encode');
    const { blob, ext } = await exportVideo(o.renderer, o.clip, audio, (p) => {
      o.bar.value = p;
      o.status(`${verb} video… ${Math.round(p * 100)}%`);
    });
    download(blob, `${o.filename}.${ext}`);
    o.status(`Done. Your ${ext.toUpperCase()} downloaded.`);
  } catch (e) {
    console.error(e);
    o.status('Export failed. Try a shorter clip, or use a recent Chrome, Edge, Safari or Firefox.');
  }
  o.bar.hidden = true;
}
