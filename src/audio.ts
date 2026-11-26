import { pitchShiftData, presetOf, type PresetId, type VoicePreset } from './presets';

export function newAudioContext(): AudioContext {
  return new (window.AudioContext || (window as any).webkitAudioContext)();
}

export async function decodeFile(ctx: BaseAudioContext, file: Blob): Promise<AudioBuffer> {
  return ctx.decodeAudioData(await file.arrayBuffer());
}

/** Min/max per bin, for drawing the waveform. */
export function peaks(buf: AudioBuffer, bins: number): Float32Array {
  const ch = buf.getChannelData(0);
  const step = Math.max(1, Math.floor(ch.length / bins));
  const out = new Float32Array(bins);
  for (let b = 0; b < bins; b++) {
    let m = 0;
    for (let i = b * step; i < Math.min(ch.length, (b + 1) * step); i += 16) m = Math.max(m, Math.abs(ch[i]));
    out[b] = m;
  }
  return out;
}

/** Loudness per video frame (0..1). Drives the beat pulse in the renderer. */
export function envelope(buf: AudioBuffer, start: number, seconds: number, fps: number): Float32Array {
  const frames = Math.round(seconds * fps);
  const ch = buf.getChannelData(0);
  const sr = buf.sampleRate;
  const raw = new Float32Array(frames);
  const win = Math.floor(sr / fps);
  for (let f = 0; f < frames; f++) {
    const s0 = Math.floor((start + f / fps) * sr);
    let sum = 0, c = 0;
    for (let i = s0; i < Math.min(ch.length, s0 + win); i += 4) { sum += ch[i] * ch[i]; c++; }
    raw[f] = c ? Math.sqrt(sum / c) : 0;
  }
  const sorted = Array.from(raw).sort((a, b) => a - b);
  const hi = sorted[Math.floor(sorted.length * 0.95)] || 1;
  const out = new Float32Array(frames);
  let prev = 0;
  for (let f = 0; f < frames; f++) {
    const v = Math.min(1, raw[f] / hi);
    prev = Math.max(v, prev * 0.86); // instant attack, quick release
    out[f] = prev;
  }
  return out;
}

export interface MixParams {
  /** the backing track, or null when the racers' own tracks are the whole soundtrack */
  song: AudioBuffer | null;
  /** one optional aligned vocal/cover track per racer, same timeline as the song */
  voices: (AudioBuffer | null)[];
  /** the built-in voice preset applied to each racer's track, and to the song while that racer holds the mic */
  presets: PresetId[];
  /** the song's fallback preset for a Clean mic holder; Clean leaves the song as recorded */
  songPreset?: PresetId;
  /** each racer's own level in the mix, 0..1, where 1 is the track as recorded */
  volumes: number[];
  leader: Int16Array;
  fps: number;
  /** where the clip begins, in the song (or in each racer's own track when there is no song) */
  start: number;
  seconds: number;
  backing: number;
}

/** Soft saturation, so the radio and phone presets crunch without clipping hard. */
function driveCurve(amount: number): Float32Array<ArrayBuffer> {
  const n = 1024, curve = new Float32Array(n), norm = Math.tanh(amount);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(x * amount) / norm;
  }
  return curve;
}

/** The track after its preset's pitch change: pitch moves, length stays, so it is still aligned with the song. */
function shifted(ctx: BaseAudioContext, buf: AudioBuffer, ratio: number): AudioBuffer {
  if (ratio === 1) return buf;
  const out = ctx.createBuffer(buf.numberOfChannels, buf.length, buf.sampleRate);
  for (let c = 0; c < buf.numberOfChannels; c++) out.copyToChannel(pitchShiftData(buf.getChannelData(c) as Float32Array<ArrayBuffer>, ratio), c);
  return out;
}

/** One corner of a preset's band-limit, gentle enough not to ring. */
function bandFilter(ctx: BaseAudioContext, type: BiquadFilterType, hz: number): BiquadFilterNode {
  const f = ctx.createBiquadFilter();
  f.type = type; f.frequency.value = hz; f.Q.value = 0.7;
  return f;
}

/** A preset's processing in one chain: band-limit, saturate, ring-modulate. Returns the end of the chain. */
function presetChain(ctx: BaseAudioContext, input: AudioNode, preset: VoicePreset): AudioNode {
  let node = input;
  for (const [type, hz] of [['highpass', preset.band[0]], ['lowpass', preset.band[1]]] as const) {
    if (hz > 0) node = node.connect(bandFilter(ctx, type, hz));
  }
  if (preset.drive > 0) {
    const shaper = ctx.createWaveShaper();
    shaper.curve = driveCurve(preset.drive);
    shaper.oversample = '2x';
    node = node.connect(shaper);
  }
  if (preset.ring > 0) {
    const ring = ctx.createGain();
    ring.gain.value = 0; // the carrier alone drives this gain, so it multiplies the voice
    const carrier = ctx.createOscillator();
    carrier.frequency.value = preset.ring;
    carrier.connect(ring.gain);
    carrier.start(0);
    const makeUp = ctx.createGain();
    makeUp.gain.value = 1.5; // ring modulation halves the level
    node = node.connect(ring).connect(makeUp);
  }
  return node;
}

/** Offset of the loudest window of `len` samples, so a quiet intro does not make an audition silent. */
function loudestStart(buf: AudioBuffer, len: number): number {
  const ch = buf.getChannelData(0), hop = Math.max(1, Math.floor(buf.sampleRate / 2));
  let best = 0, bestSum = -1;
  for (let s = 0; s + len <= ch.length; s += hop) {
    let sum = 0;
    for (let i = s; i < s + len; i += 32) sum += ch[i] * ch[i];
    if (sum > bestSum) { bestSum = sum; best = s; }
  }
  return best;
}

/**
 * A few seconds of one voice on its own, through its preset — so a preset can be heard without building a race.
 * Renders the loudest stretch of the take, with short fades so it never clicks.
 */
export function auditionVoice(buf: AudioBuffer, id: PresetId | string, seconds = 3): Promise<AudioBuffer> {
  const preset = presetOf(id), sr = buf.sampleRate;
  const len = Math.max(1, Math.min(Math.round(seconds * sr), buf.length));
  const from = loudestStart(buf, len);
  const clipLen = Math.min(len, buf.length - from);
  const clip = new AudioBuffer({ length: clipLen, sampleRate: sr, numberOfChannels: buf.numberOfChannels });
  for (let c = 0; c < buf.numberOfChannels; c++) clip.copyToChannel(buf.getChannelData(c).subarray(from, from + clipLen), c);

  const off = new OfflineAudioContext(Math.min(2, buf.numberOfChannels), clipLen, sr);
  const src = off.createBufferSource();
  src.buffer = shifted(off, clip, preset.pitch);
  const out = off.createGain();
  const secs = clipLen / sr, fade = Math.min(0.25, secs / 4), rise = Math.min(0.02, fade);
  out.gain.setValueAtTime(0, 0);
  out.gain.linearRampToValueAtTime(1, rise);
  out.gain.setValueAtTime(1, Math.max(rise, secs - fade));
  out.gain.linearRampToValueAtTime(0, secs);
  presetChain(off, src, preset).connect(out).connect(off.destination);
  src.start(0);
  return off.startRendering();
}

/** Full-scale ceiling for the mix, with a little headroom so an encoder's own overshoot stays under 0 dBFS. */
const CEILING = 0.97;

/**
 * Fits the finished mix under the ceiling by turning the whole thing down when it would clip: one linear scan,
 * and no distortion or compression, so the balance between the song and the voices is preserved.
 */
function limitPeak(mix: AudioBuffer): void {
  const chans = Array.from({ length: mix.numberOfChannels }, (_, c) => mix.getChannelData(c));
  let peak = 0;
  for (const ch of chans) for (let i = 0; i < ch.length; i++) { const a = Math.abs(ch[i]); if (a > peak) peak = a; }
  if (peak <= CEILING) return;
  const g = CEILING / peak;
  for (const ch of chans) for (let i = 0; i < ch.length; i++) ch[i] *= g;
}

/**
 * A gain that follows the leader track: `level` on frames where one of `who` holds the mic, silence otherwise.
 * Hand-offs are 20 ms crossfades, so the song and the takes change voice together.
 */
function leaderGate(ctx: BaseAudioContext, leader: Int16Array, fps: number, who: Iterable<number>, level: number): GainNode {
  const on = new Set(who);
  const g = ctx.createGain();
  g.gain.setValueAtTime(on.has(leader[0]!) ? level : 0, 0);
  let prev = leader[0]!;
  for (let f = 1; f < leader.length; f++) {
    const next = leader[f]!;
    if (next === prev) continue;
    g.gain.setTargetAtTime(on.has(next) ? level : 0, f / fps, 0.01);
    prev = next;
  }
  return g;
}

/** Only the part of `buf` the clip plays, so a preset does not pitch-shift audio the video never hears. */
function clip(ctx: BaseAudioContext, buf: AudioBuffer, start: number, seconds: number): AudioBuffer {
  const from = Math.min(buf.length - 1, Math.max(0, Math.round(start * buf.sampleRate)));
  const len = Math.max(1, Math.min(buf.length - from, Math.round(seconds * buf.sampleRate)));
  if (from === 0 && len === buf.length) return buf;
  const out = ctx.createBuffer(buf.numberOfChannels, len, buf.sampleRate);
  for (let c = 0; c < buf.numberOfChannels; c++) out.copyToChannel(buf.getChannelData(c).subarray(from, from + len), c);
  return out;
}

/**
 * Renders the soundtrack: the song (at `backing` volume, when there is one) plus, on every frame, only the
 * leader's voice track audible. Hand-offs are 20 ms crossfades on the overtake frame.
 * The song takes the leader's preset; a Clean leader falls back to the song's own effect.
 * Every voice goes through its racer's preset first, so one take can sound like several characters.
 * With no song, the racers' own tracks are the soundtrack: whoever leads is the one you hear.
 */
export async function mixWindow(p: MixParams): Promise<AudioBuffer> {
  const sr = 48000;
  // One frame rather than none: a zero-length window would throw straight out of the OfflineAudioContext constructor.
  const ctx = new OfflineAudioContext(2, Math.max(1, Math.ceil(sr * p.seconds)), sr);
  const master = ctx.createGain();
  master.connect(ctx.destination);
  master.gain.setValueAtTime(1, Math.max(0, p.seconds - 0.4));
  master.gain.linearRampToValueAtTime(0, p.seconds);

  if (p.song) {
    const fallback = presetOf(p.songPreset ?? 'clean');
    // The song takes the mic holder's preset. Clean falls back to the song's own effect, so a clean lineup sounds
    // exactly as it did before; grouping by preset means two characters with the same effect share one chain.
    const groups = new Map<string, { preset: VoicePreset; who: number[] }>();
    for (const i of new Set(p.leader)) {
      const own = presetOf(p.presets[i]);
      const preset = own.id === 'clean' ? fallback : own;
      const group = groups.get(preset.id) ?? { preset, who: [] };
      group.who.push(i);
      groups.set(preset.id, group);
    }
    const backing = ctx.createGain();
    backing.gain.value = p.backing;
    backing.connect(master);
    for (const { preset, who } of groups.values()) {
      const song = ctx.createBufferSource();
      if (preset.pitch === 1) {
        song.buffer = p.song;
        song.start(0, p.start, p.seconds);
      } else {
        // Pitch without changing length, so the clip stays on the frames it was baked against.
        song.buffer = shifted(ctx, clip(ctx, p.song, p.start, p.seconds), preset.pitch);
        song.start(0);
      }
      presetChain(ctx, song, preset).connect(leaderGate(ctx, p.leader, p.fps, who, 1)).connect(backing);
    }
  }

  p.voices.forEach((buf, i) => {
    if (!buf || p.start >= buf.duration) return; // no track here: missing, or already past its end at the clip start
    const preset = presetOf(p.presets[i]), vol = p.volumes[i] ?? 1;
    const src = ctx.createBufferSource();
    src.buffer = shifted(ctx, buf, preset.pitch);
    presetChain(ctx, src, preset).connect(leaderGate(ctx, p.leader, p.fps, [i], vol)).connect(master);
    src.start(0, p.start, p.seconds);
  });
  const mix = await ctx.startRendering();
  limitPeak(mix); // a full-scale take over a full song still fits, so the preview and the export cannot clip
  return mix;
}
