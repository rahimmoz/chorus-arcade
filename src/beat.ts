/**
 * Beat detection for the chart-driven games. Loudness envelope in (the same `envelope()` the renderer pulses with),
 * a beat grid out. Pure array maths: no audio APIs, so it runs in a headless check and in the page alike.
 *
 * The grid is fitted once for the whole track, then re-fitted every few bars: live recordings drift (the march in
 * the test suite moves ~10 BPM from start to end), and one constant period walks off the beat as soon as it does.
 *
 * The tempo comes back as the pulse the comb fits best, which for fast drum music can be half the written tempo
 * (174 read as 87). That is deliberate: a slower grid still puts every line on a real hit, and pushing it to double
 * time was worse on real recordings, where dense percussion made ordinary marches read twice as fast as they are.
 */

export interface BeatSegment {
  /** where this chunk's grid starts, in seconds */
  start: number;
  bpm: number;
  period: number;
}

export interface BeatGrid {
  /** mean tempo of the beats actually returned, beats per minute */
  bpm: number;
  /** mean seconds per beat across the returned beats, so it matches the grid even when it drifts */
  period: number;
  /** the first beat in the grid, in seconds */
  offset: number;
  /** every beat time inside the envelope, in seconds: follows the local tempo, so it can drift */
  beats: Float32Array;
  /** detected note onsets, in seconds */
  onsets: Float32Array;
  /** the per-chunk fits the beat times came from, for reporting and for charts that want the local tempo */
  segments: BeatSegment[];
}

export interface BeatOptions {
  /** re-fit the grid every N beats; 0 fits the whole track once. Default four bars of four. */
  chunkBeats?: number;
}

const MIN_BPM = 60, MAX_BPM = 200;
/** The tempo most music sits at; a gentle pull towards it stops a steady 128 being read as 64 or 256. */
const CENTRE_BPM = 120;
/** Four bars of four: often enough to follow a drifting performance, long enough for a stable fit. */
export const CHUNK_BEATS = 16;

/** How much louder each frame got: a kick has a sharp edge, a sustained pad does not. */
export function onsetStrength(loud: Float32Array): Float32Array {
  const rise = new Float32Array(loud.length);
  for (let i = 1; i < loud.length; i++) rise[i] = Math.max(0, loud[i] - loud[i - 1]);
  const out = new Float32Array(loud.length);
  for (let i = 1; i < rise.length - 1; i++) out[i] = (rise[i - 1] + 2 * rise[i] + rise[i + 1]) / 4; // 3-frame smoothing
  return out;
}

/** Linear sample at a fractional frame index, so tempo search is not limited to whole-frame lags. */
const at = (a: Float32Array, x: number) => {
  const i = Math.floor(x), f = x - i;
  return (a[i] ?? 0) * (1 - f) + (a[i + 1] ?? 0) * f;
};

/** Tempo from the autocorrelation of the onset strength, weighted towards CENTRE_BPM. */
function tempoOf(s: Float32Array, fps: number): number {
  let best = CENTRE_BPM, bestScore = -1;
  for (let bpm = MIN_BPM; bpm <= MAX_BPM; bpm += 0.25) {
    const lag = (60 / bpm) * fps;
    if (lag < 2 || lag > s.length / 2) continue;
    let sum = 0;
    for (let i = 0; i + lag < s.length - 1; i++) sum += s[i] * at(s, i + lag);
    const norm = sum / (s.length - lag);
    const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / CENTRE_BPM) / 0.9, 2));
    const score = norm * (0.75 + 0.5 * prior);
    if (score > bestScore) { bestScore = score; best = bpm; }
  }
  return best;
}

/**
 * How well a grid sits on the track: the mean onset strength on the grid lines, taking the best of the three frames
 * around each line because an onset is a short bump rather than a single sample.
 */
function combOf(s: Float32Array, periodFrames: number, offsetFrames: number, from = 0, to = s.length - 1): number {
  let sum = 0, n = 0;
  for (let x = offsetFrames; x < to; x += periodFrames, n++) {
    if (x < from) continue;
    sum += Math.max(at(s, x - 1), at(s, x), at(s, x + 1));
  }
  return n ? sum / n : 0;
}

/**
 * Tempo and phase from a comb fitted over the whole track. Autocorrelation alone is too coarse: at 60 fps a lag is
 * 17 ms, so a 0.5 BPM error walks the grid off the beat by ~90 ms over a 30 s song. The comb fixes both at once.
 */
function fitGrid(s: Float32Array, fps: number, coarseBpm: number): { bpm: number; offset: number } {
  let best = { bpm: coarseBpm, offset: 0, score: -1 };
  for (let bpm = coarseBpm * 0.96; bpm <= coarseBpm * 1.04; bpm += 0.02) {
    const period = (60 / bpm) * fps;
    const steps = 48; // one period split finely enough for ~10 ms phase resolution
    for (let k = 0; k < steps; k++) {
      const off = (k / steps) * period;
      const score = combOf(s, period, off);
      if (score > best.score) best = { bpm, offset: off / fps, score };
    }
  }
  return { bpm: best.bpm, offset: best.offset };
}

/**
 * The same fit, but over one chunk: the tempo may sit within ±20% of the track's own fit and the phase within half a
 * beat of where the previous chunk ended. Anchoring to the track tempo rather than to the last chunk matters —
 * chaining ±6% per chunk let the estimate random-walk (a real march drifted 80–96 BPM), while a wide band around a
 * fixed reference still cannot wander.
 */
function fitWindow(s: Float32Array, fps: number, from: number, to: number, prevPeriod: number, refPeriod: number): { period: number; offset: number } {
  const lo = Math.max(0, (from - prevPeriod) * fps);
  const hi = Math.min(s.length - 1, (to + prevPeriod) * fps);
  let best = { period: prevPeriod, offset: from, score: -1 };
  for (let k = -20; k <= 20; k++) { // tempo within ±20% of the whole-track fit
    const period = refPeriod * (1 + k * 0.01);
    for (let j = 0; j < 24; j++) { // phase within half a beat of the expected line
      const offset = from + (j / 24 - 0.5) * period;
      let sum = 0, n = 0;
      for (let t = offset; t <= to; t += period, n++) {
        const x = t * fps;
        if (x < lo || x > hi) continue;
        sum += Math.max(at(s, x - 1), at(s, x), at(s, x + 1));
      }
      const score = n ? sum / n : 0;
      if (score > best.score) best = { period, offset, score };
    }
  }
  return best;
}

/** Local maxima of the onset strength, at least 90 ms apart, above a threshold that scales with the track. */
function onsetsOf(s: Float32Array, fps: number): Float32Array {
  const mean = s.reduce((a, b) => a + b, 0) / Math.max(1, s.length);
  const thr = Math.max(mean * 1.5, 0.02);
  const out: number[] = [];
  let last = -Infinity;
  for (let i = 1; i < s.length - 1; i++) {
    if (s[i] < thr || s[i] < s[i - 1] || s[i] <= s[i + 1]) continue;
    const t = i / fps;
    if (t - last < 0.09) continue; // one hit, not a cluster
    out.push(t);
    last = t;
  }
  return Float32Array.from(out);
}

const r2 = (x: number) => Math.round(x * 100) / 100;

/**
 * The beat grid for a loudness envelope: tempo, every beat time and the onsets it was found from. The beat times are
 * re-fitted every `chunkBeats` beats, so a song whose tempo drifts still gets a grid on the beat all the way through.
 * An envelope with nothing rhythmic in it still returns a usable grid rather than NaN, so a chart can fall back.
 */
export function beatGrid(loud: Float32Array, fps = 60, opts: BeatOptions = {}): BeatGrid {
  if (loud.length < 8) {
    return { bpm: 0, period: 0, offset: 0, beats: new Float32Array(0), onsets: new Float32Array(0), segments: [] };
  }
  const s = onsetStrength(loud);
  const end = loud.length / fps;
  const globalFit = fitGrid(s, fps, tempoOf(s, fps));
  const chunkBeats = Math.max(0, opts.chunkBeats ?? CHUNK_BEATS);

  const beats: number[] = [];
  const segments: BeatSegment[] = [];
  const refPeriod = 60 / globalFit.bpm;
  let t = globalFit.offset;
  let period = refPeriod;
  let beat = 0;

  while (t < end && beat < 50000) {
    if (chunkBeats === 0 ? beat === 0 : beat % chunkBeats === 0) { // chunkBeats 0: one fit, no re-fitting
      const to = Math.min(end, t + chunkBeats * period);
      const fit = fitWindow(s, fps, t, Math.max(t + period, to), period, refPeriod);
      period = fit.period;
      t = fit.offset;
      const prev = beats[beats.length - 1];
      if (prev !== undefined && t <= prev + 0.4 * period) t += period; // never fall back behind the last beat
      segments.push({ start: r2(t), bpm: r2(60 / period), period });
    }
    if (t >= 0 && t < end) { beats.push(t); beat++; }
    t += period;
  }

  // Report the grid that is actually returned. With per-chunk fitting the tempo moves, so the honest summary is the
  // mean interval between these beats — not the whole-track fit, which only seeded them and can differ by several BPM
  // on a drifting recording. `segments` still carries the local tempo when a chart wants it.
  const grid = Float32Array.from(beats);
  const meanPeriod = grid.length > 1 ? (grid[grid.length - 1] - grid[0]) / (grid.length - 1) : 60 / globalFit.bpm;
  return {
    bpm: r2(60 / meanPeriod),
    period: meanPeriod,
    offset: grid[0] ?? globalFit.offset,
    beats: grid,
    onsets: onsetsOf(s, fps),
    segments,
  };
}

/** How far an onset or hit sits from the nearest beat: used to score a chart and to check the detector. */
export function beatsOff(t: number, grid: BeatGrid): number {
  const b = grid.beats;
  if (!b.length) return Infinity;
  let lo = 0, hi = b.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (b[mid] <= t) lo = mid; else hi = mid; }
  return Math.min(Math.abs(b[lo] - t), Math.abs(b[hi] - t));
}
