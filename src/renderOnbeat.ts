import { drawCoverBadge, drawFinish, drawSubtitles, drawTitle, FINISH_SECS, FONT, TITLE_MAX_W, type CoverImage, type RacerView } from './render';
import type { SubLine } from './subs';
import {
  FPS, GROUND_Y, RUNNER_R, RUNNER_X, SHIP_CEIL, SPEED, WORLD_H, WORLD_W, modeAt,
  type Level, type OnbeatRun, type OnbeatRunData,
} from './onbeat';

/**
 * Draws an Onbeat run: the lane, the hazards coming at the runner, the character holding the mic, and the HUD. It
 * reads the run's own recorded frames, so what plays live and what is exported are the same picture, frame for frame.
 */
export class OnbeatRenderer {
  readonly canvas: HTMLCanvasElement;
  private c: CanvasRenderingContext2D;
  private level: Level | null = null;
  private run: OnbeatRun | OnbeatRunData | null = null;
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

  setLevel(level: Level, views: RacerView[], pulse: Float32Array): void {
    this.level = level;
    this.views = views;
    this.pulse = pulse;
  }

  setRun(run: OnbeatRun | OnbeatRunData | null): void { this.run = run; }

  /** The now-playing sleeve from the panel's YouTube artwork. */
  setCover(image: CoverImage | null): void { this.cover = image; }

  /** The on-screen title and the clip's lyrics, the same overlays the marble race offers. */
  setOverlay(title: string, subs: SubLine[] = []): void {
    this.title = title;
    this.subs = subs;
  }

  draw(f: number): void {
    const c = this.c, run = this.run, level = this.level;
    const frame = Math.max(0, f);
    const now = frame / FPS;
    const flying = !!level && modeAt(level, now) === 'ship';
    // The mode the frame is drawn in, so the smoke test can prove a ship section reached the page.
    this.canvas.dataset.mode = !level ? 'idle' : flying ? 'ship' : 'ball';
    c.clearRect(0, 0, WORLD_W, WORLD_H);

    const sky = c.createLinearGradient(0, 0, 0, WORLD_H);
    sky.addColorStop(0, '#080a1c');
    sky.addColorStop(0.55, '#141640');
    sky.addColorStop(1, '#070914');
    c.fillStyle = sky;
    c.fillRect(0, 0, WORLD_W, WORLD_H);

    // The song's own loudness pushes the rings, so the level visibly breathes with the beat it was built from.
    const pulse = this.pulse[Math.min(frame, this.pulse.length - 1)] ?? 0;
    c.save();
    c.globalAlpha = 0.1 + pulse * 0.2;
    c.strokeStyle = '#7c8cff';
    c.lineWidth = 3;
    for (let i = 0; i < 3; i++) {
      c.beginPath();
      c.arc(RUNNER_X, GROUND_Y - 300, 200 + i * 230 + pulse * 110, 0, Math.PI * 2);
      c.stroke();
    }
    c.restore();

    // Slow parallax dust, so speed reads even when the lane is empty.
    c.fillStyle = 'rgba(255,255,255,0.10)';
    const span = WORLD_W + 160;
    for (let i = 0; i < 26; i++) {
      const x = (((i * 197 - frame * SPEED * 0.12) % span) + span) % span - 80;
      const y = 120 + ((i * 331) % 1080);
      c.beginPath();
      c.arc(x, y, i % 3 ? 4 : 8, 0, Math.PI * 2);
      c.fill();
    }

    // The lane.
    c.fillStyle = '#171a44';
    c.fillRect(0, GROUND_Y, WORLD_W, WORLD_H - GROUND_Y);
    c.fillStyle = '#3a46ff';
    c.fillRect(0, GROUND_Y, WORLD_W, 6 + pulse * 12);

    if (level) {
      // Ship portals: a ring at each end of a flight section, labelled, so the mode change is visible coming at you.
      for (const m of level.modes) {
        for (const edge of [m.from, m.to]) {
          const x = RUNNER_X + (edge - now) * SPEED;
          if (x < -160 || x > WORLD_W + 160) continue;
          const colour = edge === m.from ? '#63e6ff' : '#a78bfa';
          c.strokeStyle = colour;
          c.lineWidth = 10;
          c.beginPath();
          c.ellipse(x, GROUND_Y - SHIP_CEIL / 2, 56, SHIP_CEIL / 2, 0, 0, Math.PI * 2);
          c.fillStyle = 'rgba(99,230,255,.07)';
          c.fill();
          c.stroke();
          c.fillStyle = colour;
          c.font = `800 26px ${FONT}`;
          c.textAlign = 'center';
          c.textBaseline = 'middle';
          c.fillText(edge === m.from ? 'SHIP' : 'LAND', x, GROUND_Y - SHIP_CEIL - 34);
        }
      }
      for (const h of level.hazards) {
        const x = RUNNER_X + (h.t - frame / 60) * SPEED;
        if (x < -220 || x > WORLD_W + 220) continue;
        if (h.kind === 'float') {
          // A block hanging from the floor or the ceiling: the lane through a ship section.
          const bottom = GROUND_Y - (h.y0 ?? 0);
          c.fillStyle = '#4fd7ff';
          c.beginPath();
          c.roundRect(x - h.w / 2, bottom - h.h, h.w, h.h, 10);
          c.fill();
          c.fillStyle = 'rgba(9,14,40,.45)';
          c.fillRect(x - h.w / 2 + 9, bottom - h.h + 12, h.w - 18, 9);
          continue;
        }
        if (h.kind === 'block') {
          // A pillar: too tall to skim, so it reads differently from the spikes at a glance.
          c.fillStyle = '#ff8f4d';
          c.beginPath();
          c.roundRect(x - h.w / 2, GROUND_Y - h.h, h.w, h.h, 12);
          c.fill();
          c.fillStyle = 'rgba(255,255,255,.35)';
          c.fillRect(x - h.w / 2 + 10, GROUND_Y - h.h + 12, h.w - 20, 10);
          continue;
        }
        c.fillStyle = '#ff4d6d';
        const parts = h.w > 100 ? 2 : 1;
        const half = h.w / parts / 2;
        for (let k = 0; k < parts; k++) {
          const cx = x - h.w / 2 + half * (2 * k + 1);
          c.beginPath();
          c.moveTo(cx - half, GROUND_Y);
          c.lineTo(cx + half, GROUND_Y);
          c.lineTo(cx, GROUND_Y - h.h);
          c.closePath();
          c.fill();
        }
      }
    }

    if (run) {
      const at = Math.min(frame, run.frames - 1);
      const i = Math.max(0, Math.min(run.n - 1, run.leader[at] ?? 0));
      const view = this.views[i] ?? { name: 'Runner', color: '#3a46ff', face: null };
      const y = run.pos[(at * run.n + i) * 3 + 1] || GROUND_Y - RUNNER_R;

      c.fillStyle = 'rgba(0,0,0,0.35)';
      c.beginPath();
      c.ellipse(RUNNER_X, GROUND_Y + 10, RUNNER_R * 0.85, 12, 0, 0, Math.PI * 2);
      c.fill();

      // In flight the character grows a thruster, so the mode reads on the runner as well as on the lane.
      if (flying) {
        c.fillStyle = 'rgba(99,230,255,.85)';
        c.beginPath();
        c.moveTo(RUNNER_X - RUNNER_R * 0.95, y - 16);
        c.lineTo(RUNNER_X - RUNNER_R * 1.95, y);
        c.lineTo(RUNNER_X - RUNNER_R * 0.95, y + 16);
        c.closePath();
        c.fill();
        c.strokeStyle = 'rgba(99,230,255,.75)';
        c.lineWidth = 6;
        c.beginPath();
        c.arc(RUNNER_X, y, RUNNER_R + 9, 0, Math.PI * 2);
        c.stroke();
      }

      c.fillStyle = view.color;
      c.beginPath();
      c.arc(RUNNER_X, y, RUNNER_R, 0, Math.PI * 2);
      c.fill();
      if (view.face) {
        c.save();
        c.beginPath(); c.arc(RUNNER_X, y, RUNNER_R, 0, Math.PI * 2); c.clip();
        c.drawImage(view.face, RUNNER_X - RUNNER_R, y - RUNNER_R, RUNNER_R * 2, RUNNER_R * 2);
        c.restore();
      } else {
        c.fillStyle = 'rgba(255,255,255,0.92)';
        c.font = `800 44px ${FONT}`;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText(view.name.charAt(0).toUpperCase(), RUNNER_X, y + 2);
      }

      // Mic chip above the runner: this is the whole premise, so it stays visible.
      c.strokeStyle = '#9aa4ff';
      c.fillStyle = '#141640';
      c.lineWidth = 4;
      c.beginPath();
      c.roundRect(RUNNER_X + RUNNER_R * 0.4, y - RUNNER_R - 62, 60, 44, 14);
      c.fill();
      c.stroke();
      // Alignment is set here rather than inherited: with a face drawn, the branch above leaves the canvas's own
      // alignment in place, which pushed the chip label out of its box and the name off the runner.
      c.fillStyle = '#9aa4ff';
      c.font = `700 22px ${FONT}`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText('MIC', RUNNER_X + RUNNER_R * 0.4 + 30, y - RUNNER_R - 40);

      c.fillStyle = '#eceaff';
      c.font = `700 36px ${FONT}`;
      c.textAlign = 'center';
      c.textBaseline = 'alphabetic';
      c.fillText(view.name, RUNNER_X, y - RUNNER_R - 92);
    }

    drawCoverBadge(c, this.cover);

    // HUD.
    c.textAlign = 'left';
    c.textBaseline = 'alphabetic';
    c.fillStyle = 'rgba(255,255,255,0.7)';
    c.font = `800 32px ${FONT}`;
    c.fillText('ONBEAT', 48, 96);

    if (run && level) {
      const p = Math.min(1, frame / Math.max(1, run.frames));
      c.fillStyle = 'rgba(255,255,255,0.14)';
      c.fillRect(48, 124, WORLD_W - 96, 10);
      c.fillStyle = '#7c8cff';
      c.fillRect(48, 124, (WORLD_W - 96) * p, 10);

      c.fillStyle = 'rgba(255,255,255,0.62)';
      c.font = `600 30px ${FONT}`;
      c.textAlign = 'left';
      c.fillText(`${run.crashes.length} hand-off${run.crashes.length === 1 ? '' : 's'}`, 48, WORLD_H - 64);
      c.textAlign = 'right';
      c.fillText(flying ? 'HOLD TO FLY' : 'HOLD TO JUMP', WORLD_W - 48, WORLD_H - 64);
    }

    drawTitle(c, this.title, 212, TITLE_MAX_W);

    // The same finish the marble race ends on, but a run has no tape to break: the last stretch is the celebration.
    if (run) {
      const tail = Math.max(0, run.frames - Math.round(FINISH_SECS * FPS));
      const at = Math.min(tail, run.frames - 1);
      // The card names whoever holds the mic on the frame being drawn, so its last exported frame is the run's winner.
      const mic = run.leader[Math.min(frame, run.frames - 1)] ?? 0;
      const view = this.views[mic] ?? { name: 'Runner', color: '#3a46ff', face: null };
      const burstBy = run.leader[at] ?? mic;
      const y = run.pos[(at * run.n + burstBy) * 3 + 1] || GROUND_Y - RUNNER_R;
      const hand = run.crashes.length;
      drawFinish(c, frame, {
        frames: run.frames, fps: FPS, pulse,
        burstFrame: tail, cardFrame: tail,
        burstX: RUNNER_X, burstY: y,
        name: view.name, color: view.color,
        heading: 'LEVEL COMPLETE!', line: 'holds the mic',
        stats: `${(run.frames / FPS).toFixed(1)}s · ${hand} hand-off${hand === 1 ? '' : 's'}`,
      });
    }

    drawSubtitles(c, this.subs, frame / 60, 1760, 56);
  }
}
