import Matter from 'matter-js';
import type { BuildProgress, ProgressFn } from './buildProgress';
import { rng } from './rng';
import { MARBLE_R, VIEW_H, WORLD_W, makeCourse, sliderX, type Course, type Slider } from './course';
import type { Recording } from './recording';

const { Engine, Bodies, Body, Composite } = Matter;
export const FPS = 60;

/** A marble race: the shared recording, plus the course and camera only this game needs. */
export interface Race extends Recording {
  seed: number;
  /** world y of the camera's top edge on each frame */
  camY: Float32Array;
  course: Course;
  gravity: number;
}

export interface BakeOptions {
  seed: number;
  racers: number;
  seconds: number;
  gravity: number;
  sections: number;
}

/** Runs the whole race up front and records it. Rendering and audio just replay the recording. */
export function bake(o: BakeOptions): Race {
  const frames = Math.round(o.seconds * FPS);
  const n = o.racers;
  const course = makeCourse(rng(o.seed * 7919 + 13), o.sections);
  const spawn = rng(o.seed * 104729 + 7);

  const engine = Engine.create({ gravity: { x: 0, y: o.gravity } });
  const world = engine.world;
  const wallOpts = { isStatic: true, friction: 0, restitution: 0.3 };
  const H = course.floorY + 400;
  Composite.add(world, [
    Bodies.rectangle(-40, H / 2, 80, H, wallOpts),
    Bodies.rectangle(WORLD_W + 40, H / 2, 80, H, wallOpts),
    Bodies.rectangle(WORLD_W / 2, course.floorY + 40, WORLD_W, 80, wallOpts),
  ]);

  const spinners: { body: Matter.Body; a0: number; speed: number }[] = [];
  const sliders: { ob: Slider; body: Matter.Body }[] = [];
  for (const ob of course.obstacles) {
    if (ob.kind === 'peg') Composite.add(world, Bodies.circle(ob.x, ob.y, ob.r, { isStatic: true, restitution: 0.5 }));
    else if (ob.kind === 'bumper') Composite.add(world, Bodies.circle(ob.x, ob.y, ob.r, { isStatic: true, restitution: 1 }));
    // A spring gives back more speed than it takes: restitution above 1 is the whole point of the pad.
    else if (ob.kind === 'spring') Composite.add(world, Bodies.circle(ob.x, ob.y, ob.r, { isStatic: true, restitution: 1.25, friction: 0 }));
    else if (ob.kind === 'slider') {
      const body = Bodies.rectangle(ob.x, ob.y, ob.w, ob.h, { isStatic: true, friction: 0.02, restitution: 0.4 });
      Composite.add(world, body);
      sliders.push({ ob, body });
    } else {
      const body = Bodies.rectangle(ob.x, ob.y, ob.w, ob.h, { isStatic: true, angle: ob.angle, friction: 0.02, restitution: 0.4 });
      Composite.add(world, body);
      if (ob.kind === 'spinner') spinners.push({ body, a0: ob.angle, speed: ob.speed });
    }
  }

  // Spawn in a loose grid above the hopper.
  const cols = Math.min(n, 5);
  const marbles: Matter.Body[] = [];
  for (let i = 0; i < n; i++) {
    const c = i % cols, r = Math.floor(i / cols);
    const x = WORLD_W / 2 + (c - (cols - 1) / 2) * (MARBLE_R * 2.6) + spawn.range(-8, 8);
    const y = course.spawnY + r * (MARBLE_R * 2.6) + spawn.range(-8, 8);
    const b = Bodies.circle(x, y, MARBLE_R, { restitution: 0.55, friction: 0.005, frictionAir: 0.0008, density: 0.002 });
    marbles.push(b);
  }
  // Shuffle so lane order is seed-dependent, not racer-order-dependent.
  for (let i = marbles.length - 1; i > 0; i--) {
    const j = Math.floor(spawn.next() * (i + 1));
    const a = marbles[i].position, b = marbles[j].position;
    Body.setPosition(marbles[i], { x: b.x, y: b.y });
    Body.setPosition(marbles[j], { x: a.x, y: a.y });
  }
  Composite.add(world, marbles);

  const pos = new Float32Array(frames * n * 3);
  const leader = new Int16Array(frames);
  const camY = new Float32Array(frames);
  let winner = -1, winnerFrame = -1, cur = 0, lastSwitch = -99, cam = 0;
  const finished = new Array<boolean>(n).fill(false);
  const anchor = marbles.map((m) => ({ x: m.position.x, y: m.position.y }));
  const maxCam = Math.max(0, course.floorY + 80 - VIEW_H);

  for (let f = 0; f < frames; f++) {
    for (let s = 0; s < 2; s++) {
      const t = (f + s / 2) / FPS;
      for (const sp of spinners) Body.setAngle(sp.body, sp.a0 + sp.speed * t);
      for (const sl of sliders) Body.setPosition(sl.body, { x: sliderX(sl.ob, t), y: sl.ob.y });
      Engine.update(engine, 1000 / FPS / 2);
    }

    // Anti-stuck: if a marble hasn't travelled 8px in 1.5s, give it a deterministic shove.
    if (f % 90 === 89) {
      marbles.forEach((m, i) => {
        if (finished[i]) return;
        if (Math.hypot(m.position.x - anchor[i].x, m.position.y - anchor[i].y) < 8) {
          Body.applyForce(m, m.position, { x: spawn.range(-0.02, 0.02), y: -0.02 });
        }
        anchor[i] = { x: m.position.x, y: m.position.y };
      });
    }

    marbles.forEach((m, i) => {
      const k = (f * n + i) * 3;
      pos[k] = m.position.x; pos[k + 1] = m.position.y; pos[k + 2] = m.angle;
      if (!finished[i] && m.position.y > course.finishY) {
        finished[i] = true;
        if (winner < 0) { winner = i; winnerFrame = f; }
      }
    });

    // Leader = furthest down the course. Hysteresis stops the voice flickering between near-tied marbles.
    if (winner >= 0) cur = winner;
    else {
      let best = 0;
      for (let i = 1; i < n; i++) if (marbles[i].position.y > marbles[best].position.y) best = i;
      if (best !== cur && marbles[best].position.y - marbles[cur].position.y > 18 && f - lastSwitch >= 12) {
        cur = best; lastSwitch = f;
      }
    }
    leader[f] = cur;

    const target = Math.min(maxCam, Math.max(0, marbles[cur].position.y - VIEW_H * 0.42));
    cam += (target - cam) * 0.12;
    camY[f] = cam;
  }
  return { seed: o.seed, fps: FPS, frames, n, pos, leader, camY, winner, winnerFrame, course, gravity: o.gravity };
}

export interface BuildOptions {
  racers: number;
  seconds: number;
  seed: number;
  /** racer index that must win, or -1 for a fair race */
  rigWinner: number;
}
export interface BuildResult { race: Race; riggedOk: boolean; attempts: number }

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

/**
 * 1. Size the course for the clip length and tune gravity so the winner lands near the end.
 * 2. If a winner was requested, re-roll seeds until an honest run produces it.
 */
export async function buildRace(o: BuildOptions, onProgress?: ProgressFn): Promise<BuildResult> {
  const sections = Math.max(3, Math.round(o.seconds / SECONDS_PER_SECTION));
  const target = o.seconds * 0.88 * FPS;
  let g = 1;
  onProgress?.({ message: 'Baking the race' } satisfies BuildProgress);
  let race = bake({ seed: o.seed, racers: o.racers, seconds: o.seconds, gravity: g, sections });
  for (let i = 0; i < 4; i++) {
    const t = race.winnerFrame < 0 ? o.seconds * FPS * 1.4 : race.winnerFrame;
    const ratio = t / target;
    if (Math.abs(ratio - 1) < 0.08) break;
    g = Math.min(3, Math.max(0.35, g * Math.pow(ratio, 1.6)));
    onProgress?.({ message: 'Tuning course speed', attempt: i + 1, total: 4 } satisfies BuildProgress);
    await tick();
    race = bake({ seed: o.seed, racers: o.racers, seconds: o.seconds, gravity: g, sections });
  }
  // A race nobody finishes makes a bad video: re-roll with a slightly faster course until someone does.
  for (let a = 1; race.winner < 0 && a <= 10; a++) {
    onProgress?.({ message: 'Re-rolling a race nobody finished', attempt: a, total: 10 } satisfies BuildProgress);
    await tick();
    g = Math.min(3, g * 1.15);
    race = bake({ seed: o.seed + a * 17, racers: o.racers, seconds: o.seconds, gravity: g, sections });
  }
  if (o.rigWinner < 0 || race.winner === o.rigWinner) return { race, riggedOk: true, attempts: 1 };

  // Prefer a run where the winner crosses the line late enough to fill the clip.
  let fallback: Race | null = null;
  for (let a = 2; a <= 80; a++) {
    onProgress?.({ message: 'Searching for a run where your pick wins', attempt: a, total: 80 } satisfies BuildProgress);
    await tick();
    const r = bake({ seed: o.seed + a * 31, racers: o.racers, seconds: o.seconds, gravity: g, sections });
    if (r.winner !== o.rigWinner) continue;
    fallback ??= r;
    if (r.winnerFrame > r.frames * 0.6 && r.winnerFrame < r.frames * 0.97) return { race: r, riggedOk: true, attempts: a };
  }
  if (fallback) return { race: fallback, riggedOk: true, attempts: 80 };
  return { race, riggedOk: false, attempts: 80 };
}

/** Tuned with scripts/simtest.ts: roughly how many seconds of racing one course section takes. */
export const SECONDS_PER_SECTION = 2.8;
