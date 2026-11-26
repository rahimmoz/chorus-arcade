import { layoutPlates, PLATE, type PlateItem } from './plates';
import { BENCH_ROW, BENCH_Y, BLUFF_FREEZE, FIG_H, FLOOR, FREEZE, FPS, figScale, WORLD_H, WORLD_W, type HotMic } from './hotmic';
import { drawCoverBadge, drawFinish, drawSubtitles, drawTitle, FINISH_SECS, FONT, shade, TITLE_MAX_W, type CoverImage, type RacerView } from './render';
import type { SubLine } from './subs';

const TAU = Math.PI * 2;
const GOLD = '#ffd166';
const PLATE_H = PLATE.h;
/** Plates stay under the title and above the dance floor's foot. */
const PLATE_VIEW = { left: 16, right: WORLD_W - 16, top: 352, bottom: FLOOR.cy + FLOOR.ry + 96 };

/** The audience behind the floor: fixed points, so the seats never pop between frames. */
const CROWD = Array.from({ length: 84 }, (_, i) => {
  const row = i % 3;
  return {
    x: 40 + ((i * 149) % (WORLD_W - 80)),
    y: 440 + row * 88 + ((i * 47) % 26),
    r: 15 + (i % 4) * 3,
    hand: i % 5 === 0 ? 1 : 0,
  };
});

/** Deterministic 0..1, so sparks land in the same place on every replay. */
const hash01 = (i: number, salt: number): number => {
  const v = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453;
  return v - Math.floor(v);
};

/**
 * Draws a Hot Mic clip: the club, the dance floor, the circle of dancers passing the mic, the moment the music stops
 * and one of them is caught, the bench they sit out on, and the shared finish card. A pure replay of the recording,
 * so the preview and the exported MP4 are the same frames.
 */
export class HotMicRenderer {
  readonly canvas: HTMLCanvasElement;
  private c: CanvasRenderingContext2D;
  private battle: HotMic | null = null;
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

  setBattle(battle: HotMic | null, views: RacerView[], pulse: Float32Array): void {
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
    this.crowd(pulse);

    if (!b) {
      this.floor(pulse);
      this.bench();
      drawCoverBadge(c, this.cover);
      c.fillStyle = 'rgba(255,255,255,.72)';
      c.textAlign = 'center';
      c.font = `600 44px ${FONT}`;
      c.fillText('Your dance floor shows up here', WORLD_W / 2, 900);
      c.font = `600 28px ${FONT}`;
      c.fillStyle = 'rgba(255,255,255,.42)';
      c.fillText('Add a song, name the crew, then build the clip.', WORLD_W / 2, 952);
      this.hud(b);
      drawSubtitles(c, this.subs, frame / FPS, 1780, 54);
      return;
    }

    const at = Math.min(frame, b.frames - 1);
    const mic = b.leader[at] ?? 0;
    const beat = this.beatAge(b, at);
    const frozen = this.freeze(b, at);

    this.floor(pulse);
    this.bench();

    // The holder stands in a pool of light that breathes with the song.
    const hp = this.point(b, mic, at);
    if (this.views[mic]) this.holderLight(hp.x, hp.y, this.views[mic]!.color, pulse);

    const sh = this.shake(at, b);
    c.save();
    c.translate(sh.x, sh.y);

    this.catches(at, b);

    const order = Array.from({ length: b.n }, (_, i) => i)
      .sort((p, q) => (b.pos[(at * b.n + p) * 3 + 1] ?? 0) - (b.pos[(at * b.n + q) * 3 + 1] ?? 0));
    for (const i of order) this.person(b, i, at, mic, beat, frozen, pulse);

    this.flights(b, at, pulse);
    this.plates(b, at, mic);
    c.restore();

    this.catchOverlay(at, b);
    this.bluffOverlay(at, b);
    this.vignette();
    this.hud(b, at);
    drawCoverBadge(c, this.cover);
    this.finish(at, b, pulse);
    drawSubtitles(c, this.subs, at / FPS, 1780, 54);
  }

  private point(b: HotMic, i: number, f: number): { x: number; y: number } {
    const k = (f * b.n + i) * 3;
    return { x: b.pos[k] ?? FLOOR.cx, y: b.pos[k + 1] ?? FLOOR.cy };
  }

  /** How many frames since the last beat: the dance bob, the floor pulse and the crowd all ride on it. */
  private beatAge(b: HotMic, f: number): number {
    let lo = 0, hi = b.beats.length - 1, idx = -1;
    while (lo <= hi) {
      const m = (lo + hi) >> 1;
      if (b.beats[m]! <= f) { idx = m; lo = m + 1; } else hi = m - 1;
    }
    return idx < 0 ? Infinity : f - b.beats[idx]!;
  }

  /** The catch whose freeze is running on this frame, if any. */
  private freeze(b: HotMic, f: number): { who: number; age: number } | null {
    for (const cut of b.cuts) {
      if (f >= cut.frame && f <= cut.frame + FREEZE) return { who: cut.who, age: f - cut.frame };
      if (cut.frame > f) break;
    }
    return null;
  }

  // ---------- The room ----------

  private backdrop(pulse: number): void {
    const c = this.c;
    const bg = c.createLinearGradient(0, 0, 0, WORLD_H);
    bg.addColorStop(0, '#100d26');
    bg.addColorStop(0.45, '#1d1746');
    bg.addColorStop(1, '#07060f');
    c.fillStyle = bg;
    c.fillRect(0, 0, WORLD_W, WORLD_H);

    // The club's back wall, breathing with the song.
    const halo = c.createRadialGradient(WORLD_W / 2, 940, 40, WORLD_W / 2, 940, 660);
    halo.addColorStop(0, `rgba(136,104,255,${0.24 + pulse * 0.1})`);
    halo.addColorStop(0.55, 'rgba(84,62,190,.16)');
    halo.addColorStop(1, 'rgba(30,22,80,0)');
    c.fillStyle = halo;
    c.fillRect(0, 180, WORLD_W, 1420);

    // Two spotlights from the ceiling, plus the beams that sweep the floor.
    for (const x of [220, WORLD_W - 220]) {
      c.save();
      c.globalAlpha = 0.05 + 0.03 * pulse;
      c.fillStyle = '#fff2d0';
      c.beginPath();
      c.moveTo(x - 46, -60); c.lineTo(x + 46, -60);
      c.lineTo(x + 250, FLOOR.cy + FLOOR.ry); c.lineTo(x - 250, FLOOR.cy + FLOOR.ry);
      c.fill();
      c.restore();
    }

    c.save();
    for (let i = 0; i < 42; i++) {
      const x = (hash01(i, 1) * WORLD_W + i * 11) % WORLD_W;
      const y = 160 + ((hash01(i, 2) * 1500 + pulse * 26 + i * 3) % 1480);
      c.globalAlpha = 0.05 + 0.09 * hash01(i, 3);
      c.fillStyle = '#fff';
      c.beginPath(); c.arc(x, y, 1.5 + hash01(i, 4) * 2.4, 0, TAU); c.fill();
    }
    c.restore();
  }

  private crowd(pulse: number): void {
    const c = this.c;
    c.save();
    for (const seat of CROWD) {
      const lift = seat.hand ? Math.sin((pulse + seat.x) * 6) * 9 : 0;
      c.globalAlpha = 0.16 + 0.12 * hash01(seat.x, seat.y);
      c.fillStyle = '#0b0920';
      c.beginPath(); c.arc(seat.x, seat.y, seat.r, 0, TAU); c.fill();
      c.beginPath(); c.roundRect(seat.x - seat.r * 1.5, seat.y + seat.r * 0.7, seat.r * 3, seat.r * 2.6, seat.r); c.fill();
      if (seat.hand) {
        c.globalAlpha = 0.18 + 0.26 * pulse;
        c.strokeStyle = '#8f7dff';
        c.lineWidth = 5;
        c.beginPath();
        c.moveTo(seat.x + seat.r * 0.7, seat.y + seat.r * 0.4);
        c.lineTo(seat.x + seat.r * 1.1, seat.y - seat.r * 1.5 + lift);
        c.stroke();
        c.fillStyle = '#a897ff';
        c.beginPath(); c.arc(seat.x + seat.r * 1.1, seat.y - seat.r * 1.7 + lift, 7, 0, TAU); c.fill();
      }
    }
    c.restore();
  }

  private floor(pulse: number): void {
    const c = this.c, { cx, cy, rx, ry } = FLOOR;
    c.save();
    c.beginPath(); c.ellipse(cx, cy, rx, ry, 0, 0, TAU); c.clip();

    const g = c.createRadialGradient(cx, cy - 50, 40, cx, cy, rx);
    g.addColorStop(0, '#312c72');
    g.addColorStop(0.6, '#1f1b4c');
    g.addColorStop(1, '#12102c');
    c.fillStyle = g;
    c.fillRect(cx - rx, cy - ry, rx * 2, ry * 2);

    // Rings that travel out from the middle on the beat.
    for (let i = 0; i < 4; i++) {
      const k = (((pulse * 5 + i / 4) % 1) + 1) % 1;
      c.globalAlpha = 0.1 + 0.2 * (1 - k);
      c.strokeStyle = '#a99bff';
      c.lineWidth = 3;
      c.beginPath(); c.ellipse(cx, cy, rx * k, ry * k, 0, 0, TAU); c.stroke();
    }

    // Painted spokes and rings, so the floor reads as a floor rather than a glow.
    c.globalAlpha = 1;
    c.strokeStyle = 'rgba(160,150,255,.10)';
    c.lineWidth = 2;
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * TAU;
      c.beginPath(); c.moveTo(cx, cy); c.lineTo(cx + Math.cos(a) * rx, cy + Math.sin(a) * ry); c.stroke();
    }
    for (const d of [0.34, 0.62, 0.86]) {
      c.beginPath(); c.ellipse(cx, cy, rx * d, ry * d, 0, 0, TAU); c.stroke();
    }
    c.restore();

    // The rim: a glow, then the bright edge.
    c.save();
    c.shadowColor = '#7c6bff';
    c.shadowBlur = 26 + 34 * pulse;
    c.strokeStyle = 'rgba(150,135,255,.6)';
    c.lineWidth = 9;
    c.beginPath(); c.ellipse(cx, cy, rx, ry, 0, 0, TAU); c.stroke();
    c.shadowBlur = 0;
    c.strokeStyle = 'rgba(226,222,255,.78)';
    c.lineWidth = 2.5;
    c.beginPath(); c.ellipse(cx, cy, rx, ry, 0, 0, TAU); c.stroke();
    c.restore();
  }

  /** The bench the caught dancers sit on: two padded rows under the floor. */
  private bench(): void {
    const c = this.c;
    for (let row = 0; row < 2; row++) {
      const y = BENCH_Y + row * BENCH_ROW;
      c.save();
      c.fillStyle = 'rgba(16,14,38,.9)';
      c.beginPath(); c.roundRect(70, y - 54, WORLD_W - 140, 20, 10); c.fill();
      c.strokeStyle = 'rgba(160,146,255,.22)';
      c.lineWidth = 2;
      c.beginPath(); c.roundRect(70, y - 54, WORLD_W - 140, 20, 10); c.stroke();
      for (const x of [110, WORLD_W - 110]) {
        c.fillStyle = 'rgba(16,14,38,.9)';
        c.beginPath(); c.roundRect(x - 7, y - 36, 14, 36, 6); c.fill();
      }
      c.restore();
    }
  }

  private holderLight(x: number, y: number, color: string, pulse: number): void {
    const c = this.c;
    c.save();
    const pool = c.createRadialGradient(x, y - 10, 10, x, y - 10, 150);
    pool.addColorStop(0, `${color}66`);
    pool.addColorStop(1, `${color}00`);
    c.fillStyle = pool;
    c.beginPath(); c.ellipse(x, y - 6, 150, 54, 0, 0, TAU); c.fill();
    c.restore();
    c.save();
    c.strokeStyle = `${color}88`;
    c.lineWidth = 3;
    c.beginPath(); c.ellipse(x, y + 2, 62 + 9 * pulse, 17 + 4 * pulse, 0, 0, TAU); c.stroke();
    c.restore();
  }

  private vignette(): void {
    const c = this.c;
    const g = c.createRadialGradient(WORLD_W / 2, 980, WORLD_W * 0.44, WORLD_W / 2, 980, WORLD_W * 1.0);
    g.addColorStop(0, 'rgba(4,3,12,0)');
    g.addColorStop(1, 'rgba(4,3,12,.74)');
    c.fillStyle = g;
    c.fillRect(0, 0, WORLD_W, WORLD_H);
  }

  private hud(b: HotMic | null, f = 0): void {
    const c = this.c;
    c.textAlign = 'left';
    c.fillStyle = 'rgba(255,255,255,.72)';
    c.font = `800 30px ${FONT}`;
    c.fillText('HOT MIC', 48, 96);
    c.textAlign = 'right';
    c.font = `600 28px ${FONT}`;
    const caught = b ? b.cuts.filter((cut) => cut.frame <= f).length : 0;
    c.fillText(b ? `${caught} caught of ${b.n}` : 'musical chairs', WORLD_W - 48, 96);
    drawTitle(c, this.title, 212, TITLE_MAX_W);
  }

  // ---------- The dancers ----------

  private person(b: HotMic, i: number, f: number, mic: number, beat: number, frozen: { who: number; age: number } | null, pulse: number): void {
    const view = this.views[i];
    if (!view) return;
    const p = this.point(b, i, f);
    const cut = b.cuts.find((x) => x.who === i && f >= x.frame);
    const seated = !!cut && f >= cut.grab + 10;
    const caught = !!cut && f >= cut.frame && f <= cut.grab + 16;
    const scale = figScale(p.y, seated);
    const bobbing = frozen || seated ? 0 : Math.max(0, 1 - beat / 16);
    const bounce = bobbing * 16 * Math.abs(Math.sin((beat / 16) * Math.PI));
    const flash = caught ? Math.max(0, 1 - (f - (cut?.frame ?? 0)) / 22) : 0;
    const lean = b.pos[(f * b.n + i) * 3 + 2] ?? 0;

    const c = this.c;
    const color = seated ? shade(view.color, -0.5) : view.color;
    const lift = seated ? 54 : 0;
    const mouth = i === mic && !seated;

    c.save();
    c.translate(p.x, p.y - bounce);
    c.rotate(lean * 0.7);
    c.scale(scale, scale);
    c.globalAlpha = seated ? 0.62 : 1;

    c.fillStyle = 'rgba(0,0,0,.4)';
    c.beginPath(); c.ellipse(0, 4, 50, 12, 0, 0, TAU); c.fill();

    // Legs (or a lap, on the bench) and shoes.
    c.fillStyle = shade(color, -0.55);
    if (seated) {
      c.beginPath(); c.roundRect(-36, -40, 74, 26, 12); c.fill();
      c.fillStyle = shade(color, -0.72);
      c.beginPath(); c.roundRect(18, -16, 30, 12, 6); c.fill();
    } else {
      c.beginPath(); c.roundRect(-22, -50, 18, 46, 9); c.fill();
      c.beginPath(); c.roundRect(4, -50, 18, 46, 9); c.fill();
      c.fillStyle = shade(color, -0.72);
      c.beginPath(); c.roundRect(-28, -10, 28, 12, 6); c.fill();
      c.beginPath(); c.roundRect(0, -10, 28, 12, 6); c.fill();
    }

    // Torso: a jacket in the character's colour.
    const body = c.createLinearGradient(0, -124 + lift, 0, -46 + lift);
    body.addColorStop(0, shade(color, 0.3));
    body.addColorStop(1, shade(color, -0.34));
    c.fillStyle = body;
    c.beginPath(); c.roundRect(-32, -120 + lift, 64, 82, 24); c.fill();
    c.fillStyle = 'rgba(255,255,255,.14)';
    c.beginPath(); c.roundRect(-24, -114 + lift, 48, 16, 8); c.fill();

    // Free arm, and the mic arm raised when they are on it.
    c.strokeStyle = shade(color, -0.3);
    c.lineWidth = 15;
    c.lineCap = 'round';
    c.beginPath(); c.moveTo(-27, -108 + lift); c.lineTo(-40, -62 + lift); c.stroke();
    if (mouth) {
      c.strokeStyle = shade(color, -0.12);
      c.beginPath(); c.moveTo(27, -108 + lift); c.lineTo(44, -148 + lift); c.stroke();
      c.save();
      c.translate(46, -156 + lift);
      c.scale(1.35, 1.35);
      this.micIcon(c, view.color, pulse);
      c.restore();
    } else {
      c.strokeStyle = shade(color, -0.3);
      c.beginPath(); c.moveTo(27, -108 + lift); c.lineTo(39, -64 + lift); c.stroke();
    }

    // Head, headphones and face.
    const head = c.createRadialGradient(-10, -150 + lift, 6, 0, -142 + lift, 40);
    head.addColorStop(0, shade(color, 0.42));
    head.addColorStop(1, shade(color, -0.25));
    c.fillStyle = head;
    c.beginPath(); c.arc(0, -142 + lift, 32, 0, TAU); c.fill();
    c.save();
    c.beginPath(); c.arc(0, -142 + lift, 28, 0, TAU); c.clip();
    if (view.face) {
      const w = view.face.width, h = view.face.height, crop = Math.min(w, h);
      c.drawImage(view.face, (w - crop) / 2, (h - crop) / 2, crop, crop, -28, -170 + lift, 56, 56);
    } else {
      c.fillStyle = 'rgba(10,9,26,.72)';
      c.beginPath(); c.arc(-10, -148 + lift, 5, 0, TAU); c.fill();
      c.beginPath(); c.arc(10, -148 + lift, 5, 0, TAU); c.fill();
      if (mouth) {
        c.fillStyle = 'rgba(10,9,26,.85)';
        c.beginPath(); c.ellipse(0, -128 + lift, 8, 6 + 4 * Math.abs(Math.sin(f * 0.9)), 0, 0, TAU); c.fill();
      } else {
        c.strokeStyle = 'rgba(10,9,26,.7)';
        c.lineWidth = 3;
        c.beginPath(); c.arc(0, -132 + lift, 9, 0.25 * Math.PI, 0.75 * Math.PI); c.stroke();
      }
    }
    c.restore();
    c.strokeStyle = 'rgba(255,255,255,.5)';
    c.lineWidth = 3;
    c.beginPath(); c.arc(0, -142 + lift, 32, 0, TAU); c.stroke();

    c.strokeStyle = '#12102a';
    c.lineWidth = 8;
    c.beginPath(); c.arc(0, -146 + lift, 40, Math.PI * 1.12, Math.PI * 1.88); c.stroke();
    c.fillStyle = '#12102a';
    c.beginPath(); c.roundRect(-42, -154 + lift, 14, 26, 7); c.fill();
    c.beginPath(); c.roundRect(28, -154 + lift, 14, 26, 7); c.fill();
    c.fillStyle = view.color;
    c.beginPath(); c.arc(-35, -141 + lift, 3.5, 0, TAU); c.fill();
    c.beginPath(); c.arc(35, -141 + lift, 3.5, 0, TAU); c.fill();

    if (seated) {
      c.globalAlpha = 0.8;
      c.fillStyle = 'rgba(10,9,26,.85)';
      c.strokeStyle = 'rgba(255,255,255,.35)';
      c.lineWidth = 2;
      c.beginPath(); c.roundRect(-30, -200 + lift, 60, 28, 9); c.fill(); c.stroke();
      c.fillStyle = 'rgba(255,255,255,.75)';
      c.font = `800 17px ${FONT}`;
      c.textAlign = 'center';
      c.fillText('OUT', 0, -181 + lift);
    }

    if (flash > 0) {
      c.globalAlpha = 0.75 * flash;
      c.fillStyle = '#fff';
      c.beginPath(); c.arc(0, -84, 58, 0, TAU); c.fill();
    }

    c.restore();
  }

  private micIcon(c: CanvasRenderingContext2D, color: string, pulse: number): void {
    c.save();
    c.rotate(0.16);
    c.fillStyle = '#26223f';
    c.beginPath(); c.roundRect(-7, -18, 14, 34, 7); c.fill();
    c.fillStyle = '#f1efff';
    c.beginPath(); c.arc(0, -24, 10, 0, TAU); c.fill();
    c.strokeStyle = 'rgba(12,11,32,.35)';
    c.lineWidth = 1.5;
    for (const dx of [-4, 0, 4]) { c.beginPath(); c.moveTo(dx, -32); c.lineTo(dx, -17); c.stroke(); }
    c.strokeStyle = color;
    c.lineWidth = 3;
    c.globalAlpha = 0.35 + 0.35 * pulse;
    for (const dr of [16, 26]) { c.beginPath(); c.arc(0, -26, dr, -0.65 * Math.PI, 0.65 * Math.PI); c.stroke(); }
    c.restore();
  }

  /** The mic in the air between two hands: an arc, with a spin, landing exactly as the voice changes. */
  private flights(b: HotMic, f: number, pulse: number): void {
    const FLIGHT = 12;
    for (const pass of b.passes) {
      const t0 = pass.frame - FLIGHT;
      if (f < t0 || f > pass.frame) continue;
      const t = (f - t0) / FLIGHT;
      const a = this.point(b, pass.from, f), z = this.point(b, pass.to, f);
      const x = a.x + (z.x - a.x) * t;
      const y = a.y + (z.y - a.y) * t - Math.sin(Math.PI * t) * 95;
      const color = this.views[pass.from]?.color ?? '#fff';
      const c = this.c;
      const scale = figScale(y);
      c.save();
      c.translate(x, y - 132 * scale);
      c.scale(1.5, 1.5);
      c.rotate(t * 7);
      c.globalAlpha = 0.95;
      c.shadowColor = color;
      c.shadowBlur = 16;
      this.micIcon(c, color, pulse);
      c.restore();
      // A thin trail, so the throw reads at a glance.
      c.save();
      c.globalAlpha = 0.3;
      c.strokeStyle = color;
      c.lineWidth = 4;
      c.beginPath();
      c.moveTo(a.x, a.y - 150);
      c.quadraticCurveTo((a.x + z.x) / 2, (a.y + z.y) / 2 - 240, z.x, z.y - 150);
      c.stroke();
      c.restore();
    }
  }

  // ---------- Plates ----------

  /** Only the holder is plated at rest: with a dozen dancers, a plate each would be a wall of text. */
  private plates(b: HotMic, f: number, mic: number): void {
    const c = this.c;
    c.font = `700 24px ${FONT}`;
    const items: PlateItem[] = [];
    const holder = this.views[mic];
    if (holder) {
      const p = this.point(b, mic, f);
      const scale = figScale(p.y);
      items.push({
        i: mic, x: p.x, top: p.y - FIG_H * scale - 96, mic: true,
        w: Math.min(300, Math.max(178, c.measureText(holder.name).width + 124)),
      });
    }
    const caught = b.cuts.find((x) => f >= x.frame && f <= x.frame + 70);
    const victim = caught?.who ?? -1;
    if (caught && caught.who !== mic) {
      const view = this.views[caught.who];
      if (view) {
        const p = this.point(b, caught.who, caught.frame);
        items.push({
          i: caught.who, x: p.x, top: p.y - FIG_H * 0.9 - 118, mic: false,
          w: Math.min(300, Math.max(178, c.measureText(view.name).width + 116)),
        });
      }
    }
    const placed = layoutPlates(items, PLATE_VIEW);
    for (const s of placed) {
      const view = this.views[s.i]!;
      const isHolder = s.i === mic;
      // During the freeze the holder is the one who was caught, so the plate turns red with them.
      const asCaught = !isHolder || victim === mic;
      const w = s.w, barW = w - 22;
      c.save();
      c.translate(s.x, s.top);
      c.fillStyle = 'rgba(9,8,26,.9)';
      c.beginPath(); c.roundRect(-w / 2, 0, w, PLATE_H, 12); c.fill();
      c.lineWidth = isHolder ? 2.6 : 2;
      c.strokeStyle = isHolder ? view.color : '#ff5d7a';
      c.beginPath(); c.roundRect(-w / 2, 0, w, PLATE_H, 12); c.stroke();

      c.strokeStyle = isHolder ? GOLD : '#ff5d7a';
      c.lineWidth = 2;
      c.beginPath(); c.arc(-w / 2 + 16, 20, 5, 0, TAU); c.stroke();
      c.beginPath(); c.moveTo(-w / 2 + 16, 25); c.lineTo(-w / 2 + 16, 31); c.stroke();
      c.beginPath(); c.moveTo(-w / 2 + 12, 31); c.lineTo(-w / 2 + 20, 31); c.stroke();

      c.textAlign = 'left';
      c.fillStyle = '#fff';
      c.font = `700 24px ${FONT}`;
      c.fillText(view.name, -w / 2 + 28, 29);

      c.textAlign = 'right';
      c.font = `800 15px ${FONT}`;
      c.fillStyle = asCaught ? '#ff9fb0' : GOLD;
      c.fillText(asCaught ? 'CAUGHT' : 'MIC', w / 2 - 9, 24);

      // The bar is the crowd's patience with the mic: full while it is moving, flat on the one it caught.
      if (asCaught) {
        c.fillStyle = 'rgba(255,93,122,.9)';
        c.beginPath(); c.roundRect(-barW / 2, PLATE.barTop, barW, PLATE.barH, 8); c.fill();
      } else {
        c.fillStyle = 'rgba(255,255,255,.12)';
        c.beginPath(); c.roundRect(-barW / 2, PLATE.barTop, barW, PLATE.barH, 8); c.fill();
        c.fillStyle = view.color;
        const wobble = 0.72 + 0.18 * Math.sin(f * 0.12);
        c.beginPath(); c.roundRect(-barW / 2, PLATE.barTop, barW * wobble, PLATE.barH, 8); c.fill();
      }
      c.restore();
    }
  }

  // ---------- Catches ----------

  /** The freeze flash, the spotlight that finds the caught dancer, and the sparks at their feet. */
  private catches(f: number, b: HotMic): void {
    const c = this.c;
    for (const cut of b.cuts) {
      const age = f - cut.frame;
      if (age < 0 || age > FREEZE + 34) continue;
      const p = this.point(b, cut.who, cut.frame);
      const view = this.views[cut.who];
      const k = Math.max(0, 1 - age / (FREEZE + 34));

      c.save();
      // A cone from the rig above, so it reads as the lighting desk finding them.
      c.globalAlpha = 0.16 + 0.2 * k;
      c.fillStyle = '#ff8fa3';
      c.beginPath();
      c.moveTo(p.x - 26, 150); c.lineTo(p.x + 26, 150);
      c.lineTo(p.x + 120, p.y); c.lineTo(p.x - 120, p.y);
      c.closePath(); c.fill();
      c.restore();

      // Rings at their feet, and sparks.
      c.save();
      c.globalAlpha = k;
      c.strokeStyle = '#ff5d7a';
      c.lineWidth = 4 + 4 * k;
      c.beginPath(); c.ellipse(p.x, p.y + 2, 50 + (1 - k) * 150, 16 + (1 - k) * 46, 0, 0, TAU); c.stroke();
      for (let s = 0; s < 14; s++) {
        const a = (s / 14) * TAU + cut.frame * 0.2, d = 30 + (1 - k) * 140;
        c.globalAlpha = k * 0.9;
        c.fillStyle = s % 3 === 0 ? '#fff' : (view?.color ?? '#ff5d7a');
        c.beginPath();
        c.arc(p.x + Math.cos(a) * d, p.y - 60 + Math.sin(a) * d * 0.6, 2 + 4 * k, 0, TAU);
        c.fill();
      }
      c.restore();
    }
  }

  /** Screen-space parts of a catch: the flash, the record-scratch lines, the stamp and the banner. */
  private catchOverlay(f: number, b: HotMic): void {
    const c = this.c;
    for (const cut of b.cuts) {
      const age = f - cut.frame;
      if (age < 0 || age > 46) continue; // the banner is the longest-lived part of the catch
      const view = this.views[cut.who];
      const name = (view?.name ?? '').toUpperCase();

      if (age < 7) {
        c.fillStyle = `rgba(255,255,255,${0.4 * (1 - age / 7)})`;
        c.fillRect(0, 0, WORLD_W, WORLD_H);
      }
      if (age < 14) {
        // Two scratch lines, like a needle jumping.
        c.save();
        c.globalAlpha = 0.5 * (1 - age / 14);
        c.fillStyle = '#fff';
        for (const y of [600, 1150]) c.fillRect(0, y + Math.sin(age + y) * 12, WORLD_W, 4);
        c.restore();
      }

      if (age < FREEZE + 16) {
        const pop = Math.min(1, age / 7);
        const scale = 0.6 + 0.4 * pop;
        const p = this.point(b, cut.who, cut.frame);
        c.save();
        c.globalAlpha = age > FREEZE ? Math.max(0, 1 - (age - FREEZE) / 16) : 1;
        c.translate(p.x, p.y - FIG_H * 0.9 - 204);
        c.scale(scale, scale);
        c.rotate(-0.06 + 0.06 * Math.sin(age * 0.4));
        c.font = `800 44px ${FONT}`;
        c.textAlign = 'center';
        c.lineWidth = 12;
        c.lineJoin = 'round';
        c.strokeStyle = 'rgba(18,4,12,.9)';
        c.strokeText('CAUGHT!', 0, 0);
        c.fillStyle = '#ff5d7a';
        c.fillText('CAUGHT!', 0, 0);
        c.restore();
      }

      if (age < 46) {
        // A banner under the title, clear of the plates and the sleeve.
        const label = `MUSIC STOPS · ${name} IS OUT`;
        c.save();
        c.font = `800 24px ${FONT}`;
        c.globalAlpha = age < 6 ? age / 6 : Math.min(1, (46 - age) / 10);
        const w = Math.min(720, c.measureText(label).width + 60);
        c.fillStyle = GOLD;
        c.beginPath(); c.roundRect(WORLD_W / 2 - w / 2, 356, w, 48, 24); c.fill();
        c.fillStyle = '#201a05';
        c.textAlign = 'center';
        c.fillText(label, WORLD_W / 2, 388);
        c.restore();
      }
    }
  }

  /** A bluff stop: a blue-white flash, a stamp, and the banner that calls the whole thing off. */
  private bluffOverlay(f: number, b: HotMic): void {
    const c = this.c;
    for (const bluff of b.bluffs) {
      const age = f - bluff.frame;
      if (age < 0 || age > BLUFF_FREEZE + 24) continue;
      const who = b.leader[bluff.frame] ?? 0;
      const p = this.point(b, who, bluff.frame);

      if (age < 6) {
        c.fillStyle = `rgba(143,232,255,${0.22 * (1 - age / 6)})`;
        c.fillRect(0, 0, WORLD_W, WORLD_H);
      }

      const pop = Math.min(1, age / 6);
      const out = age > BLUFF_FREEZE ? Math.max(0, 1 - (age - BLUFF_FREEZE) / 24) : 1;
      c.save();
      c.globalAlpha = out;
      c.translate(p.x, p.y - FIG_H * 0.9 - 204);
      c.scale(0.6 + 0.4 * pop, 0.6 + 0.4 * pop);
      c.rotate(0.05 - 0.1 * pop);
      c.font = `800 40px ${FONT}`;
      c.textAlign = 'center';
      c.lineWidth = 12;
      c.lineJoin = 'round';
      c.strokeStyle = 'rgba(4,18,26,.9)';
      c.strokeText('FALSE ALARM!', 0, 0);
      c.fillStyle = '#8fe8ff';
      c.fillText('FALSE ALARM!', 0, 0);
      c.restore();

      if (age < 40) {
        const label = 'FALSE STOP · NOBODY IS OUT';
        c.save();
        c.font = `800 24px ${FONT}`;
        c.globalAlpha = age < 6 ? age / 6 : Math.min(1, (40 - age) / 10);
        const w = Math.min(720, c.measureText(label).width + 60);
        c.fillStyle = '#8fe8ff';
        c.beginPath(); c.roundRect(WORLD_W / 2 - w / 2, 356, w, 48, 24); c.fill();
        c.fillStyle = '#062a33';
        c.textAlign = 'center';
        c.fillText(label, WORLD_W / 2, 388);
        c.restore();
      }
    }
  }

  /** A decaying shake on each catch, so the stop has weight. */
  private shake(f: number, b: HotMic): { x: number; y: number } {
    let amp = 0;
    for (const cut of b.cuts) {
      const age = f - cut.frame;
      if (age < 0 || age > 12) continue;
      amp = Math.max(amp, 10 * (1 - age / 12));
    }
    return amp ? { x: Math.sin(f * 2.7) * amp, y: Math.cos(f * 3.1) * amp } : { x: 0, y: 0 };
  }

  // ---------- The ending ----------

  private finish(f: number, b: HotMic, pulse: number): void {
    const tail = Math.max(0, b.frames - Math.round(FINISH_SECS * FPS));
    const tailF = Math.min(tail, b.frames - 1);
    const mic = b.leader[tailF] ?? b.winner;
    const p = this.point(b, mic, tailF);
    const view = this.views[mic] ?? { name: 'MC', color: '#8a86e8', face: null };
    // Only promise a last dancer when the schedule actually got the crew down to one.
    const thinned = b.cuts.length >= b.n - 1;
    drawFinish(this.c, f, {
      frames: b.frames, fps: FPS, pulse,
      burstFrame: tail, cardFrame: tail,
      burstX: p.x, burstY: p.y - FIG_H * 0.6,
      name: view.name, color: view.color,
      heading: thinned ? 'LAST ONE HOLDING!' : 'MIC DROP!', line: 'takes the mic',
      stats: `${b.cuts.length} caught · ${b.n} MC${b.n === 1 ? '' : 's'}`,
    });
  }
}
