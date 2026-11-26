import '@fontsource-variable/bricolage-grotesque';
import './style.css';
import { envelope } from './audio';
import { beatGrid } from './beat';
import { buildDuelInWorker } from './buildClient';
import { FPS, VENUES, WEAPONS, WEAPON_MIXES, type Duel, type Venue, type Weapon, type WeaponMix } from './clash';
import { canExport, downloadExport, exportFormat, labelExportButton } from './exportSupport';
import { GamePanel, type LineupRow } from './gameui';
import { FONT } from './render';
import { ClashRenderer } from './renderClash';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const status = (m: string) => { $('status').textContent = m; };

let pickHost: HTMLElement | null = null;

/**
 * Mic Clash: a free-for-all in the ring. The control column — song, clip, title, lyrics, lineup, seed, winner — comes
 * from the shared panel; this page owns the fight, its soundtrack and the export.
 */
const panel = new GamePanel($('panel'), {
  name: 'Mic Clash',
  blurb: 'A free-for-all in the ring: every character bounces with an anime power in hand — a Kamehameha, a Rasengan, ' +
    'a Domain Expansion — strikes land on the beat and whoever lands the exchange takes the mic. Health drains as the ' +
    'song plays and the ring is thinned to one survivor, who wins and sings the clip out.',
  gameTitle: 'Ring',
  racersTitle: 'Fighters',
  racersHint: 'Every character in the lineup is an orb in the ring, carrying the power its badge shows. Faces, ' +
    'colours, voices and presets all carry over, so a strike can hand the mic from one take to another. Under ' +
    'Fighter powers you can lock in a specific power for anyone; the rest draw from the power set.',
  gameHint: 'Each fighter draws a power from the power set and carries it around the ring, so the badge beside every ' +
    'orb says what is coming. The sets range from the four core weapons to an anime all-stars roster: a Kamehameha or ' +
    'Spirit Gun reaches across the ring, a Rasengan, Chidori or One Punch has to close the distance, Getsuga Tenshō and ' +
    'Senbonzakura cut from mid-range, Domain Expansion fills the floor around its caster, and a shield can still block ' +
    'a landed strike and steal the mic. Strikes land on the beat, or at random moments with that off. Health is sized ' +
    'to the clip and the lineup, and it drains on real hits: the ring gangs up on one fighter at a time from a third ' +
    'of the way in, so a longer clip spaces the knockouts further apart, and the last knockout leaves the survivor the ' +
    'finish card to sing. The last orb standing wins, and Winner re-rolls seeds until that survivor is your pick.',
  starters: 4,
  onStatus: status,
  onChange: (kind) => {
    renderPickers();
    if (kind === 'overlay') { redraw(); return; }
    if (kind === 'lineup') { invalidate('The lineup changed, so build the duel again.'); return; }
    void remix();
  },
  onTimeline: () => invalidate('New clip, so build the duel again.'),
  options: (host) => {
    host.insertAdjacentHTML('afterbegin', `
      <label>Venue <select id="venue">${VENUES
        .map((v) => `<option value="${v.id}">${v.label} — ${v.blurb}</option>`).join('')}</select></label>
      <label>Power set <select id="mix">${WEAPON_MIXES
        .map((m) => `<option value="${m.id}">${m.label} — ${m.blurb}</option>`).join('')}</select></label>
      <label class="check"><input type="checkbox" id="onBeat" checked /> Strikes land on the beat</label>
      <div class="power-picks">
        <h3>Fighter powers</h3>
        <p class="hint">Lock in a power for any fighter, or leave them on the set to draw one when the duel is built.</p>
        <div id="powerPicks"></div>
        <button type="button" class="ghost" id="clearPowers">Draw every power from the set</button>
      </div>`);
    host.querySelector<HTMLInputElement>('#onBeat')?.addEventListener('change', (e) => {
      invalidate((e.target as HTMLInputElement).checked
        ? 'Strikes land on the beat again, so build the duel to hear it.'
        : 'Strikes land at random moments now, so build the duel to hear it.');
    });
    host.querySelector<HTMLSelectElement>('#mix')?.addEventListener('change', () => {
      if (building) invalidate('The power set changed, so the build was cancelled.');
    });
    host.querySelector<HTMLSelectElement>('#venue')?.addEventListener('change', () => {
      if (building) invalidate('The venue changed, so the build was cancelled.');
    });
    pickHost = host.querySelector<HTMLElement>('#powerPicks');
    host.querySelector<HTMLButtonElement>('#clearPowers')?.addEventListener('click', () => {
      if (!panel.racers.some((row) => row.power)) return;
      for (const row of panel.racers) delete row.power;
      panel.saveRows();
      renderPickers();
      invalidate('Every power draws from the set again, so build the duel to see it.');
    });
    // The panel is still being constructed while its options are rendered, so fill the pickers just after it returns.
    queueMicrotask(renderPickers);
  },
});

/** One select per fighter: a named power, or "From the set" to draw one at build time. */
function renderPickers(): void {
  if (!pickHost) return;
  pickHost.replaceChildren();
  panel.racers.forEach((row) => {
    const label = document.createElement('label');
    label.className = 'power-pick';
    const name = document.createElement('span');
    name.textContent = row.name;
    const sel = document.createElement('select');
    sel.setAttribute('aria-label', `${row.name}'s power`);
    sel.innerHTML = '<option value="">From the set</option>' +
      WEAPONS.map((w) => `<option value="${w.id}">${w.label}</option>`).join('');
    const picked = powerOf(row);
    if (picked) sel.value = picked;
    sel.onchange = () => {
      // The pick lives on the row, so the shared board saves it and a reload brings it back.
      row.power = sel.value || undefined;
      panel.saveRows();
      invalidate('A power changed, so build the duel again.');
    };
    label.append(name, sel);
    pickHost!.append(label);
  });
}

const mix = () => $<HTMLSelectElement>('mix').value as WeaponMix;
const venue = () => $<HTMLSelectElement>('venue').value as Venue;
/** A saved power id, or null when this fighter draws from the set. */
const powerOf = (row: LineupRow): Weapon | null =>
  row.power && WEAPONS.some((w) => w.id === row.power) ? (row.power as Weapon) : null;
/** One entry per fighter in lineup order; null means "draw from the set". */
const chosenPowers = (): (Weapon | null)[] => panel.racers.map(powerOf);

let duel: Duel | null = null;
let renderer: ClashRenderer | null = null;
let pulse: Float32Array = new Float32Array(0);
/** The mixed soundtrack of the current duel; null when it has to be mixed again (new voices). */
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
  ($('replay') as HTMLButtonElement).disabled = b || !duel;
  ($('export') as HTMLButtonElement).disabled = b || !duel || !clock || !canExport();
  ($('cancel') as HTMLButtonElement).hidden = !cancellable;
}

function paint(f: number): void {
  if (!renderer || !duel) return;
  shown = Math.max(0, Math.min(duel.frames - 1, f));
  renderer.draw(shown);
  ($('bar') as HTMLProgressElement).value = shown / Math.max(1, duel.frames);
}

function redraw(): void {
  renderer?.setOverlay(panel.title, panel.subs());
  renderer?.setCover(panel.cover?.image ?? null);
  paint(shown);
}

/** A build that no longer matches the panel: drop it, so Play and Export cannot lie about what they would make. */
function invalidate(message: string): void {
  stop();
  if (building) {
    cancelNote = message;
    buildJob?.cancel();
  }
  duel = null;
  clock = null;
  renderer?.setDuel(null, panel.views(), pulse);
  renderer?.draw(0);
  if (!building) setBusy(false);
  status(message);
}

async function build(): Promise<void> {
  if (busy) return;
  const buf = panel.timeline;
  if (!buf) { status('Add a song, or give a fighter a voice track, then build.'); return; }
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
    const onBeat = $<HTMLInputElement>('onBeat').checked;
    const racers = panel.racers.length, winner = panel.winner, weaponMix = mix(), venueId = venue();
    const powers = chosenPowers(), powerKey = powers.join(',');
    const job = buildDuelInWorker({
      grid, seconds: secs, seed, mix: weaponMix, onBeat, venue: venueId, racers, rigWinner: winner, powers,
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
      || winner !== panel.winner || weaponMix !== mix() || onBeat !== $<HTMLInputElement>('onBeat').checked
      || venueId !== venue() || powerKey !== chosenPowers().join(',')) {
      status(cancelNote || 'The duel settings changed while building, so that build was discarded. Build again.');
      return;
    }

    status('Mixing the clash…');
    const mixed = await panel.mix(built.duel.leader, secs, FPS);
    if (cancelNote) { status(cancelNote); return; }

    duel = built.duel;
    pulse = loud;
    clock = mixed;
    renderer ??= new ClashRenderer($('stage') as HTMLCanvasElement);
    renderer.setDuel(duel, panel.views(), pulse);
    renderer.setOverlay(panel.title, panel.subs());
    renderer.setCover(panel.cover?.image ?? null);
    paint(duel.frames - 1);

    const hits = duel.clashes.filter((x) => x.hit).length;
    const who = panel.racers[duel.winner]?.name ?? 'Nobody';
    const picked = powers.filter(Boolean).length;
    const venueLabel = VENUES.find((v) => v.id === built.duel.venue)?.label ?? 'The ring';
    const notes = [
      `${grid.bpm} BPM`, venueLabel, onBeat ? 'strikes on the beat' : 'strikes at random',
      `${duel.maxHp} HP each`, ...(picked ? [`${picked} chosen`] : []),
      `${hits} landed of ${duel.clashes.length}`, `${who} takes the mic`,
    ];
    if (!built.riggedOk) notes.push('could not find a fight that ends with your pick on the mic, so this is a fair one');
    if (!panel.voiceCount()) notes.push('no voices loaded, so the clash is the song alone');
    status(`Built: ${notes.join(' · ')}.`);
    playBack();
  } catch (e) {
    console.error(e);
    status('Could not build that duel. Check the console for details.');
  } finally {
    building = false;
    buildJob = null;
    cancelNote = '';
    bar.hidden = true;
    setBusy(false);
  }
}

/** Replays the baked fight against its mixed soundtrack: what the export will be, heard as it happens. */
function playBack(): void {
  stop();
  if (!clock || !duel || !renderer) return;
  const a = panel.audio();
  void a.resume();
  src = a.createBufferSource();
  src.buffer = clock;
  src.connect(a.destination);
  const t0 = a.currentTime + 0.08;
  src.start(t0);
  const loop = () => {
    const d = duel!;
    const f = Math.floor((a.currentTime - t0) * FPS);
    if (f >= d.frames) { stop(); paint(d.frames - 1); return; }
    paint(f);
    raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);
}

let remixing = false, again = false;

/** A voice, preset, weapon mix or the clip changed: re-mix the same fight and play it again. */
async function remix(): Promise<void> {
  if (!duel || busy) return;
  if (remixing) { again = true; return; }
  remixing = true;
  try {
    do {
      again = false;
      status('Mixing with the new voices…');
      clock = await panel.mix(duel.leader, panel.duration(), FPS);
      playBack();
    } while (again);
  } catch (e) {
    console.error(e);
    status('Could not re-mix with that voice. Build the duel again to hear it.');
  } finally {
    remixing = false;
  }
}

async function doExport(): Promise<void> {
  if (busy || !duel || !renderer) return;
  stop();
  setBusy(true);
  const bar = $<HTMLProgressElement>('bar');
  bar.hidden = false;
  try {
    let mixed = clock;
    if (!mixed) {
      status('Mixing the clash…');
      mixed = await panel.mix(duel.leader, panel.duration(), FPS);
      clock = mixed;
    }
    const verb = exportFormat() === 'webm' ? 'Recording' : 'Rendering';
    const { exportVideo } = await import('./encode');
    const { blob, ext } = await exportVideo(renderer, duel, mixed, (p) => {
      bar.value = p;
      status(`${verb} video… ${Math.round(p * 100)}%`);
    });
    downloadExport(blob, `clash-${duel.seed}.${ext}`);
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
  renderPickers();
  if (!renderer) renderer = new ClashRenderer($('stage') as HTMLCanvasElement);
  if (!duel) {
    renderer.setDuel(null, panel.views(), pulse);
    renderer.setCover(panel.cover?.image ?? null);
    renderer.draw(0);
  }
  if (!canExport()) return;
});
