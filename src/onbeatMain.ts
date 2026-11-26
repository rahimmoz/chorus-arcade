import '@fontsource-variable/bricolage-grotesque';
import './style.css';
import { envelope } from './audio';
import { beatGrid } from './beat';
import { buildOnbeatInWorker } from './buildClient';
import { canExport, downloadExport, exportFormat, labelExportButton } from './exportSupport';
import { GamePanel } from './gameui';
import { FPS, LEVEL_STYLES, OnbeatRun, recordingOf, type Level, type LevelStyle, type OnbeatRunData } from './onbeat';
import { FONT } from './render';
import { OnbeatRenderer } from './renderOnbeat';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const status = (m: string) => { $('status').textContent = m; };

/**
 * Onbeat: the level is the song, and the game builds it from the section design, then autoplays it, so a video is one
 * button away. Playing it yourself replaces the bot's run with yours; everything else — song, clip, title, lyrics,
 * lineup, voices, winner, seed — comes from the shared panel every game uses.
 */
const panel = new GamePanel($('panel'), {
  name: 'Onbeat',
  blurb: 'A one-button runner whose level is the song. Build it and the bot plays it, or take over yourself: whoever ' +
    'is running holds the mic, and a crash passes it on.',
  gameTitle: 'Level',
  racersTitle: 'The relay',
  racersHint: 'Characters come from the same library the marble race uses. A crash hands the mic to the next one, and ' +
    'their voice takes over if they have one, so the export is a relay of takes.',
  gameHint: 'The autoplay bot presses on the perfect frame and misses at the skill you set — those misses are the ' +
    'hand-offs. Pick a winner and the seeds are searched until an honest bot run leaves them on the mic at the end.',
  onStatus: status,
  options: (host) => {
    host.insertAdjacentHTML('afterbegin', `
      <div class="row">
        <label>Level style <select id="style">${LEVEL_STYLES.map((s) => `<option value="${s.id}"${s.id === 'balanced' ? ' selected' : ''}>${s.label}</option>`).join('')}</select></label>
        <label class="grow">Density <output id="densityOut">70%</output>
          <input type="range" id="density" min="30" max="100" step="5" value="70" />
        </label>
      </div>
      <label>Autoplay skill <output id="skillOut">85%</output>
        <input type="range" id="skill" min="40" max="100" step="5" value="85" />
      </label>`);
    const density = $<HTMLInputElement>('density'), densityOut = $('densityOut');
    density.oninput = () => { densityOut.textContent = `${density.value}%`; };
    const skill = $<HTMLInputElement>('skill'), skillOut = $('skillOut');
    skill.oninput = () => { skillOut.textContent = `${skill.value}%`; };
  },
  onChange: (kind) => {
    if (kind === 'overlay') { redraw(); return; }
    if (kind === 'lineup') { invalidate('The relay changed, so build the level again.'); return; }
    void remix();
  },
  onTimeline: () => invalidate('New clip, so build the level again.'),
});

const style = () => $<HTMLSelectElement>('style').value as LevelStyle;
const density = () => +$<HTMLInputElement>('density').value / 100;
const skill = () => +$<HTMLInputElement>('skill').value / 100;

let level: Level | null = null;
let run: OnbeatRun | OnbeatRunData | null = null;
let pulse: Float32Array = new Float32Array(0);
/** The mixed soundtrack of the current run; null when it has to be mixed again (a live run, or new voices). */
let clock: AudioBuffer | null = null;
let renderer: OnbeatRenderer | null = null;
let src: AudioBufferSourceNode | null = null;
let raf = 0, busy = false, held = false, live = false, shown = 0;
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
  ($('play') as HTMLButtonElement).disabled = b || !level;
  const finished = run instanceof OnbeatRun ? run.done : !!run;
  ($('export') as HTMLButtonElement).disabled = b || !finished || !canExport();
  ($('cancel') as HTMLButtonElement).hidden = !cancellable;
}

function paint(f: number): void {
  if (!renderer) return;
  shown = Math.max(0, Math.min((run?.frames ?? 1) - 1, f));
  renderer.draw(shown);
  ($('bar') as HTMLProgressElement).value = run ? shown / Math.max(1, run.frames) : 0;
}

function redraw(): void {
  renderer?.setOverlay(panel.title, panel.subs());
  renderer?.setCover(panel.cover?.image ?? null);
  paint(shown);
}

/** A build that no longer matches the panel: drop it so Play and Export cannot lie about what they would make. */
function invalidate(message: string): void {
  stop();
  live = false;
  if (building) {
    cancelNote = message;
    buildJob?.cancel();
  }
  level = null;
  run = null;
  clock = null;
  renderer?.setRun(null);
  if (!building) setBusy(false);
  status(message);
}

async function build(): Promise<void> {
  if (busy) return;
  const buf = panel.timeline;
  if (!buf) { status('Add a song, or give a racer a voice track, then build.'); return; }
  stop();
  live = false; held = false;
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
    const racers = panel.racers.length, winner = panel.winner;
    const levelStyle = style(), levelDensity = density(), botSkill = skill();
    const job = buildOnbeatInWorker({
      grid, seconds: secs,
      level: { seed, density: levelDensity, style: levelStyle },
      racers, skill: botSkill, rigWinner: winner,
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
      || levelStyle !== style() || levelDensity !== density() || botSkill !== skill() || winner !== panel.winner) {
      status(cancelNote || 'The level settings changed while building, so that build was discarded. Build again.');
      return;
    }

    status('Mixing the relay…');
    const mixed = await panel.mix(built.run.leader, secs, FPS);
    if (cancelNote) { status(cancelNote); return; }

    level = built.level;
    run = built.run;
    pulse = loud;
    live = false;
    clock = mixed;
    renderer ??= new OnbeatRenderer($('stage') as HTMLCanvasElement);
    renderer.setLevel(level, panel.views(), pulse);
    renderer.setRun(run);
    renderer.setOverlay(panel.title, panel.subs());
    renderer.setCover(panel.cover?.image ?? null);
    paint(run.frames - 1);

    const who = panel.racers[run.winner]?.name ?? 'Nobody';
    const hand = run.crashes.length;
    const notes = [`${grid.bpm} BPM`, `${level.hazards.length} hazards`, `${hand} hand-off${hand === 1 ? '' : 's'}`, `${who} holds the mic`];
    if (level.modes.length) notes.push(`${level.modes.length} ship section${level.modes.length === 1 ? '' : 's'}`);
    if (!built.riggedOk) notes.push('could not find a run where your pick ends on the mic, so this is a fair run');
    if (!panel.voiceCount()) notes.push('no voices loaded, so the relay is the song alone');
    status(`Autoplaying: ${notes.join(' · ')}.`);
    playBack();
  } catch (e) {
    console.error(e);
    status('Could not build that level. Check the console for details.');
  } finally {
    building = false;
    buildJob = null;
    cancelNote = '';
    bar.hidden = true;
    setBusy(false);
  }
}

/** Replays the baked run against its mixed soundtrack: what the export will be, heard as it happens. */
function playBack(): void {
  stop();
  if (!clock || !run || !renderer) return;
  const a = panel.audio();
  void a.resume();
  src = a.createBufferSource();
  src.buffer = clock;
  src.connect(a.destination);
  const t0 = a.currentTime + 0.08;
  src.start(t0);
  live = false;
  const loop = () => {
    const r = run!;
    const f = Math.floor((a.currentTime - t0) * FPS);
    if (f >= r.frames) { stop(); paint(r.frames - 1); finish(); return; }
    paint(f);
    raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);
}

/** Takes the level over by hand: the same chart, your timing, and the relay is whatever you crashed into. */
function playLive(): void {
  const buf = panel.timeline;
  if (!buf || !level || !renderer) return;
  stop();
  const liveRun = new OnbeatRun(level, panel.racers.length);
  run = liveRun;
  renderer.setRun(run);
  renderer.setOverlay(panel.title, panel.subs());
  renderer.setCover(panel.cover?.image ?? null);
  paint(0);
  clock = null; // the export mixes the run you are about to make
  const a = panel.audio();
  void a.resume();
  src = a.createBufferSource();
  src.buffer = buf;
  src.connect(a.destination);
  const t0 = a.currentTime + 0.15;
  src.start(t0, panel.startSec, level.seconds);
  live = true;
  held = false;
  status('Go: hold space (or the canvas) to jump.');
  const loop = () => {
    const r = liveRun;
    const target = Math.min(r.frames, Math.floor((a.currentTime - t0) * FPS));
    while (r.frame < target) r.step();
    paint(Math.min(r.frames - 1, Math.max(0, r.frame - 1)));
    if (r.done) { stop(); paint(r.frames - 1); finish(); return; }
    raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);
}

function finish(): void {
  if (!run || !level) return;
  const who = panel.racers[run.winner]?.name ?? 'Nobody';
  const n = run.crashes.length;
  status(`Finished: ${who} holds the mic, after ${n} hand-off${n === 1 ? '' : 's'}. Export to hear the relay.`);
  setBusy(false);
}

let remixing = false, again = false;

/** A voice, preset, level or the song's own level changed: re-mix the same run and play it again. */
async function remix(): Promise<void> {
  if (!run || !level || busy) return;
  if (remixing) { again = true; return; }
  remixing = true;
  try {
    do {
      again = false;
      clock = null;
      status('Mixing with the new voices…');
      clock = await panel.mix(run.leader, level.seconds, FPS);
      if (live) status('Mixed. Play it yourself again, or export the run you just made.');
      else playBack();
    } while (again);
  } catch (e) {
    console.error(e);
    status('Could not re-mix with that voice. Build the level again to hear it.');
  } finally {
    remixing = false;
  }
}

async function doExport(): Promise<void> {
  if (busy || !run || !level || !renderer) return;
  stop();
  setBusy(true);
  const bar = $<HTMLProgressElement>('bar');
  bar.hidden = false;
  try {
    let mix = clock;
    if (!mix) {
      status('Mixing the relay…');
      mix = await panel.mix(run.leader, level.seconds, FPS);
      clock = mix;
    }
    const verb = exportFormat() === 'webm' ? 'Recording' : 'Rendering';
    const { exportVideo } = await import('./encode');
    const { blob, ext } = await exportVideo(renderer, recordingOf(run), mix, (p) => {
      bar.value = p;
      status(`${verb} video… ${Math.round(p * 100)}%`);
    });
    downloadExport(blob, `onbeat-${level.seed}.${ext}`);
    status(`Done. Your ${ext.toUpperCase()} downloaded.`);
  } catch (e) {
    console.error(e);
    status('Export failed. Try a shorter clip, or use a recent Chrome, Edge, Safari or Firefox.');
  }
  bar.hidden = true;
  setBusy(false);
}

// Hold to jump: space, up arrow, or the canvas itself.
const press = (e: Event) => {
  if (!live || !(run instanceof OnbeatRun) || run.done) return;
  e.preventDefault();
  held = true;
  run.press();
};
const release = () => {
  if (!held) return;
  held = false;
  if (run instanceof OnbeatRun) run.release();
};
window.addEventListener('keydown', (e) => { if (e.code === 'Space' || e.code === 'ArrowUp') press(e); });
window.addEventListener('keyup', (e) => { if (e.code === 'Space' || e.code === 'ArrowUp') release(); });
$('stage').addEventListener('pointerdown', press);
window.addEventListener('pointerup', release);

$('build').addEventListener('click', () => void build());
$('cancel').addEventListener('click', () => {
  if (!building) return;
  cancelNote = 'Build cancelled.';
  buildJob?.cancel();
});
$('play').addEventListener('click', playLive);
$('export').addEventListener('click', () => void doExport());
for (const id of ['style', 'density', 'skill']) {
  $(id).addEventListener('change', () => {
    if (building) invalidate('Level settings changed, so the build was cancelled.');
  });
}

labelExportButton($('export') as HTMLButtonElement);
const exportBackend = exportFormat();
if (exportBackend === 'webm') status('No MP4 encoder here, so Export records a WebM clip in real time. Keep this tab visible.');
else if (!exportBackend) status('This browser cannot save video. Autoplay and previews still work; use Chrome, Edge, Safari or Firefox to export.');
void panel.ready.then(() => {
  if (!exportBackend) return;
  if (!level) status(exportBackend === 'webm'
    ? 'Add a song, then build the level. Export records WebM in real time.'
    : 'Add a song, then build the level.');
});
