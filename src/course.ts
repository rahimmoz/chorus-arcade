import type { Rng } from './rng';

export const WORLD_W = 1080;
export const VIEW_H = 1920;
export const MARBLE_R = 38;

export type Obstacle =
  | { kind: 'peg'; x: number; y: number; r: number }
  | { kind: 'bumper'; x: number; y: number; r: number }
  | { kind: 'spring'; x: number; y: number; r: number }
  | { kind: 'bar'; x: number; y: number; w: number; h: number; angle: number }
  | { kind: 'spinner'; x: number; y: number; w: number; h: number; angle: number; speed: number }
  | { kind: 'slider'; x: number; y: number; w: number; h: number; amp: number; speed: number; phase: number };

export type Slider = Extract<Obstacle, { kind: 'slider' }>;

const TAU = Math.PI * 2;

/**
 * Where a sliding wall is at `t` seconds. The sim moves the physics body with this and the renderer draws with it,
 * so the wall a marble bounced off is the wall on screen.
 */
export const sliderX = (ob: Slider, t: number): number => ob.x + ob.amp * Math.sin(TAU * ob.speed * t + ob.phase);

export interface Course {
  obstacles: Obstacle[];
  spawnY: number;
  finishY: number;
  floorY: number;
}

type Section = (rng: Rng, y: number, out: Obstacle[]) => number; // returns section height

const pegs: Section = (rng, y, out) => {
  const rows = 4, gap = 150, off = rng.range(0, 40);
  for (let r = 0; r < rows; r++) {
    const shift = r % 2 ? gap / 2 : 0;
    for (let x = 90 + shift + off; x < WORLD_W - 60; x += gap)
      out.push({ kind: 'peg', x, y: y + 80 + r * 130, r: 16 });
  }
  return 640;
};

const zigzag: Section = (rng, y, out) => {
  let side = rng.sign();
  const len = WORLD_W - 330, tilt = 0.2;
  for (let i = 0; i < 3; i++) {
    const cx = side < 0 ? len / 2 : WORLD_W - len / 2;
    out.push({ kind: 'bar', x: cx, y: y + 120 + i * 290, w: len, h: 22, angle: -side * tilt });
    side = -side as 1 | -1;
  }
  return 1000;
};

const spinners: Section = (rng, y, out) => {
  const s = rng.sign();
  out.push({ kind: 'spinner', x: WORLD_W * 0.3, y: y + 220, w: 360, h: 20, angle: 0, speed: 1.7 * s });
  out.push({ kind: 'spinner', x: WORLD_W * 0.7, y: y + 220, w: 360, h: 20, angle: 1.2, speed: -1.7 * s });
  out.push({ kind: 'peg', x: WORLD_W * 0.5, y: y + 420, r: 20 });
  return 600;
};

const funnel: Section = (rng, y, out) => {
  const gap = 190, cx = WORLD_W / 2 + rng.range(-160, 160), tilt = 0.45;
  const lw = cx - gap / 2, rw = WORLD_W - cx - gap / 2;
  out.push({ kind: 'bar', x: lw / 2, y: y + 140, w: lw / Math.cos(tilt), h: 22, angle: tilt });
  out.push({ kind: 'bar', x: WORLD_W - rw / 2, y: y + 140, w: rw / Math.cos(tilt), h: 22, angle: -tilt });
  return 420;
};

const bumpers: Section = (rng, y, out) => {
  for (let i = 0; i < 5; i++)
    out.push({ kind: 'bumper', x: rng.range(140, WORLD_W - 140), y: y + 90 + i * 100, r: rng.range(34, 48) });
  return 640;
};

/** Two crossed bars turning around a hub: four arms, so the pack has to thread a moving gap. */
const windmill: Section = (rng, y, out) => {
  const cx = WORLD_W / 2 + rng.range(-120, 120), cy = y + 230;
  const speed = rng.sign() * rng.range(0.8, 1.3);
  for (let k = 0; k < 2; k++) out.push({ kind: 'spinner', x: cx, y: cy, w: 470, h: 26, angle: (k * Math.PI) / 2, speed });
  out.push({ kind: 'peg', x: cx, y: cy, r: 24 });
  return 620;
};

/** Walls that sweep side to side, so the open side changes while the field is falling through it. */
const sliders: Section = (rng, y, out) => {
  const dir = rng.sign();
  const amp = rng.range(150, 210);
  for (let i = 0; i < 2; i++) {
    out.push({
      kind: 'slider', x: WORLD_W / 2, y: y + 150 + i * 290,
      w: 520, h: 26, amp, speed: dir * 0.55 * (i ? -1 : 1), phase: i * 1.6,
    });
  }
  return 760;
};

/** Launch pads: a marble that lands on one comes back with more than it brought. */
const springs: Section = (rng, y, out) => {
  for (let i = 0; i < 3; i++) out.push({ kind: 'spring', x: rng.range(150, WORLD_W - 150), y: y + 130 + i * 180, r: 46 });
  return 640;
};

const SECTIONS: Section[] = [pegs, zigzag, spinners, funnel, bumpers, windmill, sliders, springs];

export function makeCourse(rng: Rng, sections: number): Course {
  const obstacles: Obstacle[] = [];
  // Opening hopper: gathers the field into one pack so the start is dramatic.
  let y = 560;
  const gap = 200, tilt = 0.4;
  const w = (WORLD_W / 2 - gap / 2) / Math.cos(tilt);
  obstacles.push({ kind: 'bar', x: (WORLD_W / 2 - gap / 2) / 2, y, w, h: 22, angle: tilt });
  obstacles.push({ kind: 'bar', x: WORLD_W - (WORLD_W / 2 - gap / 2) / 2, y, w, h: 22, angle: -tilt });
  y += 260;
  let last = -1;
  for (let i = 0; i < sections; i++) {
    let k = Math.floor(rng.next() * SECTIONS.length);
    if (k === last) k = (k + 1) % SECTIONS.length;
    last = k;
    y += SECTIONS[k](rng, y, obstacles);
  }
  return { obstacles, spawnY: 120, finishY: y + 160, floorY: y + 560 };
}
