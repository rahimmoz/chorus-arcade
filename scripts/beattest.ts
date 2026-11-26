import assert from 'node:assert/strict';
import { beatGrid, beatsOff } from '../src/beat';

/**
 * The detector is checked against synthetic songs whose tempo and first beat are known exactly: a drifting pad, a
 * kick on every beat, a louder backbeat on 2 and 4, hats on the eighths. The loudness curve is built the way
 * `envelope()` builds one from real audio (instant attack, quick release), so the maths under test is the same.
 */
function song({ bpm, secs = 24, offset = 0.1, hats = true }: { bpm: number; secs?: number; offset?: number; hats?: boolean }) {
  const fps = 60;
  const frames = Math.round(secs * fps);
  const beat = 60 / bpm;
  const kicks: number[] = [];
  for (let t = offset; t < secs; t += beat) kicks.push(t);

  const loud = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    const t = f / fps;
    let v = 0.32 + 0.08 * Math.sin((2 * Math.PI * t) / 8); // the song breathes, so loudness is never flat
    for (let i = 0; i < kicks.length; i++) {
      const dt = t - kicks[i];
      if (dt < 0 || dt > 0.25) continue;
      v += i % 2 ? 0.7 * Math.exp(-dt * 26) : 0.5 * Math.exp(-dt * 18); // backbeat sharper than the downbeat
    }
    if (hats) {
      const h = (t - offset) / (beat / 2);
      const dt = (h - Math.floor(h)) * (beat / 2);
      if (dt < 0.03) v += 0.18 * (1 - dt / 0.03);
    }
    loud[f] = Math.min(1, v);
  }
  return { loud, kicks, fps, beat };
}

function report(label: string, bpm: number, offset: number, hats = true) {
  const { loud, kicks, fps } = song({ bpm, offset, hats });
  const g = beatGrid(loud, fps);
  const onGrid = kicks.filter((k) => beatsOff(k, g) <= 0.04).length / kicks.length;
  const meanMiss = kicks.reduce((sum, k) => sum + beatsOff(k, g), 0) / kicks.length;
  const ms = meanMiss * 1000;
  console.log(`${label.padEnd(26)} asked ${String(bpm).padStart(5)}  found ${String(g.bpm).padStart(5)}  ` +
    `kicks on grid ${(onGrid * 100).toFixed(1).padStart(5)}%  mean miss ${ms.toFixed(1).padStart(5)} ms  ` +
    `offset ${(g.offset * 1000).toFixed(0)} ms (true ${(offset * 1000).toFixed(0)})`);
  assert.equal(g.beats.length > 0, true, `${label}: no beats`);
  // The grid is re-fitted every few bars, so spacing may vary slightly, but it must never go backwards.
  for (let i = 1; i < g.beats.length; i++) assert.ok(g.beats[i] > g.beats[i - 1], `${label}: beats out of order`);
  const spacing = g.beats.length > 1 ? g.beats[1] - g.beats[0] : g.period;
  assert.ok(spacing > g.period * 0.9 && spacing < g.period * 1.1, `${label}: first spacing ${spacing.toFixed(3)}s`);
  return { g, onGrid, meanMiss, bpm };
}

// --- steady tracks: tempo and phase must both land ---
const straight = report('straight 128', 128, 0.1);
assert.ok(Math.abs(straight.g.bpm - 128) <= 1, `128 BPM read as ${straight.g.bpm}`);
assert.ok(straight.onGrid >= 0.95, `only ${(straight.onGrid * 100).toFixed(1)}% of kicks on the grid`);
assert.ok(straight.meanMiss < 0.02, `grid is ${(straight.meanMiss * 1000).toFixed(1)} ms off the kicks`);

const slow = report('slow 96, offbeat start', 96, 0.37);
assert.ok(Math.abs(slow.g.bpm - 96) <= 1, `96 BPM read as ${slow.g.bpm}`);
assert.ok(slow.onGrid >= 0.95, `only ${(slow.onGrid * 100).toFixed(1)}% of kicks on the grid`);

// A 174 BPM drum track may come back as 87: half time is a legitimate read of a fast track, so long as every grid
// line is on a real hit. That is what a chart needs, not the written tempo.
const fast = report('fast 174 (half time ok)', 174, 0.05, false);
assert.ok(Math.abs(fast.g.bpm - 174) <= 2 || Math.abs(fast.g.bpm - 87) <= 2, `174 BPM read as ${fast.g.bpm}`);
const { kicks: fastKicks } = song({ bpm: 174, offset: 0.05, hats: false });
const gridOnHits = [...fast.g.beats].filter((b) => fastKicks.some((k) => Math.abs(k - b) <= 0.04)).length / fast.g.beats.length;
assert.ok(gridOnHits >= 0.98, `only ${(gridOnHits * 100).toFixed(1)}% of grid lines land on a kick at 174`);
assert.ok(fast.onGrid >= 0.45, 'a half-time grid must still sit on half the kicks');

// --- a real-world wrinkle: a four-bar fill that doubles the drum rate, the grid should hold steady ---
const filled = (() => {
  const { loud, kicks, fps } = song({ bpm: 120, offset: 0.2, secs: 24 });
  for (let f = 0; f < loud.length; f++) {
    const t = f / fps;
    const intoFill = (t - 16) % 4; // a fill every four bars
    if (t > 16 && t < 17.5 && intoFill > 0 && intoFill < 1.5 && Math.round(intoFill / 0.125) !== Math.round((intoFill - 1 / fps) / 0.125)) {
      loud[f] = Math.min(1, loud[f] + 0.3);
    }
  }
  const g = beatGrid(loud, fps);
  const onGrid = kicks.filter((k) => beatsOff(k, g) <= 0.04).length / kicks.length;
  console.log(`${'with a fill'.padEnd(26)} asked   120  found ${String(g.bpm).padStart(5)}  kicks on grid ${(onGrid * 100).toFixed(1)}%`);
  assert.ok(Math.abs(g.bpm - 120) <= 2, `a fill moved the tempo estimate to ${g.bpm}`);
  assert.ok(onGrid >= 0.9, `a fill knocked the grid off: ${(onGrid * 100).toFixed(1)}%`);
  return g;
})();

// --- nothing rhythmic: no crash, a usable fallback grid ---
const flat = new Float32Array(600).fill(0.4);
const quiet = beatGrid(flat, 60);
assert.ok(Number.isFinite(quiet.bpm) && quiet.period > 0, 'a steady pad must still return a usable grid');
assert.equal(quiet.onsets.length, 0, 'a flat track has no onsets');
assert.equal(beatGrid(new Float32Array(0), 60).bpm, 0, 'an empty envelope returns zeros, not NaN');

// --- an onset off the beat is measured as off the beat ---
assert.ok(beatsOff(straight.g.offset + straight.g.period / 2, straight.g) > 0.2, 'halfway between beats reads as far');
assert.ok(beatsOff(straight.g.offset + 0.005, straight.g) < 0.01, '5 ms late still counts as on the beat');

// --- a performance whose tempo drifts: one whole-track fit walks off the beat, the per-chunk grid follows it ---
function drifting({ from, to, secs }: { from: number; to: number; secs: number }) {
  const fps = 60, frames = Math.round(secs * fps);
  const kicks: number[] = [];
  let t = 0.2;
  while (t < secs - 0.4) {
    kicks.push(t);
    t += 60 / (from + (to - from) * (t / secs));
  }
  const loud = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    const time = f / fps;
    let v = 0.32 + 0.08 * Math.sin((2 * Math.PI * time) / 8);
    for (let i = 0; i < kicks.length; i++) {
      const dt = time - kicks[i];
      if (dt < 0 || dt > 0.25) continue;
      v += i % 2 ? 0.7 * Math.exp(-dt * 26) : 0.5 * Math.exp(-dt * 18);
    }
    loud[f] = Math.min(1, v);
  }
  return { loud, kicks, fps };
}

const drift = drifting({ from: 104, to: 86, secs: 60 });
const pctOnGrid = (g: ReturnType<typeof beatGrid>) =>
  (100 * drift.kicks.filter((k) => beatsOff(k, g) <= 0.04).length) / drift.kicks.length;
const whole = beatGrid(drift.loud, drift.fps, { chunkBeats: 0 });
const chunked = beatGrid(drift.loud, drift.fps);
const wholePct = pctOnGrid(whole), chunkedPct = pctOnGrid(chunked);
const segTempos = chunked.segments.map((s) => s.bpm);
console.log(`${'drifting 104→86'.padEnd(26)} whole-track fit ${wholePct.toFixed(1)}% on beat · ` +
  `re-fitted ${chunkedPct.toFixed(1)}% · segment tempo ${Math.min(...segTempos).toFixed(1)}–${Math.max(...segTempos).toFixed(1)} BPM`);
assert.ok(chunkedPct >= 95, `drifting song: only ${chunkedPct.toFixed(1)}% of kicks on the per-chunk grid`);
assert.ok(wholePct < chunkedPct - 15, `a whole-track fit should be clearly worse when the tempo drifts (${wholePct.toFixed(1)}% vs ${chunkedPct.toFixed(1)}%)`);
assert.ok(Math.max(...segTempos) - Math.min(...segTempos) > 5, 'the segments should record the drift');
assert.ok(chunked.segments.length >= 6, `expected several chunks, got ${chunked.segments.length}`);

// --- the reported tempo must describe the grid that was actually returned ---
const meanSpacing = (g: ReturnType<typeof beatGrid>) => (g.beats[g.beats.length - 1] - g.beats[0]) / (g.beats.length - 1);
for (const g of [straight.g, slow.g, fast.g, filled, chunked, whole]) {
  assert.ok(Math.abs(g.period - meanSpacing(g)) < 1e-4, `period ${g.period} is not the grid's own mean spacing ${meanSpacing(g)}`);
  assert.ok(Math.abs(60 / g.period - g.bpm) < 0.02, `bpm ${g.bpm} does not match period ${g.period}`);
  assert.equal(g.offset, g.beats[0], 'offset must be the first beat in the grid');
}

console.log(`\nbeat detection ok: 128 → ${straight.g.bpm}, 96 → ${slow.g.bpm}, 174 → ${fast.g.bpm}, ` +
  `fill test → ${filled.bpm}, drift ${wholePct.toFixed(0)}% → ${chunkedPct.toFixed(0)}% on beat`);
