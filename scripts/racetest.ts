/**
 * Marble Race's headless check: the recording, the course the sim builds, the camera track, determinism, the
 * calibration that lands the winner late in the clip, the finish line, and the winner search. Pure maths, no canvas
 * and no audio — the same contract the other four games are checked against.
 */
import assert from 'node:assert/strict';
import { MARBLE_R, VIEW_H, WORLD_W } from '../src/course';
import { FPS, bake, buildRace } from '../src/sim';

const KINDS = new Set(['peg', 'bumper', 'spring', 'bar', 'spinner', 'slider']);
const opts = { seed: 5, racers: 8, seconds: 12, gravity: 1, sections: 4 };
const race = bake(opts);
const { n, frames } = race;

/** A marble's recorded position on a frame. */
const at = (f: number, i: number) => ({
  x: race.pos[(f * n + i) * 3]!,
  y: race.pos[(f * n + i) * 3 + 1]!,
});

// ---------- The recording ----------

assert.equal(race.fps, FPS);
assert.equal(race.frames, opts.seconds * FPS);
assert.equal(race.n, opts.racers);
assert.equal(race.seed, opts.seed);
assert.equal(race.pos.length, frames * n * 3, 'a position for every marble on every frame');
assert.equal(race.leader.length, frames);
assert.equal(race.camY.length, frames);

for (let f = 0; f < frames; f += 23) {
  assert.ok(race.leader[f]! >= 0 && race.leader[f]! < n, `the mic is on a real marble on frame ${f}`);
  for (let i = 0; i < n; i++) {
    const p = at(f, i);
    assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y), `marble ${i} has no position on frame ${f}`);
    // The walls are at x = 0 and x = WORLD_W, so a centre a full radius outside is already an escape.
    assert.ok(p.x >= -MARBLE_R && p.x <= WORLD_W + MARBLE_R, `marble ${i} left the course sideways on frame ${f} (${p.x.toFixed(0)})`);
    assert.ok(p.y <= race.course.floorY + MARBLE_R, `marble ${i} fell through the floor on frame ${f} (${p.y.toFixed(0)})`);
  }
}

// Every marble makes progress down the course, and the mic changes hands at least once on the way.
for (let i = 0; i < n; i++) {
  assert.ok(at(frames - 1, i).y > at(0, i).y + 100, `marble ${i} did not travel down the course`);
}
assert.ok(new Set([...race.leader]).size > 1, 'the lead changed hands');

// ---------- The course ----------

const course = race.course;
assert.ok(course.obstacles.length >= 4, `the course has obstacles (${course.obstacles.length})`);
assert.ok(course.spawnY < course.finishY && course.finishY < course.floorY, 'the spawn, the line and the floor are in order');
assert.ok(course.obstacles.filter((ob) => ob.kind === 'bar').length >= 2, 'the opening hopper is always there');
for (const ob of course.obstacles) {
  assert.ok(KINDS.has(ob.kind), `${ob.kind} is not a course obstacle`);
  assert.ok(ob.y > course.spawnY && ob.y < course.finishY, `${ob.kind} at y ${ob.y.toFixed(0)} sits outside the course`);
  if ('r' in ob) assert.ok(ob.r > 0, `${ob.kind} has no radius`);
  else assert.ok(ob.w > 0 && ob.h > 0, `${ob.kind} has no size`);
}
// A longer clip simply gets more of them.
const shortCourse = bake({ ...opts, sections: 3 }).course;
const longCourse = bake({ ...opts, sections: 7 }).course;
assert.ok(longCourse.finishY > shortCourse.finishY, 'a longer clip gets a longer course');
assert.ok(longCourse.obstacles.length > shortCourse.obstacles.length, 'a longer course has more obstacles');

// ---------- The camera ----------

const maxCam = Math.max(0, course.floorY + 80 - VIEW_H);
assert.equal(race.camY[0], 0, 'the camera starts at the top of the course');
for (let f = 0; f < frames; f++) {
  const cam = race.camY[f]!;
  assert.ok(cam >= 0 && cam <= maxCam + 1e-3, `the camera left the course on frame ${f} (${cam.toFixed(1)})`);
  if (f) assert.ok(Math.abs(cam - race.camY[f - 1]!) <= maxCam * 0.13 + 0.01, `the camera jumped on frame ${f}`);
}

// ---------- Determinism ----------

const twin = bake(opts);
assert.deepEqual([...twin.pos], [...race.pos], 'the same seed runs the same race');
assert.deepEqual([...twin.leader], [...race.leader], 'the same seed holds the mic the same way');
assert.deepEqual([...twin.camY], [...race.camY], 'the same seed moves the camera the same way');
assert.deepEqual(twin.course, race.course, 'the same seed builds the same course');
assert.equal(twin.winner, race.winner);
assert.notDeepEqual([...bake({ ...opts, seed: 6 }).pos], [...race.pos], 'a new seed is a new race');

// ---------- Calibration ----------

const built = await buildRace({ seed: 1, racers: 8, seconds: 15, rigWinner: -1 });
const r = built.race;
assert.equal(built.attempts, 1, 'a fair build uses the seed you gave it');
assert.ok(built.riggedOk, 'a fair build needs no rigging');
assert.ok(r.winner >= 0 && r.winner < r.n, 'someone finishes');
assert.ok(r.winnerFrame > 0 && r.winnerFrame < r.frames, 'the winner crosses inside the clip');
assert.ok(r.gravity >= 0.35 && r.gravity <= 3, `gravity stays in its range (${r.gravity.toFixed(2)})`);
const late = r.winnerFrame / r.frames;
assert.ok(late >= 0.55, `the winner lands late enough to fill the clip (${(late * 100).toFixed(0)}% in)`);
// The mic is the winner's from the crossing to the last frame, not just on the last frame.
for (let f = r.winnerFrame; f < r.frames; f++) {
  assert.equal(r.leader[f], r.winner, `the mic left the winner on frame ${f}, after the finish on ${r.winnerFrame}`);
}

// The finish line is real: the recorded winner is the first marble past it, on the frame it is recorded.
const yOf = (f: number, i: number) => r.pos[(f * r.n + i) * 3 + 1]!;
assert.ok(yOf(r.winnerFrame, r.winner) > r.course.finishY, 'the winner is past the line on its recorded frame');
for (let f = 0; f < r.winnerFrame; f += 3) {
  for (let i = 0; i < r.n; i++) {
    assert.ok(yOf(f, i) <= r.course.finishY, `marble ${i} crossed on frame ${f}, before the recorded winner frame`);
  }
}

// ---------- Winner rigging ----------

const rig = await buildRace({ seed: 2, racers: 8, seconds: 12, rigWinner: 3 });
assert.equal(rig.race.winner, 3, 'the pick takes the race');
assert.ok(rig.riggedOk, 'the search found an honest run');
assert.ok(rig.attempts <= 80, `the search stays inside its budget (${rig.attempts})`);
assert.ok(rig.race.winnerFrame > 0 && rig.race.winnerFrame < rig.race.frames, 'the rigged winner still crosses in the clip');

// ---------- A full field still bakes ----------

const big = await buildRace({ seed: 7, racers: 12, seconds: 15, rigWinner: -1 });
assert.equal(big.race.n, 12);
assert.equal(big.race.pos.length, big.race.frames * 12 * 3);
assert.ok(big.race.winner >= 0, 'a twelve-marble race still has a winner');
assert.ok(big.race.course.obstacles.length > 0);

console.log(`race ok: ${r.n} racers, 15 s, winner ${r.winner} at ${(r.winnerFrame / FPS).toFixed(1)} s ` +
  `(${(late * 100).toFixed(0)}% in), gravity ${r.gravity.toFixed(2)}, rigged ${rig.race.winner} in ${rig.attempts} tries, ` +
  `course ${r.course.obstacles.length} obstacles over ${(r.course.finishY - r.course.spawnY).toFixed(0)} px, camera 0–${maxCam.toFixed(0)}`);
console.log(`determinism: 12 s seed ${race.seed} and its twin agree on ${race.pos.length} positions, ${race.leader.length} leaders ` +
  `and ${race.camY.length} camera frames; 12 racers: ${big.race.winner >= 0 ? 'winner ' + big.race.winner : 'nobody finished'}`);
