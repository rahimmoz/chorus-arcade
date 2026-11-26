import { BLUFF_FREEZE, FREEZE, FPS, type Bluff, type Cut } from './hotmic';

/** The slice of an `AudioBuffer` this needs, so a mix can be stopped without Web Audio in a headless check. */
export interface SoundBuffer {
  sampleRate: number;
  length: number;
  numberOfChannels: number;
  getChannelData(channel: number): Float32Array;
}

/** How far the song drops during a freeze: near-silence, so the stop reads even under a loud chorus. */
const DUCK = 0.04;
/** How fast the song cuts and comes back in, in seconds. Fast off, a little slower back, like a needle lifted and dropped. */
const CUT_OFF = 0.004, CUT_BACK = 0.13;
/** The scratch: a falling chirp with vinyl noise over it, gone well before the music returns. */
const SCRATCH_SECS = 0.22, SCRATCH_PEAK = 0.6;
/** A bluff only lifts the song rather than killing it, because nobody is actually out. */
const BLUFF_DUCK = 0.12;
const TAU = Math.PI * 2;

/**
 * Stops the song for every catch and drops a scratch on it, editing the mixed buffer in place. The duck covers exactly
 * the freeze the renderer animates, so the stop is heard where it is seen, and the scratch is derived from the catch
 * frame, so a preview and its export sound the same.
 */
export function stopForCuts(buf: SoundBuffer, cuts: Cut[]): void {
  if (!cuts.length) return;
  const sr = buf.sampleRate;
  const channels = Array.from({ length: buf.numberOfChannels }, (_, c) => buf.getChannelData(c));
  const off = Math.max(1, Math.round(CUT_OFF * sr)), back = Math.max(1, Math.round(CUT_BACK * sr));
  const freeze = Math.round((FREEZE / FPS) * sr);

  for (const cut of cuts) {
    const from = Math.round((cut.frame / FPS) * sr);
    if (from >= buf.length) continue;
    const end = Math.min(buf.length, from + freeze);

    for (const ch of channels) {
      for (let i = from; i < end; i++) {
        const age = i - from;
        ch[i] *= age < off ? 1 - (1 - DUCK) * (age / off) : DUCK;
      }
      // Then a short ramp back, so the song does not slam in on the next downbeat.
      for (let i = 0; i < back && end + i < buf.length; i++) {
        ch[end + i] *= DUCK + (1 - DUCK) * (i / back);
      }
    }

    scratch(channels, sr, from, cut.frame);
  }
}

/**
 * Lifts the song for every bluff stop, with a lighter scratch on the cut. The duck covers the bluff freeze the
 * renderer animates, so the fake-out is heard where it is seen and comes back on the same frame.
 */
export function stopForBluffs(buf: SoundBuffer, bluffs: Bluff[]): void {
  if (!bluffs.length) return;
  const sr = buf.sampleRate;
  const channels = Array.from({ length: buf.numberOfChannels }, (_, c) => buf.getChannelData(c));
  const off = Math.max(1, Math.round(CUT_OFF * sr)), back = Math.max(1, Math.round(0.06 * sr));
  const freeze = Math.round((BLUFF_FREEZE / FPS) * sr);

  for (const bluff of bluffs) {
    const from = Math.round((bluff.frame / FPS) * sr);
    if (from >= buf.length) continue;
    const end = Math.min(buf.length, Math.max(from + freeze, Math.round(((bluff.until + 1) / FPS) * sr)));

    for (const ch of channels) {
      for (let i = from; i < end; i++) {
        const age = i - from;
        ch[i] *= age < off ? 1 - (1 - BLUFF_DUCK) * (age / off) : BLUFF_DUCK;
      }
      for (let i = 0; i < back && end + i < buf.length; i++) {
        ch[end + i] *= BLUFF_DUCK + (1 - BLUFF_DUCK) * (i / back);
      }
    }

    scratch(channels, sr, from, bluff.frame, 0.45);
  }
}

/** Adds the needle scratch of one catch: a swept chirp plus noise, seeded by the catch frame. */
function scratch(channels: Float32Array[], sr: number, at: number, seed: number, peak = SCRATCH_PEAK): void {
  const n = Math.min(Math.round(SCRATCH_SECS * sr), channels[0]!.length - at);
  let noise = Math.imul(seed ^ 0x9e3779b9, 2654435761) >>> 0, phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    phase += ((90 + 1100 * Math.exp(-t * 26)) / sr) * TAU;
    noise = (Math.imul(noise, 1664525) + 1013904223) >>> 0;
    const env = Math.min(1, t / 0.004) * Math.exp(-t * 15);
    const v = (Math.sin(phase) * 0.72 + ((noise / 4294967296) * 2 - 1) * 0.4) * env * peak;
    for (const ch of channels) ch[at + i] = Math.max(-0.98, Math.min(0.98, ch[at + i]! + v));
  }
}
