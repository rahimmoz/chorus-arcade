/**
 * Onbeat's level and the two ways to run it: a person with one button, or the bot that makes the game autoplayable.
 * Everything here is pure maths on numbers — no canvas, no audio — so scripts/onbeattest.ts plays whole runs headlessly.
 */
import type { BeatGrid } from './beat';
import type { BuildProgress, ProgressFn } from './buildProgress';
import type { Recording } from './recording';
import { rng, type Rng } from './rng';

/** Onbeat bakes at the same rate the mixer and exporter use, so its frames line up with the audio. */
export const FPS = 60;
export const WORLD_W = 1080;
export const WORLD_H = 1920;
/** The ground line in canvas coordinates; the runner sits on it and the world scrolls past. */
export const GROUND_Y = 1500;
/** The runner keeps this x; hazards come to it, so screen position is a function of time. */
export const RUNNER_X = 300;
export const RUNNER_R = 46;
/** World scroll rate, px per second. */
export const SPEED = 560;

const GRAVITY = 4600;
/** Airborne for ~0.74 s: long enough that an early take-off still clears a double, short enough to land between beats. */
const JUMP_V = 1700;
const CUT_V = 640;
const HIT_R = 34; // forgiving hitbox: slightly smaller than the ball
/** Spike hitboxes are smaller than the spikes themselves: a jump that looks like a clear has to be a clear. */
const HIT_INSET_W = 0.18;
const HIT_INSET_H = 0.18;
/** Seconds between hazards, so a dense chart is still playable. */
export const MIN_GAP = 0.62;
/** A block is too tall to clear from a standing jump that close to the last hazard, so it keeps its distance. */
const BLOCK_GAP = 0.98;
const GRACE = 18; // frames without collision after a hand-off
/**
 * Ship sections: a portal flips the runner into flight until the next portal. In flight the ball keeps its lane, holds
 * height with the button (release sinks), and the hazards are blocks hanging from the floor and the ceiling. The ceiling
 * is this far above the ground.
 */
export const SHIP_CEIL = 640;
const SHIP_GRAVITY = 1900;
const SHIP_THRUST = 4100;
const SHIP_MAX_VY = 760;
const SHIP_BLOCK_H = 210;
const SHIP_BLOCK_W = 120;
/** The first beat of the clip is the runner's to see; the last half second is the outro. */
const LEAD_IN = 1.1;
const TAIL = 0.5;
/** How many beats one level-design section covers: two bars of four. */
const SECTION_BEATS = 8;

export type HazardKind = 'spike' | 'double' | 'block' | 'float';

export const HAZARD_SIZE: Record<HazardKind, { w: number; h: number }> = {
  spike: { w: 76, h: 150 },
  double: { w: 132, h: 110 },
  block: { w: 84, h: 230 },
  float: { w: SHIP_BLOCK_W, h: SHIP_BLOCK_H },
};

export interface Hazard {
  /** when the runner meets it, in seconds from the start of the clip */
  t: number;
  /** width on the ground, px */
  w: number;
  /** height, px */
  h: number;
  kind: HazardKind;
  /** a floating block: how high its bottom edge hangs above the ground (0 for a ground hazard) */
  y0?: number;
}

/** A stretch of flight: the run takes the ship portal at `from` and lands at `to`. */
export interface ModeSpan {
  from: number;
  to: number;
  mode: 'ship';
}

/** Whether the runner is running or flying at `t`. */
export const modeAt = (level: Level, t: number): 'ball' | 'ship' =>
  level.modes.some((m) => t >= m.from && t < m.to) ? 'ship' : 'ball';

/** How a level is designed. The seed picks the sections, so the same seed is always the same level. */
export type LevelStyle = 'balanced' | 'spikes' | 'doubles' | 'gauntlet' | 'flight';

export const LEVEL_STYLES: { id: LevelStyle; label: string; blurb: string }[] = [
  { id: 'balanced', label: 'Balanced', blurb: 'A bit of everything' },
  { id: 'spikes', label: 'Spikes', blurb: 'Steady singles and stairs' },
  { id: 'doubles', label: 'Doubles', blurb: 'Wide landings, wide hits' },
  { id: 'gauntlet', label: 'Gauntlets', blurb: 'Dense runs on the beat' },
  { id: 'flight', label: 'Portals & flight', blurb: 'Ship sections between the spikes' },
];

export interface LevelOptions {
  seed: number;
  /** how much of the beat the chart uses, 0.2–1 */
  density: number;
  style: LevelStyle;
}

export interface Level {
  hazards: Hazard[];
  /** ship portals, in order; empty for a ground-only level */
  modes: ModeSpan[];
  seconds: number;
  seed: number;
  style: LevelStyle;
}

export interface Crash {
  frame: number;
  racer: number;
}

type Pattern = 'singles' | 'doubles' | 'stairs' | 'blocks' | 'gauntlet' | 'breather';

/** How often each level-design section shows up, per style. */
const WEIGHTS: Record<LevelStyle, Partial<Record<Pattern, number>>> = {
  balanced: { singles: 4, doubles: 3, stairs: 2, blocks: 2, gauntlet: 1, breather: 1 },
  spikes: { singles: 5, stairs: 3, gauntlet: 2, breather: 1 },
  doubles: { doubles: 5, singles: 2, blocks: 1, breather: 1 },
  gauntlet: { gauntlet: 4, stairs: 3, singles: 1, breather: 1 },
  // Ground sections leave room for the portals in a flight level.
  flight: { singles: 4, doubles: 2, stairs: 2, blocks: 1, breather: 2 },
};

function choosePattern(r: Rng, style: LevelStyle, last: Pattern | null): Pattern {
  const weights = WEIGHTS[style];
  const all = Object.keys(weights) as Pattern[];
  // Never the same section twice in a row, unless the style only knows one.
  const choices = all.filter((p) => p !== last || all.length === 1);
  const total = choices.reduce((n, p) => n + (weights[p] ?? 0), 0);
  let k = r.next() * total;
  for (const p of choices) {
    k -= weights[p] ?? 0;
    if (k <= 0) return p;
  }
  return choices[choices.length - 1] ?? 'singles';
}

/** The beats inside one section, as hazards: the shapes that make a level feel designed rather than metronomic. */
function sectionHazards(pattern: Pattern, beats: number[], density: number, r: Rng): { t: number; kind: HazardKind }[] {
  const out: { t: number; kind: HazardKind }[] = [];
  const kind = (): HazardKind => (r.next() < 0.72 ? 'spike' : 'double');
  const beatAt = (i: number) => beats[i];

  if (pattern === 'breather' || !beats.length) return out;

  if (pattern === 'singles') {
    for (const t of beats) if (r.next() < density) out.push({ t, kind: kind() });
  } else if (pattern === 'doubles') {
    const n = density > 0.75 ? 2 : 1;
    for (let i = 0; i < n; i++) {
      const t = beatAt(Math.floor(r.next() * beats.length));
      if (t !== undefined) out.push({ t, kind: 'double' });
    }
  } else if (pattern === 'stairs') {
    const step = r.next() < 0.5 ? 1 : 2;
    const span = 2 + Math.round(density * 2);
    const from = Math.floor(r.next() * Math.max(1, beats.length - span * step));
    for (let i = 0; i < span; i++) {
      const t = beatAt(from + i * step);
      if (t !== undefined) out.push({ t, kind: kind() });
    }
  } else if (pattern === 'blocks') {
    const t = beatAt(Math.floor(r.next() * beats.length));
    if (t !== undefined) out.push({ t, kind: 'block' });
    if (density > 0.75) {
      const last = beatAt(beats.length - 1);
      if (last !== undefined && last !== t) out.push({ t: last, kind: 'block' });
    }
  } else {
    const span = Math.min(beats.length, 3 + Math.round(density * 3));
    const from = Math.floor(r.next() * Math.max(1, beats.length - span + 1));
    for (let i = 0; i < span; i++) {
      const t = beatAt(from + i);
      if (t !== undefined) out.push({ t, kind: i % 2 ? 'double' : 'spike' });
    }
  }
  return out.sort((a, b) => a.t - b.t);
}

/** Adds a hazard unless it is off the clip or too close to the last one to be clearable. */
function place(out: Hazard[], t: number, kind: HazardKind, seconds: number): void {
  if (!Number.isFinite(t) || t < LEAD_IN || t > seconds - TAIL) return;
  const last = out[out.length - 1];
  const gap = kind === 'block' ? BLOCK_GAP : MIN_GAP;
  if (last && t - last.t < gap) return;
  const size = HAZARD_SIZE[kind];
  out.push({ t, w: size.w, h: size.h, kind });
}

/**
 * Where the flight sections go: one in a balanced level once it is long enough for a proper stretch, two in a level
 * built for flight. They sit on beats, clear of the intro, the outro and of each other.
 */
function planShipSpans(r: Rng, style: LevelStyle, beats: number[], seconds: number): ModeSpan[] {
  const wanted = style === 'flight' ? (seconds >= 30 ? 2 : 1) : style === 'balanced' && seconds >= 24 ? 1 : 0;
  const spans: ModeSpan[] = [];
  if (!wanted) return spans;
  const usable = beats.filter((t) => t >= LEAD_IN + 2 && t <= seconds - TAIL - 4);
  for (let attempt = 0; attempt < 10 && spans.length < wanted; attempt++) {
    const at = Math.floor(r.next() * Math.max(1, usable.length - 10));
    const from = usable[at];
    const end = usable[Math.min(usable.length - 1, at + 8)];
    if (from === undefined || end === undefined) break;
    const to = end + 0.15;
    if (to - from < 2.4) continue;
    if (spans.some((s) => from < s.to + 2 && to > s.from - 2)) continue;
    spans.push({ from, to, mode: 'ship' });
  }
  return spans;
}

/**
 * The level is the song: seeded sections of two bars, each one a designed shape (singles, doubles, stairs, blocks,
 * gauntlets or a breather), a ship section or two, then a check that the perfect player can actually clear what came
 * out.
 */
export function buildLevel(grid: BeatGrid, seconds: number, opts: Partial<LevelOptions> = {}): Level {
  const seed = opts.seed ?? 1;
  const density = Math.min(1, Math.max(0.2, opts.density ?? 0.7));
  const style = opts.style ?? 'balanced';
  const r = rng((seed >>> 0) * 2654435761 + 11);
  const beats = Array.from(grid.beats).filter((t) => t >= LEAD_IN && t <= seconds - TAIL);
  const hazards: Hazard[] = [];
  let last: Pattern | null = null;

  for (let s = 0; s < beats.length; s += SECTION_BEATS) {
    last = choosePattern(r, style, last);
    for (const h of sectionHazards(last, beats.slice(s, s + SECTION_BEATS), density, r)) place(hazards, h.t, h.kind, seconds);
  }

  // Flight: a portal, then blocks from the floor and the ceiling every second beat. Ground hazards around the portal
  // are dropped, so running into flight is a clean hand-off rather than a blocked one.
  const modes = planShipSpans(r, style, beats, seconds);
  for (const span of modes) {
    for (let i = hazards.length - 1; i >= 0; i--) {
      const t = hazards[i]!.t;
      if (t > span.from - 0.6 && t < span.to + 0.6) hazards.splice(i, 1);
    }
    const inside = beats.filter((t) => t >= span.from + 0.45 && t <= span.to - 0.25);
    inside.forEach((t, k) => {
      if (k % 2) return;
      // Alternate floor and ceiling blocks, so the lane is a slalom rather than a corridor.
      const fromCeiling = k % 4 === 2;
      hazards.push({ t, w: SHIP_BLOCK_W, h: SHIP_BLOCK_H, kind: 'float', y0: fromCeiling ? SHIP_CEIL - SHIP_BLOCK_H : 0 });
    });
    hazards.sort((a, b) => a.t - b.t);
  }

  const level: Level = { hazards, modes, seconds, seed, style };
  return { ...level, hazards: trimToPlayable(level) };
}

/**
 * Drops hazards a perfect run cannot clear, until it can. Section shapes are written to be playable, but two patterns
 * next to each other can still land a block where the runner is coming down from a jump; checking beats guessing.
 */
function trimToPlayable(level: Level): Hazard[] {
  let list = level.hazards;
  for (let pass = 0; pass < 24 && list.length; pass++) {
    const run = autoplay({ ...level, hazards: list }, 1, { skill: 1, seed: level.seed });
    if (!run.crashes.length) return list;
    const at = run.crashes[0].frame / FPS;
    let hit = -1, best = 0.35;
    list.forEach((h, i) => {
      const d = Math.abs(h.t - at);
      if (d < best) { best = d; hit = i; }
    });
    if (hit < 0) return list; // nothing near the crash: leave the chart rather than empty it
    list = list.filter((_, i) => i !== hit);
  }
  return list;
}

/** The height a jump has, in px, `s` seconds after take-off. */
const jumpHeight = (s: number) => (s <= 0 ? 0 : JUMP_V * s - (GRAVITY * s * s) / 2);

/** Height above the ground a hazard needs the runner to be at, with the hitbox inset. */
const clearHeight = (h: Hazard) => h.h * (1 - HIT_INSET_H) - 4;

/**
 * How long before a hazard to press for it, from the ground: the lead whose whole overlap window has the most room
 * above the hazard. Search rather than a formula, so every kind (and any future tuning of the jump) fits.
 */
export function pressLead(h: Hazard): number {
  const halfW = (HIT_R + (h.w * (1 - HIT_INSET_W)) / 2) / SPEED;
  const need = clearHeight(h);
  let best = 0.2, room = -Infinity;
  for (let lead = 0.04; lead <= 0.6; lead += 1 / FPS) {
    let lowest = Infinity;
    for (let o = -halfW; o <= halfW; o += 1 / FPS) lowest = Math.min(lowest, jumpHeight(lead + o) - need);
    if (lowest >= room) { room = lowest; best = lead; } // later presses win ties: they look less like a bot
  }
  return best;
}

export interface BotOptions {
  /** 1 clears everything; 0.8 misses about one hazard in five */
  skill: number;
  seed: number;
}

/**
 * A bot that plays the level: it presses at the lead each hazard wants, and its seeded misses are what hand the mic
 * over. Deterministic, so the same level and seed always produce the same run and the same video.
 */
export function autoplay(level: Level, racers: number, opts: BotOptions): OnbeatRun {
  const run = new OnbeatRun(level, racers);
  const r = rng((opts.seed >>> 0) * 2654435761 + 19);
  const miss = level.hazards.map(() => r.next() > opts.skill);
  const leads = level.hazards.map(pressLead);
  let next = 0;
  while (!run.done) {
    const t = run.frame / FPS;
    if (modeAt(level, t) === 'ship') {
      // Flight: hold to rise, let go to sink, aiming at the open side of the next block. A small dead zone stops the
      // bot from chattering the button frame to frame.
      const gate = level.hazards.find((h) => h.kind === 'float' && h.t > t - 0.15);
      const target = gate ? (gate.y0 ? gate.y0 - 110 : gate.h + 110) : SHIP_CEIL * 0.55;
      if (run.y < target - 10) run.press();
      else if (run.y > target + 10) run.release();
    } else {
      while (next < level.hazards.length && t > (level.hazards[next]?.t ?? 0) + 0.05) next++;
      const h = level.hazards[next];
      const lead = leads[next];
      if (h && h.kind !== 'float' && lead !== undefined && !miss[next] && run.grounded && t >= h.t - lead && t <= h.t) run.press();
    }
    run.step();
  }
  return run;
}

/**
 * One run: the simulation, the frames it records, and who holds the mic on each of them. The runner keeps its x and
 * the world scrolls, so a hazard is met exactly at its beat. A crash hands the mic to the next character there and
 * then — time never rewinds, so a recording is still one frame per frame.
 */
export class OnbeatRun {
  readonly fps = FPS;
  readonly frames: number;
  readonly n: number;
  readonly pos: Float32Array;
  readonly leader: Int16Array;
  readonly crashes: Crash[] = [];
  frame = 0;
  /** height above the ground, px, positive up */
  y = 0;
  /** vertical speed, px per second, positive up */
  vy = 0;
  held = false;
  current = 0;
  private grace = 0;

  constructor(readonly level: Level, racers: number) {
    this.n = Math.max(1, racers);
    this.frames = Math.max(1, Math.round(level.seconds * FPS));
    this.pos = new Float32Array(this.frames * this.n * 3);
    this.leader = new Int16Array(this.frames);
  }

  get grounded(): boolean { return this.y <= 0.5; }
  get done(): boolean { return this.frame >= this.frames; }
  /** Whoever is holding the mic at the end. */
  get winner(): number { return this.leader[this.frames - 1] ?? 0; }

  /** True while the run is inside a ship portal. */
  get flying(): boolean { return modeAt(this.level, this.frame / FPS) === 'ship'; }

  // In flight the button is a thruster, not a jump: holding pushes up, letting go sinks. On the ground it is the usual
  // jump, with the early release cutting the arc short.
  press(): void { this.held = true; if (!this.flying && this.grounded) this.vy = JUMP_V; }

  release(): void { this.held = false; if (!this.flying && this.vy > CUT_V) this.vy = CUT_V; }

  crashCount(i: number): number { return this.crashes.filter((c) => c.racer === i).length; }

  /** Advances the run by one frame and records it. */
  step(): void {
    if (this.done) return;
    const dt = 1 / FPS;
    const flying = this.flying;
    if (flying) {
      this.vy += (this.held ? SHIP_THRUST : -SHIP_GRAVITY) * dt;
      this.vy = Math.max(-SHIP_MAX_VY, Math.min(SHIP_MAX_VY, this.vy));
    } else {
      this.vy -= GRAVITY * dt;
    }
    this.y += this.vy * dt;
    if (this.y <= 0) { this.y = 0; this.vy = 0; }
    if (flying && this.y > SHIP_CEIL) { this.y = SHIP_CEIL; this.vy = Math.min(0, this.vy); }
    if (this.grace > 0) this.grace--;

    if (!this.grace) {
      const now = this.frame / FPS;
      for (const h of this.level.hazards) {
        const x = RUNNER_X + (h.t - now) * SPEED;
        // The collider is inset from the drawn spike, so a late landing or an early take-off still reads as a clear.
        if (Math.abs(x - RUNNER_X) > HIT_R + (h.w * (1 - HIT_INSET_W)) / 2) continue;
        const bottom = h.y0 ?? 0;
        const hit = h.kind === 'float'
          // A floating block is hit if the ball's own band overlaps it at all.
          ? this.y < bottom + h.h - 8 && this.y + 2 * RUNNER_R - 8 > bottom
          : this.y <= clearHeight(h); // high enough to clear a ground hazard
        if (!hit) continue;
        this.crashes.push({ frame: this.frame, racer: this.current });
        this.grace = GRACE;
        this.vy = 700; // a little hop, so the hand-off reads as a hand-off
        this.current = (this.current + 1) % this.n;
        break;
      }
    }

    const k = (this.frame * this.n + this.current) * 3;
    this.pos[k] = RUNNER_X;
    this.pos[k + 1] = GROUND_Y - RUNNER_R - this.y;
    this.pos[k + 2] = 0;
    this.leader[this.frame] = this.current;
    this.frame++;
  }

  /** What the exporter and the mixer need: whoever holds the mic at the end is the one who sings it out. */
  recording(): Recording {
    return {
      fps: FPS,
      frames: this.frames,
      n: this.n,
      pos: this.pos,
      leader: this.leader,
      winner: this.winner,
      winnerFrame: this.frames - 1,
    };
  }
}

/** A finished run as plain data: the worker can send it, and the renderer only needs these fields. */
export interface OnbeatRunData {
  fps: number;
  frames: number;
  n: number;
  pos: Float32Array;
  leader: Int16Array;
  crashes: Crash[];
  winner: number;
}

/** The class's fields without its methods, for crossing the worker boundary. */
export const runData = (run: OnbeatRun): OnbeatRunData => ({
  fps: run.fps, frames: run.frames, n: run.n, pos: run.pos, leader: run.leader, crashes: run.crashes, winner: run.winner,
});

/** The recording contract, from either the live class or a run that came back from the worker. */
export const recordingOf = (run: OnbeatRunData): Recording => ({
  fps: run.fps, frames: run.frames, n: run.n, pos: run.pos, leader: run.leader,
  winner: run.winner, winnerFrame: run.frames - 1,
});

export interface OnbeatOptions {
  grid: BeatGrid;
  seconds: number;
  /** starting level settings; the seed is what the winner search re-rolls from */
  level: LevelOptions;
  racers: number;
  skill: number;
  /** racer that must be holding the mic at the end, or -1 for a fair run */
  rigWinner: number;
}

export interface OnbeatBuild {
  level: Level;
  run: OnbeatRun;
  riggedOk: boolean;
  attempts: number;
}

/** Seconds the winner has held the mic for, at the end of the run. */
const holdFrames = (run: OnbeatRun): number => {
  let f = run.frames - 1;
  while (f > 0 && run.leader[f - 1] === run.winner) f--;
  return run.frames - f;
};

/**
 * Builds a level and autoplays it. Picking a winner re-rolls level seeds until the bot's last hand-off leaves that
 * character on the mic, preferring a run where they have it for long enough to read as the ending — the same contract
 * the marble race offers, where "Winner" re-rolls until an honest race produces your pick.
 */
export function buildOnbeat(o: OnbeatOptions, onProgress?: ProgressFn): OnbeatBuild {
  const rigged = o.rigWinner >= 0;
  const attempts = rigged ? 80 : 1;
  let fallback: OnbeatBuild | null = null;

  for (let a = 0; a < attempts; a++) {
    onProgress?.({
      message: rigged ? 'Searching for a run where your pick holds the mic' : 'Charting the level',
      attempt: a + 1, total: attempts,
    } satisfies BuildProgress);
    const seed = o.level.seed + a * 31;
    const level = buildLevel(o.grid, o.seconds, { ...o.level, seed });
    const run = autoplay(level, o.racers, { skill: o.skill, seed });
    // A fair run has nothing to honour, so it is always the answer; a rigged one has to actually end with the pick.
    const result: OnbeatBuild = { level, run, riggedOk: rigged ? run.winner === o.rigWinner : true, attempts: a + 1 };
    if (!rigged) return result;
    if (run.winner !== o.rigWinner) continue;
    if (holdFrames(run) >= run.frames * 0.2) return result;
    if (!fallback || holdFrames(fallback.run) < holdFrames(run)) fallback = result;
  }
  if (fallback) return fallback;

  // Nobody could be rigged (a perfect bot never hands the mic over, for one), so run the base seed honestly.
  const level = buildLevel(o.grid, o.seconds, o.level);
  return { level, run: autoplay(level, o.racers, { skill: o.skill, seed: o.level.seed }), riggedOk: false, attempts };
}
