import { MARBLE_R, VIEW_H, WORLD_W, sliderX, type Obstacle } from './course';
import type { Race } from './sim';
import type { SubLine } from './subs';

export interface RacerView { name: string; color: string; face: ImageBitmap | null }
export const FONT = '"Bricolage Grotesque Variable", system-ui, sans-serif';

/** Anything a cover can be drawn from: a loaded thumbnail, a face bitmap or the drawn placeholder. */
export type CoverImage = HTMLImageElement | ImageBitmap | HTMLCanvasElement;

/** Where the album sleeve sits: top-right, clear of the race's progress rail and the games' top labels. */
export const COVER_RECT = { x: WORLD_W - 36 - 150, y: 150, size: 150 };

/** Draws cover art as a rounded square at any size: used for the stage badge and the panel preview. */
export function drawSleeve(c: CanvasRenderingContext2D, image: CoverImage, x: number, y: number, size: number): void {
  const natural = image as { naturalWidth?: number; naturalHeight?: number };
  const iw = natural.naturalWidth || image.width, ih = natural.naturalHeight || image.height;
  if (!iw || !ih) return;
  // Cover-crop: fill the square from the middle, so a 4:3 thumbnail never leaves bars.
  const crop = Math.min(iw, ih), sx = (iw - crop) / 2, sy = (ih - crop) / 2;
  c.save();
  c.beginPath(); c.roundRect(x, y, size, size, 18); c.clip();
  c.fillStyle = '#0b0c1e'; c.fillRect(x, y, size, size);
  c.drawImage(image, sx, sy, crop, crop, x, y, size, size);
  const sheen = c.createLinearGradient(x, y, x, y + size);
  sheen.addColorStop(0, 'rgba(255,255,255,.12)');
  sheen.addColorStop(0.45, 'rgba(255,255,255,0)');
  c.fillStyle = sheen; c.fillRect(x, y, size, size);
  c.restore();
  c.lineWidth = 3; c.strokeStyle = 'rgba(255,255,255,.28)';
  c.beginPath(); c.roundRect(x, y, size, size, 18); c.stroke();
}

/** The now-playing sleeve in the shared top-right spot, clear of every game's HUD. */
export function drawCoverBadge(c: CanvasRenderingContext2D, image: CoverImage | null): void {
  if (image) drawSleeve(c, image, COVER_RECT.x, COVER_RECT.y, COVER_RECT.size);
}

/**
 * How wide an on-screen title may be, centred: everything left of the sleeve with a little air. The sleeve sits on the
 * same line as the title in Mic Clash and Onbeat, so a long song name stops before it — on a second line if needed.
 */
export const TITLE_MAX_W = 2 * (COVER_RECT.x - WORLD_W / 2 - 28);

/**
 * Lays `text` out as one row, or as the two-row split whose longest row is shortest, so a long name keeps the biggest
 * type it can. Returns null when no split fits `maxW` at this size, so the caller shrinks instead of cutting the name
 * short. With `hard`, a run of text with no usable break is split by character: nothing is ever dropped.
 */
function titleRows(c: CanvasRenderingContext2D, text: string, maxW: number, limit: number, hard = false): string[] | null {
  const fits = (s: string) => c.measureText(s).width <= maxW;
  const one = text.trim().replace(/\s+/g, ' ');
  if (!one) return null;
  if (fits(one)) return [one];
  if (limit < 2) return null;

  /** Of every pair, the one whose longer row is shortest; null when no pair fits. */
  const pick = (pairs: [string, string][]): string[] | null => {
    let best: string[] | null = null, bestW = Infinity;
    for (const [a, b] of pairs) {
      if (!fits(a) || !fits(b)) continue;
      const w = Math.max(c.measureText(a).width, c.measureText(b).width);
      if (w < bestW) { bestW = w; best = [a, b]; }
    }
    return best;
  };

  const words = one.split(' ');
  const byWord: [string, string][] = [];
  for (let i = 1; i < words.length; i++) byWord.push([words.slice(0, i).join(' '), words.slice(i).join(' ')]);
  const wordSplit = pick(byWord);
  if (wordSplit) return wordSplit;
  if (!hard) return null;
  const byChar: [string, string][] = [];
  for (let i = 1; i < one.length; i++) byChar.push([one.slice(0, i).trimEnd(), one.slice(i).trimStart()]);
  return pick(byChar);
}

/**
 * Draws the on-screen title centred on `y`, shrinking the type until the whole name fits: on one line when it can, and
 * on two lines inside `maxW` when it cannot, so even a 60-character song name stays complete. `y` is the baseline of
 * the last row, so a wrapped title grows up into the free space above it instead of down over the frame's foot.
 */
export function drawTitle(c: CanvasRenderingContext2D, text: string, y: number, maxW: number, size = 44, color = 'rgba(255,255,255,.85)', weight = 700): void {
  if (!text.trim()) return;
  const set = (px: number) => { c.font = `${weight} ${px}px ${FONT}`; };
  let px = size, rows: string[] | null = null;
  for (; px > 22; px -= 2) { set(px); rows = titleRows(c, text, maxW, 2); if (rows) break; }
  if (!rows) { px = 22; set(px); rows = titleRows(c, text, maxW, 2, true) ?? [text]; }
  const lineH = Math.round(px * 1.22);
  c.save();
  c.textAlign = 'center';
  c.fillStyle = color;
  rows.forEach((row, i) => c.fillText(row, WORLD_W / 2, y - (rows.length - 1 - i) * lineH));
  c.restore();
}

export function shade(hex: string, t: number): string {
  const n = parseInt(hex.slice(1), 16);
  const f = (c: number) => Math.round(t < 0 ? c * (1 + t) : c + (255 - c) * t);
  return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
}
const easeOutBack = (x: number) => 1 + 2.70158 * Math.pow(x - 1, 3) + 1.70158 * Math.pow(x - 1, 2);
const easeOut = (x: number) => 1 - Math.pow(1 - x, 3);
/** Deterministic 0..1 per (index, salt), so the finish confetti is identical on every replay and in the export. */
const hash01 = (i: number, salt: number): number => {
  const v = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453;
  return v - Math.floor(v);
};
/** Confetti colours; every fifth piece takes the winner's own colour. */
const CONFETTI = ['#FFFFFF', '#FFD166', '#FF5D8F', '#8A86E8'];

export class Renderer {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private race: Race | null = null;
  private racers: RacerView[] = [];
  private pulse: Float32Array = new Float32Array(0);
  private title = '';
  private subs: SubLine[] = [];
  private cover: CoverImage | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    canvas.width = WORLD_W;
    canvas.height = VIEW_H;
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    this.idle();
  }

  setRace(race: Race, racers: RacerView[], pulse: Float32Array, title: string, subs: SubLine[] = []): void {
    this.race = race; this.racers = racers; this.pulse = pulse; this.title = title; this.subs = subs;
  }

  setSubs(subs: SubLine[]): void { this.subs = subs; }

  /** The now-playing sleeve from the panel's YouTube artwork. */
  setCover(image: CoverImage | null): void { this.cover = image; }

  idle() {
    const c = this.ctx;
    c.fillStyle = '#0D0E22';
    c.fillRect(0, 0, WORLD_W, VIEW_H);
    c.fillStyle = '#8D8BC4';
    c.textAlign = 'center';
    c.font = `600 44px ${FONT}`;
    c.fillText('Your race shows up here', WORLD_W / 2, VIEW_H / 2);
  }

  draw(f: number) {
    const race = this.race;
    if (!race) return this.idle();
    f = Math.max(0, Math.min(race.frames - 1, f));
    const c = this.ctx, n = race.n, cam = race.camY[f], pulse = this.pulse[f] ?? 0;
    const t = f / race.fps;

    const bg = c.createLinearGradient(0, 0, 0, VIEW_H);
    bg.addColorStop(0, '#12133A'); bg.addColorStop(1, '#1E1650');
    c.fillStyle = bg; c.fillRect(0, 0, WORLD_W, VIEW_H);
    c.fillStyle = `rgba(130,120,255,${0.05 + 0.14 * pulse})`;
    c.fillRect(0, 0, WORLD_W, VIEW_H);

    c.save();
    c.translate(0, -cam);
    const lo = cam - 120, hi = cam + VIEW_H + 120;
    for (const ob of race.course.obstacles) if (ob.y > lo - 300 && ob.y < hi + 300) this.obstacle(ob, t, pulse);
    this.finishLine(race.course.finishY);

    const lead = race.leader[f];
    for (let i = 0; i < n; i++) {
      if (i === lead) continue;
      this.marble(i, race.pos[(f * n + i) * 3], race.pos[(f * n + i) * 3 + 1], race.pos[(f * n + i) * 3 + 2], false, pulse);
    }
    const k = (f * n + lead) * 3;
    this.marble(lead, race.pos[k], race.pos[k + 1], race.pos[k + 2], true, pulse);
    c.restore();

    this.walls();
    this.hud(f, lead, pulse);
    drawCoverBadge(c, this.cover);
    if (race.winner >= 0 && race.winnerFrame >= 0) {
      const k = (race.winnerFrame * n + race.winner) * 3, who = this.racers[race.winner];
      drawFinish(c, f, {
        frames: race.frames, fps: race.fps, pulse,
        burstFrame: race.winnerFrame,
        cardFrame: Math.min(Math.max(race.frames - Math.round(FINISH_SECS * race.fps), race.winnerFrame + 6), race.frames - 1),
        burstX: race.pos[k], burstY: race.pos[k + 1] - race.camY[race.winnerFrame],
        name: who?.name ?? '', color: who?.color ?? '#FFFFFF',
        heading: 'FINISH!', line: 'wins the race',
        stats: `${(race.winnerFrame / race.fps).toFixed(1)}s · ${n} racers`,
      });
    }
    drawSubtitles(c, this.subs, t, 1730);
  }

  private obstacle(ob: Obstacle, t: number, pulse: number) {
    const c = this.ctx;
    if (ob.kind === 'peg') {
      c.fillStyle = '#C9C6F5';
      c.beginPath(); c.arc(ob.x, ob.y, ob.r, 0, 7); c.fill();
    } else if (ob.kind === 'bumper') {
      const r = ob.r * (1 + 0.08 * pulse);
      c.fillStyle = '#FF5D8F'; c.beginPath(); c.arc(ob.x, ob.y, r, 0, 7); c.fill();
      c.strokeStyle = 'rgba(255,255,255,.55)'; c.lineWidth = 6;
      c.beginPath(); c.arc(ob.x, ob.y, r - 10, 0, 7); c.stroke();
    } else if (ob.kind === 'spring') {
      // Green pad with an up arrow: the one obstacle that is on the marble's side.
      const r = ob.r * (1 + 0.06 * pulse);
      c.fillStyle = 'rgba(110,231,183,.22)'; c.beginPath(); c.arc(ob.x, ob.y, r, 0, 7); c.fill();
      c.strokeStyle = '#6EE7B7'; c.lineWidth = 7;
      c.beginPath(); c.arc(ob.x, ob.y, r - 4, 0, 7); c.stroke();
      c.fillStyle = '#6EE7B7';
      c.beginPath();
      c.moveTo(ob.x, ob.y - r * 0.55); c.lineTo(ob.x - 14, ob.y + 6); c.lineTo(ob.x + 14, ob.y + 6);
      c.closePath(); c.fill();
    } else if (ob.kind === 'slider') {
      const x = sliderX(ob, t);
      c.save(); c.translate(x, ob.y);
      c.fillStyle = '#FF9F45';
      c.beginPath(); c.roundRect(-ob.w / 2, -ob.h / 2, ob.w, ob.h, ob.h / 2); c.fill();
      c.fillStyle = 'rgba(255,255,255,.55)';
      c.beginPath(); c.arc(-ob.w / 2 + 18, 0, 6, 0, 7); c.fill();
      c.beginPath(); c.arc(ob.w / 2 - 18, 0, 6, 0, 7); c.fill();
      c.restore();
    } else {
      const a = ob.kind === 'spinner' ? ob.angle + ob.speed * t : ob.angle;
      c.save(); c.translate(ob.x, ob.y); c.rotate(a);
      c.fillStyle = ob.kind === 'spinner' ? '#FFD166' : '#8A86E8';
      c.beginPath(); c.roundRect(-ob.w / 2, -ob.h / 2, ob.w, ob.h, ob.h / 2); c.fill();
      c.restore();
    }
  }

  private finishLine(y: number) {
    const c = this.ctx, s = 30;
    for (let r = 0; r < 2; r++) for (let x = 0; x < WORLD_W / s; x++) {
      c.fillStyle = (x + r) % 2 ? '#FFFFFF' : '#14153A';
      c.fillRect(x * s, y + r * s, s, s);
    }
  }

  private marble(i: number, x: number, y: number, a: number, lead: boolean, pulse: number) {
    const c = this.ctx, r = this.racers[i], R = MARBLE_R;
    if (!r) return;
    c.save();
    c.translate(x, y);
    if (lead) { c.shadowColor = r.color; c.shadowBlur = 40 + 30 * pulse; }
    c.save();
    c.rotate(a);
    c.beginPath(); c.arc(0, 0, R, 0, 7); c.clip();
    const g = c.createRadialGradient(-R * 0.3, -R * 0.35, R * 0.1, 0, 0, R);
    g.addColorStop(0, shade(r.color, 0.45)); g.addColorStop(1, shade(r.color, -0.25));
    c.fillStyle = g; c.fillRect(-R, -R, R * 2, R * 2);
    if (r.face) c.drawImage(r.face, -R, -R, R * 2, R * 2);
    else { c.fillStyle = 'rgba(255,255,255,.35)'; c.fillRect(-R, -5, R * 2, 10); }
    c.restore();
    c.shadowBlur = 0;
    c.lineWidth = lead ? 6 : 3;
    c.strokeStyle = lead ? '#FFFFFF' : 'rgba(255,255,255,.55)';
    c.beginPath(); c.arc(0, 0, R, 0, 7); c.stroke();
    c.fillStyle = 'rgba(255,255,255,.55)';
    c.beginPath(); c.ellipse(-R * 0.35, -R * 0.4, R * 0.22, R * 0.12, -0.6, 0, 7); c.fill();
    c.font = `700 34px ${FONT}`; c.textAlign = 'center';
    c.lineWidth = 7; c.strokeStyle = 'rgba(10,10,30,.85)'; c.lineJoin = 'round';
    c.strokeText(r.name, 0, -R - 14); c.fillStyle = '#fff'; c.fillText(r.name, 0, -R - 14);
    c.restore();
  }

  private walls() {
    const c = this.ctx;
    for (const x of [0, WORLD_W - 14]) { c.fillStyle = 'rgba(160,155,255,.35)'; c.fillRect(x, 0, 14, VIEW_H); }
  }

  private hud(f: number, lead: number, pulse: number) {
    const c = this.ctx, race = this.race!, n = race.n, r = this.racers[lead];
    // Who is singing
    c.fillStyle = r.color;
    c.beginPath(); c.roundRect(WORLD_W / 2 - 290, 56, 580, 104, 52); c.fill();
    c.fillStyle = 'rgba(0,0,0,.28)';
    for (let b = 0; b < 4; b++) {
      const h = 18 + 38 * Math.abs(Math.sin(f * 0.21 + b * 1.7)) * (0.35 + 0.65 * pulse);
      c.beginPath(); c.roundRect(WORLD_W / 2 - 250 + b * 20, 108 - h / 2, 11, h, 5); c.fill();
    }
    c.fillStyle = '#fff'; c.font = `800 54px ${FONT}`; c.textAlign = 'left';
    c.fillText(r.name, WORLD_W / 2 - 150, 127);

    // Top 5
    const order = Array.from({ length: n }, (_, i) => i).sort(
      (a, b) => race.pos[(f * n + b) * 3 + 1] - race.pos[(f * n + a) * 3 + 1]);
    c.font = `700 32px ${FONT}`;
    order.slice(0, 5).forEach((i, rank) => {
      const y = 230 + rank * 52;
      c.fillStyle = 'rgba(10,10,30,.55)'; c.beginPath(); c.roundRect(36, y - 34, 250, 46, 23); c.fill();
      c.fillStyle = this.racers[i].color; c.beginPath(); c.arc(62, y - 11, 12, 0, 7); c.fill();
      c.fillStyle = '#fff'; c.fillText(`${rank + 1}  ${this.racers[i].name}`, 86, y);
    });

    // Progress rail
    const prog = Math.min(1, race.pos[(f * n + lead) * 3 + 1] / race.course.finishY);
    c.fillStyle = 'rgba(255,255,255,.22)'; c.fillRect(WORLD_W - 34, 240, 8, 1300);
    c.fillStyle = r.color; c.beginPath(); c.arc(WORLD_W - 30, 240 + 1300 * prog, 14, 0, 7); c.fill();

    drawTitle(c, this.title, VIEW_H - 70, WORLD_W - 120, 36, 'rgba(255,255,255,.9)', 600);
  }

}

/** How long the finish card holds at the end of a clip. */
export const FINISH_SECS = 1.6;

/** Everything the shared finish celebration needs: when it starts, where the winner is, and what the card says. */
export interface FinishOptions {
  frames: number;
  fps: number;
  /** frame the winner breaks the tape: the white pop and confetti start here */
  burstFrame: number;
  /** frame the card starts popping in, usually the clip's last stretch */
  cardFrame: number;
  /** canvas position the confetti bursts from */
  burstX: number;
  burstY: number;
  name: string;
  color: string;
  /** the gold line above the name, e.g. "FINISH!" */
  heading: string;
  /** the line under the name, e.g. "wins the race" */
  line: string;
  /** the small line at the foot of the card */
  stats: string;
  /** song loudness at the card frame, for the glow */
  pulse?: number;
}

/**
 * The ending both games share: the winner breaking the tape pops a white flash and a confetti burst, then the clip
 * closes on a card shaped like the tape they crossed. A pure function of the frame, so the export lands on exactly the
 * frames the preview showed.
 */
export function drawFinish(c: CanvasRenderingContext2D, f: number, o: FinishOptions): void {
  if (o.burstFrame < 0 || f < o.burstFrame) return;
  const age = f - o.burstFrame, t = age / o.fps;

  // The burst hangs in screen space, where the camera caught the winner, instead of scrolling away.
  const life = 1.5;
  if (t < life) {
    for (let i = 0; i < 90; i++) {
      const a = -Math.PI / 2 + (hash01(i, 1) - 0.5) * 2.6, sp = 260 + hash01(i, 2) * 880;
      const x = o.burstX + Math.cos(a) * sp * t, y = o.burstY + Math.sin(a) * sp * t + 1100 * t * t;
      const w = 8 + hash01(i, 5) * 12, h = w * (0.5 + hash01(i, 6) * 0.8);
      c.save();
      c.globalAlpha = Math.max(0, (1 - t / life) * 1.4);
      c.translate(x, y); c.rotate(hash01(i, 3) * 7 + t * (hash01(i, 4) - 0.5) * 10);
      c.fillStyle = i % 5 === 4 ? o.color : CONFETTI[i % 4];
      c.fillRect(-w / 2, -h / 2, w, h);
      c.restore();
    }
  }

  // The white pop the instant they break the tape.
  if (age < 12) {
    c.fillStyle = `rgba(255,255,255,${0.85 * Math.pow(1 - age / 12, 2)})`;
    c.fillRect(0, 0, WORLD_W, VIEW_H);
  }

  if (f < o.cardFrame) return;
  const span = o.frames - 1 - o.cardFrame;
  const k = span < 2 ? 1 : Math.min(1, (f - o.cardFrame) / Math.min(26, span));
  c.fillStyle = `rgba(10,10,30,${0.62 * easeOut(k)})`;
  c.fillRect(0, 0, WORLD_W, VIEW_H);

  const w = 900, h = 480, s = Math.max(0.01, easeOutBack(k));
  c.save();
  c.translate(WORLD_W / 2, 980); c.scale(s, s);
  // One path, filled and stroked: the card face and its glow are the same rounded rectangle.
  c.beginPath(); c.roundRect(-w / 2, -h / 2, w, h, 36);
  c.shadowColor = o.color; c.shadowBlur = 40 + 40 * (o.pulse ?? 0);
  c.fillStyle = '#14153A'; c.fill();
  c.shadowBlur = 0;
  c.strokeStyle = o.color; c.lineWidth = 8; c.stroke();

  // The checkered band is the tape they just crossed; clipping to the card keeps its corners round.
  c.save();
  c.clip();
  const sq = 30;
  for (let row = 0; row < 2; row++) for (let x = -w / 2; x < w / 2; x += sq) {
    c.fillStyle = (Math.round((x + w / 2) / sq) + row) % 2 ? '#FFFFFF' : '#14153A';
    c.fillRect(x, -h / 2 + row * sq, sq, sq);
  }
  c.restore();

  c.textAlign = 'center';
  c.fillStyle = '#FFD166'; fit(c, o.heading, 780, 56);
  c.fillText(o.heading, 0, -92);
  c.fillStyle = o.color; fit(c, o.name, 760, 104);
  c.fillText(o.name, 0, 20);
  c.fillStyle = '#fff'; c.font = `600 40px ${FONT}`;
  c.fillText(o.line, 0, 76);
  c.strokeStyle = 'rgba(255,255,255,.18)'; c.lineWidth = 3;
  c.beginPath(); c.moveTo(-300, 110); c.lineTo(300, 110); c.stroke();
  c.fillStyle = 'rgba(255,255,255,.75)'; c.font = `600 34px ${FONT}`;
  c.fillText(o.stats, 0, 160);
  c.restore();
}

/** Sets the largest bold size up to `size` that fits `text` in `max` px, leaving the font ready to draw. */
function fit(c: CanvasRenderingContext2D, text: string, max: number, size: number): void {
  c.font = `800 ${size}px ${FONT}`;
  while (size > 36 && c.measureText(text).width > max) c.font = `800 ${--size}px ${FONT}`;
}

/**
 * The current lyric line, filled in word by word between its timestamp and the next one. Shared by every game's
 * renderer, so lyrics look the same wherever they are drawn: `baseY` is the last row's baseline.
 */
export function drawSubtitles(c: CanvasRenderingContext2D, subs: SubLine[], t: number, baseY: number, size = 62): void {
  let idx = -1;
  for (let i = 0; i < subs.length && subs[i].t <= t; i++) idx = i;
  if (idx < 0 || !subs[idx].text || t > subs[idx].t + 8) return;
  const line = subs[idx];
  const end = Math.min(subs[idx + 1]?.t ?? line.t + 5, line.t + 8);
  const prog = Math.min(1, Math.max(0, (t - line.t) / Math.max(0.3, (end - line.t) * 0.92)));
  const rowH = Math.round(size * 1.226);
  c.save();
  c.font = `800 ${size}px ${FONT}`; c.textAlign = 'left'; c.lineJoin = 'round';
  c.globalAlpha = 0.4 + 0.6 * Math.min(1, (t - line.t) / 0.12);
  const rows = wrap(c, line.text, 940);
  let left = prog * rows.reduce((n, r) => n + r.length, 0);
  rows.forEach((row, i) => {
    const y = baseY - (rows.length - 1 - i) * rowH, w = c.measureText(row).width, x = (WORLD_W - w) / 2;
    c.lineWidth = Math.round(size * 0.19); c.strokeStyle = 'rgba(10,10,30,.9)'; c.strokeText(row, x, y);
    c.fillStyle = 'rgba(255,255,255,.5)'; c.fillText(row, x, y);
    const f = Math.min(1, Math.max(0, left / row.length)); left -= row.length;
    if (f > 0) {
      c.save(); c.beginPath(); c.rect(x - 8, y - size * 1.29, (w + 16) * f, size * 1.774); c.clip();
      c.fillStyle = '#fff'; c.fillText(row, x, y); c.restore();
    }
  });
  c.restore();
}

function wrap(c: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const rows: string[] = [];
  let cur = '';
  for (const word of text.split(' ')) {
    const next = cur ? `${cur} ${word}` : word;
    if (cur && c.measureText(next).width > maxW) { rows.push(cur); cur = word; } else cur = next;
  }
  if (cur) rows.push(cur);
  return rows.slice(0, 3);
}
