/**
 * The export checks, labels and download helper. They are kept apart from `encode.ts` so a game page can label its
 * Export button without pulling the MP4 muxer in: mediabunny only loads when the button is actually pressed.
 */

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
