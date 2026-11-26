import '@fontsource-variable/bricolage-grotesque';
import './style.css';
import { envelope } from './audio';
import { beatGrid } from './beat';
import { buildHotMicInWorker } from './buildClient';
import { canExport, downloadExport, exportFormat, labelExportButton } from './exportSupport';
import { GamePanel } from './gameui';
import { FLOORS, HEATS, FPS, type Floor, type Heat, type HotMic } from './hotmic';
import { stopForBluffs, stopForCuts } from './hotmicAudio';
import { FONT } from './render';
import { HotMicRenderer } from './renderHotMic';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const status = (m: string) => { $('status').textContent = m; };

/**
 * Hot Mic: musical chairs with a mic. The control column — song, clip, title, lyrics, lineup, seed, winner — comes from
 * the shared panel; this page owns the clip, its soundtrack and the export.
 */
const panel = new GamePanel($('panel'), {
  name: 'Hot Mic',
  blurb: 'Musical chairs with a mic: the crew circles the dance floor, the mic changes hands on the beat, and every time ' +
    'the music stops whoever is holding it is caught and sits the rest out. The last one holding the mic sings it out.',
  gameTitle: 'Floor',
  racersTitle: 'The crew',
  racersHint: 'Everyone in the lineup dances in the circle and takes turns holding the mic, so faces, colours, voices ' +
    'and presets all carry over. The circle closes up as dancers are caught, and the last one left is the one you hear.',
  gameHint: 'The mic moves one place every beat or two, depending on the heat, and the circle follows it. When the music ' +
    'stops, the holder is caught: the spotlight finds them, they walk to the bench, and the mic goes to the next dancer. ' +
    'The last one holding it when the clip ends is the winner. The whole clip is decided when you build it, then ' +
    'replayed frame for frame, so Replay and Export show the very same dance. Winner re-rolls seeds until an honest ' +
    'clip ends with your pick on the mic.',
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
      <div class="row">
        <label>Floor <select id="floor">${FLOORS
          .map((f) => `<option value="${f.id}"${f.id === 'chairs' ? ' selected' : ''}>${f.label} — ${f.blurb}</option>`).join('')}</select></label>
        <label>Heat <select id="heat">${HEATS
          .map((h) => `<option value="${h.id}"${h.id === 'hot' ? ' selected' : ''}>${h.label} — ${h.blurb}</option>`).join('')}</select></label>
      </div>
      <label class="check"><input type="checkbox" id="catchSound" checked /> Catch sound: stop the song and scratch</label>`);
    host.querySelector<HTMLSelectElement>('#heat')?.addEventListener('change', () => {
      invalidate('New heat, so build the clip again.');
    });
    host.querySelector<HTMLSelectElement>('#floor')?.addEventListener('change', () => {
      invalidate('New floor, so build the clip again.');
    });
    // Audio only: re-mix the same clip, so the dance, the seed and the export stay put.
    host.querySelector<HTMLInputElement>('#catchSound')?.addEventListener('change', () => {
      clock = null;
      void remix();
    });
  },
});

const heat = () => $<HTMLSelectElement>('heat').value as Heat;
const floor = () => $<HTMLSelectElement>('floor').value as Floor;
/** Whether a catch ducks the song and drops a scratch: off leaves the soundtrack running straight through. */
const catchSound = () => $<HTMLInputElement>('catchSound').checked;

let battle: HotMic | null = null;
let renderer: HotMicRenderer | null = null;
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

/** Mixes the clip's soundtrack, then — unless Catch sound is off — stops the song and adds a scratch on every catch. */
async function mixClip(b: HotMic): Promise<AudioBuffer> {
  const mix = await panel.mix(b.leader, panel.duration(), FPS);
  if (catchSound()) {
    stopForCuts(mix, b.cuts);
    // The bluffs are the other stops in the song, so they lift it too — lighter, and back on the beat.
    stopForBluffs(mix, b.bluffs);
  }
  return mix;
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
    const racers = panel.racers.length, winner = panel.winner, heatId = heat(), floorId = floor();
    const job = buildHotMicInWorker({
      grid, seconds: secs, seed, heat: heatId, floor: floorId, racers, rigWinner: winner,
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
      || winner !== panel.winner || heatId !== heat() || floorId !== floor()) {
      status(cancelNote || 'The clip settings changed while building, so that build was discarded. Build again.');
      return;
    }

    status('Mixing the circle…');
    const mixed = await mixClip(built.battle);
    if (cancelNote) { status(cancelNote); return; }

    battle = built.battle;
    pulse = loud;
    clock = mixed;
    renderer ??= new HotMicRenderer($('stage') as HTMLCanvasElement);
    renderer.setBattle(battle, panel.views(), pulse);
    renderer.setOverlay(panel.title, panel.subs());
    renderer.setCover(panel.cover?.image ?? null);
    paint(battle.frames - 1);

    const caught = battle.cuts.length;
    const who = panel.racers[battle.winner]?.name ?? 'Nobody';
    const heatLabel = HEATS.find((h) => h.id === built.battle.heat)?.label ?? 'Hot';
    const floorLabel = FLOORS.find((f) => f.id === built.battle.floor)?.label ?? 'Musical chairs';
    const notes = [
      `${grid.bpm} BPM`, heatLabel, floorLabel, `${battle.passes.length} passes`,
      ...(battle.bluffs.length ? [`${battle.bluffs.length} false stops`] : []),
      ...(caught ? [`${caught} caught`] : []), `${who} takes the mic`,
    ];
    if (!built.riggedOk) notes.push('could not find a clip that ends with your pick on the mic, so this is a fair one');
    if (!panel.voiceCount()) notes.push('no voices loaded, so the circle is the song alone');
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

/** A voice, preset, heat or the clip changed: re-mix the same clip and play it again. */
async function remix(): Promise<void> {
  if (!battle || busy) return;
  if (remixing) { again = true; return; }
  const b = battle;
  remixing = true;
  try {
    do {
      again = false;
      status('Mixing the circle…');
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
      status('Mixing the circle…');
      mixed = await mixClip(battle);
      clock = mixed;
    }
    const verb = exportFormat() === 'webm' ? 'Recording' : 'Rendering';
    const { exportVideo } = await import('./encode');
    const { blob, ext } = await exportVideo(renderer, battle, mixed, (p) => {
      bar.value = p;
      status(`${verb} video… ${Math.round(p * 100)}%`);
    });
    downloadExport(blob, `hotmic-${battle.seed}.${ext}`);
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
  if (!renderer) renderer = new HotMicRenderer($('stage') as HTMLCanvasElement);
  if (!battle) {
    renderer.setBattle(null, panel.views(), pulse);
    renderer.setCover(panel.cover?.image ?? null);
    renderer.draw(0);
  }
});
