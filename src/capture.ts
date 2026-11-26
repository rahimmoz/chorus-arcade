/**
 * Backup path: record whatever audio the user shares from a tab (or the whole screen with system audio) into an
 * AudioBuffer. Real-time and memory-only; DRM-protected players may deliberately share silence.
 */

export class CaptureError extends Error {}

/** Records the shared audio track for `seconds`, then decodes the recording into the page's AudioContext. */
export async function captureTabAudio(ctx: AudioContext, seconds: number): Promise<AudioBuffer> {
  const media = navigator.mediaDevices;
  if (!media?.getDisplayMedia) throw new CaptureError('This browser cannot capture tab audio. Try Chrome or Edge.');
  if (typeof MediaRecorder === 'undefined') throw new CaptureError('This browser cannot record tab audio. Try Chrome or Edge.');

  let stream: MediaStream;
  try {
    stream = await media.getDisplayMedia({ video: true, audio: true });
  } catch {
    throw new CaptureError('Tab sharing was cancelled.');
  }

  try {
    const track = stream.getAudioTracks()[0];
    if (!track) throw new CaptureError('No audio was shared. Choose a tab and enable “Also share tab audio”.');
    const recorder = new MediaRecorder(new MediaStream([track]));
    const chunks: Blob[] = [];
    let stopped!: () => void;
    const finished = new Promise<void>((resolve) => { stopped = resolve; });
    recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    recorder.onstop = () => stopped();
    recorder.onerror = () => stopped();
    recorder.start();

    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, Math.max(1, seconds) * 1000);
      track.addEventListener('ended', () => { clearTimeout(timer); resolve(); }, { once: true });
    });
    if (recorder.state !== 'inactive') recorder.stop();
    await finished;

    const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
    if (!blob.size) throw new CaptureError('Nothing was captured. Play the song in the shared tab and try again.');
    return await ctx.decodeAudioData(await blob.arrayBuffer()).catch(() => {
      throw new CaptureError('The captured audio could not be decoded.');
    });
  } finally {
    stream.getTracks().forEach((track) => track.stop());
  }
}
