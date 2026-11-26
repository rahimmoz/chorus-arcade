import assert from 'node:assert/strict';
import type { BeatGrid } from '../src/beat';
import {
  BLUFF_FREEZE, FLOOR, FPS, FREEZE, WORLD_H, WORLD_W, bakeHotMic, benchSlot, buildHotMic, figScale, holdFrames,
  ringSlot, type Heat,
} from '../src/hotmic';
import { stopForBluffs, stopForCuts, type SoundBuffer } from '../src/hotmicAudio';

/** A grid with a beat every `period` seconds, the shape `beatGrid` hands Hot Mic. */
function grid(seconds: number, period = 0.5): BeatGrid {
  const beats: number[] = [];
  for (let t = period; t < seconds; t += period) beats.push(t);
  return { bpm: 60 / period, period, offset: period, beats: Float32Array.from(beats), onsets: Float32Array.from(beats), segments: [] };
}

const opts = { seed: 7, racers: 5, seconds: 24, grid: grid(24), heat: 'hot' as Heat };
const battle = bakeHotMic(opts);
const n = battle.n;

// ---------- Recording shape ----------

assert.equal(battle.fps, FPS);
assert.equal(battle.frames, 24 * FPS);
assert.equal(battle.n, 5);
assert.equal(battle.pos.length, battle.frames * n * 3, 'three numbers per dancer per frame');
assert.equal(battle.leader.length, battle.frames, 'one leader per frame');
assert.equal(battle.winner, battle.leader[battle.frames - 1], 'the winner is whoever holds the mic at the end');
assert.ok(battle.beats.length > 40, 'the beat grid reaches the renderer');

for (let f = 0; f < battle.frames; f++) {
  const mic = battle.leader[f]!;
  assert.ok(mic >= 0 && mic < n, `frame ${f} leader ${mic} out of range`);
  for (let i = 0; i < n; i++) {
    const k = (f * n + i) * 3;
    const x = battle.pos[k]!, y = battle.pos[k + 1]!;
    assert.ok(Number.isFinite(x) && Number.isFinite(y), `frame ${f} dancer ${i} has a non-finite position`);
    assert.ok(x >= 0 && x <= WORLD_W, `frame ${f} dancer ${i} left the frame sideways: ${x.toFixed(1)}`);
    assert.ok(y > 800 && y < WORLD_H - 220, `frame ${f} dancer ${i} left the floor: ${y.toFixed(1)}`);
  }
}

// ---------- Hand-offs ----------

assert.ok(battle.passes.length >= 15, `24 s at 120 BPM should pass the mic a lot, got ${battle.passes.length}`);
const byFrame = new Map(battle.passes.map((p) => [p.frame, p]));
for (const p of battle.passes) {
  assert.notEqual(p.from, p.to, 'the mic never stays with the same dancer');
  assert.ok(p.frame > 0 && p.frame < battle.frames, 'a hand-off lands inside the clip');
  assert.equal(battle.leader[p.frame], p.to, 'the catcher sings from the hand-off frame');
  assert.equal(battle.leader[p.frame - 1], p.from, 'the thrower sings until the mic lands');
}
for (let f = 1; f < battle.frames; f++) {
  const p = byFrame.get(f);
  assert.equal(battle.leader[f] !== battle.leader[f - 1], !!p,
    `frame ${f}: the mic only changes hands on a recorded pass`);
}

// ---------- Catches ----------

assert.equal(battle.cuts.length, 4, 'a five-strong crew gets four catches in a 24 s clip');
const caught = battle.cuts.map((c) => c.who);
assert.equal(new Set(caught).size, caught.length, 'nobody is caught twice');
for (let i = 0; i < battle.cuts.length; i++) {
  const cut = battle.cuts[i]!;
  assert.equal(battle.leader[cut.frame], cut.who, 'the music catches the dancer holding the mic');
  assert.equal(cut.grab, Math.min(battle.frames - 1, cut.frame + FREEZE));
  if (i) assert.ok(cut.frame - battle.cuts[i - 1]!.frame >= 2.4 * FPS - 1e-6, 'catches are spaced far enough to read');
  for (const p of battle.passes) {
    assert.ok(!(p.frame > cut.frame && p.frame < cut.grab), 'the mic does not move during the freeze');
  }
  for (let f = cut.grab; f < battle.frames; f++) {
    assert.notEqual(battle.leader[f], cut.who, `frame ${f}: a dancer on the bench is on the mic`);
  }
}
assert.equal(battle.cuts.length, n - 1, 'the clip thins the crew to one');
assert.ok(!caught.includes(battle.winner), 'the winner is the dancer nobody caught');
assert.ok(battle.beats.includes(battle.cuts[0]!.frame), 'the first stop lands on a beat');

// ---------- The circle ----------

const seen = new Set<number>();
for (let f = 0; f < battle.frames; f++) seen.add(battle.leader[f]!);
assert.equal(seen.size, n, 'every dancer gets a turn on the mic');

for (const count of [1, 2, 5, 8, 12]) {
  const spots = Array.from({ length: count }, (_, i) => ringSlot(i, count));
  for (const s of spots) {
    assert.ok(s.x > 0 && s.x < WORLD_W, 'a ring mark stays on the floor sideways');
    assert.ok(s.y > 820 && s.y < 1200, 'a ring mark stays on the floor');
  }
  for (let i = 0; i < count; i++) for (let j = i + 1; j < count; j++) {
    assert.ok(Math.hypot(spots[i]!.x - spots[j]!.x, spots[i]!.y - spots[j]!.y) > 50,
      `ring marks ${i} and ${j} are on top of each other at ${count}`);
  }
}
// The back of the circle is drawn smaller than the front, and a seated dancer smaller than either.
const back = figScale(FLOOR.cy - FLOOR.ry), front = figScale(FLOOR.cy + FLOOR.ry);
assert.ok(back < front, 'the back of the circle is drawn smaller');
assert.ok(back >= 0.74 && front <= 1.04, 'depth scale stays in its range');
assert.ok(figScale(FLOOR.cy + FLOOR.ry, true) < front, 'a seated dancer is drawn smaller than one dancing');

for (let i = 0; i < 12; i++) {
  const seat = benchSlot(i);
  assert.ok(seat.x > 60 && seat.x < WORLD_W - 60, 'a bench seat stays in frame');
  assert.ok(seat.y > 1200 && seat.y < WORLD_H - 300, 'a bench seat stays above the lyrics');
}

// The winner stands alone on the floor at the end.
const last = battle.frames - 1;
const ringed = Array.from({ length: n }, (_, i) => ({ i, y: battle.pos[(last * n + i) * 3 + 1]! }))
  .filter((p) => p.y < 1250);
assert.equal(ringed.length, 1, 'only the winner is still dancing');
assert.equal(ringed[0]!.i, battle.winner);

// ---------- Determinism ----------

const twin = bakeHotMic(opts);
assert.deepEqual([...twin.leader], [...battle.leader], 'the same seed must stage the same clip');
assert.deepEqual(twin.passes, battle.passes, 'the same seed must pass the mic the same way');
assert.deepEqual(twin.cuts, battle.cuts, 'the same seed must catch the same dancers');
const other = bakeHotMic({ ...opts, seed: 8 });
assert.notDeepEqual([...other.leader], [...battle.leader], 'a new seed should change the clip');

// ---------- Heat ----------

const warm = bakeHotMic({ ...opts, heat: 'warm' });
const scorch = bakeHotMic({ ...opts, heat: 'scorching' });
assert.ok(warm.passes.length < battle.passes.length, 'a warm floor passes less than a hot one');
assert.ok(scorch.passes.length > battle.passes.length, 'a scorching floor passes more than a hot one');
assert.notDeepEqual([...warm.leader], [...scorch.leader], 'the heat changes who sings when');

// ---------- The floor: false stops ----------

const bluffed = bakeHotMic({ ...opts, floor: 'bluffs' });
assert.equal(battle.floor, 'chairs', 'the classic floor is the default');
assert.equal(battle.bluffs.length, 0, 'the classic floor never bluffs a stop');
assert.equal(bluffed.floor, 'bluffs');
assert.equal(bluffed.bluffs.length, 3, 'a false-stops floor bluffs in every gap between catches');
assert.equal(bluffed.cuts.length, battle.cuts.length, 'a bluff does not change who is caught');
assert.equal(bluffed.cuts.length, bluffed.n - 1, 'a bluffing clip still thins the crew to one');
assert.ok(!bluffed.cuts.some((c) => c.who === bluffed.winner), 'the bluffing winner is still the dancer nobody caught');
assert.equal(bluffed.winner, bluffed.leader[bluffed.frames - 1]);

const bluffBeats = new Set(bluffed.beats);
for (let i = 0; i < bluffed.bluffs.length; i++) {
  const bluff = bluffed.bluffs[i]!;
  assert.ok(bluff.frame > 0 && bluff.frame < bluffed.frames, 'a bluff lands inside the clip');
  assert.equal(bluff.until, Math.min(bluffed.frames - 1, bluff.frame + BLUFF_FREEZE));
  assert.ok(bluffBeats.has(bluff.frame), 'a bluff lands on a beat, like a real stop');
  for (let f = bluff.frame; f <= bluff.until; f++) {
    assert.equal(bluffed.leader[f], bluffed.leader[bluff.frame - 1], `frame ${f}: the mic changed hands on a bluff`);
  }
  for (const cut of bluffed.cuts) {
    assert.ok(!(bluff.frame > cut.frame && bluff.frame <= cut.grab), 'a bluff does not start during a catch freeze');
    assert.ok(!(bluff.frame < cut.frame && bluff.until >= cut.frame), 'a bluff clears the next catch');
  }
  for (const pass of bluffed.passes) {
    assert.ok(!(pass.frame > bluff.frame && pass.frame <= bluff.until), 'the mic does not move during a bluff');
  }
  // The whole floor holds still, mid-step, until the music comes back.
  for (let i2 = 0; i2 < bluffed.n; i2++) {
    const a = (bluff.frame * bluffed.n + i2) * 3, z = (bluff.until * bluffed.n + i2) * 3;
    assert.deepEqual([...bluffed.pos.slice(a, a + 3)], [...bluffed.pos.slice(z, z + 3)],
      `dancer ${i2} moved during the bluff at frame ${bluff.frame}`);
  }
  if (i) assert.ok(bluff.frame > bluffed.bluffs[i - 1]!.until, 'bluffs do not run into each other');
}

const bluffTwin = bakeHotMic({ ...opts, floor: 'bluffs' });
assert.deepEqual(bluffTwin.bluffs, bluffed.bluffs, 'the same seed bluffs the same stops');
assert.deepEqual([...bluffTwin.leader], [...bluffed.leader], 'the same seed bluffs the same dance');
assert.notDeepEqual([...bluffed.leader], [...battle.leader], 'the false stops change the dance');
assert.deepEqual(bluffTwin.cuts, bluffed.cuts, 'a bluff never changes the catch schedule');

// ---------- Lineups ----------

const solo = bakeHotMic({ ...opts, racers: 1 });
assert.equal(solo.n, 1);
assert.equal(solo.cuts.length, 0, 'one dancer has nobody to catch');
assert.equal(solo.passes.length, 0, 'one dancer keeps the mic');
assert.ok([...solo.leader].every((v) => v === 0));
assert.equal(solo.winner, 0);

const duel = bakeHotMic({ ...opts, racers: 2, seconds: 30, grid: grid(30) });
assert.equal(duel.cuts.length, 1, 'two dancers means one catch');
assert.equal(duel.winner, duel.leader[duel.cuts[0]!.grab], 'the survivor takes the mic');

const big = bakeHotMic({ ...opts, racers: 12, seconds: 30, grid: grid(30) });
assert.equal(big.n, 12);
assert.equal(big.cuts.length, big.n - 1, 'a crowded floor still thins to one');
assert.equal(new Set(big.cuts.map((c) => c.who)).size, big.cuts.length, 'a big floor catches nobody twice');

const short = bakeHotMic({ ...opts, seconds: 8, grid: grid(8) });
assert.equal(short.cuts.length, short.n - 1, 'a short clip still thins to one');

// The tightest honest case the panel offers: the biggest crew on the shortest clip, on every heat. Every dancer but
// the winner is caught, no stop lands inside the previous freeze, and the survivor is alone at the end.
for (const heat of ['warm', 'hot', 'scorching'] as Heat[]) {
  const tight = bakeHotMic({ ...opts, racers: 12, seconds: 15, grid: grid(15), heat });
  assert.equal(tight.cuts.length, tight.n - 1, `a 15 s clip with 12 dancers thins on ${heat}`);
  for (let i = 1; i < tight.cuts.length; i++) {
    assert.ok(tight.cuts[i]!.frame - tight.cuts[i - 1]!.frame >= FREEZE + 2, `catches stay readable on ${heat}`);
  }
  const end = tight.frames - 1;
  const dancing = Array.from({ length: tight.n }, (_, i) => tight.pos[(end * tight.n + i) * 3 + 1]!)
    .filter((y) => y < 1250).length;
  assert.equal(dancing, 1, `only the winner is left dancing at 15 s on ${heat}`);
}

// ---------- Rigging ----------

const rig = buildHotMic({ ...opts, seed: 31, seconds: 30, grid: grid(30), racers: 6, rigWinner: 4 });
assert.equal(rig.riggedOk, true, 'a winner should be findable');
assert.equal(rig.battle.winner, 4, `the rigged clip must end with the pick on the mic, got ${rig.battle.winner}`);
assert.ok(rig.attempts >= 1 && rig.attempts <= 80);
assert.ok(holdFrames(rig.battle) >= rig.battle.frames * 0.2, 'the rigged winner holds the mic at the end');
// A 15 s clip is the panel's shortest, and the freeze still must leave the winner their fifth of it.
const shortRig = buildHotMic({ ...opts, seed: 31, seconds: 15, grid: grid(15), rigWinner: 2 });
assert.equal(shortRig.battle.winner, 2, 'a short clip can still be rigged');
assert.ok(holdFrames(shortRig.battle) >= shortRig.battle.frames * 0.2, 'a short clip still ends on a fifth of the pick');

const fair = buildHotMic({ ...opts, seed: 31, rigWinner: -1 });
assert.equal(fair.riggedOk, true, 'a fair clip is always accepted');
assert.equal(fair.attempts, 1, 'a fair clip uses the seed you gave it');
assert.equal(fair.battle.seed, 31);

// ---------- The stop ----------

/** A flat test tone at 0.5, so a duck is visible in the samples. */
function bed(seconds: number): { buf: SoundBuffer; ch: Float32Array[] } {
  const len = Math.round(seconds * 48000);
  const ch = [new Float32Array(len).fill(0.5), new Float32Array(len).fill(0.5)];
  return { ch, buf: { sampleRate: 48000, length: len, numberOfChannels: 2, getChannelData: (c: number) => ch[c]! } };
}

const stopped = bed(24);
stopForCuts(stopped.buf, battle.cuts);
const [left, right] = stopped.ch as [Float32Array, Float32Array];
for (const cut of battle.cuts) {
  const at = Math.round((cut.frame / FPS) * 48000);
  const mid = Math.round(((cut.frame + FREEZE / 2) / FPS) * 48000);
  assert.ok(Math.abs(left[mid]!) < 0.1, `the song is stopped mid-catch: ${left[mid]}`);
  assert.ok(Math.abs(right[mid]!) < 0.1, 'both channels stop');
  assert.ok(left[at - 2400]! > 0.45, 'the song plays right up to the catch');
  const back = Math.round(((cut.frame + FREEZE) / FPS + 0.2) * 48000);
  if (back < left.length) assert.ok(left[back]! > 0.45, 'the song is back after the freeze');
  let peak = 0;
  for (let i = at; i < Math.min(at + 4800, left.length); i++) peak = Math.max(peak, Math.abs(left[i]!));
  assert.ok(peak > 0.15, 'a needle scratch lands on the catch');
}

// The stop is a pure function of the recording, so a preview and its export sound the same.
const repeat = bed(24);
stopForCuts(repeat.buf, battle.cuts);
const firstCut = battle.cuts[0]!;
const from = Math.round((firstCut.frame / FPS) * 48000), to = from + 2400;
assert.deepEqual([...repeat.ch[0]!.slice(from, to)], [...left.slice(from, to)], 'the stop is identical on every mix');

// A solo has nothing to stop for.
const soloBed = bed(8);
stopForCuts(soloBed.buf, solo.cuts);
assert.ok(soloBed.ch.every((ch) => ch.every((v) => v === 0.5)), 'a solo clip is left alone');

// A bluff lifts the song for its short freeze and brings it straight back: a fake-out, not a catch.
const bluffBed = bed(24);
stopForCuts(bluffBed.buf, bluffed.cuts);
stopForBluffs(bluffBed.buf, bluffed.bluffs);
const [bl, br] = bluffBed.ch as [Float32Array, Float32Array];
for (const bluff of bluffed.bluffs) {
  const at = Math.round((bluff.frame / FPS) * 48000);
  const mid = Math.round(((bluff.frame + BLUFF_FREEZE / 2) / FPS) * 48000);
  assert.ok(bl[at - 600]! > 0.45, 'the song plays right up to the bluff');
  assert.ok(Math.abs(bl[mid]!) > 0.02 && Math.abs(bl[mid]!) < 0.2, `a bluff lifts the song rather than killing it: ${bl[mid]}`);
  assert.ok(Math.abs(br[mid]!) < 0.2, 'both channels lift on a bluff');
  const back = Math.round(((bluff.until + 1) / FPS + 0.12) * 48000);
  if (back < bl.length) assert.ok(bl[back]! > 0.4, 'the song is back as the dance restarts');
}
const quietBed = bed(8);
stopForBluffs(quietBed.buf, []);
assert.ok(quietBed.ch.every((ch) => ch.every((v) => v === 0.5)), 'a floor with no bluffs is left alone');

console.log(`hot mic ok: ${battle.passes.length} passes, ${battle.cuts.length} caught (${caught.join(', ')}), ` +
  `winner ${battle.winner}, ${warm.passes.length}/${battle.passes.length}/${scorch.passes.length} passes warm/hot/scorching, ` +
  `rigged ${rig.battle.winner} in ${rig.attempts} tries, hold ${holdFrames(rig.battle)} frames, ` +
  `big floor ${big.cuts.length} caught, tight 15 s ${bakeHotMic({ ...opts, racers: 12, seconds: 15, grid: grid(15) }).cuts.length} caught, ` +
  `false stops ${bluffed.bluffs.length} bluffs on ${bluffed.cuts.length} catches`);
