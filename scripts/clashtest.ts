import assert from 'node:assert/strict';
import {
  BASE_HP, FPS, ORB_R, PILLAR_R, POWER_STATS, WEAPONS, WEAPON_MIXES, bakeDuel, buildDuel, poolFor, type Weapon,
} from '../src/clash';
import { layoutPlates, PLATE, type PlateItem } from '../src/plates';
import { VIEW } from '../src/renderClash';
import { FINISH_SECS } from '../src/render';
import type { BeatGrid } from '../src/beat';

/** A grid with a beat every `period` seconds, the shape `beatGrid` hands Mic Clash. */
function grid(seconds: number, period = 0.5): BeatGrid {
  const beats: number[] = [];
  for (let t = period; t < seconds; t += period) beats.push(t);
  return { bpm: 60 / period, period, offset: period, beats: Float32Array.from(beats), onsets: Float32Array.from(beats), segments: [] };
}

const opts = { seed: 5, racers: 4, seconds: 20, mix: 'balanced' as const, grid: grid(20), onBeat: true };
const duel = bakeDuel(opts);

// ---------- Recording shape ----------

assert.equal(duel.fps, FPS);
assert.equal(duel.frames, 20 * FPS);
assert.equal(duel.n, 4);
assert.equal(duel.pos.length, duel.frames * duel.n * 3, 'three numbers per orb per frame');
assert.equal(duel.leader.length, duel.frames, 'one leader per frame');
assert.equal(duel.hp.length, duel.frames * duel.n, 'one health value per orb per frame');
assert.equal(duel.weapons.length, 4, 'one weapon per fighter');
assert.equal(duel.onBeat, true);
assert.ok(duel.weapons.every((w) => WEAPONS.some((x) => x.id === w)), 'weapons come from the table');
assert.ok(duel.maxHp >= BASE_HP, 'every duel gets at least the base bar');
assert.equal(duel.hp[0], duel.maxHp, 'every orb starts on a full bar');
for (let f = 0; f < duel.frames; f++) {
  const mic = duel.leader[f]!;
  assert.ok(mic >= 0 && mic < duel.n, `frame ${f} leader ${mic} out of range`);
  for (let i = 0; i < duel.n; i++) {
    const k = (f * duel.n + i) * 3;
    const x = duel.pos[k]!, y = duel.pos[k + 1]!;
    const d = Math.hypot(x - 540, y - 980);
    assert.ok(d <= 400 - ORB_R + 1e-3, `frame ${f} orb ${i} left the ring: ${d.toFixed(1)}`);
    const left: number = duel.hp[f * duel.n + i]!;
    assert.ok(left >= 0 && left <= duel.maxHp, `frame ${f} orb ${i} health ${left} out of range`);
    if (f > 0) assert.ok(left <= duel.hp[(f - 1) * duel.n + i]! + 1e-6, 'health never goes back up');
  }
}
assert.equal(duel.winner, duel.leader[duel.frames - 1], 'the survivor takes the mic out at the end');
assert.ok(duel.hp[(duel.frames - 1) * duel.n + duel.winner]! > 0, 'the winner is still standing');
const left = [...Array(duel.n).keys()].filter((i) => duel.hp[(duel.frames - 1) * duel.n + i]! > 0);
assert.deepEqual(left, [duel.winner], 'exactly one fighter is left standing');
assert.equal(duel.clashes.filter((c) => c.ko).length, duel.n - 1, 'every other fighter is knocked out');

// ---------- Exchanges and damage ----------

assert.ok(duel.clashes.length >= 6, `20 s should stage several exchanges, got ${duel.clashes.length}`);
assert.ok(duel.clashes.some((c) => c.hit), 'some strikes must land');
assert.ok(duel.clashes.some((c) => !c.hit), 'some strikes must miss, so the reach matters');
for (const c of duel.clashes) {
  assert.ok(c.frame >= 0 && c.frame < duel.frames);
  assert.ok(c.from !== c.to, 'nobody attacks themselves');
  if (c.hit) {
    assert.ok(c.damage > 0, 'a landed strike does damage');
    assert.ok(c.counter || c.from === duel.leader[c.frame], 'a landed strike takes the mic');
    assert.ok(duel.hp[c.frame * duel.n + (c.counter ? c.from : c.to)]! <
      duel.hp[(c.frame - 1) * duel.n + (c.counter ? c.from : c.to)]!, 'a landed strike costs health');
  } else {
    assert.equal(c.damage, 0, 'a miss does no damage');
    assert.equal(c.ko, false);
  }
  if (c.ko) assert.equal(duel.hp[c.frame * duel.n + (c.counter ? c.from : c.to)], 0, 'a knockout leaves no health');
}
assert.ok(duel.winnerFrame > 0, 'a fight with hits has a mic switch to show');
const kos = duel.clashes.filter((c) => c.ko).length;

// ---------- Health budget ----------

// A longer clip throws far more fire, so it hands out a bigger bar; a bigger lineup splits that fire further, so each
// bar is smaller. Both keep a knocked-out orb from happening in the opening seconds.
const short = bakeDuel({ ...opts, seconds: 15, grid: grid(15) });
const marathon = bakeDuel({ ...opts, seconds: 60, grid: grid(60) });
assert.ok(marathon.maxHp > short.maxHp, `60 s should outlast 15 s: ${marathon.maxHp} vs ${short.maxHp}`);
const crowd = bakeDuel({ ...opts, racers: 8, seconds: 60, grid: grid(60) });
assert.ok(crowd.maxHp < marathon.maxHp, `more fighters share the fire: ${crowd.maxHp} vs ${marathon.maxHp}`);
assert.ok(crowd.maxHp >= BASE_HP, 'a crowded bar never drops below the base');
// Every mix, both timing modes, two tempos and two lineups: the ring always empties down to one survivor, and the
// knockouts are paced by the clip — first around a third in, last just before the end — not left to luck.
for (const mix of WEAPON_MIXES.map((m) => m.id)) for (const onBeat of [true, false]) {
  for (const bpm of [120, 181]) for (const seconds of [15, 60]) for (const racers of [2, 8]) {
    for (let seed = 1; seed <= 4; seed++) {
      const where = `${bpm} bpm, ${mix}, ${onBeat ? 'on beat' : 'off beat'}, ${seconds} s, ${racers} fighters, seed ${seed}`;
      const d = bakeDuel({ ...opts, seed, mix, onBeat, racers, seconds, grid: grid(seconds, 60 / bpm) });
      const kos = d.clashes.filter((c) => c.ko);
      assert.equal(kos.length, d.n - 1, `${where}: every fighter but one is knocked out`);
      assert.ok(kos[0]!.frame >= d.frames * 0.3,
        `${where}: first knockout at ${(kos[0]!.frame / d.frames * 100).toFixed(0)}%`);
      const last = kos[kos.length - 1]!.frame;
      assert.ok(last <= d.frames - Math.round(FINISH_SECS * FPS) && last >= d.frames * 0.8,
        `${where}: last knockout at ${(last / d.frames * 100).toFixed(0)}%`);
      const alive = [...Array(d.n).keys()].filter((i) => d.hp[(d.frames - 1) * d.n + i]! > 0);
      assert.deepEqual(alive, [d.winner], `${where}: the survivor is the only one left`);
      // The survivor's take is the outro: the mic must stay on them through the finish card.
      for (let f = last + 1; f < d.frames; f++) assert.equal(d.leader[f], d.winner, `${where}: the winner keeps the mic`);
    }
  }
}

// A long 1v1 concentrates fire until one orb shatters, and the survivor is whoever did not.
const long = bakeDuel({ ...opts, racers: 2, seconds: 60, grid: grid(60) });
const ko = long.clashes.find((c) => c.ko)!;
assert.ok(ko, 'a long duel should knock an orb out');
assert.equal(long.clashes.filter((c) => c.ko).length, 1, 'a 1v1 knocks out exactly one fighter');
assert.ok(ko.frame >= long.frames * 0.9, 'the knockout comes near the end, not in the opening');
assert.ok(long.hp[(long.frames - 1) * long.n + long.winner]! > 0, 'the survivor still has health');
// A shattered orb is rubble: it must freeze where it broke, not keep drifting or shoving the survivor.
const dead = ko.counter ? ko.from : ko.to;
for (let f = ko.frame + 1; f < long.frames; f++) {
  assert.equal(long.pos[(f * long.n + dead) * 3], long.pos[(ko.frame * long.n + dead) * 3], 'rubble must not drift');
  assert.equal(long.pos[(f * long.n + dead) * 3 + 1], long.pos[(ko.frame * long.n + dead) * 3 + 1], 'rubble must not fall');
}
assert.ok(long.clashes.some((c) => c.ko && (c.counter ? c.from : c.to) === long.winner) === false, 'the winner is never the orb that shattered');

// The bar drains as damage: every fighter who falls in a long clip was already struck before the finishing blow.
const slow = bakeDuel({ ...opts, seconds: 60, grid: grid(60) });
for (const fell of slow.clashes.filter((c) => c.ko)) {
  const earlier = slow.clashes.filter((c) => c.hit && c.to === fell.to && c.frame < fell.frame);
  assert.ok(earlier.length >= 1, 'every knockout is set up by real hits from the ring');
  assert.ok(fell.damage <= slow.maxHp, 'the finishing blow only takes the health that was left');
}
// A bar never drains on its own: every frame where health falls has a clash hitting that fighter on the same frame.
const hitAt = new Map<number, Set<number>>();
for (const c of slow.clashes) if (c.hit) {
  const set = hitAt.get(c.frame) ?? new Set<number>();
  set.add(c.counter ? c.from : c.to);
  hitAt.set(c.frame, set);
}
for (let f = 1; f < slow.frames; f++) for (let i = 0; i < slow.n; i++) {
  if (slow.hp[f * slow.n + i]! < slow.hp[(f - 1) * slow.n + i]! - 1e-6) {
    assert.ok(hitAt.get(f)?.has(i), `frame ${f}: orb ${i} lost health without a hit`);
  }
}

// ---------- Determinism ----------

const twin = bakeDuel(opts);
assert.deepEqual([...twin.leader], [...duel.leader], 'the same seed must fight the same fight');
assert.deepEqual(twin.clashes, duel.clashes, 'the same seed must land the same strikes');
assert.deepEqual([...twin.hp], [...duel.hp], 'the same seed must leave the same health');
const other = bakeDuel({ ...opts, seed: 6 });
assert.notDeepEqual([...other.leader], [...duel.leader], 'a new seed should change the fight');

// ---------- The venue ----------

// The open ring is the default, and the pit is a real wall: every standing orb is kept outside the post, the ring still
// thins to one survivor, and the fight itself changes because the floor has a hole in the middle.
assert.equal(duel.venue, 'ring', 'the open ring is the default venue');
const pit = bakeDuel({ ...opts, racers: 6, seconds: 25, grid: grid(25), venue: 'pit' });
assert.equal(pit.venue, 'pit');
assert.equal(pit.n, 6);
assert.equal(pit.clashes.filter((c) => c.ko).length, pit.n - 1, 'the pit still knocks everyone but one out');
assert.deepEqual([...Array(pit.n).keys()].filter((i) => pit.hp[(pit.frames - 1) * pit.n + i]! > 0), [pit.winner],
  'the pit leaves exactly one fighter standing');
for (let f = 0; f < pit.frames; f++) {
  for (let i = 0; i < pit.n; i++) {
    if (pit.hp[f * pit.n + i]! <= 0) continue;
    const x = pit.pos[(f * pit.n + i) * 3]!, y = pit.pos[(f * pit.n + i) * 3 + 1]!;
    const d = Math.hypot(x - 540, y - 980);
    assert.ok(d >= PILLAR_R + ORB_R - 0.5, `frame ${f} orb ${i} is inside the post: ${d.toFixed(1)}`);
    assert.ok(d <= 400 - ORB_R + 0.01, `frame ${f} orb ${i} was pushed out of the ring: ${d.toFixed(1)}`);
  }
}
const ringTwin = bakeDuel({ ...opts, racers: 6, seconds: 25, grid: grid(25) });
assert.notDeepEqual([...pit.pos], [...ringTwin.pos], 'the post changes where the orbs go');
const pitTwin = bakeDuel({ ...opts, racers: 6, seconds: 25, grid: grid(25), venue: 'pit' });
assert.deepEqual([...pitTwin.pos], [...pit.pos], 'the pit is seeded, not wall-clock');
assert.deepEqual(pitTwin.clashes, pit.clashes, 'the same seed fights the same fight in the pit');

// ---------- Strike timing ----------

const off = bakeDuel({ ...opts, onBeat: false });
assert.equal(off.onBeat, false);
assert.ok(off.clashes.length >= 6, 'random timing still stages exchanges');
assert.ok(off.clashes.some((c) => c.frame % 30 !== 0), 'random strikes are not locked to the beat');
assert.notDeepEqual(off.clashes.map((c) => c.frame), duel.clashes.map((c) => c.frame), 'the toggle changes when strikes land');
const offTwin = bakeDuel({ ...opts, onBeat: false });
assert.deepEqual(offTwin.clashes, off.clashes, 'random timing is still seeded, not wall-clock');

// ---------- Lineups ----------

const duo = bakeDuel({ ...opts, racers: 2 });
assert.equal(duo.n, 2);
assert.ok(duo.clashes.length >= 4, 'a 1v1 still trades the mic');
const solo = bakeDuel({ ...opts, racers: 1 });
assert.equal(solo.n, 1);
assert.equal(solo.clashes.length, 0, 'one orb has nobody to clash with');
assert.equal(solo.winner, 0);

// ---------- Nameplate layout ----------

// These are measured widths from the browser with the shipped Bricolage font, not guesses: a 14-character name is
// 195 px at PLATE.nameFont, the longest power tag (SHOCKWAVE) is 96 px at PLATE.powerFont, and a 14-"W" name — the
// widest the panel's 14-character limit allows — is 370 px. Every plate now carries its power tag, so this is the real
// width a crowded ring has to place.
const NAME_14 = 195, TAG_MAX = 96, WIDE_NAME = 370;
const realPlateW = Math.max(PLATE.minW, NAME_14 + TAG_MAX + 16 + PLATE.pad * 2);
const worstPlateW = Math.max(PLATE.minW, WIDE_NAME + TAG_MAX + 16 + PLATE.pad * 2);

function platesFor(d: ReturnType<typeof bakeDuel>, f: number, mic: number, w: number): PlateItem[] {
  const items: PlateItem[] = [];
  for (let i = 0; i < d.n; i++) {
    if (d.hp[f * d.n + i]! <= 0) continue;
    const at = (f * d.n + i) * 3;
    items.push({ i, x: d.pos[at]!, top: d.pos[at + 1]! - ORB_R + PLATE.lift, mic: i === mic, w });
  }
  return items;
}

/** Twelve plates at their real width must never stack, hide an HP number or leave the frame. */
function checkPlates(items: PlateItem[], where: string): void {
  const placed = layoutPlates(items, VIEW);
  for (const p of placed) {
    assert.ok(p.x - p.w / 2 >= VIEW.left - 0.5 && p.x + p.w / 2 <= VIEW.right + 0.5,
      `${where}: plate ${p.i} leaves the frame sideways`);
    assert.ok(p.top >= VIEW.top + 8 - 0.5 && p.top + PLATE.h <= VIEW.bottom - 8 + 0.5,
      `${where}: plate ${p.i} leaves the frame vertically`);
    if (p.mic) assert.ok(p.top - PLATE.chip >= VIEW.top + 8 - 0.5, `${where}: the mic chip stays on-frame`);
  }
  for (let a = 0; a < placed.length; a++) for (let b = a + 1; b < placed.length; b++) {
    const p = placed[a]!, q = placed[b]!;
    const pTop = p.top - (p.mic ? PLATE.chip : 0), qTop = q.top - (q.mic ? PLATE.chip : 0);
    const overlap = Math.abs(p.x - q.x) < (p.w + q.w) / 2 + 4 &&
      pTop < q.top + PLATE.h + 4 && qTop < p.top + PLATE.h + 4;
    assert.ok(!overlap, `${where}: plates ${p.i} and ${q.i} overlap`);
  }
}

for (let seed = 1; seed <= 8; seed++) for (const seconds of [15, 60]) {
  const d = bakeDuel({ ...opts, seed, racers: 12, seconds, mix: 'anime', grid: grid(seconds) });
  const mic = d.leader[Math.floor(d.frames * 0.5)] ?? 0;
  for (let k = 0; k < 8; k++) {
    const f = Math.floor((0.1 + 0.8 * (k / 7)) * (d.frames - 1));
    checkPlates(platesFor(d, f, mic, realPlateW), `seed ${seed} ${seconds}s frame ${f} at ${Math.round(realPlateW)} px`);
  }
}

// The widest name the panel allows plus the longest tag is the worst plate: twelve of those still have to fit.
for (const seconds of [15, 60]) {
  const d = bakeDuel({ ...opts, seed: 3, racers: 12, seconds, mix: 'anime', grid: grid(seconds) });
  const mic = d.leader[Math.floor(d.frames * 0.5)] ?? 0;
  for (let k = 0; k < 8; k++) {
    const f = Math.floor((0.1 + 0.8 * (k / 7)) * (d.frames - 1));
    checkPlates(platesFor(d, f, mic, worstPlateW), `worst width ${seconds}s frame ${f} at ${Math.round(worstPlateW)} px`);
  }
}

// ---------- Weapon mixes ----------

// ---------- The power roster ----------

const ids = new Set(WEAPONS.map((w) => w.id));
assert.equal(ids.size, WEAPONS.length, 'no power is listed twice');
for (const w of WEAPONS) {
  const st = POWER_STATS[w.id];
  assert.ok(st && st.reach > 0 && st.damage > 0 && st.lunge > 0, `${w.id} has a reach, a damage number and a lunge`);
  assert.ok(w.blurb.length > 0, `${w.id} explains itself in the panel`);
}
const covered = new Set(WEAPON_MIXES.flatMap((m) => poolFor(m.id)));
for (const w of WEAPONS) assert.ok(covered.has(w.id), `${w.id} appears in at least one power set`);
assert.equal(new Set(poolFor('anime')).size, WEAPONS.length, 'the anime all-stars set fields every power, once');
for (const m of WEAPON_MIXES) assert.ok(poolFor(m.id).length >= 4, `${m.id} fields a real roster`);
assert.equal(POWER_STATS.onepunch.damage, Math.max(...WEAPONS.map((w) => POWER_STATS[w.id].damage)), 'One Punch hits hardest');
assert.equal(POWER_STATS.onepunch.reach, Math.min(...WEAPONS.map((w) => POWER_STATS[w.id].reach)), 'One Punch has to get close');
assert.equal(POWER_STATS.senbon.damage, Math.min(...WEAPONS.map((w) => POWER_STATS[w.id].damage)), 'Senbonzakura trades damage for reach');

// An anime fight over a handful of seeds must actually draw a wide roster, not the same four powers.
const roster = new Set<Weapon>();
for (let seed = 1; seed <= 12; seed++) {
  for (const w of bakeDuel({ ...opts, seed, mix: 'anime', racers: 8 }).weapons) roster.add(w);
}
assert.ok(roster.size >= 12, `an anime fight draws a wide roster over seeds (${roster.size} powers)`);

const blades = bakeDuel({ ...opts, mix: 'blades' });
assert.ok(blades.weapons.every((w: Weapon) => poolFor('blades').includes(w)), 'a blades mix fields only its own pool');
const chaos = bakeDuel({ ...opts, mix: 'chaos' });
assert.ok(chaos.weapons.every((w: Weapon) => poolFor('chaos').includes(w)), 'chaos fields only its own pool');
assert.notDeepEqual(blades.clashes, duel.clashes, 'the mix changes the fight');
const animeDuel = bakeDuel({ ...opts, mix: 'anime' });
for (const c of animeDuel.clashes) assert.ok(POWER_STATS[c.kind], `every staged strike names a real power (${c.kind})`);

// ---------- Chosen powers ----------

const pickedDuel = bakeDuel({ ...opts, mix: 'anime', powers: ['onepunch', 'kamehameha', null, null] });
assert.equal(pickedDuel.weapons[0], 'onepunch', 'a chosen power is used as-is');
assert.equal(pickedDuel.weapons[1], 'kamehameha');
assert.ok(poolFor('anime').includes(pickedDuel.weapons[2]!), 'unpicked fighters still draw from the set');
const pickedTwin = bakeDuel({ ...opts, mix: 'anime', powers: ['onepunch', 'kamehameha', null, null] });
assert.deepEqual(pickedTwin.weapons, pickedDuel.weapons, 'picks are seeded, not wall-clock');
assert.deepEqual(pickedTwin.clashes, pickedDuel.clashes, 'the same picks and seed fight the same fight');

// A hand-picked lineup budgets its bar from its own fire, not from the set's average.
const allBeam = bakeDuel({ ...opts, mix: 'anime', seconds: 30, grid: grid(30), powers: ['beam', 'beam', 'beam', 'beam'] });
const allShield = bakeDuel({ ...opts, mix: 'anime', seconds: 30, grid: grid(30), powers: ['shield', 'shield', 'shield', 'shield'] });
assert.ok(allBeam.maxHp > allShield.maxHp,
  `a chosen all-beam lineup gets a bigger bar (${allBeam.maxHp} vs ${allShield.maxHp})`);

// Even an all-One-Punch lineup cannot cause an early knockout: the schedule paces the finish, not the firepower.
for (let seed = 1; seed <= 8; seed++) {
  const d = bakeDuel({ ...opts, seed, racers: 2, seconds: 60, grid: grid(60), mix: 'anime', powers: ['onepunch', 'onepunch'] });
  const first = d.clashes.find((c) => c.ko)!;
  assert.ok(first && first.frame >= d.frames * 0.3,
    `chosen One Punch, seed ${seed}: first knockout at ${(first.frame / d.frames * 100).toFixed(0)}%`);
}

// ---------- Rigging ----------

const rig = buildDuel({ ...opts, seed: 21, racers: 4, mix: 'balanced', grid: grid(25), seconds: 25, rigWinner: 2 });
assert.equal(rig.riggedOk, true, 'a winner should be findable');
assert.equal(rig.duel.winner, 2, `the rigged fight must end with the pick on the mic, got ${rig.duel.winner}`);
assert.ok(rig.attempts >= 1 && rig.attempts <= 80);

const fair = buildDuel({ ...opts, seed: 21, racers: 4, mix: 'balanced', grid: grid(25), seconds: 25, rigWinner: -1 });
assert.equal(fair.riggedOk, true, 'a fair fight is always accepted');
assert.equal(fair.attempts, 1, 'a fair fight uses the seed you gave it');

assert.ok(rig.duel.hp[(rig.duel.frames - 1) * rig.duel.n + 2]! > 0, 'the rigged pick is the lone survivor');
assert.equal(rig.duel.leader[rig.duel.frames - 1], 2, 'the survivor sings the clip out');

console.log(`clash ok: ${duel.clashes.length} exchanges (${duel.clashes.filter((c) => c.hit).length} landed, ${kos} knockouts), ` +
  `${duel.clashes.filter((c) => c.counter).length} shield steals, winner ${duel.winner} among ${duel.n}, ` +
  `rigged ${rig.duel.winner} in ${rig.attempts} tries, random timing drew ${off.clashes.length} exchanges, ` +
  `pit ${pit.clashes.filter((c) => c.ko).length} knockouts with the post clear`);
