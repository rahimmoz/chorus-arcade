import '@fontsource-variable/bricolage-grotesque';
import './style.css';
import { envelope } from './audio';
import { beatGrid } from './beat';
import { buildRushInWorker } from './buildClient';
import { canExport, downloadExport, exportFormat, labelExportButton } from './exportSupport';
import { GamePanel } from './gameui';
import { ARENAS, FPS, PRESSURES, type Arena, type Pressure, type Rush } from './rush';
import { FONT } from './render';
import { RushRenderer } from './renderRush';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const status = (m: string) => { $('status').textContent = m; };

/**
 * Rush: a bullet-heaven arena charted from the song. The control column — song, clip, title, lyrics, lineup, seed,
 * winner, pressure — comes from the shared panel; this page owns the clip, its soundtrack and the export.
 */
const panel = new GamePanel($('panel'), {
  name: 'Rush',
  blurb: 'A bullet-heaven arena: the whole crew orbits the floor, the swarm spawns on the beat, and every orb auto-fires ' +
    'at it. Touches cost hearts, the mic changes hands on the beat, and whoever is holding it when the clip ends sings.',
  gameTitle: 'Arena',
  racersTitle: 'The crew',
  racersHint: 'Everyone in the lineup fights in the arena at once, so faces, colours, voices and presets all carry ' +
    'over: the mic is a relay, and each dancer sings on the frames they held it.',
  gameHint: 'Enemies spawn on the beat and crawl at whoever was standing where they appeared; every orb auto-fires at ' +
    'the nearest one. A touch costs a heart and knocks the enemy out. Losing every heart puts that dancer out of ' +
    'the fight and hands the mic on. The last dancer left cannot be knocked out: an enemy that reaches them simply ' +
    'breaks on them, so you may see a touch that costs no heart — that is the last stand, not a bug. Whoever holds ' +
    'the mic when the clip ends wins. The whole clip is decided when you build it, then replayed frame for frame, so ' +
    'Replay and Export show the very same fight. Winner re-rolls seeds until an honest run ends with your pick on the mic.',
  starters: 4,
  onStatus: status,
  onChange: (kind) => {
    if (kind === 'overlay') { redraw(); return; }
    if (kind === 'lineup') { invalidate('The crew changed, so build the clip again.'); return; }
    void remix();
  },
  onTimeline: () => invalidate('New clip, so build the clip again.'),
  options: (host) => {
    host.insertAdjacentHTML('afterbegin', `
      <label>Arena <select id="arena">${ARENAS
        .map((a) => `<option value="${a.id}">${a.label} — ${a.blurb}</option>`).join('')}</select></label>
      <label>Pressure <select id="pressure">${PRESSURES
        .map((p) => `<option value="${p.id}"${p.id === 'rush' ? ' selected' : ''}>${p.label} — ${p.blurb}</option>`).join('')}</select></label>`);
    host.querySelector<HTMLSelectElement>('#pressure')?.addEventListener('change', () => {
      invalidate('New pressure, so build the clip again.');
    });
    host.querySelector<HTMLSelectElement>('#arena')?.addEventListener('change', () => {
      invalidate('New arena, so build the clip again.');
    });
  },
});

const pressure = () => $<HTMLSelectElement>('pressure').value as Pressure;
const arena = () => $<HTMLSelectElement>('arena').value as Arena;

let battle: Rush | null = null;
let renderer: RushRenderer | null = null;
let pulse: Float32Array = new Float32Array(0);
/** The mixed soundtrack of the current clip; null when it has to be mixed again (new voices). */
let clock: AudioBuffer | null = null;
let src: AudioBufferSourceNode | null = null;
let raf = 0, busy = false, shown = 0;
let building = false;
let buildJob: { cancel(): void } | null = null;
let cancelNote = '';

function stop(): void {
  cancelAnimationFrame(raf);
  raf = 0;
  try { src?.stop(); } catch { /* not started */ }
  src = null;
}

function setBusy(b: boolean, cancellable = false): void {
  busy = b;
  ($('build') as HTMLButtonElement).disabled = b;
  ($('replay') as HTMLButtonElement).disabled = b || !battle;
  ($('export') as HTMLButtonElement).disabled = b || !battle || !clock || !canExport();
  ($('cancel') as HTMLButtonElement).hidden = !cancellable;
}

function paint(f: number): void {
  if (!renderer || !battle) return;
  shown = Math.max(0, Math.min(battle.frames - 1, f));
  renderer.draw(shown);
  ($('bar') as HTMLProgressElement).value = shown / Math.max(1, battle.frames);
}

function redraw(): void {
  renderer?.setOverlay(panel.title, panel.subs());
  renderer?.setCover(panel.cover?.image ?? null);
  paint(shown);
}

/** A build that no longer matches the panel: drop it, so Replay and Export cannot lie about what they would make. */
function invalidate(message: string): void {
  stop();
  if (building) {
    cancelNote = message;
    buildJob?.cancel();
  }
  battle = null;
  clock = null;
  renderer?.setBattle(null, panel.views(), pulse);
  renderer?.draw(0);
  if (!building) setBusy(false);
  status(message);
}

async function mixClip(b: Rush): Promise<AudioBuffer> {
  return panel.mix(b.leader, panel.duration(), FPS);
}

async function build(): Promise<void> {
  if (busy) return;
  const buf = panel.timeline;
  if (!buf) { status('Add a song, or give a dancer a voice track, then build.'); return; }
  stop();
  building = true; cancelNote = '';
  setBusy(true, true);
  const bar = $<HTMLProgressElement>('bar');
  bar.hidden = false; bar.value = 0;
  try {
    await document.fonts.load(`700 36px ${FONT}`);
    if (cancelNote) { status(cancelNote); return; }
    const secs = panel.duration(), from = panel.startSec;
    status('Finding the beat…');
    const loud = envelope(buf, from, secs, FPS);
    const grid = beatGrid(loud, FPS);
    const seed = panel.freshSeed();
    const racers = panel.racers.length, winner = panel.winner, pressureId = pressure(), arenaId = arena();
    const job = buildRushInWorker({
      grid, seconds: secs, seed, pressure: pressureId, arena: arenaId, racers, rigWinner: winner,
    }, (p) => {
      status(p.total ? `${p.message} · ${p.attempt ?? 0}/${p.total}` : p.message);
      bar.value = p.total ? Math.min(1, (p.attempt ?? 0) / p.total) : 0;
    });
    buildJob = job;
    const built = await job.promise;
    buildJob = null;
    ($('cancel') as HTMLButtonElement).hidden = true;
    if (!built) { status(cancelNote || 'Build cancelled.'); return; }
    if (cancelNote || racers !== panel.racers.length || secs !== panel.duration()
      || winner !== panel.winner || pressureId !== pressure() || arenaId !== arena()) {
      status(cancelNote || 'The clip settings changed while building, so that build was discarded. Build again.');
      return;
    }

    status('Mixing the arena…');
    const mixed = await mixClip(built.battle);
    if (cancelNote) { status(cancelNote); return; }

    battle = built.battle;
    pulse = loud;
    clock = mixed;
    renderer ??= new RushRenderer($('stage') as HTMLCanvasElement);
    renderer.setBattle(battle, panel.views(), pulse);
    renderer.setOverlay(panel.title, panel.subs());
    renderer.setCover(panel.cover?.image ?? null);
    paint(battle.frames - 1);

    const who = panel.racers[battle.winner]?.name ?? 'Nobody';
    const pressureLabel = PRESSURES.find((p) => p.id === built.battle.pressure)?.label ?? 'Rush';
    const arenaLabel = ARENAS.find((a) => a.id === built.battle.arena)?.label ?? 'Open floor';
    const notes = [
      `${grid.bpm} BPM`, arenaLabel, pressureLabel,
      ...(battle.bolts.length ? [`${battle.bolts.length} pulse marks`] : []),
      `${battle.kills} down`,
      ...(battle.outs.length ? [`${battle.outs.length} out`] : []), `${who} takes the mic`,
    ];
    if (!built.riggedOk) notes.push('could not find a run that ends with your pick on the mic, so this is a fair one');
    if (!panel.voiceCount()) notes.push('no voices loaded, so the arena is the song alone');
    status(`Built: ${notes.join(' · ')}.`);
    playBack();
  } catch (e) {
    console.error(e);
    status('Could not build that clip. Check the console for details.');
  } finally {
    building = false;
    buildJob = null;
    cancelNote = '';
    bar.hidden = true;
    setBusy(false);
  }
}

/** Replays the baked clip against its mixed soundtrack: what the export will be, heard as it happens. */
function playBack(): void {
  stop();
  if (!clock || !battle || !renderer) return;
  const a = panel.audio();
  void a.resume();
  src = a.createBufferSource();
  src.buffer = clock;
  src.connect(a.destination);
  const t0 = a.currentTime + 0.08;
  src.start(t0);
  const loop = () => {
    const b = battle!;
    const f = Math.floor((a.currentTime - t0) * FPS);
    if (f >= b.frames) { stop(); paint(b.frames - 1); return; }
    paint(f);
    raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);
}

let remixing = false, again = false;

/** A voice, preset or the mix changed: re-mix the same clip and play it again. */
async function remix(): Promise<void> {
  if (!battle || busy) return;
  if (remixing) { again = true; return; }
  const b = battle;
  remixing = true;
  try {
    do {
      again = false;
      status('Mixing the arena…');
      clock = await mixClip(b);
      playBack();
    } while (again);
  } catch (e) {
    console.error(e);
    status('Could not re-mix with that voice. Build the clip again to hear it.');
  } finally {
    remixing = false;
  }
}

async function doExport(): Promise<void> {
  if (busy || !battle || !renderer) return;
  stop();
  setBusy(true);
  const bar = $<HTMLProgressElement>('bar');
  bar.hidden = false;
  try {
    let mixed = clock;
    if (!mixed) {
      status('Mixing the arena…');
      mixed = await mixClip(battle);
      clock = mixed;
    }
    const verb = exportFormat() === 'webm' ? 'Recording' : 'Rendering';
    const { exportVideo } = await import('./encode');
    const { blob, ext } = await exportVideo(renderer, battle, mixed, (p) => {
      bar.value = p;
      status(`${verb} video… ${Math.round(p * 100)}%`);
    });
    downloadExport(blob, `rush-${battle.seed}.${ext}`);
    status(`Done. Your ${ext.toUpperCase()} downloaded.`);
  } catch (e) {
    console.error(e);
    status('Export failed. Try a shorter clip, or use a recent Chrome, Edge, Safari or Firefox.');
  }
  bar.hidden = true;
  setBusy(false);
}

$('build').addEventListener('click', () => void build());
$('cancel').addEventListener('click', () => {
  if (!building) return;
  cancelNote = 'Build cancelled.';
  buildJob?.cancel();
});
$('replay').addEventListener('click', playBack);
$('export').addEventListener('click', () => void doExport());

labelExportButton($('export') as HTMLButtonElement);
const exportBackend = exportFormat();
if (exportBackend === 'webm') status('No MP4 encoder here, so Export records a WebM clip in real time. Keep this tab visible.');
else if (!exportBackend) status('This browser cannot save video. Previews still work; use Chrome, Edge, Safari or Firefox to export.');
void panel.ready.then(() => {
  if (!renderer) renderer = new RushRenderer($('stage') as HTMLCanvasElement);
  if (!battle) {
    renderer.setBattle(null, panel.views(), pulse);
    renderer.setCover(panel.cover?.image ?? null);
    renderer.draw(0);
  }
});
