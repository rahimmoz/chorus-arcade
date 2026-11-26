/** Built-in voice presets: plain data plus the pitch shifter, so scripts/presettest.ts can run headlessly. */

interface PresetSpec {
  id: string;
  label: string;
  blurb: string;
  /** pitch multiplier: 1 keeps the take as recorded; the length never changes, so the track stays in time */
  pitch: number;
  /** ring-modulation carrier in Hz, 0 for off */
  ring: number;
  /** high-pass and low-pass corners in Hz, 0 for off */
  band: readonly [number, number];
  /** waveshaper drive, 0 for off */
  drive: number;
}

/** The list the picker shows and the mixer applies. Ids double as the type below, so there is one source of truth. */
export const PRESETS = [
  { id: 'clean', label: 'Clean', blurb: 'As recorded', pitch: 1, ring: 0, band: [0, 0], drive: 0 },
  { id: 'chipmunk', label: 'Chipmunk', blurb: 'High and cartoonish', pitch: 1.34, ring: 0, band: [0, 0], drive: 0 },
  { id: 'deep', label: 'Deep', blurb: 'Low and rumbling', pitch: 0.74, ring: 0, band: [0, 0], drive: 0 },
  { id: 'robot', label: 'Robot', blurb: 'Metallic ring-mod', pitch: 1, ring: 58, band: [0, 0], drive: 0 },
  { id: 'radio', label: 'Radio', blurb: 'AM broadcast', pitch: 1, ring: 0, band: [340, 3200], drive: 2.5 },
  { id: 'phone', label: 'Phone', blurb: 'Tiny speaker', pitch: 1, ring: 0, band: [520, 2600], drive: 6 },
] as const satisfies readonly PresetSpec[];

export type VoicePreset = (typeof PRESETS)[number];
export type PresetId = VoicePreset['id'];

const CLEAN = PRESETS[0];

/** The preset for an id, falling back to Clean for anything unrecognised (older library records have none). */
export function presetOf(id: PresetId | string | undefined): VoicePreset {
  return PRESETS.find((p) => p.id === id) ?? CLEAN;
}

/**
 * Resamples in overlapping Hann grains: changes pitch without changing length, so the take stays aligned to the song.
 * Each grain's read offset is nudged to where it continues the phase already written (WSOLA), otherwise overlapping
 * grains of a held note cancel and beat at the grain rate.
 */
export function pitchShiftData(src: Float32Array<ArrayBuffer>, ratio: number): Float32Array<ArrayBuffer> {
  const n = src.length, out = new Float32Array(n);
  const W = 2048, H = W / 2, SEARCH = 512, STEP = 8; // 43 ms grains at 48 kHz, 50% overlap
  const win = new Float32Array(W);
  for (let i = 0; i < W; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / W); // Hann at 50% overlap sums to 1
  const offsets = [0]; // nearest read offsets first, so ties keep the timeline
  for (let d = STEP; d <= SEARCH; d += STEP) offsets.push(d, -d);
  const at = (pos: number) => { const i = Math.floor(pos), f = pos - i; return src[i] + (src[i + 1] - src[i]) * f; };

  for (let o = 0; o < n; o += H) {
    let best = 0, bestDot = -Infinity;
    for (const d of offsets) {
      const start = o + d;
      if (start < 0 || start + H * ratio + 1 >= n) continue;
      let dot = 0;
      for (let i = 0; i < H; i += 4) dot += at(start + i * ratio) * out[o + i];
      if (dot > bestDot) { bestDot = dot; best = d; }
    }
    for (let i = 0; i < W; i++) {
      const oi = o + i, pos = o + best + i * ratio;
      if (oi >= n || pos + 1 >= n) break;
      out[oi] += at(pos) * win[i];
    }
  }
  return out;
}
