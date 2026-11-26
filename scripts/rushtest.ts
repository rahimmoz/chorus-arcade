/**
 * Rush's headless check: recording shape, determinism, beat-aligned spawns, hearts and knockouts, the mic relay,
 * pressure scaling and the winner search. Pure maths, no canvas and no audio.
 */
import assert from 'node:assert/strict';
import type { BeatGrid } from '../src/beat';
import { ARENA, FPS, MAX_ENEMIES_LONG_CLIP, MAX_HP, bakeRush, buildRush, type RushOptions } from '../src/rush';

/** A steady 120 BPM grid, the same shape beatGrid() returns. */
function grid(seconds: number): BeatGrid {
  const beats: number[] = [];
  for (let t = 0; t < seconds; t += 0.5) beats.push(t);
  return { bpm: 120, period: 0.5, offset: 0, beats: Float32Array.from(beats), onsets: Float32Array.from(beats), segments: [] };
}

const opts: RushOptions = { seed: 7, racers: 4, seconds: 30, grid: grid(30), pressure: 'rush' };
const battle = bakeRush(opts);

// ---------- The recording ----------

assert.equal(battle.fps, FPS);
assert.equal(battle.frames, 30 * FPS);
assert.equal(battle.n, 4);
assert.equal(battle.pos.length, battle.frames * battle.n * 3, 'a position for every racer on every frame');
assert.equal(battle.leader.length, battle.frames);
assert.ok(battle.winner >= 0 && battle.winner < battle.n, 'the winner is someone in the lineup');
assert.equal(battle.leader[battle.frames - 1], battle.winner, 'the winner is the one holding the mic at the end');
let firstOfLastRun = battle.frames - 1;
while (firstOfLastRun > 0 && battle.leader[firstOfLastRun - 1] === battle.winner) firstOfLastRun--;
assert.equal(battle.winnerFrame, firstOfLastRun, 'winnerFrame is the first frame of their last run');

// Every orb stays inside the arena.
for (let f = 0; f < battle.frames; f += 37) {
  for (let i = 0; i < battle.n; i++) {
    const x = battle.pos[(f * battle.n + i) * 3]!;
    const y = battle.pos[(f * battle.n + i) * 3 + 1]!;
    const d = Math.hypot((x - ARENA.cx) / ARENA.rx, (y - ARENA.cy) / ARENA.ry);
    assert.ok(d <= 1.02, `orb ${i} left the arena on frame ${f} (${d.toFixed(2)})`);
  }
}

// ---------- The swarm ----------

const beatFrames = new Set([...battle.beats]);
assert.ok(battle.enemies.length > 5, `the swarm spawned (${battle.enemies.length})`);
for (const e of battle.enemies) assert.ok(beatFrames.has(e.born), `enemy born on frame ${e.born}, which is not a beat`);
assert.ok(battle.enemies.some((e) => e.brute), 'brutes show up too');

assert.ok(battle.shots.length > 0, 'the orbs fired');
for (const s of battle.shots) {
  assert.ok(s.end >= s.frame, 'a shot cannot end before it starts');
  assert.ok(Math.abs(Math.hypot(s.dx, s.dy) - 1) < 1e-3, 'shot directions are unit vectors');
}
assert.ok(battle.kills > 0, `bullets killed something (${battle.kills})`);
assert.ok(battle.enemies.some((e) => e.died >= 0), 'destruction is recorded');

// ---------- Hearts and knockouts ----------

assert.ok(battle.hits.length > 0, 'the swarm landed touches');
for (const out of battle.outs) {
  const touches = battle.hits.filter((h) => h.who === out.who && h.frame <= out.frame);
  assert.equal(touches.length, MAX_HP, `${out.who} went out after ${touches.length} touches, not ${MAX_HP}`);
  assert.ok(battle.leader[out.frame] !== out.who || battle.outs.length === battle.n,
    'losing the last heart hands the mic on');
}
assert.ok(battle.hits.every((h) => h.frame >= 0 && h.frame < battle.frames), 'every touch lands inside the clip');
assert.ok(battle.outs.length < battle.n, 'one dancer always holds the arena to the end');
assert.ok(battle.hits.length >= battle.outs.length * MAX_HP, 'every knockout was paid for in hearts');

// The mic relays around the crew.
assert.ok(new Set([...battle.leader]).size > 1, 'the mic changed hands');

// ---------- Determinism ----------

const again = bakeRush(opts);
assert.deepEqual([...again.pos], [...battle.pos], 'the same seed runs the same arena');
assert.deepEqual([...again.leader], [...battle.leader], 'the same seed relays the mic the same way');
assert.equal(again.kills, battle.kills);
assert.equal(again.winner, battle.winner);
assert.deepEqual(again.outs, battle.outs);

// ---------- The arena: the pulse grid ----------

// The open floor is the default and has no marks. The pulse grid leaves a mark on a beat, warns for two beats, then
// blows; the damage is real (it is paid out of the same hearts), and the last dancer is never finished by the grid.
assert.equal(battle.arena, 'open', 'the open floor is the default arena');
assert.equal(battle.bolts.length, 0, 'the open floor leaves no marks');
const pulsed = bakeRush({ ...opts, arena: 'pulse' });
assert.equal(pulsed.arena, 'pulse');
assert.ok(pulsed.bolts.length >= 4, `the pulse grid marks the floor (${pulsed.bolts.length})`);
assert.ok(pulsed.bolts.some((b) => b.hits.length > 0), 'a pulse blast catches someone');
const pulseBeats = new Set([...pulsed.beats]);
for (let i = 0; i < pulsed.bolts.length; i++) {
  const bolt = pulsed.bolts[i]!;
  assert.ok(pulseBeats.has(bolt.frame), 'a mark is telegraphed on a beat');
  assert.ok(pulseBeats.has(bolt.fire), 'a mark detonates on a beat');
  assert.ok(bolt.fire > bolt.frame, 'the warning comes before the blast');
  assert.equal(bolt.fire - bolt.frame, 60, 'the warning lasts two beats at 120 BPM');
  assert.ok(bolt.r > 0 && bolt.hits.every((who) => who >= 0 && who < pulsed.n));
  // The whole warning pad is fitted on the floor, so no part of it hangs over the rim.
  for (let k = 0; k < 128; k++) {
    const a = (k / 128) * Math.PI * 2;
    const px = (bolt.x + Math.cos(a) * bolt.r - ARENA.cx) / ARENA.rx;
    const py = (bolt.y + Math.sin(a) * bolt.r - ARENA.cy) / ARENA.ry;
    assert.ok(Math.hypot(px, py) <= 1 + 1e-3, `pulse mark ${i} hangs over the floor rim`);
  }
  if (i) assert.ok(bolt.frame > pulsed.bolts[i - 1]!.fire, 'marks do not overlap');
  for (const who of bolt.hits) {
    assert.ok(pulsed.hits.some((h) => h.frame === bolt.fire && h.who === who),
      'every blast hit is recorded as a touch, so the hearts and the renderer agree');
  }
}
assert.ok(pulsed.outs.length < pulsed.n, 'the grid still leaves someone holding the mic');
for (const out of pulsed.outs) {
  assert.equal(pulsed.hits.filter((h) => h.who === out.who && h.frame <= out.frame).length, MAX_HP,
    'a knockout on the grid still costs the whole heart bar');
}
for (const bolt of pulsed.bolts) {
  const standing = [...Array(pulsed.n).keys()]
    .filter((i) => !pulsed.outs.some((o) => o.who === i && o.frame <= bolt.fire));
  if (standing.length === 1) assert.ok(!bolt.hits.includes(standing[0]!), 'the last stand survives the grid');
}
const pulseTwin = bakeRush({ ...opts, arena: 'pulse' });
assert.deepEqual(pulseTwin.bolts, pulsed.bolts, 'the grid is seeded, not wall-clock');
assert.deepEqual([...pulseTwin.pos], [...pulsed.pos], 'the same seed runs the pulsed arena the same way');
assert.ok(pulsed.hits.length > battle.hits.length, 'the grid adds real damage on top of the swarm');
assert.notDeepEqual(pulsed.hits.map((h) => h.frame), battle.hits.map((h) => h.frame), 'the grid changes the run');

// ---------- Pressure ----------

const touchesAt = (pressure: RushOptions['pressure']): number =>
  bakeRush({ ...opts, seed: 11, pressure }).hits.length;
const chillHits = touchesAt('chill'), rushHits = touchesAt('rush'), swarmHits = touchesAt('swarm');
assert.ok(rushHits > 0, `the default pressure costs hearts over 30 s (${rushHits} touches)`);
assert.ok(rushHits > chillHits, `Rush lands more touches than Chill (${rushHits} vs ${chillHits})`);
assert.ok(swarmHits >= rushHits, `Swarm lands at least as many as Rush (${swarmHits} vs ${rushHits})`);
// Gauntlet is the wide, slow wave: at least as many enemies as Rush, still one survivor, still real touches.
const gauntletHits = touchesAt('gauntlet');
assert.ok(gauntletHits > 0, `Gauntlet costs hearts too (${gauntletHits})`);
const gauntlet = bakeRush({ ...opts, pressure: 'gauntlet' });
assert.ok(gauntlet.enemies.length >= bakeRush({ ...opts, pressure: 'rush' }).enemies.length,
  `Gauntlet fields at least as many enemies as Rush (${gauntlet.enemies.length})`);
assert.ok(gauntlet.outs.length < gauntlet.n, 'Gauntlet still leaves someone holding the mic');

// The default pressure over a spread of seeds: hearts should come off in every clip, but a near-wipe should stay rare.
const sweep = (seconds: number, seeds: number) => {
  const shakes: number[] = [], outs: number[] = [];
  let quiet = 0, nearWipe = 0;
  for (let seed = 1; seed <= seeds; seed++) {
    const b = bakeRush({ ...opts, seed, seconds, grid: grid(seconds) });
    assert.ok(b.outs.length < b.n, `seed ${seed} at ${seconds} s left someone standing`);
    for (const out of b.outs) {
      assert.equal(b.hits.filter((h) => h.who === out.who && h.frame <= out.frame).length, MAX_HP,
        `${out.who} went out only after ${MAX_HP} touches at ${seconds} s`);
      assert.notEqual(b.leader[out.frame], out.who, `seed ${seed} at ${seconds} s: a knockout hands the mic on`);
    }
    shakes.push(b.hits.length);
    outs.push(b.outs.length);
    if (b.hits.length === 0) quiet++;
    if (b.outs.length >= b.n - 1) nearWipe++;
  }
  const mean = shakes.reduce((a, b) => a + b, 0) / seeds;
  return { shakes, outs, quiet, nearWipe, mean, seeds };
};
const short = sweep(15, 16), long = sweep(30, 24), full = sweep(60, 24);
assert.equal(short.quiet, 0, `Rush costs hearts in all ${short.seeds} 15 s clips`);
assert.ok(short.nearWipe === 0, `no 15 s clip gets near-wiped (${short.nearWipe}/${short.seeds})`);
assert.equal(long.quiet, 0, `Rush costs hearts in all ${long.seeds} 30 s clips`);
assert.ok(long.outs.some((n) => n > 0), 'over a spread of 30 s seeds, some dancers do get knocked out');
assert.ok(long.nearWipe <= 2, `a near-wipe stays rare at 30 s (${long.nearWipe}/${long.seeds})`);
assert.ok(long.mean >= 4 && long.mean <= 12, `30 s pressure sits in a playable band (${long.mean.toFixed(1)} touches a clip)`);
assert.ok(Math.max(...short.shakes) < Math.max(...long.shakes), 'a longer clip takes more hearts than a short one');

// 60 s keeps the same wave under a lower live ceiling, so a doubled clip does not pile into an unavoidable near-wipe.
assert.equal(full.quiet, 0, `Rush costs hearts in all ${full.seeds} 60 s clips`);
assert.ok(full.nearWipe <= 3, `a near-wipe stays rare at 60 s (${full.nearWipe}/${full.seeds})`);
assert.ok(full.mean >= 4 && full.mean <= 14, `60 s pressure sits in a playable band (${full.mean.toFixed(1)} touches a clip)`);
const sixty = bakeRush({ ...opts, seconds: 60, grid: grid(60) });
for (let f = Math.ceil(45 * FPS); f < sixty.frames; f += 60) {
  const live = sixty.enemies.filter((e) => e.born <= f && (e.died < 0 || e.died > f)).length;
  assert.ok(live <= MAX_ENEMIES_LONG_CLIP, `the live swarm stays under ${MAX_ENEMIES_LONG_CLIP} after 45 s (${live} on frame ${f})`);
}
const outsLine = (s: ReturnType<typeof sweep>) => {
  const hist = new Map<number, number>();
  for (const n of s.outs) hist.set(n, (hist.get(n) ?? 0) + 1);
  return [...hist.entries()].sort((a, b) => a[0] - b[0]).map(([k, v]) => `${k} out: ${v}`).join(', ');
};

// ---------- Winner rigging ----------

const rig = buildRush({ ...opts, rigWinner: 2 });
assert.equal(rig.battle.winner, 2, 'the pick takes the mic');
assert.ok(rig.riggedOk, 'the search found an honest run');
assert.ok(rig.attempts <= 80);
assert.equal(buildRush({ ...opts, rigWinner: -1 }).attempts, 1, 'a fair build uses the seed you gave it');

// ---------- A big, short clip still bakes ----------

const big = bakeRush({ ...opts, racers: 12, seconds: 15, grid: grid(15), pressure: 'swarm' });
assert.equal(big.n, 12);
assert.ok(big.enemies.length > 0);
assert.equal(big.pos.length, big.frames * 12 * 3);

console.log(`rush ok: ${battle.enemies.length} spawned, ${battle.kills} down, ${battle.outs.length} out, ` +
  `winner ${battle.winner}, touches ${chillHits}/${rushHits}/${swarmHits}/${gauntletHits} on chill/rush/swarm/gauntlet, ` +
  `rigged ${rig.battle.winner} in ${rig.attempts} tries, big arena ${big.enemies.length} spawned with 12 dancers`);
console.log(`pulse grid: ${pulsed.bolts.length} marks, ${pulsed.bolts.reduce((sum, b) => sum + b.hits.length, 0)} caught by blasts, ` +
  `${pulsed.outs.length} out, ${pulsed.hits.length} touches`);
console.log(`default pressure over seeds: 15 s ${short.mean.toFixed(1)} touches a clip (${outsLine(short)}), ` +
  `30 s ${long.mean.toFixed(1)} (${outsLine(long)}), 60 s ${full.mean.toFixed(1)} (${outsLine(full)}, ` +
  `${full.nearWipe}/${full.seeds} near-wipes)`);
