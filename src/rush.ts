import type { BeatGrid } from './beat';
import type { ProgressFn } from './buildProgress';
import type { Recording } from './recording';
import { rng } from './rng';

/**
 * Rush: a bullet-heaven arena where everything spawns on the beat. The whole lineup orbits the arena, each orb
 * auto-firing at the nearest thing that spawned, and the mic changes hands every few beats — so the soundtrack is a
 * relay. A touch costs a heart; losing the last one puts that dancer out and hands the mic on. Whoever is holding it
 * when the clip ends sings it out.
 *
 * Everything is pure numbers, and the recording carries the whole fight: an enemy is a spawn point plus the turning
 * points it aimed at, so the sim and the renderer walk the same path and the replay is exact.
 */
export const FPS = 60;
export const WORLD_W = 1080;
export const WORLD_H = 1920;
/** The dance floor of a bullet heaven: an ellipse the orbs dodge inside. */
export const ARENA = { cx: WORLD_W / 2, cy: 1060, rx: 400, ry: 560 };
export const RACER_R = 24;
export const ENEMY_R = 17;
/** Shots travel this many px per frame and live this many frames. */
export const SHOT_SPEED = 16;
export const SHOT_LIFE = 42;
const FIRE_EVERY = 18;
export const MAX_HP = 4;
/** Frames of mercy after a touch, so one enemy cannot drain a whole heart bar. */
const INVULN = 40;
const PASS_BEATS = 3;
const SPEED = 2.9;
/** Hard caps, so a long clip on the busiest pressure cannot grow the recording without limit. */
const MAX_ENEMIES = 56;
/**
 * A 60 s clip keeps the same wave but a lower ceiling: twice the runtime lets the swarm pile up against the hard cap,
 * after which contact stops being avoidable and most of the crew goes out in the second half. Capping the live swarm
 * lower gives the orbs room to break contact, so a near-wipe stays rare at 60 s.
 */
export const MAX_ENEMIES_LONG_CLIP = 40;
const LONG_CLIP_SECONDS = 45;
const MAX_LIVE_BULLETS = 80;
/** How many times an enemy may re-aim before it just keeps going straight. */
const MAX_TURNS = 40;

/**
 * The arena's own hazard. The open floor is the classic run; the pulse grid leaves a mark on the floor on a beat,
 * warns for two more, then detonates — the sim touches whoever is still standing on it and the renderer draws both
 * the warning and the blast.
 */
export type Arena = 'open' | 'pulse';
export const ARENAS: { id: Arena; label: string; blurb: string }[] = [
  { id: 'open', label: 'Open floor', blurb: 'the swarm is the only hazard' },
  { id: 'pulse', label: 'Pulse grid', blurb: 'beat marks telegraph, then blow' },
];
/** The blast radius of a pulse mark, recorded on every bolt so the renderer draws the radius the sim used. */
const PULSE_R = 140;
/** A mark is left on every sixth beat, and blows two beats later. */
const PULSE_EVERY_BEATS = 6;
const PULSE_WARN_BEATS = 2;

/** One pulse mark: left on `frame`, named on the floor until `fire`, then a blast of radius `r`. */
export interface RushBolt {
  frame: number;
  fire: number;
  x: number;
  y: number;
  r: number;
  /** the dancers the blast actually caught */
  hits: number[];
}

export type Pressure = 'chill' | 'rush' | 'swarm' | 'gauntlet';

export const PRESSURES: { id: Pressure; label: string; blurb: string }[] = [
  { id: 'chill', label: 'Chill', blurb: 'a slow trickle, room to breathe' },
  { id: 'rush', label: 'Rush', blurb: 'a wave on every beat' },
  { id: 'swarm', label: 'Swarm', blurb: 'the same wave, and fast' },
  { id: 'gauntlet', label: 'Gauntlet', blurb: 'the widest wave, slowed to a crawl' },
];

// The default wave is wide but slow: five crawlers a beat cross the floor often enough that hearts come off in every
// clip, while a slower crawl leaves room to break contact, so losing a dancer stays the exception.
const SPREAD: Record<Pressure, number> = { chill: 1, rush: 5, swarm: 5, gauntlet: 8 };
const SPAWN_EVERY_BEATS: Record<Pressure, number> = { chill: 2, rush: 1, swarm: 1, gauntlet: 1 };
const ENEMY_SPEED: Record<Pressure, number> = { chill: 2, rush: 2, swarm: 3.3, gauntlet: 1.5 };

/** A turning point: the enemy reached here, then aimed somewhere new. */
export interface RushWaypoint {
  frame: number;
  x: number;
  y: number;
}

/** A spawn: it walks its `path` at `speed` px a frame, re-aiming whenever it reaches the last point. */
export interface RushEnemy {
  born: number;
  speed: number;
  hp: number;
  brute: boolean;
  /** frame it was destroyed on, or -1 while it is still there */
  died: number;
  path: RushWaypoint[];
  /** total length of the path so far, so the replay can walk it without re-deriving anything */
  reach: number;
}

/** One bullet: a straight line from `x,y` along `dx,dy`, alive from `frame` to `end`. */
export interface RushShot {
  frame: number;
  x: number;
  y: number;
  dx: number;
  dy: number;
  who: number;
  end: number;
}

/** A touch that cost a heart. */
export interface RushHit {
  frame: number;
  who: number;
  x: number;
  y: number;
}

/** A dancer losing their last heart. */
export interface RushOut {
  frame: number;
  who: number;
}

/** A baked clip: the shared recording plus the swarm, the shots and the beats the renderer replays. */
export interface Rush extends Recording {
  seed: number;
  seconds: number;
  pressure: Pressure;
  arena: Arena;
  beats: Float32Array;
  enemies: RushEnemy[];
  shots: RushShot[];
  hits: RushHit[];
  outs: RushOut[];
  bolts: RushBolt[];
  kills: number;
}

export interface RushOptions {
  seed: number;
  racers: number;
  seconds: number;
  grid: BeatGrid;
  pressure: Pressure;
  /** Defaults to the open floor, so existing options bake the same run. */
  arena?: Arena;
}

const TAU = Math.PI * 2;

/**
 * Where an enemy is on frame `f`: walk its path by the distance it has covered since spawning. The sim and the
 * renderer both call this, so what is drawn is exactly what was simulated.
 */
export function enemyPoint(e: RushEnemy, f: number): { x: number; y: number } {
  const path = e.path;
  if (!path.length) return { x: ARENA.cx, y: ARENA.cy };
  let d = Math.max(0, (f - e.born) * e.speed);
  for (let k = 1; k < path.length; k++) {
    const a = path[k - 1]!, b = path[k]!;
    const seg = Math.hypot(b.x - a.x, b.y - a.y);
    if (d <= seg) {
      const t = seg > 0 ? d / seg : 0;
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    }
    d -= seg;
  }
  const last = path[path.length - 1]!;
  return { x: last.x, y: last.y };
}

/** Where a bullet is on frame `f`. */
export function shotPoint(s: RushShot, f: number): { x: number; y: number } {
  const t = Math.max(0, f - s.frame);
  return { x: s.x + s.dx * SHOT_SPEED * t, y: s.y + s.dy * SHOT_SPEED * t };
}

/** Clamps a point inside the arena ellipse, with a little margin so an orb never clips the rim. */
function clampArena(x: number, y: number): { x: number; y: number } {
  const rx = ARENA.rx - RACER_R - 6, ry = ARENA.ry - RACER_R - 6;
  const dx = (x - ARENA.cx) / rx, dy = (y - ARENA.cy) / ry;
  const d = Math.hypot(dx, dy);
  if (d <= 1) return { x, y };
  return { x: ARENA.cx + (dx / d) * rx, y: ARENA.cy + (dy / d) * ry };
}

/**
 * Keeps a pulse warning pad entirely on the floor: the mark is pulled towards the centre until a circle of its blast
 * radius fits inside the arena ellipse. The floor's inward offset is not itself an ellipse, so this tests the pad's
 * rim directly and halves the pull a fixed number of times — deterministic, so the seeded run never changes.
 */
function fitPad(x: number, y: number, r: number): { x: number; y: number } {
  const dx = x - ARENA.cx, dy = y - ARENA.cy;
  const fits = (s: number): boolean => {
    for (let k = 0; k < 64; k++) {
      const a = (k / 64) * TAU;
      const px = dx * s + Math.cos(a) * r, py = dy * s + Math.sin(a) * r;
      if (Math.hypot(px / ARENA.rx, py / ARENA.ry) > 1) return false;
    }
    return true;
  };
  if (fits(1)) return { x, y };
  let lo = 0, hi = 1;
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2;
    if (fits(mid)) lo = mid; else hi = mid;
  }
  return { x: ARENA.cx + dx * lo, y: ARENA.cy + dy * lo };
}

/** Runs the whole clip up front and records it, so the preview and the export replay the same frames. */
export function bakeRush(o: RushOptions): Rush {
  const frames = Math.max(1, Math.round(o.seconds * FPS));
  const n = Math.max(1, Math.min(12, o.racers));
  const arena = o.arena ?? 'open';
  const r = rng((o.seed >>> 0) * 2654435761 + 7);

  const beats = [...new Set(
    Array.from(o.grid.beats).map((t) => Math.round(t * FPS)).filter((f) => f >= 0 && f < frames),
  )].sort((a, b) => a - b);
  const beatIndex = new Map<number, number>();
  beats.forEach((f, k) => beatIndex.set(f, k));

  const x = new Float32Array(n), y = new Float32Array(n), face = new Float32Array(n);
  const hp = new Int8Array(n).fill(MAX_HP);
  const invuln = new Int32Array(n);
  const home = new Float32Array(n), wobble = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    home[i] = (i / n) * TAU + 0.4;
    wobble[i] = r.next() * TAU;
    x[i] = ARENA.cx + Math.cos(home[i]!) * ARENA.rx * 0.55;
    y[i] = ARENA.cy + Math.sin(home[i]!) * ARENA.ry * 0.55;
    face[i] = -Math.PI / 2;
  }

  const enemies: RushEnemy[] = [];
  const shots: RushShot[] = [];
  const hits: RushHit[] = [];
  const outs: RushOut[] = [];
  const bolts: RushBolt[] = [];
  const pos = new Float32Array(frames * n * 3);
  const leader = new Int16Array(frames);
  let kills = 0;

  const living = (): number[] => {
    const list: number[] = [];
    for (let i = 0; i < n; i++) if (hp[i]! > 0) list.push(i);
    return list;
  };
  let holder = Math.floor(r.next() * n);
  if (hp[holder]! <= 0) holder = 0;

  /** Hands the mic to the next dancer still in the arena; with nobody left it stays where it was. */
  const passMic = (from: number): void => {
    const list = living();
    if (!list.length) return;
    const at = list.indexOf(from);
    holder = at < 0 ? list[0]! : list[(at + 1) % list.length]!;
  };

  /** One heart off a dancer: the touch, then the knockout and mic hand-on that follow. */
  const hurt = (i: number, f: number): void => {
    hp[i] = hp[i]! - 1;
    invuln[i] = f + INVULN;
    hits.push({ frame: f, who: i, x: x[i]!, y: y[i]! });
    if (hp[i]! <= 0) {
      outs.push({ frame: f, who: i });
      if (holder === i) passMic(i);
    }
  };

  for (let f = 0; f < frames; f++) {
    const beat = beatIndex.get(f);
    const alive = living();

    // Everything spawns on the beat: a ring of targets aimed at whoever was standing where the swarm appeared.
    if (beat !== undefined && beat >= 2 && beat % SPAWN_EVERY_BEATS[o.pressure] === 0 && alive.length) {
      const live = enemies.reduce((count, e) => count + (e.died < 0 ? 1 : 0), 0);
      const cap = o.pressure === 'rush' && o.seconds > LONG_CLIP_SECONDS ? MAX_ENEMIES_LONG_CLIP : MAX_ENEMIES;
      const want = Math.min(SPREAD[o.pressure], cap - live);
      for (let k = 0; k < want; k++) {
        const a = r.next() * TAU;
        const target = alive[(beat + k) % alive.length]!;
        const brute = r.next() < 0.16;
        const edge = { x: ARENA.cx + Math.cos(a) * (ARENA.rx + 80), y: ARENA.cy + Math.sin(a) * (ARENA.ry + 80) };
        enemies.push({
          born: f,
          speed: ENEMY_SPEED[o.pressure] * (brute ? 0.72 : 1),
          hp: brute ? 4 : 2,
          brute,
          died: -1,
          path: [{ frame: f, x: edge.x, y: edge.y }],
          reach: 0,
        });
        // The first aim is a little off the target, so a spawn does not read as a guaranteed hit.
        const aim = { x: x[target]! + (r.next() - 0.5) * 90, y: y[target]! + (r.next() - 0.5) * 90 };
        const e = enemies[enemies.length - 1]!;
        e.path.push({ frame: f, x: aim.x, y: aim.y });
        e.reach = Math.hypot(aim.x - edge.x, aim.y - edge.y);
      }
    }

    // The pulse grid: a mark lands on the floor on a beat and warns for the next two before it blows. It is aimed
    // near a dancer rather than on top of them, so the warning is a chance to drift out of the blast, and the pad is
    // fitted inside the floor, so no part of the warning hangs over the rim.
    if (arena === 'pulse' && beat !== undefined && beat >= PULSE_EVERY_BEATS
      && beat % PULSE_EVERY_BEATS === 0 && alive.length > 1) {
      const fire = beats[beat + PULSE_WARN_BEATS];
      if (fire !== undefined && fire < frames) {
        const target = alive[Math.floor(r.next() * alive.length)]!;
        const spot = fitPad(x[target]! + r.range(-240, 240), y[target]! + r.range(-240, 240), PULSE_R);
        bolts.push({ frame: f, fire, x: spot.x, y: spot.y, r: PULSE_R, hits: [] });
      }
    }

    // The mic changes hands on the beat, so the relay is a constant trade of takes.
    if (beat !== undefined && beat > 0 && beat % PASS_BEATS === 0 && alive.length > 1) passMic(holder);

    // Every enemy's position this frame, computed once and shared by steering, firing and collisions.
    const swarm: { e: RushEnemy; p: { x: number; y: number } }[] = [];
    for (const e of enemies) if (e.died < 0) swarm.push({ e, p: enemyPoint(e, f) });

    // Every orb steers: away from the swarm, back towards its own spot on the ring, apart from its neighbours.
    for (const i of alive) {
      let ax = 0, ay = 0;
      for (const { p } of swarm) {
        const dx = x[i]! - p.x, dy = y[i]! - p.y, d = Math.hypot(dx, dy);
        if (d < 150 && d > 0.01) {
          const w = ((150 - d) / 150) ** 2 * 2.2;
          ax += (dx / d) * w;
          ay += (dy / d) * w;
        }
      }
      for (const j of alive) {
        if (j === i) continue;
        const dx = x[i]! - x[j]!, dy = y[i]! - y[j]!, d = Math.hypot(dx, dy);
        if (d < 110 && d > 0.01) { ax += (dx / d) * 0.9; ay += (dy / d) * 0.9; }
      }
      const hx = ARENA.cx + Math.cos(home[i]! + f * 0.002) * ARENA.rx * 0.5;
      const hy = ARENA.cy + Math.sin(home[i]! + f * 0.002) * ARENA.ry * 0.5;
      ax += (hx - x[i]!) * 0.004 + Math.cos(wobble[i]! + f * 0.04) * 0.35;
      ay += (hy - y[i]!) * 0.004 + Math.sin(wobble[i]! + f * 0.047) * 0.35;
      const len = Math.hypot(ax, ay) || 1;
      const next = clampArena(x[i]! + (ax / len) * SPEED, y[i]! + (ay / len) * SPEED);
      x[i] = next.x; y[i] = next.y;
    }

    // Auto-fire: every orb picks the nearest thing still standing and shoots it, staggered so the lane looks alive.
    for (const i of alive) {
      if ((f + i * 3) % FIRE_EVERY !== 0) continue;
      if (shots.reduce((live, s) => live + (s.end > f ? 1 : 0), 0) >= MAX_LIVE_BULLETS) break;
      let best: { x: number; y: number } | null = null, bestD = Infinity;
      for (const { p } of swarm) {
        const d = Math.hypot(p.x - x[i]!, p.y - y[i]!);
        if (d < bestD) { bestD = d; best = p; }
      }
      if (!best || bestD > 640) continue;
      const dx = best.x - x[i]!, dy = best.y - y[i]!, d = Math.hypot(dx, dy) || 1;
      face[i] = Math.atan2(dy, dx);
      shots.push({ frame: f, x: x[i]! + (dx / d) * RACER_R, y: y[i]! + (dy / d) * RACER_R, dx: dx / d, dy: dy / d, who: i, end: f + SHOT_LIFE });
    }

    // Bullets fly and land.
    for (const shot of shots) {
      if (shot.end <= f) continue;
      const p = shotPoint(shot, f);
      for (const { e, p: q } of swarm) {
        if (e.died >= 0) continue;
        if (Math.hypot(p.x - q.x, p.y - q.y) > ENEMY_R + 7) continue;
        e.hp--;
        shot.end = f;
        if (e.hp <= 0) { e.died = f; kills++; }
        break;
      }
    }

    // The swarm keeps coming: re-aim at whoever is nearest when it reaches its last turning point, then touch.
    for (const { e, p } of swarm) {
      const travelled = (f - e.born + 1) * e.speed;
      if (travelled >= e.reach - 0.5 && e.path.length < MAX_TURNS && alive.length) {
        let best = alive[0]!, bestD = Infinity;
        for (const i of alive) {
          const d = Math.hypot(x[i]! - p.x, y[i]! - p.y);
          if (d < bestD) { bestD = d; best = i; }
        }
        e.path.push({ frame: f, x: x[best]!, y: y[best]! });
        e.reach += Math.hypot(x[best]! - p.x, y[best]! - p.y);
      }

      if (e.died >= 0) continue; // a bullet finished it this frame
      for (const i of alive) {
        if (invuln[i]! > f) continue;
        if (Math.hypot(p.x - x[i]!, p.y - y[i]!) > ENEMY_R + RACER_R) continue;
        // The last one holding the mic cannot be knocked out; the enemy just breaks on them.
        if (alive.length === 1) { e.died = f; break; }
        e.died = f;
        hurt(i, f);
        break;
      }
    }

    // A mark whose warning has run out detonates: anyone left standing on it loses a heart.
    for (const bolt of bolts) {
      if (bolt.fire !== f) continue;
      for (const i of living()) {
        if (invuln[i]! > f) continue;
        if (Math.hypot(x[i]! - bolt.x, y[i]! - bolt.y) > bolt.r + RACER_R * 0.4) continue;
        if (living().length === 1) break; // the last one holding the mic survives the grid too
        bolt.hits.push(i);
        hurt(i, f);
      }
    }

    for (let i = 0; i < n; i++) {
      const k = (f * n + i) * 3;
      pos[k] = x[i]!;
      pos[k + 1] = y[i]!;
      pos[k + 2] = face[i]!;
    }
    leader[f] = holder;
  }

  let winnerFrame = frames - 1;
  while (winnerFrame > 0 && leader[winnerFrame - 1] === holder) winnerFrame--;

  return {
    seed: o.seed, fps: FPS, frames, n, pos, leader, winner: holder, winnerFrame,
    seconds: o.seconds, pressure: o.pressure, arena, beats: Float32Array.from(beats),
    enemies, shots, hits, outs, bolts, kills,
  };
}

export interface RushBuild { battle: Rush; riggedOk: boolean; attempts: number }

/**
 * Bakes a clip, and when a winner was picked, re-rolls seeds until an honest run ends with them on the mic — the same
 * contract the other games offer.
 */
export function buildRush(o: RushOptions & { rigWinner: number }, onProgress?: ProgressFn): RushBuild {
  const rigged = o.rigWinner >= 0 && o.rigWinner < o.racers;
  if (!rigged) {
    onProgress?.({ message: 'Spawning the swarm' });
    return { battle: bakeRush(o), riggedOk: true, attempts: 1 };
  }
  let fallback: RushBuild | null = null;
  for (let a = 0; a < 80; a++) {
    onProgress?.({ message: 'Searching for a run that ends with your pick on the mic', attempt: a + 1, total: 80 });
    const battle = bakeRush({ ...o, seed: o.seed + a * 31 });
    const result = { battle, riggedOk: true, attempts: a + 1 };
    if (battle.winner === o.rigWinner) return result;
    fallback ??= result;
  }
  return fallback ?? { battle: bakeRush(o), riggedOk: false, attempts: 80 };
}
