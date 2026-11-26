import { ARENA, FPS, ORB_R, PILLAR_R, WORLD_H, WORLD_W, type Duel, type Venue, type Weapon } from './clash';
import { layoutPlates, PLATE, type PlateItem } from './plates';
import { drawCoverBadge, drawFinish, drawSubtitles, drawTitle, FINISH_SECS, FONT, shade, TITLE_MAX_W, type CoverImage, type RacerView } from './render';
import type { SubLine } from './subs';

const TAU = Math.PI * 2;
/** Zoomed about this point, so the ring fills the frame instead of floating in empty space. */
const ZOOM = 1.3;
const CX = WORLD_W / 2;
const CY = 1010;

/** Each power's own colour, so an effect reads as that power even when two fighters share a shirt colour. */
const POWER_COLOR: Record<Weapon, string> = {
  beam: '#8fd8ff', blade: '#e6f3ff', shield: '#7dffc8', burst: '#ffd166',
  kamehameha: '#57c8ff', rasengan: '#79dcff', chidori: '#c8f0ff',
  getsuga: '#ff3355', spiritgun: '#8fa8ff', hollow: '#c46bff', domain: '#b06bff',
  thunder: '#ffe066', water: '#4fc3f7', firefist: '#ff8a3d', gumgum: '#ff6f9c',
  detroit: '#9fb3ff', onepunch: '#ffffff', senbon: '#ffb3d9',
};
/** What the nameplate's power tag says; exported so the layout can be stress-tested with the real strings. */
export const POWER_SHORT: Record<Weapon, string> = {
  beam: 'BEAM', blade: 'BLADE', shield: 'SHIELD', burst: 'SHOCKWAVE',
  kamehameha: 'KAME', rasengan: 'RASENGAN', chidori: 'CHIDORI', getsuga: 'GETSUGA',
  spiritgun: 'SPIRIT GUN', hollow: 'HOLLOW', domain: 'DOMAIN', thunder: 'THUNDER',
  water: 'WATER', firefist: 'FIRE FIST', gumgum: 'GUM-GUM', detroit: 'SMASH',
  onepunch: 'ONE PUNCH', senbon: 'PETALS',
};
/** The shape of the weapon that orbits each orb: a carried blade, a shield, an element, a fist or a barrier. */
type Sigil = 'sword' | 'orb' | 'shield' | 'barrier' | 'fist' | 'petal' | 'wave' | 'flame' | 'star';
const SIGIL: Record<Weapon, Sigil> = {
  beam: 'orb', blade: 'sword', shield: 'shield', burst: 'star',
  kamehameha: 'orb', rasengan: 'orb', chidori: 'sword', getsuga: 'sword',
  spiritgun: 'orb', hollow: 'orb', domain: 'barrier', thunder: 'sword',
  water: 'wave', firefist: 'flame', gumgum: 'fist', detroit: 'fist',
  onepunch: 'fist', senbon: 'petal',
};

interface Pt { x: number; y: number }
/** Fixed crowd points around the ring, so the seats never pop between frames. */
const CROWD = Array.from({ length: 64 }, (_, i) => {
  const a = (i / 64) * TAU + (i % 3) * 0.012;
  const d = ARENA.r + 46 + (i % 7) * 9;
  return { x: ARENA.x + Math.cos(a) * d, y: ARENA.y + Math.sin(a) * d, r: 3 + (i % 4) };
});

/** The world rectangle the zoom actually shows, so a nudged plate can never slide out of frame. */
export const VIEW = {
  left: CX - CX / ZOOM, right: CX + (WORLD_W - CX) / ZOOM,
  top: CY - CY / ZOOM, bottom: CY + (WORLD_H - CY) / ZOOM,
};

/** A placed nameplate: where it ended up and the orb it belongs to. */
interface PlateSlot extends PlateItem { orbX: number; orbY: number }

/**
 * Draws a Mic Clash duel: the ring, every orb in it with its health, the weapons landing on the beat, the mic on
 * whoever is singing, and the shared finish card. A pure replay of the recording, so preview and export match.
 */
export class ClashRenderer {
  readonly canvas: HTMLCanvasElement;
  private c: CanvasRenderingContext2D;
  private duel: Duel | null = null;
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

  setDuel(duel: Duel | null, views: RacerView[], pulse: Float32Array): void {
    this.duel = duel;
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
    const c = this.c, duel = this.duel, frame = Math.max(0, f);
    const pulse = this.pulse[Math.min(frame, Math.max(0, this.pulse.length - 1))] ?? 0;

    this.backdrop(pulse);

    if (!duel) {
      drawCoverBadge(c, this.cover);
      c.fillStyle = '#8d8bc4';
      c.textAlign = 'center';
      c.font = `600 44px ${FONT}`;
      c.fillText('Your duel shows up here', WORLD_W / 2, WORLD_H / 2);
      drawSubtitles(c, this.subs, frame / FPS, 1730, 56);
      return;
    }

    const at = Math.min(frame, duel.frames - 1);
    const mic = duel.leader[at] ?? 0;
    const shake = this.shake(frame, duel);

    c.save();
    c.translate(CX + shake.x, CY + shake.y);
    c.scale(ZOOM, ZOOM);
    c.translate(-CX, -CY);
    this.ring(pulse);
    this.pit(duel.venue, pulse);
    this.crowd(pulse);
    this.trails(duel, at);
    this.effects(frame, duel);
    for (let i = 0; i < duel.n; i++) this.orb(duel, i, at, i === mic, pulse);
    this.plates(duel, at, mic, pulse);
    c.restore();

    this.koFlash(frame, duel);
    this.vignette();
    this.hud(duel);
    drawCoverBadge(c, this.cover);

    // The shared ending: a fight has no tape to break, so the last stretch is the celebration.
    const tail = Math.max(0, duel.frames - Math.round(FINISH_SECS * FPS));
    const burstAt = Math.min(tail, duel.frames - 1);
    const burst = this.at(duel, duel.leader[burstAt] ?? mic, burstAt);
    const view = this.views[mic] ?? { name: 'Fighter', color: '#8a86e8', face: null };
    const total = duel.clashes.length;
    drawFinish(c, frame, {
      frames: duel.frames, fps: FPS, pulse,
      burstFrame: tail, cardFrame: tail,
      burstX: CX + (burst.x - CX) * ZOOM,
      burstY: CY + (burst.y - CY) * ZOOM,
      name: view.name, color: view.color,
      heading: 'K.O.!', line: 'takes the mic',
      stats: `${total} clash${total === 1 ? '' : 'es'} · ${duel.n} fighter${duel.n === 1 ? '' : 's'}`,
    });

    drawSubtitles(c, this.subs, frame / FPS, 1730, 56);
  }

  private at(duel: Duel, i: number, f: number): { x: number; y: number } {
    const k = (f * duel.n + i) * 3;
    return { x: duel.pos[k] ?? ARENA.x, y: duel.pos[k + 1] ?? ARENA.y };
  }

  private backdrop(pulse: number): void {
    const c = this.c;
    const bg = c.createRadialGradient(ARENA.x, 840, 80, ARENA.x, ARENA.y, 1280);
    bg.addColorStop(0, '#26285f');
    bg.addColorStop(0.45, '#13143a');
    bg.addColorStop(1, '#060714');
    c.fillStyle = bg;
    c.fillRect(0, 0, WORLD_W, WORLD_H);

    // Two soft spotlights from the top corners.
    c.save();
    c.globalAlpha = 0.06 + 0.02 * pulse;
    c.fillStyle = '#8fa0ff';
    c.beginPath(); c.moveTo(60, -80); c.lineTo(300, -80); c.lineTo(760, WORLD_H); c.lineTo(300, WORLD_H); c.fill();
    c.beginPath(); c.moveTo(WORLD_W - 300, -80); c.lineTo(WORLD_W - 60, -80); c.lineTo(WORLD_W - 300, WORLD_H); c.lineTo(WORLD_W - 760, WORLD_H); c.fill();
    c.restore();
  }

  private ring(pulse: number): void {
    const c = this.c;
    c.save();
    const mat = c.createRadialGradient(ARENA.x, ARENA.y - 120, 60, ARENA.x, ARENA.y, ARENA.r);
    mat.addColorStop(0, 'rgba(92,104,255,.22)');
    mat.addColorStop(1, 'rgba(40,46,120,.28)');
    c.beginPath(); c.arc(ARENA.x, ARENA.y, ARENA.r, 0, TAU);
    c.fillStyle = mat; c.fill();

    // Painted spokes and rings on the mat.
    c.strokeStyle = 'rgba(255,255,255,.055)'; c.lineWidth = 2;
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * TAU;
      c.beginPath(); c.moveTo(ARENA.x, ARENA.y);
      c.lineTo(ARENA.x + Math.cos(a) * ARENA.r, ARENA.y + Math.sin(a) * ARENA.r); c.stroke();
    }
    for (const d of [0.35, 0.66]) { c.beginPath(); c.arc(ARENA.x, ARENA.y, ARENA.r * d, 0, TAU); c.stroke(); }

    // The ropes: a glow, a bright rim, a thin inner line.
    c.shadowColor = '#6d7cff';
    c.shadowBlur = 30 + 40 * pulse;
    c.lineWidth = 12; c.strokeStyle = 'rgba(120,135,255,.55)';
    c.beginPath(); c.arc(ARENA.x, ARENA.y, ARENA.r, 0, TAU); c.stroke();
    c.shadowBlur = 0;
    c.lineWidth = 3; c.strokeStyle = 'rgba(220,226,255,.75)';
    c.beginPath(); c.arc(ARENA.x, ARENA.y, ARENA.r - 7, 0, TAU); c.stroke();
    c.restore();
  }

  /**
   * The pit's post: a raised, armoured column in the middle of the ring, drawn at the radius the sim keeps every orb
   * out of. On the open ring it draws nothing, so the classic venue is untouched.
   */
  private pit(venue: Venue, pulse: number): void {
    if (venue !== 'pit') return;
    const c = this.c, x = ARENA.x, y = ARENA.y, r = PILLAR_R;
    c.save();

    // The shadow it throws across the mat, then the column itself.
    c.fillStyle = 'rgba(0,0,0,.5)';
    c.beginPath(); c.ellipse(x + 18, y + 34, r * 1.1, r * 0.6, 0, 0, TAU); c.fill();
    const g = c.createLinearGradient(x, y - r, x, y + r);
    g.addColorStop(0, '#55518f');
    g.addColorStop(0.45, '#302d63');
    g.addColorStop(1, '#161530');
    c.fillStyle = g;
    c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill();

    // Hazard stripes round the rim, so the wall reads as something you are meant to bounce off.
    c.save();
    c.beginPath(); c.arc(x, y, r, 0, TAU); c.clip();
    c.strokeStyle = 'rgba(255,209,102,.5)';
    c.lineWidth = 14;
    for (let i = -6; i <= 6; i++) {
      c.beginPath();
      c.moveTo(x - r * 1.4 + i * 34, y - r * 1.4);
      c.lineTo(x + i * 34, y + r * 1.4);
      c.stroke();
    }
    c.restore();

    // A dark hatch and a lamp in the middle, breathing with the song.
    c.fillStyle = 'rgba(10,10,28,.72)';
    c.beginPath(); c.arc(x, y, r * 0.7, 0, TAU); c.fill();
    c.strokeStyle = 'rgba(255,255,255,.22)';
    c.lineWidth = 2;
    for (const d of [0.3, 0.5, 0.7]) {
      c.beginPath(); c.arc(x, y, r * d, 0, TAU); c.stroke();
    }
    c.shadowColor = '#ffd166';
    c.shadowBlur = 24 + 26 * pulse;
    c.fillStyle = '#ffd166';
    c.beginPath(); c.arc(x, y, 8 + 5 * pulse, 0, TAU); c.fill();
    c.shadowBlur = 0;

    c.strokeStyle = 'rgba(226,222,255,.8)';
    c.lineWidth = 3;
    c.beginPath(); c.arc(x, y, r, 0, TAU); c.stroke();
    c.fillStyle = 'rgba(255,255,255,.8)';
    c.font = `800 20px ${FONT}`;
    c.textAlign = 'center';
    c.fillText('THE PIT', x, y + r * 0.42);
    c.restore();
  }

  private crowd(pulse: number): void {
    const c = this.c;
    c.save();
    CROWD.forEach((p, i) => {
      c.globalAlpha = 0.12 + 0.22 * pulse * ((i % 5) / 5);
      c.fillStyle = i % 4 === 0 ? '#ffd166' : i % 4 === 1 ? '#8a86e8' : '#5c68ff';
      c.beginPath(); c.arc(p.x, p.y, p.r, 0, TAU); c.fill();
    });
    c.restore();
  }

  private vignette(): void {
    const c = this.c;
    const g = c.createRadialGradient(CX, CY, WORLD_W * 0.42, CX, CY, WORLD_W * 0.95);
    g.addColorStop(0, 'rgba(4,4,14,0)');
    g.addColorStop(1, 'rgba(4,4,14,.72)');
    c.fillStyle = g;
    c.fillRect(0, 0, WORLD_W, WORLD_H);
  }

  private hud(duel: Duel): void {
    const c = this.c, total = duel.clashes.length;
    c.textAlign = 'left'; c.fillStyle = 'rgba(255,255,255,.7)';
    c.font = `800 30px ${FONT}`; c.fillText('MIC CLASH', 48, 96);
    c.textAlign = 'right'; c.font = `600 28px ${FONT}`;
    c.fillText(`${total} clash${total === 1 ? '' : 'es'}`, WORLD_W - 48, 96);
    drawTitle(c, this.title, 212, TITLE_MAX_W);
  }

  /** Orb, health bar, name, weapon and the mic if they hold it. A broken orb leaves debris instead. */
  private orb(duel: Duel, i: number, f: number, mic: boolean, pulse: number): void {
    const c = this.c, view = this.views[i];
    if (!view) return;
    const hp = duel.hp[f * duel.n + i] ?? duel.maxHp;
    if (hp <= 0) { this.debris(duel, i, f, view.color); return; }

    const p = this.at(duel, i, f), R = ORB_R;
    const hitAge = this.hitAge(duel, i, f);
    const flash = hitAge >= 0 ? Math.max(0, 1 - hitAge / 10) : 0;
    const squash = 1 + 0.22 * flash;

    c.save();
    c.translate(p.x, p.y);
    c.fillStyle = 'rgba(0,0,0,.28)';
    c.beginPath(); c.ellipse(0, R * 0.55, R * 0.9, 12, 0, 0, TAU); c.fill();

    // The glow is its own pass: a clipped body would swallow its shadow.
    if (mic) {
      c.save();
      c.globalAlpha = 0.35;
      c.shadowColor = view.color;
      c.shadowBlur = 40 + 25 * pulse;
      c.fillStyle = view.color;
      c.beginPath(); c.arc(0, 0, R, 0, TAU); c.fill();
      c.restore();
    }

    c.save();
    c.scale(squash, 2 - squash);
    c.beginPath(); c.arc(0, 0, R, 0, TAU); c.clip();
    const g = c.createRadialGradient(-R * 0.3, -R * 0.35, R * 0.1, 0, 0, R);
    g.addColorStop(0, shade(view.color, 0.45));
    g.addColorStop(1, shade(view.color, -0.3));
    c.fillStyle = g; c.fillRect(-R, -R, R * 2, R * 2);
    if (view.face) {
      c.drawImage(view.face, -R, -R, R * 2, R * 2);
    } else {
      // The gloss turns with the recorded angle, so the orb reads as a rolling ball rather than a flat disc.
      c.rotate(duel.pos[(f * duel.n + i) * 3 + 2] ?? 0);
      c.fillStyle = 'rgba(255,255,255,.16)';
      c.beginPath(); c.ellipse(R * 0.34, 0, R * 0.32, R * 0.13, 0, 0, TAU); c.fill();
    }
    c.restore();

    c.lineWidth = mic ? 6 : 3;
    c.strokeStyle = mic ? '#fff' : 'rgba(255,255,255,.5)';
    c.beginPath(); c.arc(0, 0, R, 0, TAU); c.stroke();
    if (flash > 0) {
      c.fillStyle = `rgba(255,255,255,${0.55 * flash})`;
      c.beginPath(); c.arc(0, 0, R, 0, TAU); c.fill();
    }

    // The carried weapon, drawn as a sigil orbiting the orb. Its name lives in the nameplate, where the plate layout
    // keeps it clear of every other plate in a crowded ring.
    const weapon = duel.weapons[i];
    if (weapon) this.sigil(weapon, R, f, i);

    c.restore();
  }

  /**
   * Nameplates are a pass of their own, after every orb, so nothing in the ring can cover a bar or its number. When
   * fighters bunch up, a plate is nudged up a row and then outwards until it no longer sits on another plate.
   */
  private plates(duel: Duel, f: number, mic: number, pulse: number): void {
    const c = this.c, slots = this.slots(duel, f, mic);
    for (const s of slots) {
      const moved = Math.abs(s.x - s.orbX) > 6 || Math.abs(s.top - (s.orbY - ORB_R + PLATE.lift)) > 4;
      if (!moved) continue;
      c.save();
      c.strokeStyle = 'rgba(255,255,255,.22)';
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(s.x, s.top + PLATE.h);
      c.lineTo(s.orbX, s.orbY - ORB_R - 4);
      c.stroke();
      c.restore();
    }
    for (const s of slots) this.plate(duel, s, s.i === mic, pulse, f);
  }

  /** Preferred plate positions, resolved against each other in a stable order. */
  private slots(duel: Duel, f: number, mic: number): PlateSlot[] {
    const c = this.c;
    const wanted: PlateSlot[] = [];
    for (let i = 0; i < duel.n; i++) {
      const view = this.views[i];
      if (!view) continue;
      if ((duel.hp[f * duel.n + i] ?? duel.maxHp) <= 0) continue;
      const p = this.at(duel, i, f);
      // The plate carries the power's short name too, so its width has to reserve room for it.
      const power = duel.weapons[i];
      c.font = `700 ${PLATE.nameFont}px ${FONT}`;
      const nameW = c.measureText(view.name).width;
      c.font = `800 ${PLATE.powerFont}px ${FONT}`;
      const powerW = power ? c.measureText(POWER_SHORT[power]).width : 0;
      wanted.push({
        i, x: p.x, top: p.y - ORB_R + PLATE.lift, mic: i === mic,
        w: Math.max(PLATE.minW, nameW + powerW + (power ? 16 : 0) + PLATE.pad * 2),
        orbX: p.x, orbY: p.y,
      });
    }
    return layoutPlates(wanted, VIEW);
  }

  /** One plate: name, a single bar track, and the live HP number over the bar's right end. */
  private plate(duel: Duel, s: PlateSlot, mic: boolean, pulse: number, f: number): void {
    const c = this.c, w = s.w, view = this.views[s.i]!;
    const hp = duel.hp[f * duel.n + s.i] ?? duel.maxHp;
    const frac = Math.max(0, Math.min(1, hp / duel.maxHp));
    const barW = w - PLATE.pad * 2, barX = -barW / 2, barY = PLATE.barTop;

    c.save();
    c.translate(s.x, s.top);
    c.fillStyle = 'rgba(8,8,24,.82)';
    c.beginPath(); c.roundRect(-w / 2, 0, w, PLATE.h, PLATE.radius); c.fill();
    c.lineWidth = 1.5; c.strokeStyle = 'rgba(255,255,255,.2)';
    c.beginPath(); c.roundRect(-w / 2, 0, w, PLATE.h, PLATE.radius); c.stroke();

    // Name on the left of the line, power tag on the right, both inside the measured plate width.
    const power = duel.weapons[s.i];
    c.textAlign = 'left';
    c.fillStyle = '#fff';
    c.font = `700 ${PLATE.nameFont}px ${FONT}`;
    c.lineWidth = 5; c.strokeStyle = 'rgba(8,8,24,.9)'; c.lineJoin = 'round';
    c.strokeText(view.name, barX, PLATE.nameBaseline);
    c.fillText(view.name, barX, PLATE.nameBaseline);
    if (power) {
      c.textAlign = 'right';
      c.font = `800 ${PLATE.powerFont}px ${FONT}`;
      c.lineWidth = 4;
      c.strokeText(POWER_SHORT[power], barX + barW, PLATE.nameBaseline - 6);
      c.fillStyle = POWER_COLOR[power];
      c.fillText(POWER_SHORT[power], barX + barW, PLATE.nameBaseline - 6);
    }

    c.fillStyle = 'rgba(10,10,30,.92)';
    c.beginPath(); c.roundRect(barX, barY, barW, PLATE.barH, 6); c.fill();
    if (frac > 0) {
      c.fillStyle = frac > 0.6 ? '#3ddc84' : frac > 0.3 ? '#ffd166' : '#ff4d6d';
      c.beginPath(); c.roundRect(barX + 2, barY + 2, (barW - 4) * frac, PLATE.barH - 4, 4); c.fill();
      c.fillStyle = 'rgba(255,255,255,.22)';
      c.beginPath(); c.roundRect(barX + 2, barY + 2, (barW - 4) * frac, 3, 2); c.fill();
    }
    const age = this.hitAge(duel, s.i, f);
    if (age >= 0) {
      c.fillStyle = `rgba(255,255,255,${0.6 * Math.max(0, 1 - age / 10)})`;
      c.beginPath(); c.roundRect(barX, barY, barW, PLATE.barH, 6); c.fill();
    }
    c.lineWidth = 2; c.strokeStyle = 'rgba(255,255,255,.35)';
    c.beginPath(); c.roundRect(barX, barY, barW, PLATE.barH, 6); c.stroke();

    // Live HP, right-aligned inside the track, so the bar's size in this lineup is never a mystery.
    c.textAlign = 'right';
    c.font = `800 ${PLATE.hpFont}px ${FONT}`;
    c.lineWidth = 4; c.strokeStyle = 'rgba(6,6,20,.9)'; c.lineJoin = 'round';
    const shown = String(Math.ceil(hp));
    c.strokeText(shown, barX + barW - 6, barY + PLATE.hpBaseline);
    c.fillStyle = frac > 0.3 ? '#fff' : '#ffd7dd';
    c.fillText(shown, barX + barW - 6, barY + PLATE.hpBaseline);
    c.textAlign = 'center';

    if (mic) {
      const y = -PLATE.chip + 19;
      c.fillStyle = 'rgba(12,12,34,.85)';
      c.strokeStyle = view.color;
      c.lineWidth = 3;
      c.beginPath(); c.roundRect(-50, y - 19, 100, 38, 12); c.fill(); c.stroke();
      c.fillStyle = view.color;
      for (let b = 0; b < 4; b++) {
        const bh = 9 + 15 * Math.abs(Math.sin(f * 0.2 + b * 1.7)) * (0.4 + pulse);
        c.beginPath(); c.roundRect(-40 + b * 9.5, y - bh / 2, 6, bh, 3); c.fill();
      }
      c.fillStyle = '#fff';
      c.font = `700 20px ${FONT}`;
      c.textBaseline = 'middle';
      c.fillText('MIC', 8, y + 1);
      c.textBaseline = 'alphabetic';
    }
    c.restore();
  }

  /** Short motion streaks behind each orb, so the ring feels fast even on a still frame. */
  private trails(duel: Duel, f: number): void {
    const c = this.c;
    c.save();
    c.lineCap = 'round';
    for (let i = 0; i < duel.n; i++) {
      if ((duel.hp[f * duel.n + i] ?? duel.maxHp) <= 0) continue;
      const view = this.views[i];
      if (!view) continue;
      const a = this.at(duel, i, Math.max(0, f - 5)), b = this.at(duel, i, f);
      if (Math.hypot(b.x - a.x, b.y - a.y) < 2) continue;
      c.globalAlpha = 0.18;
      c.strokeStyle = view.color;
      c.lineWidth = ORB_R * 0.8;
      c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
    }
    c.restore();
  }

  /** The shards of an orb that ran out of health; they fall for under a second and then it is gone. */
  private debris(duel: Duel, i: number, f: number, color: string): void {
    const death = this.deathFrame(duel, i);
    if (death < 0) return;
    const age = f - death;
    if (age > 50) return;
    const p = this.at(duel, i, death), c = this.c, k = 1 - age / 50, t = age / FPS;
    c.save();
    c.globalAlpha = k;
    for (let d = 0; d < 14; d++) {
      const a = (d / 14) * TAU + i, sp = 180 + (d % 5) * 90;
      const x = p.x + Math.cos(a) * sp * t;
      const y = p.y + Math.sin(a) * sp * t + 700 * t * t;
      c.fillStyle = d % 3 === 0 ? '#fff' : color;
      c.save();
      c.translate(x, y);
      c.rotate(a + t * 8);
      c.fillRect(-9, -6, 18, 12);
      c.restore();
    }
    c.restore();
  }

  /** Weapons landing: the strike sits under the orbs, so it reads as coming from behind them, and fades out. */
  private effects(f: number, duel: Duel): void {
    const c = this.c;
    for (const cl of duel.clashes) {
      const age = f - cl.frame;
      if (age < 0 || age > 34) continue;
      const k = 1 - age / 34;
      const a = this.at(duel, cl.from, cl.frame), b = this.at(duel, cl.to, cl.frame);
      const col = POWER_COLOR[cl.kind] ?? this.views[cl.from]?.color ?? '#fff';
      const other = this.views[cl.to]?.color ?? '#fff';

      c.save();
      this.strike(cl.kind, a, b, k, col);

      if (cl.counter) {
        c.globalAlpha = k;
        c.strokeStyle = other;
        c.lineWidth = 6;
        c.beginPath(); c.arc(b.x, b.y, ORB_R + 14 + (1 - k) * 30, 0, TAU); c.stroke();
        c.globalAlpha = k * 0.5;
        c.beginPath(); c.arc(b.x, b.y, ORB_R + 26 + (1 - k) * 30, 0, TAU); c.stroke();
      }

      if (cl.hit) {
        c.globalAlpha = k;
        c.strokeStyle = '#fff';
        c.lineWidth = 3 + 5 * k;
        c.beginPath(); c.arc(b.x, b.y, ORB_R + 8 + (1 - k) * 60, 0, TAU); c.stroke();
        c.fillStyle = '#fff';
        for (let i = 0; i < 10; i++) {
          const ang = (i / 10) * TAU + cl.frame * 0.3, d = 24 + (1 - k) * 130;
          c.beginPath(); c.arc(b.x + Math.cos(ang) * d, b.y + Math.sin(ang) * d, 5 * k + 1, 0, TAU); c.fill();
        }

        // Damage number: rises and fades, so a big hit reads at a glance.
        c.globalAlpha = Math.min(1, k * 1.6);
        c.fillStyle = cl.counter ? other : '#fff';
        c.font = `800 32px ${FONT}`;
        c.textAlign = 'left';
        c.strokeStyle = 'rgba(6,6,20,.85)';
        c.lineWidth = 7;
        c.lineJoin = 'round';
        const label = `-${cl.damage}`;
        const x = b.x + ORB_R + 18;
        const y = b.y - 8 - (1 - k) * 30;
        c.strokeText(label, x, y);
        c.fillText(label, x, y);
      }
      c.restore();
    }
  }

  /**
   * The art of one strike: every power throws its own shape, tinted with its own colour and fading over half a second.
   * The sim only records the two orbs, the power and the frame, so the drawing is free to be as loud as it likes.
   */
  private strike(kind: Weapon, a: Pt, b: Pt, k: number, col: string): void {
    const c = this.c;
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    switch (kind) {
      case 'beam':
        this.ray(a, b, k, col, 12);
        this.glow(a.x, a.y, 14 + 30 * k, '#fff', k);
        break;
      case 'kamehameha':
        this.ray(a, b, k, col, 30);
        this.glow(a.x, a.y, 26 + 40 * k, col, k);
        c.save();
        c.globalAlpha = k * 0.6;
        c.strokeStyle = '#eaf7ff';
        c.lineWidth = 3;
        for (let t = 0.25; t < 1; t += 0.25) {
          const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t;
          c.beginPath(); c.ellipse(x, y, 12 + 16 * k, 40 + 46 * k, ang, 0, TAU); c.stroke();
        }
        c.restore();
        break;
      case 'rasengan': {
        this.ray(a, b, k, 'rgba(160,230,255,.5)', 8);
        const r = ORB_R * (0.9 + 0.5 * k);
        this.glow(b.x, b.y, r, col, k);
        c.save();
        c.globalAlpha = k;
        c.strokeStyle = '#f2fbff';
        c.lineWidth = 3;
        for (let s = 0; s < 3; s++) {
          c.beginPath();
          c.arc(b.x, b.y, r * (0.35 + s * 0.28), ang + s * 2.1, ang + s * 2.1 + 4.2);
          c.stroke();
        }
        c.restore();
        break;
      }
      case 'chidori':
        this.bolt(a, b, k, col);
        this.glow(b.x, b.y, 20 + 30 * k, '#eaf7ff', k);
        break;
      case 'getsuga':
        c.save();
        c.translate(b.x, b.y);
        c.rotate(ang);
        c.globalAlpha = k;
        c.lineCap = 'round';
        c.strokeStyle = '#180009';
        c.lineWidth = 10 + 22 * k;
        c.beginPath(); c.arc(0, 0, ORB_R + 34, 0.4, 2.75); c.stroke();
        c.strokeStyle = '#ff3355';
        c.lineWidth = 4 + 10 * k;
        c.beginPath(); c.arc(0, 0, ORB_R + 34, 0.4, 2.75); c.stroke();
        c.strokeStyle = '#fff';
        c.lineWidth = 2;
        c.beginPath(); c.arc(0, 0, ORB_R + 34, 0.6, 2.55); c.stroke();
        c.restore();
        break;
      case 'spiritgun':
        this.ray(a, b, k, col, 6);
        this.glow(b.x, b.y, 16 + 34 * k, col, k);
        c.save();
        c.globalAlpha = k;
        c.strokeStyle = '#fff';
        c.lineWidth = 3;
        c.beginPath(); c.arc(a.x, a.y, 14 + 12 * k, 0, TAU); c.stroke();
        c.restore();
        break;
      case 'hollow':
        this.ray(a, b, k, col, 18);
        this.glow(b.x, b.y, 36 + 44 * k, col, k);
        c.save();
        c.globalAlpha = k * 0.8;
        c.strokeStyle = '#efd6ff';
        c.lineWidth = 2;
        for (let s = 0; s < 3; s++) {
          c.beginPath();
          c.ellipse(b.x, b.y, 28 + s * 20 + 24 * k, 12 + s * 7 + 12 * k, ang + s * 0.7, 0, TAU);
          c.stroke();
        }
        c.restore();
        break;
      case 'domain': {
        const r = ORB_R + 50 + (1 - k) * 240;
        c.save();
        c.globalAlpha = k;
        const g = c.createRadialGradient(a.x, a.y, r * 0.25, a.x, a.y, r);
        g.addColorStop(0, 'rgba(24,0,44,0)');
        g.addColorStop(0.7, 'rgba(64,12,96,.4)');
        g.addColorStop(1, 'rgba(178,94,255,.55)');
        c.fillStyle = g;
        c.beginPath(); c.arc(a.x, a.y, r, 0, TAU); c.fill();
        c.strokeStyle = col;
        c.lineWidth = 3;
        c.beginPath(); c.arc(a.x, a.y, r, 0, TAU); c.stroke();
        c.strokeStyle = '#fff';
        c.lineWidth = 2;
        for (let s = 0; s < 4; s++) {
          const sn = s * 1.55 + k * 2;
          c.beginPath();
          c.moveTo(a.x + Math.cos(sn) * r * 0.3, a.y + Math.sin(sn) * r * 0.3);
          c.lineTo(a.x + Math.cos(sn) * r * 0.92, a.y + Math.sin(sn) * r * 0.92);
          c.stroke();
        }
        c.restore();
        break;
      }
      case 'thunder':
        this.bolt(a, b, k, '#fff6a8');
        this.bolt(a, b, k * 0.8, col);
        this.glow(b.x, b.y, 20 + 26 * k, '#fff6a8', k);
        break;
      case 'water': {
        const off = 54 * k;
        const cx = (a.x + b.x) / 2 + Math.cos(ang + Math.PI / 2) * off;
        const cy = (a.y + b.y) / 2 + Math.sin(ang + Math.PI / 2) * off;
        c.save();
        c.globalAlpha = k;
        c.lineCap = 'round';
        c.strokeStyle = col;
        c.lineWidth = 8 + 14 * k;
        c.beginPath(); c.moveTo(a.x, a.y); c.quadraticCurveTo(cx, cy, b.x, b.y); c.stroke();
        c.strokeStyle = 'rgba(255,255,255,.75)';
        c.lineWidth = 3;
        c.beginPath(); c.moveTo(a.x, a.y); c.quadraticCurveTo(cx, cy, b.x, b.y); c.stroke();
        c.restore();
        for (let s = 0; s < 6; s++) {
          const t = 0.35 + s * 0.11;
          const x = a.x + (b.x - a.x) * t + Math.cos(ang + Math.PI / 2) * Math.sin(t * 9) * 46 * k;
          const y = a.y + (b.y - a.y) * t + Math.sin(ang + Math.PI / 2) * Math.sin(t * 9) * 46 * k;
          c.globalAlpha = k * 0.8;
          c.fillStyle = '#bfeaff';
          c.beginPath(); c.arc(x, y, 3 + 3 * k, 0, TAU); c.fill();
        }
        break;
      }
      case 'firefist':
        c.save();
        c.lineCap = 'round';
        for (let s = 0; s < 4; s++) {
          c.globalAlpha = k * (0.7 - s * 0.12);
          c.strokeStyle = s % 2 ? '#ffb347' : col;
          c.lineWidth = (22 - s * 4) * k + 4;
          c.beginPath();
          c.moveTo(a.x, a.y);
          c.quadraticCurveTo(
            a.x + (b.x - a.x) * 0.5 + Math.sin(s) * 30,
            a.y + (b.y - a.y) * 0.5 + Math.cos(s) * 30,
            b.x, b.y,
          );
          c.stroke();
        }
        c.restore();
        this.glow(b.x, b.y, 26 + 30 * k, '#ffb347', k);
        break;
      case 'gumgum':
        c.save();
        c.globalAlpha = k;
        c.strokeStyle = col;
        c.lineWidth = 10 + 8 * k;
        c.setLineDash([16, 12]);
        c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
        c.setLineDash([]);
        c.strokeStyle = '#ffd7e4';
        c.lineWidth = 3;
        c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
        c.restore();
        this.glow(b.x, b.y, 24 + 26 * k, col, k);
        break;
      case 'detroit':
        this.glow(a.x, a.y, 40 + 90 * k, col, k);
        this.glow(b.x, b.y, 30 + 70 * k, '#fff', k * 0.8);
        break;
      case 'onepunch': {
        const r = 40 + 120 * k;
        c.save();
        c.globalAlpha = k;
        c.fillStyle = '#fff';
        c.beginPath(); c.arc(b.x, b.y, r * 0.5, 0, TAU); c.fill();
        c.strokeStyle = '#fff';
        c.lineWidth = 4;
        for (let s = 0; s < 10; s++) {
          const sn = (s / 10) * TAU + 0.3;
          c.beginPath();
          c.moveTo(b.x + Math.cos(sn) * r * 0.6, b.y + Math.sin(sn) * r * 0.6);
          c.lineTo(b.x + Math.cos(sn) * r, b.y + Math.sin(sn) * r);
          c.stroke();
        }
        c.restore();
        break;
      }
      case 'senbon':
        c.save();
        c.globalAlpha = k;
        for (let s = 0; s < 14; s++) {
          const t = 0.1 + (s / 14) * 1.1;
          const spread = ((s * 37) % 11) / 11 - 0.5;
          const x = a.x + (b.x - a.x) * t + Math.cos(ang + Math.PI / 2) * spread * 90 * k;
          const y = a.y + (b.y - a.y) * t + Math.sin(ang + Math.PI / 2) * spread * 90 * k;
          c.save();
          c.translate(x, y);
          c.rotate(ang + s);
          c.fillStyle = s % 3 ? '#ffb3d9' : '#ff7ab8';
          c.beginPath(); c.ellipse(0, 0, 12 + 8 * k, 4 + 3 * k, 0, 0, TAU); c.fill();
          c.restore();
        }
        c.restore();
        break;
      case 'blade':
        c.save();
        c.globalAlpha = k;
        c.shadowColor = col;
        c.shadowBlur = 24 * k;
        c.strokeStyle = '#fff';
        c.lineWidth = 4 + 6 * k;
        c.beginPath(); c.arc(b.x, b.y, ORB_R + 26, ang + 0.9, ang + 2.4); c.stroke();
        c.strokeStyle = col;
        c.lineWidth = 2 + 10 * k;
        c.beginPath(); c.arc(b.x, b.y, ORB_R + 26, ang + 0.9, ang + 2.4); c.stroke();
        c.globalAlpha = k * 0.7;
        c.lineWidth = 6 + 12 * k;
        c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
        c.restore();
        break;
      case 'shield':
        c.save();
        c.globalAlpha = k * 0.85;
        c.strokeStyle = col;
        c.lineWidth = 8;
        c.beginPath(); c.arc(a.x, a.y, 40 + (1 - k) * 260, 0, TAU); c.stroke();
        c.globalAlpha = k * 0.45;
        c.lineWidth = 3;
        c.beginPath(); c.arc(a.x, a.y, 20 + (1 - k) * 180, 0, TAU); c.stroke();
        c.restore();
        break;
    }
  }

  /** A straight energy ray with a white core. */
  private ray(a: Pt, b: Pt, k: number, col: string, width: number): void {
    const c = this.c;
    const grad = c.createLinearGradient(a.x, a.y, b.x, b.y);
    grad.addColorStop(0, 'rgba(255,255,255,.92)');
    grad.addColorStop(0.5, col);
    grad.addColorStop(1, 'rgba(255,255,255,.92)');
    c.save();
    c.globalAlpha = k;
    c.strokeStyle = grad;
    c.lineWidth = width * (0.35 + 0.65 * k);
    c.shadowColor = col;
    c.shadowBlur = 30 * k;
    c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
    c.globalAlpha = k * k;
    c.strokeStyle = '#fff';
    c.lineWidth = Math.max(2, width * 0.25);
    c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
    c.restore();
  }

  /** A jagged bolt: the zigzag is a function of the fade, so one strike crackles as it dies. */
  private bolt(a: Pt, b: Pt, k: number, col: string): void {
    const c = this.c;
    const nx = -(b.y - a.y), ny = b.x - a.x;
    const len = Math.hypot(nx, ny) || 1;
    c.save();
    c.globalAlpha = k;
    c.strokeStyle = col;
    c.lineWidth = 4 + 7 * k;
    c.shadowColor = col;
    c.shadowBlur = 22 * k;
    c.beginPath();
    c.moveTo(a.x, a.y);
    for (let s = 1; s < 8; s++) {
      const t = s / 8;
      const amp = Math.sin(s * 7.3 + k * 9) * 22 * (1 - Math.abs(t - 0.5) * 1.2);
      c.lineTo(a.x + (b.x - a.x) * t + (nx / len) * amp, a.y + (b.y - a.y) * t + (ny / len) * amp);
    }
    c.lineTo(b.x, b.y);
    c.stroke();
    c.restore();
  }

  /** A soft glow ball with a white core. */
  private glow(x: number, y: number, r: number, col: string, k: number): void {
    const c = this.c;
    c.save();
    c.globalAlpha = Math.max(0, Math.min(1, k));
    c.fillStyle = col;
    c.shadowColor = col;
    c.shadowBlur = r * 0.9;
    c.beginPath(); c.arc(x, y, r * 0.55, 0, TAU); c.fill();
    c.shadowBlur = 0;
    c.globalAlpha = k * 0.8;
    c.fillStyle = '#fff';
    c.beginPath(); c.arc(x, y, r * 0.24, 0, TAU); c.fill();
    c.restore();
  }

  /**
   * The weapon a fighter carries, orbiting their orb so the ring always shows who throws what: a carried blade, a
   * shield, a spinning energy ball, a fist, petals, a wave, a flame or a barrier, in the power's own colour.
   */
  private sigil(kind: Weapon, R: number, f: number, i: number): void {
    const c = this.c;
    const a = f * 0.025 + i * 1.7;
    const x = Math.cos(a) * (R + 38), y = Math.sin(a) * (R + 30) * 0.7 - 4;
    const col = POWER_COLOR[kind];
    c.save();
    c.translate(x, y);
    c.rotate(Math.sin(f * 0.05 + i) * 0.3);
    c.shadowColor = col;
    c.shadowBlur = 14;
    c.fillStyle = 'rgba(8,8,24,.78)';
    c.strokeStyle = col;
    c.lineWidth = 2;
    c.beginPath(); c.arc(0, 0, 15, 0, TAU); c.fill(); c.stroke();
    c.shadowBlur = 0;
    c.strokeStyle = col;
    c.fillStyle = col;
    c.lineWidth = 3;
    c.lineCap = 'round';
    switch (SIGIL[kind]) {
      case 'sword':
        c.beginPath(); c.moveTo(-7, 7); c.lineTo(7, -7); c.stroke();
        c.beginPath(); c.moveTo(-2, 2); c.lineTo(-7, -2); c.stroke();
        break;
      case 'orb':
        c.beginPath(); c.arc(0, 0, 5, 0, TAU); c.fill();
        c.globalAlpha = 0.6;
        c.beginPath(); c.arc(0, 0, 9, 0.4, 5.6); c.stroke();
        break;
      case 'shield':
        c.beginPath();
        c.moveTo(0, -8); c.lineTo(7, -4); c.lineTo(7, 3); c.lineTo(0, 9); c.lineTo(-7, 3); c.lineTo(-7, -4);
        c.closePath(); c.stroke();
        break;
      case 'barrier':
        c.beginPath(); c.arc(0, 0, 8, 0, TAU); c.stroke();
        c.beginPath(); c.moveTo(-6, -6); c.lineTo(6, 6); c.stroke();
        break;
      case 'fist':
        c.beginPath(); c.roundRect(-6, -6, 12, 12, 4); c.fill();
        break;
      case 'petal':
        for (let s = 0; s < 3; s++) {
          c.save();
          c.rotate(s * 2.1);
          c.beginPath(); c.ellipse(0, -5, 3, 6, 0, 0, TAU); c.fill();
          c.restore();
        }
        break;
      case 'wave':
        c.beginPath();
        c.moveTo(-8, 2);
        c.quadraticCurveTo(-4, -6, 0, 2);
        c.quadraticCurveTo(4, 10, 8, 2);
        c.stroke();
        break;
      case 'flame':
        c.beginPath();
        c.moveTo(0, -9);
        c.quadraticCurveTo(7, 0, 4, 7);
        c.quadraticCurveTo(0, 4, 0, 9);
        c.quadraticCurveTo(-4, 4, -4, 7);
        c.quadraticCurveTo(-7, 0, 0, -9);
        c.fill();
        break;
      case 'star':
        c.beginPath();
        for (let s = 0; s < 4; s++) {
          const sn = (s / 4) * Math.PI * 2;
          c.moveTo(0, 0);
          c.lineTo(Math.cos(sn) * 9, Math.sin(sn) * 9);
        }
        c.stroke();
        break;
    }
    c.restore();
  }

  /** How long ago this orb was last hit, for the flash and squash. */
  private hitAge(duel: Duel, i: number, f: number): number {
    for (let k = duel.clashes.length - 1; k >= 0; k--) {
      const cl = duel.clashes[k]!;
      const age = f - cl.frame;
      if (age < 0) continue;
      if (age > 10) break;
      if (!cl.hit) continue;
      if ((cl.counter ? cl.from : cl.to) === i) return age;
    }
    return -1;
  }

  private deathFrame(duel: Duel, i: number): number {
    for (let k = duel.clashes.length - 1; k >= 0; k--) {
      const cl = duel.clashes[k]!;
      if (cl.ko && (cl.counter ? cl.from : cl.to) === i) return cl.frame;
    }
    return -1;
  }

  /** A white pop on a knockout, so a broken orb reads even under the card-less part of the clip. */
  private koFlash(f: number, duel: Duel): void {
    const c = this.c;
    for (const cl of duel.clashes) {
      if (!cl.ko) continue;
      const age = f - cl.frame;
      if (age < 0 || age > 8) continue;
      c.fillStyle = `rgba(255,255,255,${0.42 * (1 - age / 8)})`;
      c.fillRect(0, 0, WORLD_W, WORLD_H);
    }
  }

  /** A decaying camera shake on every landed strike, bigger on a knockout. */
  private shake(f: number, duel: Duel): { x: number; y: number } {
    let amp = 0;
    for (const cl of duel.clashes) {
      const age = f - cl.frame;
      if (age < 0 || age > 9 || !cl.hit) continue;
      amp = Math.max(amp, (cl.ko ? 22 : 10) * (1 - age / 9));
    }
    return amp ? { x: Math.sin(f * 2.7) * amp, y: Math.cos(f * 3.1) * amp } : { x: 0, y: 0 };
  }
}
