import assert from 'node:assert/strict';
import {
  FPS, GROUND_Y, HAZARD_SIZE, LEVEL_STYLES, MIN_GAP, RUNNER_R, OnbeatRun, autoplay, buildLevel, buildOnbeat,
  type Level, type LevelStyle,
} from '../src/onbeat';
import type { BeatGrid } from '../src/beat';

/** A grid with a beat every `period` seconds, the shape `beatGrid` hands Onbeat. */
function grid(seconds: number, period = 0.5): BeatGrid {
  const beats: number[] = [];
  for (let t = period; t < seconds; t += period) beats.push(t);
  return { bpm: 60 / period, period, offset: period, beats: Float32Array.from(beats), onsets: Float32Array.from(beats), segments: [] };
}

// ---------- Level design ----------

const styles: LevelStyle[] = LEVEL_STYLES.map((s) => s.id);
for (const style of styles) {
  const level = buildLevel(grid(30), 30, { seed: 7, density: 0.8, style });
  assert.ok(level.hazards.length >= 6, `${style}: a 30 s song should chart several hazards, got ${level.hazards.length}`);
  assert.equal(level.style, style);
  assert.equal(level.seed, 7);
  for (const h of level.hazards) {
    assert.ok(h.t >= 1.1, `${style}: no hazard in the first second (${h.t.toFixed(2)})`);
    assert.ok(h.t <= 30 - 0.5 + 1e-9, `${style}: no hazard in the outro (${h.t.toFixed(2)})`);
    assert.ok(h.h >= HAZARD_SIZE.double.h, `${style}: hazards are jumpable but not free`);
  }
  for (let i = 1; i < level.hazards.length; i++) {
    const gap = level.hazards[i]!.t - level.hazards[i - 1]!.t;
    assert.ok(gap >= MIN_GAP - 1e-6, `${style}: hazards too close together: ${gap.toFixed(3)} s`);
  }
  const clean = autoplay(level, 3, { skill: 1, seed: 1 });
  assert.equal(clean.crashes.length, 0, `${style}: the perfect bot must clear its own chart, got ${clean.crashes.length} crashes`);
  assert.equal(new Set([...clean.leader]).size, 1, `${style}: a clean run keeps the mic with one character`);
  console.log(`${style}: ${level.hazards.length} hazards, kinds ${[...new Set(level.hazards.map((h) => h.kind))].join('/')}`);
}

// The seed is the level: same seed same chart, new seed a new one.
const a = buildLevel(grid(30), 30, { seed: 11, density: 0.8, style: 'balanced' });
const b = buildLevel(grid(30), 30, { seed: 11, density: 0.8, style: 'balanced' });
const c = buildLevel(grid(30), 30, { seed: 12, density: 0.8, style: 'balanced' });
assert.deepEqual(a.hazards.map((h) => [h.t, h.kind]), b.hazards.map((h) => [h.t, h.kind]), 'the same seed must give the same level');
assert.notDeepEqual(a.hazards.map((h) => h.t), c.hazards.map((h) => h.t), 'a new seed should change the level');

// Density is a dial, not a label.
const sparse = buildLevel(grid(40), 40, { seed: 3, density: 0.3, style: 'balanced' });
const dense = buildLevel(grid(40), 40, { seed: 3, density: 1, style: 'balanced' });
assert.ok(dense.hazards.length > sparse.hazards.length, `density should add hazards: ${sparse.hazards.length} -> ${dense.hazards.length}`);

// Design means more than spikes: blocks are taller, and doubles are wider.
assert.ok(HAZARD_SIZE.block.h > HAZARD_SIZE.spike.h && HAZARD_SIZE.double.w > HAZARD_SIZE.spike.w, 'hazard kinds must differ');
const mixed = buildLevel(grid(60), 60, { seed: 5, density: 1, style: 'balanced' });
assert.ok(new Set(mixed.hazards.map((h) => h.kind)).size >= 2, 'a balanced level should use more than one hazard kind');

// A half-time grid (the detector reads 174 BPM music as 87) charts on its own beats.
const slow = buildLevel(grid(30, 0.69), 30, { seed: 9, density: 0.8, style: 'balanced' });
assert.ok(slow.hazards.length >= 5, `a slow grid should still chart, got ${slow.hazards.length}`);
assert.equal(autoplay(slow, 2, { skill: 1, seed: 2 }).crashes.length, 0, 'the bot should clear a slow grid too');

// ---------- Flight ----------

// A ship section really flies: a portal, blocks in the air, and a perfect bot that clears them.
const flightLevel = buildLevel(grid(30), 30, { seed: 4, density: 0.8, style: 'flight' });
assert.ok(flightLevel.modes.length >= 1, 'a flight level should have a ship section');
assert.ok(flightLevel.hazards.some((h) => h.kind === 'float'), 'a ship section should put blocks in the air');
const flightRun = autoplay(flightLevel, 2, { skill: 1, seed: 1 });
assert.equal(flightRun.crashes.length, 0, `the perfect bot should fly its ship sections, got ${flightRun.crashes.length} crashes`);
const span = flightLevel.modes[0]!;
let airborne = 0;
for (let f = Math.round(span.from * FPS); f < Math.min(flightRun.frames, Math.round(span.to * FPS)); f++) {
  const y = flightRun.pos[(f * flightRun.n + flightRun.leader[f]!) * 3 + 1]!;
  if (GROUND_Y - RUNNER_R - y > 120) airborne++;
}
assert.ok(airborne > 30, `the ship section should lift the runner off the ground (${airborne} frames)`);
for (const seed of [1, 2, 3, 4, 5]) {
  const lv = buildLevel(grid(30), 30, { seed, density: 0.9, style: 'balanced' });
  assert.equal(autoplay(lv, 3, { skill: 1, seed }).crashes.length, 0, `balanced seed ${seed}: a perfect bot must clear a level with a ship section`);
}

// ---------- Autoplay ----------

const level = buildLevel(grid(30), 30, { seed: 2, density: 0.7, style: 'balanced' });

/** Runs a level with no input at all: the relay should hand the mic over repeatedly. */
function idle(lv: Level, n = 3): OnbeatRun {
  const run = new OnbeatRun(lv, n);
  while (!run.done) run.step();
  return run;
}

const crashed = idle(level, 3);
assert.equal(crashed.frame, crashed.frames, 'the run should record every frame');
assert.ok(crashed.crashes.length >= 5, `no input should crash repeatedly, got ${crashed.crashes.length}`);
assert.ok(new Set(crashed.crashes.map((x) => x.racer)).size >= 2, 'crashes should move the mic around the relay');
assert.equal(crashed.leader.length, crashed.frames, 'one leader per frame');
for (let f = 0; f < crashed.frames; f++) assert.ok(crashed.leader[f]! >= 0 && crashed.leader[f]! < 3, 'leader index out of range');

// Skill is the difficulty of the bot: a sloppy one misses, and those misses are hand-offs.
const sloppy = autoplay(level, 4, { skill: 0.5, seed: 4 });
assert.ok(sloppy.crashes.length >= 2, `a 50% bot should miss, got ${sloppy.crashes.length} crashes`);
assert.ok(new Set(sloppy.crashes.map((x) => x.racer)).size >= 2, 'a sloppy bot should pass the mic around');
assert.equal(sloppy.frame, sloppy.frames, 'an autoplayed run records every frame');
const again = autoplay(level, 4, { skill: 0.5, seed: 4 });
assert.deepEqual([...again.leader], [...sloppy.leader], 'the same bot seed must play the same run');

const strong = autoplay(level, 4, { skill: 1, seed: 4 });
assert.equal(strong.crashes.length, 0, 'a 100% bot never misses');

// ---------- Rigging ----------

const rigGrid = grid(25);
const rigged = buildOnbeat({
  grid: rigGrid, seconds: 25, level: { seed: 21, density: 0.8, style: 'balanced' },
  racers: 4, skill: 0.7, rigWinner: 2,
});
assert.equal(rigged.riggedOk, true, 'a winner should be findable at 70% skill');
assert.equal(rigged.run.winner, 2, `the rigged run must end with the pick on the mic, got ${rigged.run.winner}`);
assert.ok(rigged.run.crashes.length >= 1, 'a rigged run still needs the relay to move');
assert.ok(rigged.attempts >= 1 && rigged.attempts <= 80);
const fair = buildOnbeat({
  grid: rigGrid, seconds: 25, level: { seed: 21, density: 0.8, style: 'balanced' },
  racers: 4, skill: 0.7, rigWinner: -1,
});
assert.equal(fair.riggedOk, true, 'a fair run is always accepted');
assert.equal(fair.attempts, 1, 'a fair run uses the seed you gave it');

// A perfect bot never hands over, so it cannot be rigged — say so instead of pretending.
const impossible = buildOnbeat({
  grid: rigGrid, seconds: 25, level: { seed: 21, density: 0.8, style: 'balanced' },
  racers: 4, skill: 1, rigWinner: 3,
});
assert.equal(impossible.riggedOk, false, 'a perfect bot cannot be rigged');

// ---------- Recording ----------

const rec = crashed.recording();
assert.equal(rec.fps, FPS);
assert.equal(rec.frames, crashed.frames);
assert.equal(rec.pos.length, rec.frames * rec.n * 3);
assert.equal(rec.winner, rec.leader[rec.frames - 1]);
assert.equal(rec.winnerFrame, rec.frames - 1);
const groundedY = GROUND_Y - RUNNER_R;
for (let f = 0; f < rec.frames; f++) {
  const y = rec.pos[(f * rec.n + rec.leader[f]!) * 3 + 1]!;
  assert.ok(y > 0 && y <= groundedY, `frame ${f} y ${y} is off the lane`);
}

const minGap = Math.min(...level.hazards.slice(1).map((h, i) => h.t - level.hazards[i]!.t));
console.log(`flight: ${flightLevel.modes.length} ship section(s), ${flightLevel.hazards.filter((h) => h.kind === 'float').length} blocks, ` +
  `${airborne} airborne frames, 0 crashes at 100% skill`);
console.log(`onbeat ok: ${styles.length} styles, ${level.hazards.length} hazards, ${crashed.crashes.length} hand-offs when idle, ` +
  `${sloppy.crashes.length} when autoplayed at 50% skill, 0 at 100%, rigged winner ${rigged.run.winner} in ${rigged.attempts} tries, ` +
  `min gap ${minGap.toFixed(2)} s`);
