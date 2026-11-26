import type { BeatGrid } from './beat';
import type { ProgressFn } from './buildProgress';
import type { Recording } from './recording';
import { rng } from './rng';

/**
 * Hot Mic: musical chairs with a mic. The whole lineup circles a dance floor; the mic moves one place on the beat, and
 * whenever the music stops, whoever is holding it is caught and sits the rest of the clip out. The circle tightens as
 * the crew thins, so the last stretch is a duel for the mic. Whoever is holding it when the clip ends sings it out.
 *
 * The `leader` track is the mic, so exports trade takes every pass, and the walk to the bench is baked into `pos`
 * like every other game's motion. Pure maths on numbers: a whole clip bakes headlessly.
 */
export const FPS = 60;
export const WORLD_W = 1080;
export const WORLD_H = 1920;
/** The dance floor: an ellipse in perspective, because the crew stands on a ring rather than a line. */
export const FLOOR = { cx: WORLD_W / 2, cy: 1010, rx: 320, ry: 165 };
/** Where the people the music caught sit out: a bench line across the foot of the dance floor. */
export const BENCH_Y = 1300;
export const BENCH_DX = 150;
/** Row pitch on the bench: two rows, so a big lineup still fits under the dance floor. */
export const BENCH_ROW = 96;
/** How tall a fighter is drawn, feet to the top of the head. */
export const FIG_H = 168;
/** Scale for someone sitting on the bench, legs folded. */
const SEATED_SCALE = 0.78;
/** The music stays stopped this long after a catch: long enough to read the stamp before anyone moves on. */
export const FREEZE = 26;
const LEAD_IN = 0.9;
const TAIL = 1.1;
/** The winner's fifth of the clip: the catch schedule reserves it, and the rigging asks for it. */
const WINNER_TAIL = 0.2;
/** The least solo the tight fallback can squeeze the winner to. */
const MIN_WINNER = 36;
/** The tightest gap between two catches that still reads: the freeze, then a quarter second for the mic to move on. */
const MIN_CUT_GAP = FREEZE + 14;
const TAU = Math.PI * 2;

export type Heat = 'warm' | 'hot' | 'scorching';

export const HEATS: { id: Heat; label: string; blurb: string }[] = [
  { id: 'warm', label: 'Warm up', blurb: 'the mic moves every three beats' },
  { id: 'hot', label: 'Hot', blurb: 'the mic moves every two beats' },
  { id: 'scorching', label: 'Scorching', blurb: 'a pass every beat' },
];

/** Beats between two hand-offs: the hotter the floor, the more often the mic changes hands. */
const PASS_BEATS: Record<Heat, number> = { warm: 3, hot: 2, scorching: 1 };

/**
 * Which game the crew plays on the floor. Musical chairs is the classic clip; false stops salts it with bluff stops,
 * where the music cuts and the floor freezes but nobody is out.
 */
export type Floor = 'chairs' | 'bluffs';

export const FLOORS: { id: Floor; label: string; blurb: string }[] = [
  { id: 'chairs', label: 'Musical chairs', blurb: 'every stop catches someone' },
  { id: 'bluffs', label: 'False stops', blurb: 'the music bluffs a stop between catches' },
];

/** How long a bluff freezes the floor: long enough to read the gag, short enough to keep the relay moving. */
export const BLUFF_FREEZE = 16;

/** One hand-off: the mic lands in `to`'s hand on `frame`. */
export interface Pass {
  frame: number;
  from: number;
  to: number;
}

/** One catch: the music stopped on `who`, who leaves the circle when the freeze ends at `grab`. */
export interface Cut {
  frame: number;
  who: number;
  grab: number;
}

/** One bluff: the music cut on `frame` and the floor froze until `until`, but nobody was out. */
export interface Bluff {
  frame: number;
  until: number;
}

/** A baked clip: the shared recording plus every hand-off, catch and beat the renderer works from. */
export interface HotMic extends Recording {
  seed: number;
  seconds: number;
  heat: Heat;
  floor: Floor;
  passes: Pass[];
  cuts: Cut[];
  bluffs: Bluff[];
  /** Beat frames, for the dance bob and the floor pulse. */
  beats: Float32Array;
}

export interface HotMicOptions {
  seed: number;
  racers: number;
  seconds: number;
  grid: BeatGrid;
  heat: Heat;
  /** Defaults to the classic game, so existing options keep baking the same clip. */
  floor?: Floor;
}

/** A mark on the circle for the `rank`th of `count` dancers: the ring starts at the back and runs clockwise. */
export function ringSlot(rank: number, count: number): { x: number; y: number } {
  if (count <= 1) return { x: FLOOR.cx, y: FLOOR.cy + FLOOR.ry * 0.5 };
  const a = -Math.PI / 2 + (rank / count) * TAU;
  return { x: FLOOR.cx + Math.cos(a) * FLOOR.rx, y: FLOOR.cy + Math.sin(a) * FLOOR.ry };
}

/** How big a figure at `y` is drawn: the back of the circle is further away, so it is smaller. */
export const figScale = (y: number, seated = false): number =>
  seated ? SEATED_SCALE : 0.74 + 0.3 * Math.max(0, Math.min(1, (y - (FLOOR.cy - FLOOR.ry)) / (FLOOR.ry * 2)));

/** A seat on the bench: two rows, so a big lineup still fits under the dance floor. */
export function benchSlot(i: number): { x: number; y: number } {
  const row = i % 2, col = Math.floor(i / 2);
  return { x: 210 + col * BENCH_DX, y: BENCH_Y + row * BENCH_ROW };
}

/** Runs the whole clip up front and records it, so the preview and the export replay the same frames. */
export function bakeHotMic(o: HotMicOptions): HotMic {
  const frames = Math.max(1, Math.round(o.seconds * FPS));
  const n = Math.max(1, Math.min(12, o.racers));
  const r = rng((o.seed >>> 0) * 2654435761 + 29);

  // The beat grid, clipped to the clip and de-duplicated.
  const beats = [...new Set(
    Array.from(o.grid.beats).map((t) => Math.round(t * FPS)).filter((f) => f >= 0 && f < frames),
  )].sort((a, b) => a - b);

  // Hand-offs every few beats.
  const passAt = new Set<number>();
  beats.forEach((f, k) => {
    if (k % PASS_BEATS[o.heat] === 0 && f >= LEAD_IN * FPS && f <= frames - TAIL * FPS) passAt.add(f);
  });
  // Every dancer but the winner is caught, spread evenly across the clip so the crew thins the whole way through and
  // the survivor still gets a solo. A big lineup or a short clip closes the gaps rather than leaving a crowd on the
  // floor; the gap only drops below a readable one when the clip is too short to hold them all.
  const cutAt = new Set<number>();
  if (n > 1) {
    const wanted = n - 1;
    const need = (wanted - 1) * MIN_CUT_GAP;
    // The freeze eats into the winner's solo, so hold the reserve after it: the rigging below asks for a fifth of the clip.
    const reserve = Math.max(Math.round(frames * WINNER_TAIL), MIN_WINNER) + FREEZE;
    let first = Math.round((LEAD_IN + 1.2) * FPS);
    let last = frames - reserve;
    if (last - first < need) {
      // Tight: start right after the lead-in and leave the winner only a short solo, so every catch still fits.
      first = Math.round(LEAD_IN * FPS);
      last = Math.max(first, frames - MIN_WINNER - FREEZE);
    }
    const gap = wanted > 1 ? (last - first) / (wanted - 1) : 0;
    let prev = -Infinity;
    for (let i = 0; i < wanted; i++) {
      const want = wanted === 1 ? (first + last) / 2 : first + i * gap;
      const from = i === 0 ? Math.max(0, first - FPS / 2) : prev + FREEZE + 2;
      // The stop lands on the nearest beat it can take without crowding the catch before it.
      let f = -1;
      for (const beat of beats) {
        if (beat < from || beat > last) continue;
        if (f < 0 || Math.abs(beat - want) < Math.abs(f - want)) f = beat;
      }
      if (f < 0) f = Math.min(last, Math.max(from, Math.round(want)));
      if (f < from) continue;
      cutAt.add(f);
      prev = f;
    }
  }

  // Bluff stops: one in every gap between two catches. Each lands on a beat that clears the freeze before it and the
  // catch after it, so the floor freezes, the crowd gasps, and the dance carries on with nobody on the bench.
  const bluffAt = new Set<number>();
  if ((o.floor ?? 'chairs') === 'bluffs') {
    const stops = [...cutAt].sort((a, b) => a - b);
    const atBeat = (from: number, to: number) => {
      let best = -1;
      for (const beat of beats) {
        if (beat < from || beat > to) continue;
        if (best < 0 || beat < best) best = beat;
      }
      if (best >= 0) bluffAt.add(best);
    };
    for (let i = 1; i < stops.length; i++) {
      atBeat(stops[i - 1]! + FREEZE + Math.round(0.4 * FPS), stops[i]! - BLUFF_FREEZE - 10);
    }
  }

  // State: who is in the circle, who a catch has frozen in place, and who is already on the bench.
  const order = Array.from({ length: n }, (_, i) => i);
  /** Bench position once they are out, -1 while they are still in the circle. */
  const seat = new Int8Array(n).fill(-1);
  const held = new Uint8Array(n);
  const caughtAt = new Array<{ x: number; y: number }>(n).fill({ x: 0, y: 0 });
  const cuts: Cut[] = [];
  const bluffs: Bluff[] = [];
  const passes: Pass[] = [];
  const pos = new Float32Array(frames * n * 3);
  const leader = new Int16Array(frames);
  const x = new Float32Array(n), y = new Float32Array(n), lean = new Float32Array(n);

  /** Where someone still in the circle stands. */
  const mark = (i: number) => ringSlot(order.indexOf(i), order.length);
  for (let i = 0; i < n; i++) {
    const s = mark(i);
    x[i] = s.x;
    y[i] = s.y;
  }

  let holder = Math.floor(r.next() * n); // the mic starts somewhere random, so a seed opens on a fresh face
  let lastSwitch = 0;
  let freezeUntil = -1;
  let bluffUntil = -1;
  let pending: { at: number; from: number } | null = null;
  let seated = 0;

  for (let f = 0; f < frames; f++) {
    // The music stops: the holder is caught, and the circle freezes while the lights find them.
    if (cutAt.has(f) && order.length > 1 && f > freezeUntil) {
      caughtAt[holder] = { x: x[holder]!, y: y[holder]! };
      held[holder] = 1;
      cuts.push({ frame: f, who: holder, grab: Math.min(frames - 1, f + FREEZE) });
      freezeUntil = f + FREEZE;
      pending = { at: Math.min(frames - 1, f + FREEZE), from: holder };
    }

    // The freeze ends: the caught MC hands the mic to the next dancer and walks to the bench.
    if (pending && f >= pending.at) {
      const from = pending.from;
      const at = order.indexOf(from);
      const to = order[(at + 1) % order.length]!;
      order.splice(at, 1);
      held[from] = 0;
      seat[from] = seated++;
      if (to !== from) {
        passes.push({ frame: f, from, to });
        holder = to;
        lastSwitch = f;
      }
      pending = null;
    }

    // A bluff: the music cuts, the floor freezes, and nobody is out. The mic stays put through it.
    if (bluffAt.has(f) && f > freezeUntil && f >= bluffUntil) {
      bluffs.push({ frame: f, until: Math.min(frames - 1, f + BLUFF_FREEZE) });
      bluffUntil = f + BLUFF_FREEZE;
    }

    // Every other beat the mic changes hands, so the relay is a constant trade of takes.
    if (f > freezeUntil && f > bluffUntil && passAt.has(f) && order.length > 1) {
      const at = order.indexOf(holder);
      const to = order[(at + 1) % order.length]!;
      if (to !== holder) {
        passes.push({ frame: f, from: holder, to });
        holder = to;
        lastSwitch = f;
      }
    }

    // A bluff holds the whole floor still, mid-step, until it ends.
    const stopped = f <= bluffUntil;
    for (let i = 0; i < n; i++) {
      if (!stopped) {
        const target = seat[i]! >= 0 ? benchSlot(seat[i]!) : held[i] ? caughtAt[i]! : mark(i);
        const dx = target.x - x[i]!, dy = target.y - y[i]!;
        x[i] = x[i]! + dx * 0.11;
        y[i] = y[i]! + dy * 0.11;
        const walking = Math.abs(dx) + Math.abs(dy) > 8;
        const want = walking ? Math.max(-0.16, Math.min(0.16, dx * 0.0016)) : Math.sin(f * 0.03 + i) * 0.025;
        lean[i] = lean[i]! + (want - lean[i]!) * 0.12;
      }
      const k = (f * n + i) * 3;
      pos[k] = x[i]!;
      pos[k + 1] = y[i]!;
      pos[k + 2] = lean[i]!;
    }
    leader[f] = holder;
  }

  return {
    seed: o.seed, fps: FPS, frames, n, pos, leader, winner: holder, winnerFrame: lastSwitch,
    seconds: o.seconds, heat: o.heat, floor: o.floor ?? 'chairs', passes, cuts, bluffs,
    beats: Float32Array.from(beats),
  };
}

/** Frames the winner has held the mic for at the end of the clip. */
export const holdFrames = (b: HotMic): number => {
  let f = b.frames - 1;
  while (f > 0 && b.leader[f - 1] === b.winner) f--;
  return b.frames - f;
};

export interface HotMicBuild { battle: HotMic; riggedOk: boolean; attempts: number }

/**
 * Bakes a clip, and when a winner was picked, re-rolls seeds until an honest one ends with them on the mic for a
 * readable stretch — the same contract the other games offer.
 */
export function buildHotMic(o: HotMicOptions & { rigWinner: number }, onProgress?: ProgressFn): HotMicBuild {
  const rigged = o.rigWinner >= 0 && o.rigWinner < o.racers;
  if (!rigged) {
    onProgress?.({ message: 'Charting the circle' });
    return { battle: bakeHotMic(o), riggedOk: true, attempts: 1 };
  }
  let fallback: HotMicBuild | null = null;
  for (let a = 0; a < 80; a++) {
    onProgress?.({ message: 'Searching for a clip that ends with your pick on the mic', attempt: a + 1, total: 80 });
    const battle = bakeHotMic({ ...o, seed: o.seed + a * 31 });
    if (battle.winner !== o.rigWinner) continue;
    const result = { battle, riggedOk: true, attempts: a + 1 };
    if (holdFrames(battle) >= battle.frames * WINNER_TAIL) return result;
    fallback ??= result; // a winner who only just caught the mic still beats ignoring the pick
  }
  return fallback ?? { battle: bakeHotMic(o), riggedOk: false, attempts: 80 };
}
