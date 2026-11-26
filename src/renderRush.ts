import { drawCoverBadge, drawFinish, drawSubtitles, drawTitle, FINISH_SECS, FONT, TITLE_MAX_W, type CoverImage, type RacerView } from './render';
import type { SubLine } from './subs';
import { ARENA, ENEMY_R, FPS, MAX_HP, RACER_R, WORLD_H, WORLD_W, enemyPoint, shotPoint, type Arena, type Rush, type RushHit } from './rush';

const TAU = Math.PI * 2;
const GOLD = '#ffd166';

/** Deterministic 0..1, so the arena's dust lands in the same place on every replay. */
const hash01 = (i: number, salt: number): number => {
  const v = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453;
  return v - Math.floor(v);
};

/**
 * Draws a Rush clip: the arena, the swarm crawling in on the beat, the lineup's orbs auto-firing, the mic riding the
 * holder, each touch and knockout, and the shared finish card. A pure replay of the recording, so the preview and the
 * exported MP4 are the same frames.
 */
export class RushRenderer {
  readonly canvas: HTMLCanvasElement;
  private c: CanvasRenderingContext2D;
  private battle: Rush | null = null;
  private views: RacerView[] = [];
  private pulse: Float32Array = new Float32Array(0);
  private title = '';
  private subs: SubLine[] = [];
  private cover: CoverImage | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    canvas.width = WORLD_W;
    canvas.height = WORLD_H;
    this.c = canvas.getContext('2d')!;
  }

  setBattle(battle: Rush | null, views: RacerView[], pulse: Float32Array): void {
    this.battle = battle;
    this.views = views;
    this.pulse = pulse;
  }

  /** The on-screen title and the clip's lyrics, the same overlays every game offers. */
  setOverlay(title: string, subs: SubLine[] = []): void {
    this.title = title;
    this.subs = subs;
  }

  /** The now-playing sleeve from the panel's YouTube artwork. */
  setCover(image: CoverImage | null): void { this.cover = image; }

  draw(f: number): void {
    const c = this.c, b = this.battle, frame = Math.max(0, f);
    const pulse = this.pulse[Math.min(frame, Math.max(0, this.pulse.length - 1))] ?? 0;
    this.backdrop(pulse);
    this.arena(pulse, b?.arena ?? 'open');

    if (!b) {
      c.fillStyle = 'rgba(255,255,255,.72)';
      c.textAlign = 'center';
      c.font = `600 44px ${FONT}`;
      c.fillText('Your arena shows up here', WORLD_W / 2, 1000);
      c.font = `600 28px ${FONT}`;
      c.fillStyle = 'rgba(255,255,255,.42)';
      c.fillText('Add a song, name the crew, then build the clip.', WORLD_W / 2, 1052);
      this.hud(null);
      drawSubtitles(c, this.subs, frame / FPS, 1780, 54);
      return;
    }

    const at = Math.min(frame, b.frames - 1);
    const mic = b.leader[at] ?? 0;

    this.bolts(b, at);
    this.shots(b, at);
    this.enemies(b, at);

    // Paint the orbs back to front so the ones nearer the floor sit on top.
    const order = Array.from({ length: b.n }, (_, i) => i)
      .sort((p, q) => (b.pos[(at * b.n + p) * 3 + 1] ?? 0) - (b.pos[(at * b.n + q) * 3 + 1] ?? 0));
    for (const i of order) this.orb(b, i, at, mic, pulse);
    this.plate(b, at, mic);
    this.touches(b, at);

    this.hud(b, at);
    drawCoverBadge(c, this.cover);
    this.finish(at, b, pulse);
    drawSubtitles(c, this.subs, at / FPS, 1780, 54);
  }

  private point(b: Rush, i: number, f: number): { x: number; y: number } {
    const k = (f * b.n + i) * 3;
    return { x: b.pos[k] ?? ARENA.cx, y: b.pos[k + 1] ?? ARENA.cy };
  }

  /** How many hearts the racer has left on this frame: a full bar, less the touches so far. */
  private hearts(b: Rush, i: number, f: number): number {
    let left = MAX_HP;
    for (const hit of b.hits) { if (hit.frame > f) break; if (hit.who === i) left--; }
    return Math.max(0, left);
  }

  private isOut(b: Rush, i: number, f: number): boolean {
    for (const out of b.outs) if (out.who === i && out.frame <= f) return true;
    return false;
  }

  // ---------- The room ----------

  private backdrop(pulse: number): void {
    const c = this.c;
    const bg = c.createLinearGradient(0, 0, 0, WORLD_H);
    bg.addColorStop(0, '#080716');
    bg.addColorStop(0.5, '#161033');
    bg.addColorStop(1, '#05040e');
    c.fillStyle = bg;
    c.fillRect(0, 0, WORLD_W, WORLD_H);

    const halo = c.createRadialGradient(ARENA.cx, ARENA.cy, 60, ARENA.cx, ARENA.cy, ARENA.ry * 1.6);
    halo.addColorStop(0, `rgba(255,84,120,${0.1 + pulse * 0.08})`);
    halo.addColorStop(0.6, 'rgba(70,40,160,.12)');
    halo.addColorStop(1, 'rgba(10,8,30,0)');
    c.fillStyle = halo;
    c.fillRect(0, 200, WORLD_W, 1500);

    c.save();
    for (let i = 0; i < 46; i++) {
      const x = (hash01(i, 1) * WORLD_W + i * 13) % WORLD_W;
      const y = 140 + ((hash01(i, 2) * 1560 + pulse * 20 + i * 5) % 1560);
      c.globalAlpha = 0.04 + 0.08 * hash01(i, 3);
      c.fillStyle = '#fff';
      c.beginPath(); c.arc(x, y, 1.5 + hash01(i, 4) * 2.2, 0, TAU); c.fill();
    }
    c.restore();
  }

  private arena(pulse: number, kind: Arena): void {
    const c = this.c, { cx, cy, rx, ry } = ARENA;
    const hot = kind === 'pulse';
    c.save();
    c.beginPath(); c.ellipse(cx, cy, rx, ry, 0, 0, TAU); c.clip();
    const g = c.createRadialGradient(cx, cy - 80, 60, cx, cy, rx);
    g.addColorStop(0, '#26205a');
    g.addColorStop(0.62, '#1a1540');
    g.addColorStop(1, '#0d0a22');
    c.fillStyle = g;
    c.fillRect(cx - rx, cy - ry, rx * 2, ry * 2);

    // A grid that travels with the beat, so the floor reads as a machine. The pulse grid runs it hotter.
    c.strokeStyle = hot ? 'rgba(255,180,120,.14)' : 'rgba(150,140,255,.10)';
    c.lineWidth = 2;
    for (let i = 0; i < 18; i++) {
      const x = cx - rx + ((i / 18) * rx * 2 + pulse * 16) % (rx * 2);
      c.beginPath(); c.moveTo(x, cy - ry); c.lineTo(x, cy + ry); c.stroke();
    }
    for (let i = 0; i < 12; i++) {
      const y = cy - ry + ((i / 12) * ry * 2 + pulse * 12) % (ry * 2);
      c.beginPath(); c.moveTo(cx - rx, y); c.lineTo(cx + rx, y); c.stroke();
    }

    for (let i = 0; i < 3; i++) {
      const k = (((pulse * 4 + i / 3) % 1) + 1) % 1;
      c.globalAlpha = 0.1 + 0.2 * (1 - k);
      c.strokeStyle = '#ff6b8a';
      c.lineWidth = 3;
      c.beginPath(); c.ellipse(cx, cy, rx * k, ry * k, 0, 0, TAU); c.stroke();
    }
    c.restore();

    c.save();
    c.shadowColor = '#ff5577';
    c.shadowBlur = 26 + 30 * pulse;
    c.strokeStyle = hot ? 'rgba(255,170,110,.6)' : 'rgba(255,110,140,.55)';
    c.lineWidth = 9;
    c.beginPath(); c.ellipse(cx, cy, rx, ry, 0, 0, TAU); c.stroke();
    c.shadowBlur = 0;
    c.strokeStyle = 'rgba(255,220,230,.7)';
    c.lineWidth = 2.5;
    c.beginPath(); c.ellipse(cx, cy, rx, ry, 0, 0, TAU); c.stroke();
    c.restore();
  }

  // ---------- The fight ----------

  private enemies(b: Rush, f: number): void {
    const c = this.c;
    for (const e of b.enemies) {
      if (e.born > f) continue;
      if (e.died >= 0 && e.died < f) continue;
      const p = enemyPoint(e, f);
      const dying = e.died === f;
      c.save();
      c.translate(p.x, p.y);
      c.globalAlpha = dying ? 0.4 : 1;
      c.rotate(f * 0.03 + e.born);
      if (e.brute) {
        c.fillStyle = '#ff9f43';
        c.strokeStyle = '#ffd9a8';
        c.lineWidth = 3;
        c.beginPath();
        for (let k = 0; k < 6; k++) {
          const a = (k / 6) * TAU;
          const px = Math.cos(a) * ENEMY_R * 1.5, py = Math.sin(a) * ENEMY_R * 1.5;
          if (k === 0) c.moveTo(px, py); else c.lineTo(px, py);
        }
        c.closePath(); c.fill(); c.stroke();
        c.fillStyle = 'rgba(20,8,20,.5)';
        c.beginPath(); c.arc(0, 0, ENEMY_R * 0.5, 0, TAU); c.fill();
      } else {
        c.fillStyle = '#ff5566';
        c.beginPath();
        c.moveTo(0, -ENEMY_R); c.lineTo(ENEMY_R, 0); c.lineTo(0, ENEMY_R); c.lineTo(-ENEMY_R, 0);
        c.closePath(); c.fill();
        c.strokeStyle = 'rgba(255,220,225,.75)';
        c.lineWidth = 2;
        c.stroke();
      }
      c.restore();
    }
  }

  /**
   * The pulse grid's marks: a ring and crosshair for the two-beat warning, then the blast. Read from the recording, so
   * the warning is in the export even though the damage was decided when the clip was built.
   */
  private bolts(b: Rush, f: number): void {
    const c = this.c;
    for (const bolt of b.bolts) {
      if (f < bolt.frame) continue;
      const age = f - bolt.fire;
      const warning = f < bolt.fire;
      if (!warning && age > 22) continue;

      c.save();
      // Every mark paints inside the floor. The warning is fitted so its blast circle fits; the shockwave that follows
      // keeps its growth and is cut off by the rim, so a mark at the edge never spills over it.
      c.beginPath();
      c.ellipse(ARENA.cx, ARENA.cy, ARENA.rx, ARENA.ry, 0, 0, TAU);
      c.clip();

      if (warning) {
        const k = (f - bolt.frame) / Math.max(1, bolt.fire - bolt.frame);
        // The floor pad.
        c.globalAlpha = 0.12 + 0.16 * k;
        c.fillStyle = '#ff7a4d';
        c.beginPath(); c.arc(bolt.x, bolt.y, bolt.r, 0, TAU); c.fill();
        // The rim tightens as the fuse burns down.
        c.globalAlpha = 0.4 + 0.5 * k;
        c.strokeStyle = k > 0.75 ? '#fff' : '#ffd166';
        c.lineWidth = 3 + 4 * k;
        c.beginPath(); c.arc(bolt.x, bolt.y, bolt.r * (0.55 + 0.45 * k), 0, TAU); c.stroke();
        // Four corner ticks, so a mark reads at a glance. They sit inside the blast radius, which is what the sim
        // keeps on the floor, so a mark at the rim cannot hang its decoration over the edge.
        c.lineWidth = 4;
        for (let a = 0; a < 4; a++) {
          const ang = (a / 4) * TAU + Math.PI / 4;
          c.beginPath();
          c.moveTo(bolt.x + Math.cos(ang) * (bolt.r - 26), bolt.y + Math.sin(ang) * (bolt.r - 26));
          c.lineTo(bolt.x + Math.cos(ang) * (bolt.r - 8), bolt.y + Math.sin(ang) * (bolt.r - 8));
          c.stroke();
        }
        c.fillStyle = '#ffe6a8';
        c.font = `800 26px ${FONT}`;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText('!', bolt.x, bolt.y);
        c.textBaseline = 'alphabetic';
        c.restore();
        continue;
      }

      const k = 1 - age / 22;
      c.globalAlpha = k;
      c.fillStyle = `rgba(255,140,90,${0.45 * k})`;
      c.beginPath(); c.arc(bolt.x, bolt.y, bolt.r * 0.85, 0, TAU); c.fill();
      c.strokeStyle = '#fff';
      c.lineWidth = 5;
      c.beginPath(); c.arc(bolt.x, bolt.y, bolt.r * (0.8 + 0.5 * (1 - k)), 0, TAU); c.stroke();
      c.strokeStyle = '#ffd166';
      c.lineWidth = 3;
      c.beginPath(); c.arc(bolt.x, bolt.y, bolt.r * (0.5 + 0.9 * (1 - k)), 0, TAU); c.stroke();
      c.restore();
    }
  }

  private shots(b: Rush, f: number): void {
    const c = this.c;
    c.save();
    c.lineCap = 'round';
    for (const s of b.shots) {
      if (f < s.frame || f > s.end) continue;
      const p = shotPoint(s, f);
      const color = this.views[s.who]?.color ?? '#fff';
      c.strokeStyle = color;
      c.globalAlpha = 0.95;
      c.lineWidth = 4;
      c.beginPath();
      c.moveTo(p.x, p.y);
      c.lineTo(p.x - s.dx * 16, p.y - s.dy * 16);
      c.stroke();
      c.globalAlpha = 0.35;
      c.fillStyle = '#fff';
      c.beginPath(); c.arc(p.x, p.y, 3, 0, TAU); c.fill();
    }
    c.restore();
  }

  private orb(b: Rush, i: number, f: number, mic: number, pulse: number): void {
    const view = this.views[i];
    if (!view) return;
    const p = this.point(b, i, f);
    const out = this.isOut(b, i, f);
    const hit = this.recentHit(b, i, f);
    const hearts = this.hearts(b, i, f);
    const holding = i === mic && !out;
    const c = this.c;

    c.save();
    c.globalAlpha = out ? 0.35 : 1;
    c.fillStyle = 'rgba(0,0,0,.4)';
    c.beginPath(); c.ellipse(p.x, p.y + RACER_R * 0.9, RACER_R * 0.9, 8, 0, 0, TAU); c.fill();

    if (holding) {
      const pool = c.createRadialGradient(p.x, p.y, 8, p.x, p.y, 120);
      pool.addColorStop(0, `${view.color}55`);
      pool.addColorStop(1, `${view.color}00`);
      c.fillStyle = pool;
      c.beginPath(); c.arc(p.x, p.y, 120, 0, TAU); c.fill();
      c.strokeStyle = GOLD;
      c.globalAlpha = 0.55 + 0.35 * pulse;
      c.lineWidth = 3;
      c.beginPath(); c.arc(p.x, p.y, RACER_R + 12 + pulse * 5, 0, TAU); c.stroke();
      c.globalAlpha = out ? 0.35 : 1;
    }

    const body = c.createRadialGradient(p.x - 8, p.y - 10, 4, p.x, p.y, RACER_R);
    body.addColorStop(0, '#ffffff');
    body.addColorStop(0.35, view.color);
    body.addColorStop(1, '#141026');
    c.fillStyle = body;
    c.beginPath(); c.arc(p.x, p.y, RACER_R, 0, TAU); c.fill();
    c.strokeStyle = holding ? GOLD : 'rgba(255,255,255,.45)';
    c.lineWidth = holding ? 4 : 2;
    c.beginPath(); c.arc(p.x, p.y, RACER_R, 0, TAU); c.stroke();

    // The barrel points at whatever the orb was shooting.
    const face = b.pos[(f * b.n + i) * 3 + 2] ?? 0;
    c.strokeStyle = 'rgba(255,255,255,.65)';
    c.lineWidth = 4;
    c.beginPath();
    c.moveTo(p.x + Math.cos(face) * RACER_R * 0.6, p.y + Math.sin(face) * RACER_R * 0.6);
    c.lineTo(p.x + Math.cos(face) * (RACER_R + 8), p.y + Math.sin(face) * (RACER_R + 8));
    c.stroke();

    // Hearts under the orb, in the same number the sim gives every dancer.
    for (let k = 0; k < MAX_HP; k++) {
      c.fillStyle = k < hearts ? '#ff6b8a' : 'rgba(255,255,255,.18)';
      c.beginPath(); c.arc(p.x + (k - (MAX_HP - 1) / 2) * 14, p.y + RACER_R + 18, 5, 0, TAU); c.fill();
    }

    if (hit > 0) {
      c.globalAlpha = 0.75 * hit;
      c.fillStyle = '#fff';
      c.beginPath(); c.arc(p.x, p.y, RACER_R + 18 * (1 - hit), 0, TAU); c.fill();
    }
    if (out) {
      c.fillStyle = 'rgba(8,6,20,.8)';
      c.strokeStyle = 'rgba(255,255,255,.35)';
      c.lineWidth = 2;
      c.beginPath(); c.roundRect(p.x - 34, p.y - 12, 68, 26, 8); c.fill(); c.stroke();
      c.fillStyle = 'rgba(255,255,255,.8)';
      c.font = `800 16px ${FONT}`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText('OUT', p.x, p.y + 1);
      c.textBaseline = 'alphabetic';
    }
    c.restore();
  }

  /** How bright the touch flash is right now: 1 on the frame of the touch, fading over twenty. */
  private recentHit(b: Rush, i: number, f: number): number {
    let best = 0;
    for (const hit of b.hits) {
      if (hit.frame > f) break;
      if (hit.who === i && f - hit.frame < 20) best = Math.max(best, 1 - (f - hit.frame) / 20);
    }
    return best;
  }

  /** The holder's nameplate, above the orb and clear of the HUD. */
  private plate(b: Rush, f: number, mic: number): void {
    const view = this.views[mic];
    if (!view) return;
    const p = this.point(b, mic, f);
    const c = this.c;
    c.save();
    c.font = `700 24px ${FONT}`;
    const name = view.name;
    const w = Math.min(320, Math.max(170, c.measureText(name).width + 120));
    const top = Math.max(330, p.y - RACER_R - 92);
    c.translate(p.x, top);
    c.fillStyle = 'rgba(9,8,26,.9)';
    c.beginPath(); c.roundRect(-w / 2, 0, w, 54, 12); c.fill();
    c.strokeStyle = GOLD;
    c.lineWidth = 2.4;
    c.beginPath(); c.roundRect(-w / 2, 0, w, 54, 12); c.stroke();
    c.textAlign = 'left';
    c.fillStyle = '#fff';
    c.font = `700 24px ${FONT}`;
    c.fillText(name, -w / 2 + 18, 34);
    c.textAlign = 'right';
    c.font = `800 15px ${FONT}`;
    c.fillStyle = GOLD;
    c.fillText('MIC', w / 2 - 14, 32);
    c.restore();
  }

  /** A ring where a touch landed, and the screen flash on a knockout. */
  private touches(b: Rush, f: number): void {
    const c = this.c;
    for (const hit of b.hits as RushHit[]) {
      const age = f - hit.frame;
      if (age < 0 || age > 26) continue;
      const k = 1 - age / 26;
      c.save();
      c.globalAlpha = k * 0.8;
      c.strokeStyle = '#ff5577';
      c.lineWidth = 4;
      c.beginPath();
      c.arc(hit.x, hit.y, 30 + (1 - k) * 70, 0, TAU);
      c.stroke();
      c.restore();
    }
    for (const out of b.outs) {
      const age = f - out.frame;
      if (age < 0 || age > 14) continue;
      c.fillStyle = `rgba(255,90,120,${0.35 * (1 - age / 14)})`;
      c.fillRect(0, 0, WORLD_W, WORLD_H);
    }
  }

  private hud(b: Rush | null, f = 0): void {
    const c = this.c;
    c.textAlign = 'left';
    c.textBaseline = 'alphabetic';
    c.fillStyle = 'rgba(255,255,255,.72)';
    c.font = `800 30px ${FONT}`;
    c.fillText('RUSH', 48, 96);
    c.textAlign = 'right';
    c.font = `600 28px ${FONT}`;
    const down = b ? b.enemies.filter((e) => e.died >= 0 && e.died <= f).length : 0;
    c.fillText(b ? `${down} down · ${b.outs.filter((o) => o.frame <= f).length} out` : 'bullet heaven', WORLD_W - 48, 96);
    drawTitle(c, this.title, 212, TITLE_MAX_W);
  }

  private finish(f: number, b: Rush, pulse: number): void {
    const tail = Math.max(0, b.frames - Math.round(FINISH_SECS * FPS));
    const tailF = Math.min(tail, b.frames - 1);
    const mic = b.leader[tailF] ?? b.winner;
    const p = this.point(b, mic, tailF);
    const view = this.views[mic] ?? { name: 'MC', color: '#ff5577', face: null };
    // The last stand means the arena never truly empties, so only promise a last dancer when someone actually went out.
    const thinned = b.outs.length > 0;
    drawFinish(this.c, f, {
      frames: b.frames, fps: FPS, pulse,
      burstFrame: tail, cardFrame: tail,
      burstX: p.x, burstY: p.y - 20,
      name: view.name, color: view.color,
      heading: thinned ? 'LAST ONE HOLDING!' : 'RUSH OVER!', line: 'takes the mic',
      stats: `${b.kills} down · ${b.outs.length} out · ${b.n} MC${b.n === 1 ? '' : 's'}`,
    });
  }
}
