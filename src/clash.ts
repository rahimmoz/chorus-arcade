import type { BeatGrid } from './beat';
import type { ProgressFn } from './buildProgress';
import type { Recording } from './recording';
import { rng } from './rng';

/**
 * Mic Clash: a free-for-all in the ring. Every character in the lineup is an orb bouncing inside the circle, weapons
 * land on beats, and whoever lands the exchange takes the mic — so the `leader` track is a relay and the orb holding
 * it when the clip ends is the one who sings it out.
 *
 * Strikes also do damage, and the crew is thinned on a schedule that spans the clip: the ring gangs up on one fighter
 * at a time with real hits, from about a third of the way in to the start of the finish card, so a longer song simply
 * takes longer to empty the ring. Exactly one fighter is left standing, and that survivor — not whoever happened to
 * grab the mic early — wins and sings the outro. Pure maths on numbers, so a whole fight bakes headlessly.
 */
export const FPS = 60;
export const WORLD_W = 1080;
export const WORLD_H = 1920;
/** The ring every orb is trapped in. */
export const ARENA = { x: WORLD_W / 2, y: 980, r: 400 };
export const ORB_R = 46;
/** The post a pit venue raises in the middle of the ring: a real wall the orbs bounce off, not a paint job. */
export const PILLAR_R = 96;

/**
 * Where the fight happens. The open ring is the classic venue; the pit raises a post in the middle, so the floor is an
 * annulus and nobody can cross it — the sim collides with the post and the renderer draws the same post.
 */
export type Venue = 'ring' | 'pit';
export const VENUES: { id: Venue; label: string; blurb: string }[] = [
  { id: 'ring', label: 'The ring', blurb: 'open floor, the whole circle to fight in' },
  { id: 'pit', label: 'The pit', blurb: 'a raised post splits the floor in two' },
];
/** The floor bar in a quiet, short fight; real duels add a cushion from the fire the clip will throw. */
export const BASE_HP = 100;

/**
 * Every power a fighter can draw. Each one is a strike of its own: a reach, a damage number, and a drawn effect, so a
 * roster can mix a Kamehameha with a Rasengan and the ring reads at a glance which orb threw what.
 */
export type Weapon =
  | 'beam' | 'blade' | 'shield' | 'burst'
  | 'kamehameha' | 'rasengan' | 'chidori' | 'getsuga' | 'spiritgun'
  | 'hollow' | 'domain' | 'thunder' | 'water' | 'firefist'
  | 'gumgum' | 'detroit' | 'onepunch' | 'senbon';
export type WeaponMix =
  | 'anime' | 'balanced' | 'beams' | 'blades' | 'chaos'
  | 'energy' | 'brawl' | 'cursed' | 'slayers' | 'mashup';

export const WEAPONS: { id: Weapon; label: string; blurb: string }[] = [
  { id: 'beam', label: 'Beam', blurb: 'A clean shot across the ring' },
  { id: 'blade', label: 'Dash blade', blurb: 'Lunges in to cut' },
  { id: 'shield', label: 'Shield', blurb: 'Blocks a strike and steals the mic' },
  { id: 'burst', label: 'Shockwave', blurb: 'Punishes anyone close' },
  { id: 'kamehameha', label: 'Kamehameha', blurb: 'Dragon Ball · a charged wave from across the ring' },
  { id: 'rasengan', label: 'Rasengan', blurb: 'Naruto · a spiralling orb at point-blank range' },
  { id: 'chidori', label: 'Chidori', blurb: 'Naruto · a lightning dash that pierces' },
  { id: 'getsuga', label: 'Getsuga Tenshō', blurb: 'Bleach · a crescent slash of black and red' },
  { id: 'hollow', label: 'Hollow Purple', blurb: 'Jujutsu Kaisen · an imaginary mass that erases' },
  { id: 'domain', label: 'Domain Expansion', blurb: 'Jujutsu Kaisen · a barrier that cuts anyone inside' },
  { id: 'thunder', label: 'Thunder Breathing', blurb: 'Demon Slayer · a bolt-fast iai slash' },
  { id: 'water', label: 'Water Breathing', blurb: 'Demon Slayer · a curling water dragon' },
  { id: 'firefist', label: 'Fire Fist', blurb: 'One Piece · a fist wrapped in flame' },
  { id: 'gumgum', label: 'Gum-Gum Bazooka', blurb: 'One Piece · a stretched rubber punch' },
  { id: 'detroit', label: 'Detroit Smash', blurb: 'My Hero Academia · a smash that empties the air' },
  { id: 'onepunch', label: 'One Punch', blurb: 'One Punch Man · one hit, no argument' },
  { id: 'spiritgun', label: 'Spirit Gun', blurb: 'Yu Yu Hakusho · a bullet of spirit energy' },
  { id: 'senbon', label: 'Senbonzakura', blurb: 'Bleach · a storm of blade petals' },
];

export const WEAPON_MIXES: { id: WeaponMix; label: string; blurb: string }[] = [
  { id: 'anime', label: 'Anime all-stars', blurb: 'every power in the book' },
  { id: 'balanced', label: 'Balanced', blurb: 'the four core weapons' },
  { id: 'beams', label: 'Beams', blurb: 'long-range exchanges' },
  { id: 'blades', label: 'Blades', blurb: 'close-range lunges' },
  { id: 'chaos', label: 'Chaos', blurb: 'shockwaves everywhere' },
  { id: 'energy', label: 'Energy blasts', blurb: 'charged waves and spirit guns' },
  { id: 'brawl', label: 'Brawl', blurb: 'punches and point-blank powers' },
  { id: 'cursed', label: 'Cursed energy', blurb: 'domains, hollows and blade petals' },
  { id: 'slayers', label: 'Breathing styles', blurb: 'thunder, water and flame' },
  { id: 'mashup', label: 'Mashup', blurb: 'one of every school, off beat' },
];

/**
 * A crude chance a staged exchange lands, read off the power's reach: a cross-ring wave almost always connects, a
 * point-blank smash often swings at air. Used only to budget health, so long-range sets get bars that survive one.
 */
function landChance(w: Weapon): number {
  return Math.min(1, REACH[w] / 760);
}

/** Expected damage one staged exchange throws, averaged over a mix's powers. */
function poolDamage(pool: Weapon[]): number {
  return pool.reduce((sum, w) => sum + DAMAGE[w] * landChance(w), 0) / pool.length;
}

/** The weapons a mix draws from: a seeded pick per fighter, so a lineup can share one mix and still differ. */
const POOLS: Record<WeaponMix, Weapon[]> = {
  anime: [
    'kamehameha', 'rasengan', 'chidori', 'getsuga', 'spiritgun', 'hollow', 'domain',
    'thunder', 'water', 'firefist', 'gumgum', 'detroit', 'onepunch', 'senbon', 'beam', 'blade', 'shield', 'burst',
  ],
  balanced: ['beam', 'blade', 'shield', 'burst'],
  beams: ['beam', 'kamehameha', 'spiritgun', 'getsuga', 'hollow', 'shield'],
  blades: ['blade', 'chidori', 'thunder', 'shield'],
  chaos: ['burst', 'domain', 'onepunch', 'detroit', 'firefist', 'blade'],
  energy: ['kamehameha', 'getsuga', 'spiritgun', 'hollow', 'senbon'],
  brawl: ['rasengan', 'chidori', 'gumgum', 'detroit', 'onepunch', 'blade'],
  cursed: ['domain', 'hollow', 'senbon', 'getsuga', 'rasengan'],
  slayers: ['thunder', 'water', 'firefist', 'kamehameha'],
  // One power from each school: the ring's most unpredictable draw.
  mashup: ['kamehameha', 'rasengan', 'getsuga', 'domain', 'thunder', 'gumgum', 'detroit', 'spiritgun', 'burst'],
};

/** The powers a set can field, for the panel and the tests. */
export const poolFor = (mix: WeaponMix): readonly Weapon[] => POOLS[mix];

/** How far each weapon reaches, in px. */
const REACH: Record<Weapon, number> = {
  beam: 780, blade: 430, shield: 240, burst: 340,
  kamehameha: 820, rasengan: 280, chidori: 460, getsuga: 700, spiritgun: 800,
  hollow: 720, domain: 320, thunder: 430, water: 400, firefist: 520,
  gumgum: 470, detroit: 270, onepunch: 210, senbon: 650,
};
/** Base damage per weapon; a shield hits hardest of the core four because it only lands as a counter. */
const DAMAGE: Record<Weapon, number> = {
  beam: 12, blade: 18, shield: 26, burst: 22,
  kamehameha: 15, rasengan: 24, chidori: 21, getsuga: 18, spiritgun: 16,
  hollow: 28, domain: 26, thunder: 20, water: 17, firefist: 20,
  gumgum: 18, detroit: 24, onepunch: 34, senbon: 11,
};
/** Point-blank powers close the gap before they land; the rest strike where they stand. */
const LUNGE: Record<Weapon, number> = {
  beam: 260, blade: 560, shield: 260, burst: 260,
  kamehameha: 260, rasengan: 560, chidori: 560, getsuga: 260, spiritgun: 260,
  hollow: 260, domain: 260, thunder: 560, water: 260, firefist: 400,
  gumgum: 400, detroit: 560, onepunch: 560, senbon: 260,
};
/** The reach, damage and lunge of every power, so a test (or the panel) can read the roster. */
export const POWER_STATS: Record<Weapon, { reach: number; damage: number; lunge: number }> = Object.fromEntries(
  WEAPONS.map((w) => [w.id, { reach: REACH[w.id], damage: DAMAGE[w.id], lunge: LUNGE[w.id] }]),
) as Record<Weapon, { reach: number; damage: number; lunge: number }>;
const TAU = Math.PI * 2;
const DT = 1 / FPS;
/**
 * The bar is the base plus this much of the damage an average fighter can expect to eat over the clip. It is a display
 * budget: the elimination schedule decides who falls and when, and this keeps the bars big enough that a knockout never
 * lands in the opening seconds.
 */
const HEALTH_CUSHION = 1.1;
/** How long the survivor holds the mic at the end, so their take covers the finish card and the outro. */
const OUTRO_SECS = 1.8;

export interface Clash {
  frame: number;
  /** who attacked */
  from: number;
  /** who it was aimed at */
  to: number;
  kind: Weapon;
  hit: boolean;
  /** the defender's shield turned the strike into a steal */
  counter: boolean;
  /** health taken off the orb that lost the exchange */
  damage: number;
  /** this strike took the last of that orb's health */
  ko: boolean;
}

/** A baked fight: the shared recording plus weapons, exchanges and everyone's health, frame by frame. */
export interface Duel extends Recording {
  seed: number;
  seconds: number;
  weapons: Weapon[];
  clashes: Clash[];
  /** health of every orb on every frame: [(frame * n + i)] */
  hp: Float32Array;
  /** the bar every orb starts with in this duel, scaled to the clip and the headcount */
  maxHp: number;
  /** strikes landed on the beat grid, or at seeded random moments */
  onBeat: boolean;
  venue: Venue;
}

export interface DuelOptions {
  seed: number;
  racers: number;
  seconds: number;
  mix: WeaponMix;
  grid: BeatGrid;
  /** true: exchanges land on beats; false: seeded random timing */
  onBeat: boolean;
  /** Defaults to the open ring, so existing options fight the same duel. */
  venue?: Venue;
  /**
   * One chosen power per fighter, in lineup order. A null or missing entry draws that fighter's power from the set,
   * so a lineup can mix hand-picked powers with the set's own draw.
   */
  powers?: (Weapon | null)[];
}

interface Orb { x: number; y: number; vx: number; vy: number; a: number }

/** Keeps every standing orb outside the pit's post, reflecting it off the wall with a little damping. */
function clearPillar(orbs: Orb[], alive: boolean[]): void {
  const keep = PILLAR_R + ORB_R;
  for (let i = 0; i < orbs.length; i++) {
    if (!alive[i]) continue;
    const b = orbs[i]!;
    const dx = b.x - ARENA.x, dy = b.y - ARENA.y;
    const d = Math.hypot(dx, dy);
    if (d >= keep) continue;
    const nx = d > 1e-6 ? dx / d : 1, ny = d > 1e-6 ? dy / d : 0;
    b.x = ARENA.x + nx * keep;
    b.y = ARENA.y + ny * keep;
    const vn = b.vx * nx + b.vy * ny;
    if (vn < 0) {
      b.vx = (b.vx - 2 * vn * nx) * 0.9;
      b.vy = (b.vy - 2 * vn * ny) * 0.9;
    }
  }
}

/**
 * One frame of motion: a pull to the middle, a bounce off the ring, and equal-mass hits between orbs. A shattered orb
 * is skipped and frozen — it is rubble, so it must not keep nudging the fighters that are still standing. In the pit,
 * the middle post is one more wall: nothing standing may pass through it.
 */
function bounce(orbs: Orb[], alive: boolean[], venue: Venue): void {
  for (let i = 0; i < orbs.length; i++) {
    if (!alive[i]) continue;
    const b = orbs[i]!;
    b.vx += (ARENA.x - b.x) * 0.5 * DT;
    b.vy += (ARENA.y - b.y) * 0.5 * DT;
    b.x += b.vx * DT;
    b.y += b.vy * DT;
    b.a += (Math.hypot(b.vx, b.vy) * DT) / 90;
    const dx = b.x - ARENA.x, dy = b.y - ARENA.y, d = Math.hypot(dx, dy), edge = ARENA.r - ORB_R;
    if (d > edge) {
      const nx = dx / d, ny = dy / d, vn = b.vx * nx + b.vy * ny;
      b.x = ARENA.x + nx * edge;
      b.y = ARENA.y + ny * edge;
      b.vx = (b.vx - 2 * vn * nx) * 0.94;
      b.vy = (b.vy - 2 * vn * ny) * 0.94;
    }
  }
  for (let i = 0; i < orbs.length; i++) for (let j = i + 1; j < orbs.length; j++) {
    if (!alive[i] || !alive[j]) continue;
    const p = orbs[i]!, q = orbs[j]!;
    const dx = q.x - p.x, dy = q.y - p.y, d = Math.hypot(dx, dy) || 1, min = ORB_R * 2;
    if (d >= min) continue;
    const nx = dx / d, ny = dy / d, push = (min - d) / 2;
    p.x -= nx * push; p.y -= ny * push; q.x += nx * push; q.y += ny * push;
    const pn = p.vx * nx + p.vy * ny, qn = q.vx * nx + q.vy * ny;
    p.vx += (qn - pn) * nx; p.vy += (qn - pn) * ny;
    q.vx += (pn - qn) * nx; q.vy += (pn - qn) * ny;
  }
  // A shove from a neighbour can happen after the ring clamp above, so put everyone back inside once more.
  for (let i = 0; i < orbs.length; i++) {
    if (!alive[i]) continue;
    const b = orbs[i]!;
    const dx = b.x - ARENA.x, dy = b.y - ARENA.y, d = Math.hypot(dx, dy), edge = ARENA.r - ORB_R;
    if (d > edge && d > 1e-6) {
      b.x = ARENA.x + (dx / d) * edge;
      b.y = ARENA.y + (dy / d) * edge;
    }
  }
  if (venue === 'pit') clearPillar(orbs, alive);
}

/** Runs the whole fight up front and records it, so preview and export replay the same frames. */
export function bakeDuel(o: DuelOptions): Duel {
  const frames = Math.max(1, Math.round(o.seconds * FPS));
  const n = Math.max(1, Math.min(12, o.racers));
  const venue = o.venue ?? 'ring';
  const r = rng((o.seed >>> 0) * 2654435761 + 7);
  const pool = POOLS[o.mix];
  // Every fighter still draws from the set, so a build's seed stream does not change when a power is hand-picked.
  const weapons = Array.from({ length: n }, (_, i) => {
    const drawn = pool[Math.floor(r.next() * pool.length)]!;
    return o.powers?.[i] ?? drawn;
  });
  /** True when at least one power is hand-picked, so the bar is budgeted from this lineup rather than the set. */
  const chosen = Array.from({ length: n }, (_, i) => !!o.powers?.[i]).some(Boolean);
  const orbs: Orb[] = Array.from({ length: n }, (_, i) => {
    const a = (i / n) * TAU, d = ARENA.r * 0.55, spin = i % 2 ? 1 : -1;
    return {
      x: ARENA.x + Math.cos(a) * d,
      y: ARENA.y + Math.sin(a) * d,
      vx: -Math.sin(a) * 260 * spin + r.range(-40, 40),
      vy: Math.cos(a) * 260 * spin + r.range(-40, 40),
      a: r.range(0, TAU),
    };
  });

  // Exchanges land on every other beat, or — with the beat toggle off — wherever a seeded clock puts them.
  const exchange = new Set<number>();
  if (o.onBeat) {
    [...o.grid.beats]
      .filter((t) => t >= 1.2 && t <= o.seconds - 0.5)
      .forEach((t, i) => { if (i % 2 === 0) exchange.add(Math.min(frames - 1, Math.round(t * FPS))); });
  } else {
    const timing = rng((o.seed >>> 0) * 104729 + 21); // its own stream, so timing never disturbs the fight
    for (let t = 1.2; t < o.seconds - 0.5; t += 0.34 + timing.next() * 0.9) {
      exchange.add(Math.min(frames - 1, Math.round(t * FPS)));
    }
  }

  // Health is budgeted from the fire this clip will actually throw: exchanges scale with its length, each one lands
  // about half the time, and the total is split across the fighters — so the bars read the clip's length at a glance,
  // while the schedule below is what actually empties them.
  const maxHp = Math.round(BASE_HP + HEALTH_CUSHION * ((exchange.size * poolDamage(chosen ? weapons : pool)) / n));

  // Who dies, and when. A shuffled order on its own seeded stream; every fighter but the survivor takes a few real
  // strikes from the rest of the ring and then the finisher, spread from a third of the way in to the start of the
  // finish card. Those blows are the only thing that empties a bar, and the survivor sings the outro.
  const plan = rng((o.seed >>> 0) * 7919 + 13);
  const order = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(plan.next() * (i + 1));
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  const doomed = order.slice(0, n - 1);
  const survivor = order[n - 1]!;
  const blows = new Map<number, { to: number; left: number }>();
  const firstKo = Math.round(frames * 0.35);
  const lastKo = Math.max(firstKo + 1, Math.min(frames - 1, frames - Math.round(OUTRO_SECS * FPS)));
  let previous = Math.round(frames * 0.1);
  doomed.forEach((who, k) => {
    const span = Math.max(1, doomed.length - 1);
    const at = Math.min(frames - 1, Math.max(previous + 1,
      doomed.length === 1 ? lastKo : Math.round(firstKo + ((lastKo - firstKo) * k) / span)));
    // A short window gets one hit; a long one gets three, so the drain reads at any clip length.
    const strikes = Math.max(1, Math.min(3, Math.floor((at - previous) / (1.5 * FPS))));
    for (let s = 1; s <= strikes; s++) {
      const f = Math.round(previous + ((at - previous) * s) / (strikes + 1));
      if (f > previous && f < at && !blows.has(f)) blows.set(f, { to: who, left: strikes + 1 - s });
    }
    blows.set(at, { to: who, left: 0 });
    previous = at;
  });

  // Ordinary hits stop at this floor: a doomed fighter's last sliver is saved for their finisher, and the survivor can
  // never be finished by a stray strike, so exactly one orb is left standing.
  const reserve = Math.max(1, Math.round(maxHp * 0.15));
  const floor = new Array<number>(n).fill(1);
  for (const i of doomed) floor[i] = reserve;

  const pos = new Float32Array(frames * n * 3);
  const leader = new Int16Array(frames);
  const hp = new Float32Array(frames * n);
  const clashes: Clash[] = [];
  const health = new Array<number>(n).fill(maxHp);
  const alive = new Array<boolean>(n).fill(true);
  let mic = 0, lastSwitch = 0;

  for (let f = 0; f < frames; f++) {
    bounce(orbs, alive, venue);
    const live: number[] = [];
    for (let i = 0; i < n; i++) if (alive[i]) live.push(i);

    // The scheduled hit for this frame: the nearest survivor strikes the doomed fighter, sharing the damage between
    // the blows left in the window and keeping a sliver for the finisher. The bar drops on these hits, never on its
    // own, so the depletion reads as the ring wearing them down.
    const blow = blows.get(f);
    let hitThisFrame = false;
    // A doomed fighter already down to their reserve just waits for the finisher: nothing chips the last sliver.
    if (blow && alive[blow.to] && live.length > 1 && (blow.left === 0 || health[blow.to]! > floor[blow.to]!)) {
      const victim = blow.to, b = orbs[victim]!;
      let from = live.find((i) => i !== victim)!;
      let nearest = Infinity;
      for (const i of live) {
        if (i === victim) continue;
        const d = Math.hypot(orbs[i]!.x - b.x, orbs[i]!.y - b.y);
        if (d < nearest) { nearest = d; from = i; }
      }
      const a = orbs[from]!, dist = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const nx = (b.x - a.x) / dist, ny = (b.y - a.y) / dist, kind = weapons[from]!;
      a.vx += nx * LUNGE[kind] * 0.8;
      a.vy += ny * LUNGE[kind] * 0.8;
      const before = health[victim]!;
      const room = before - floor[victim]!;
      const damage = blow.left === 0 ? before : Math.max(1, Math.min(room, Math.round(room / blow.left)));
      health[victim] = Math.max(0, before - damage);
      const ko = blow.left === 0 || health[victim] === 0;
      if (ko) { health[victim] = 0; alive[victim] = false; }
      mic = from;
      lastSwitch = f;
      clashes.push({ frame: f, from, to: victim, kind, hit: true, counter: false, damage, ko });
      hitThisFrame = true;
    }

    if (!hitThisFrame && live.length > 1 && exchange.has(f)) {
      const from = live[Math.floor(r.next() * live.length)]!;
      const others = live.filter((i) => i !== from);
      const to = others[Math.floor(r.next() * others.length)]!;
      const a = orbs[from]!, b = orbs[to]!;
      const dist = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const nx = (b.x - a.x) / dist, ny = (b.y - a.y) / dist;
      const kind = weapons[from]!;
      const lunge = LUNGE[kind];
      a.vx += nx * lunge;
      a.vy += ny * lunge;

      const landed = health[to]! > floor[to]! && dist <= REACH[kind] && r.next() > 0.16;
      const counter = landed && health[from]! > floor[from]! && weapons[to] === 'shield' && r.next() < 0.45;
      if (landed) {
        const victim = counter ? from : to;
        const before = health[victim]!;
        // A bar can be chipped down to its floor but only a scheduled blow empties it.
        const damage = Math.min(Math.max(1, Math.round(DAMAGE[kind] * (0.85 + r.next() * 0.3))), before - floor[victim]!);
        health[victim] = before - damage;
        mic = counter ? to : from;
        lastSwitch = f;
        if (counter) {
          a.vx -= nx * 380;
          a.vy -= ny * 380;
        } else {
          b.vx += nx * 320;
          b.vy += ny * 320;
        }
        clashes.push({ frame: f, from, to, kind, hit: true, counter, damage, ko: false });
      } else {
        clashes.push({ frame: f, from, to, kind, hit: false, counter: false, damage: 0, ko: false });
      }
    }

    for (let i = 0; i < n; i++) {
      const k = (f * n + i) * 3, b = orbs[i]!;
      pos[k] = b.x;
      pos[k + 1] = b.y;
      pos[k + 2] = b.a;
      hp[f * n + i] = health[i]!;
    }
    leader[f] = mic;
  }

  return {
    seed: o.seed, fps: FPS, frames, n, pos, leader, winner: survivor, winnerFrame: lastSwitch,
    seconds: o.seconds, weapons, clashes, hp, maxHp, onBeat: o.onBeat, venue,
  };
}

export interface DuelBuild { duel: Duel; riggedOk: boolean; attempts: number }

/**
 * Bakes a duel, and when a winner was picked, re-rolls seeds until an honest fight leaves them as the last orb standing
 * — the same contract the marble race and Onbeat offer.
 */
export function buildDuel(o: DuelOptions & { rigWinner: number }, onProgress?: ProgressFn): DuelBuild {
  const rigged = o.rigWinner >= 0 && o.rigWinner < o.racers;
  if (!rigged) {
    onProgress?.({ message: 'Baking the fight' });
    return { duel: bakeDuel(o), riggedOk: true, attempts: 1 };
  }
  for (let a = 0; a < 80; a++) {
    onProgress?.({ message: 'Searching for a fight your pick survives', attempt: a + 1, total: 80 });
    const duel = bakeDuel({ ...o, seed: o.seed + a * 31 });
    if (duel.winner === o.rigWinner) return { duel, riggedOk: true, attempts: a + 1 };
  }
  return { duel: bakeDuel(o), riggedOk: false, attempts: 80 };
}
