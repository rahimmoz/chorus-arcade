import '@fontsource-variable/bricolage-grotesque';
import './style.css';
import { envelope } from './audio';
import { buildRaceInWorker } from './buildClient';
import { canExport, downloadExport, exportFormat, labelExportButton } from './exportSupport';
import { GamePanel } from './gameui';
import { FONT, Renderer } from './render';
import { FPS, type Race } from './sim';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const status = (m: string) => { $('status').textContent = m; };

/**
 * Marble Race: the arcade's original game. The whole control column — song, clip, title, lyrics, lineup, voices,
 * winner, seed — comes from the shared panel, so this page only owns what is specific to the race: the bake, the
 * audio mix, the preview and the export.
 */
const panel = new GamePanel($('panel'), {
  name: 'Marble Race',
  blurb: 'Drop in a song, name the marbles, and get a vertical video where whoever is winning is the one singing. ' +
    'No song? Give racers their own tracks instead.',
  gameTitle: 'Race',
  starters: 8,
  racersHint: 'A voice is an aligned vocal or cover of the same song for that racer. Pick one from your saved voices, ' +
    'add a built-in preset so it sounds like a different character, and it plays straight away when they lead. The ' +
    'slider under each racer sets that voice\'s own level in the mix, so a quiet take can sit alongside a loud one.',
  gameHint: 'If your voice files already contain the music, set the song volume to 0. With no song loaded, the voices ' +
    'are the whole soundtrack and this slider does nothing.',
  onStatus: status,
  onAudition: () => stopPreview(), // a preset sample should not play over the race
  onChange: (kind) => {
    if (kind === 'overlay') { refreshSubs(); return; }
    if (kind === 'lineup' && building) {
      cancelNote = 'The lineup changed, so the build was cancelled.';
      buildJob?.cancel();
    }
    void syncVoices();
  },
  onTimeline: () => {
    if (building) {
      cancelNote = 'The clip changed, so the build was cancelled.';
      buildJob?.cancel();
    }
  },
});

const renderer = new Renderer($('stage') as HTMLCanvasElement);

let race: Race | null = null;
let mix: AudioBuffer | null = null;
let src: AudioBufferSourceNode | null = null, raf = 0, lastFrame = 0;
/** The clip the race was baked against: a re-mix must use that window, not wherever the scrub is now. */
let clipStart = 0, clipSecs = 0;
let busy = false, building = false;
let buildJob: { cancel(): void } | null = null;
let cancelNote = '';

// ---------- Build, preview, export ----------

function stopPreview(): void {
  cancelAnimationFrame(raf);
  try { src?.stop(); } catch { /* not started */ } src = null;
}

function play(): void {
  if (!race || !mix) return;
  stopPreview();
  const a = panel.audio();
  void a.resume();
  const t0 = a.currentTime + 0.05;
  src = a.createBufferSource(); src.buffer = mix; src.connect(a.destination);
  src.start(t0);
  const loop = () => {
    const f = Math.floor((a.currentTime - t0) * FPS);
    lastFrame = Math.max(0, f);
    renderer.draw(lastFrame);
    if (f < race!.frames - 1) raf = requestAnimationFrame(loop);
  };
  loop();
}

/** The baked race keeps its frames, so a lyrics edit only needs the subtitles re-cut on the current one. */
function refreshSubs(): void {
  renderer.setSubs(panel.subs());
  renderer.setCover(panel.cover?.image ?? null);
  if (!race) return;
  renderer.draw(lastFrame);
}

function setBusy(b: boolean, cancellable = false): void {
  busy = b;
  ($('build') as HTMLButtonElement).disabled = b;
  ($('replay') as HTMLButtonElement).disabled = b || !race;
  ($('export') as HTMLButtonElement).disabled = b || !race || !mix || !canExport();
  ($('cancel') as HTMLButtonElement).hidden = !cancellable;
}

let remixing = false, resync = false;

/**
 * Re-mixes the built race against the current voices and plays it, so a voice change is heard
 * without another Build race.
 */
async function syncVoices(): Promise<void> {
  const r = race;
  if (!r || busy) return;
  // Adding or removing a racer shifts the leader map's indices, so re-mixing would play the wrong tracks.
  if (r.n !== panel.racers.length) {
    status('Racers changed since the last build, so build the race again to hear the new mix.');
    return;
  }
  if (remixing) { resync = true; return; }
  remixing = true;
  stopPreview();
  try {
    do {
      resync = false;
      status('Remixing with the new voices…');
      mix = await panel.mix(r.leader, clipSecs, FPS, clipStart);
    } while (resync); // a voice landed mid-render: fold it in before playing
    status('Playing preview.');
    play();
  } catch (e) {
    console.error(e);
    status('Could not re-mix with that voice. Build the race again to hear it.');
  } finally {
    remixing = false;
  }
}

$('build').addEventListener('click', async () => {
  // The song is optional: with no song, each racer's own track is their song.
  const source = panel.timeline;
  if (busy) return;
  if (!source) {
    status('Add a song, or give at least one racer a voice track, then build.');
    return;
  }
  stopPreview();
  building = true; cancelNote = '';
  setBusy(true, true);
  const bar = $<HTMLProgressElement>('bar');
  bar.hidden = false; bar.value = 0;
  try {
    await document.fonts.load(`700 30px ${FONT}`);
    if (cancelNote) { status(cancelNote); return; }
    const secs = panel.duration(), s0 = panel.startSec;
    const racers = panel.racers.length, seed = panel.freshSeed(), winner = panel.winner;
    const job = buildRaceInWorker({ racers, seconds: secs, seed, rigWinner: winner }, (p) => {
      status(p.total ? `${p.message} · ${p.attempt ?? 0}/${p.total}` : p.message);
      bar.value = p.total ? Math.min(1, (p.attempt ?? 0) / p.total) : 0;
    });
    buildJob = job;
    const result = await job.promise;
    buildJob = null;
    ($('cancel') as HTMLButtonElement).hidden = true;
    if (!result) { status(cancelNote || 'Build cancelled.'); return; }
    if (racers !== panel.racers.length || secs !== panel.duration() || winner !== panel.winner) {
      status('The race settings changed while building, so that build was discarded. Build again.');
      return;
    }
    const built = result.race;
    status('Mixing audio…');
    const mixed = await panel.mix(built.leader, secs, FPS, s0);
    if (cancelNote) { status(cancelNote); return; }
    clipStart = s0; clipSecs = secs;
    race = built;
    mix = mixed;
    // The song drives the pulse; with none, the mix itself carries the beats, so the visuals pulse with the voices.
    const pulse = envelope(panel.hasSong ? source : mixed, panel.hasSong ? s0 : 0, secs, FPS);
    renderer.setRace(race, panel.views(), pulse, panel.title, panel.subs());
    renderer.setCover(panel.cover?.image ?? null);
    const notice = result.riggedOk ? 'Playing preview.' : 'Could not find a run where your pick wins, so this is a fair race. Try again or pick another winner.';
    // With no song, an unvoiced leader has nothing to play, so say why it goes quiet instead of looking broken.
    const quiet = panel.hasSong ? 0 : panel.racers.length - panel.voiceCount();
    status(quiet ? `${notice} ${quiet} racer${quiet === 1 ? ' has' : 's have'} no track, so it goes quiet while they lead.` : notice);
    play();
  } catch (e) {
    console.error(e); status('Something went wrong while building. Check the console for details.');
  } finally {
    building = false;
    buildJob = null;
    cancelNote = '';
    bar.hidden = true;
    setBusy(false);
  }
});

$('cancel').addEventListener('click', () => {
  if (!building) return;
  cancelNote = 'Build cancelled.';
  buildJob?.cancel();
});

$('replay').addEventListener('click', play);
$('export').addEventListener('click', async () => {
  if (!race || !mix || busy) return;
  stopPreview(); setBusy(true);
  const bar = $<HTMLProgressElement>('bar'); bar.hidden = false;
  try {
    const verb = exportFormat() === 'webm' ? 'Recording' : 'Rendering';
    const { exportVideo } = await import('./encode');
    const { blob, ext } = await exportVideo(renderer, race, mix, (p) => { bar.value = p; status(`${verb} video… ${Math.round(p * 100)}%`); });
    downloadExport(blob, `marblecut-${race.seed}.${ext}`);
    status(`Done. Your ${ext.toUpperCase()} downloaded.`);
  } catch (e) {
    console.error(e); status('Export failed. Try a shorter clip, or use a recent Chrome, Edge, Safari or Firefox.');
  }
  bar.hidden = true; setBusy(false);
});

labelExportButton($('export') as HTMLButtonElement);
const exportBackend = exportFormat();
if (exportBackend === 'webm') status('No MP4 encoder here, so Export records a WebM clip in real time. Keep this tab visible.');
else if (!exportBackend) status('This browser cannot save video. Previews still work; use Chrome, Edge, Safari or Firefox to export.');
