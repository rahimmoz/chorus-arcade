import { searchArchive, type ArchiveTrack } from './archive';
import { auditionVoice, decodeFile, mixWindow, newAudioContext, peaks } from './audio';
import { matchVoices } from './bulk';
import { captureTabAudio, CaptureError } from './capture';
import { deleteCharacter, listCharacters, loadBoard, saveBoard, saveCharacter, saveCharacterPreset, type Character } from './library';
import { loadYoutubeCover, type CoverArt } from './cover';
import { linkStem, looksLikeLink, parseSongLink, youtubeId, type LinkProblem } from './link';
import { PRESETS, presetOf, type PresetId } from './presets';
import { fetchPreviewAudio, PreviewAudioError, previewsForLink, searchItunes, type PreviewTrack, type SourceProblem } from './preview';
import { searchLyrics, type LyricHit } from './lyrics';
import { drawSleeve, type RacerView } from './render';
import { clipSubs, parseLrc, type SubLine } from './subs';
import { mountTour } from './tour';

/**
 * The customisation every game in the arcade gets: a song (file, drop or direct link), a clip with a waveform scrub,
 * an on-screen title, synced lyrics, a character lineup with faces, voices, presets and levels, and the build knobs a
 * game adds on top of seed, winner and song volume.
 *
 * A game page is a `<main class="controls" id="panel">` plus its stage: `new GamePanel(panel, options)` renders the
 * whole control column and owns the character library wiring, so a new game inherits all of this instead of
 * re-implementing — and falling short of — what the marble race already had.
 */
export interface LineupRow {
  name: string;
  color: string;
  face: ImageBitmap | null;
  faceName: string;
  voice: AudioBuffer | null;
  voiceName: string;
  preset: PresetId;
  /** this racer's own level in the mix, 1 being the track as recorded */
  volume: number;
  /** set when the racer came from the library, so preset changes can be saved back */
  charId?: string;
  /** Mic Clash only: the power this fighter was given; saved with the board and absent means "draw from the set" */
  power?: string;
}

export interface GamePanelOptions {
  name: string;
  blurb: string;
  /** heading of the section that holds seed, winner, song volume and `options` */
  gameTitle?: string;
  /** the game's own knobs, appended in the game section after seed and winner */
  options?: (host: HTMLElement) => void;
  racersTitle?: string;
  racersHint?: string;
  gameHint?: string;
  minRacers?: number;
  maxRacers?: number;
  /** how many blank racers a brand-new board starts with */
  starters?: number;
  onStatus: (message: string) => void;
  /** called just before a preset audition plays, so a game can stop its own preview underneath */
  onAudition?: () => void;
  /** a racer, its voice/preset/level, or an overlay (name, colour, face, title, lyrics) changed */
  onChange?: (kind: 'meta' | 'lineup' | 'overlay') => void;
  /** the timeline or the clip changed: a game's previous build no longer matches it */
  onTimeline?: () => void;
}

const PALETTE = ['#ff4d6d', '#ff9f1c', '#ffd166', '#2ec4b6', '#3a86ff', '#8338ec', '#f72585', '#06d6a0', '#e76f51', '#4cc9f0', '#b5179e', '#a7c957'];
const NAMES = ['Ruby', 'Amber', 'Sunny', 'Teal', 'Azul', 'Violet', 'Pinky', 'Mint', 'Coral', 'Sky', 'Plum', 'Lime'];
const YTDLP = 'yt-dlp -x --audio-format mp3';
const HELPER = 'http://127.0.0.1:8787';
const LINK_PROBLEMS: Record<LinkProblem, string> = {
  empty: 'Paste an audio link first.',
  spaces: 'That is not a valid URL: a link cannot contain spaces.',
  invalid: 'That is not a valid URL.',
  scheme: 'Only http(s) links work.',
};
const SOUNDCLOUD_HOWTO = (link: string) => `SoundCloud serves its audio through a protected API. Download it first with ${YTDLP} "${link}" and drop the file above.`;
const PREVIEW_PROBLEMS: Record<SourceProblem, (status?: number) => string> = {
  'not-link': () => 'Type a song name, or paste a YouTube or Spotify track page, to use the 30-second preview. Direct audio links load as before.',
  metadata: () => 'Could not read that page. It may be private, age-restricted, or a playlist instead of a track.',
  network: () => 'Could not reach iTunes. Check your connection and try again.',
  http: (status) => `iTunes answered HTTP ${status ?? 'error'}. Try again in a moment.`,
  json: () => 'iTunes sent a response this page could not read.',
  empty: () => 'No iTunes previews matched. Try a shorter search, like just the song title.',
};

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

const MARKUP = `
<header>
  <a class="back" href="./">← MarbleCut Arcade</a>
  <h1 data-fill="name"></h1>
  <p data-fill="blurb"></p>
  <button type="button" class="tour-open" id="tourOpen">Take the 60-second tour <span aria-hidden="true">→</span></button>
</header>

<section>
  <h2>Song <span class="opt">or voice tracks</span></h2>
  <label class="drop" id="songDrop">
    <input type="file" id="songFile" accept="audio/*" hidden />
    <span id="songLabel">Choose an audio file, or drop it here</span>
  </label>
  <div class="row url">
    <label class="grow">Search a song, or paste an audio / YouTube / Spotify link
      <input type="search" id="songUrl" placeholder="Song name, or example.com/song.mp3 or a YouTube link" autocomplete="off" spellcheck="false" />
    </label>
    <button type="button" id="songUrlLoad">Load</button>
  </div>
  <p class="hint">A song is all you need; voices are optional. Search for an official 30-second iTunes preview, or drop
    in a file — nothing is uploaded.</p>
  <p class="hint preview-note" id="previewNote" hidden></p>
  <div class="cover-art" id="coverBox" hidden>
    <canvas id="coverCanvas" width="96" height="96" aria-label="Cover art preview"></canvas>
    <div class="grow">
      <strong>Cover art</strong>
      <span class="hint" id="coverLabel"></span>
    </div>
    <button type="button" class="ghost" id="coverClear">Remove</button>
  </div>
  <details class="more-ways" id="moreWays">
    <summary>More ways to load music (backups)</summary>
    <p class="hint">Each backup keeps the audio in memory too. Try the 30-second preview first if it fits.</p>
    <p class="hint">A YouTube or Spotify track link opens the preview picker after reading the page title, and a YouTube
      link also sets the cover art from the first frame. A direct link must point straight at an audio file on a host
      that allows cross-origin audio; the https:// is optional, so example.com/song.mp3 works.</p>
    <div class="row">
      <button type="button" class="ghost" id="tabCapture">Capture from a tab</button>
      <button type="button" class="ghost" id="helperLoad">Load with local yt-dlp</button>
      <button type="button" class="ghost" id="archiveOpen">Search royalty-free</button>
    </div>
    <p class="hint">Tab capture records the clip length from a shared Chrome tab in real time: share the tab's audio and
      start the song. DRM players such as Spotify Web may share silence. <span id="helperHint">The local helper needs
      <code>yt-dlp</code> installed and <code>npm run audio-helper</code> running.</span> Royalty-free search uses
      Internet Archive; check each item's licence before publishing.</p>
    <p class="hint" id="backupStatus" role="status"></p>
  </details>
  <canvas id="wave" width="800" height="96" aria-label="Waveform. Click to move the clip start."></canvas>
  <p class="hint" id="waveEmpty">The waveform appears once a song or a voice track is loaded.</p>
  <div class="row">
    <label>Clip length
      <select id="len"><option value="15">15 s</option><option value="30" selected>30 s</option><option value="60">60 s</option></select>
    </label>
    <label class="grow">Starts at <output id="startOut">0:00</output>
      <input type="range" id="start" min="0" max="0" step="0.1" value="0" />
    </label>
  </div>
  <label>Voice effect on the song <select id="songPreset" aria-describedby="songPresetHint"></select></label>
  <p class="hint" id="songPresetHint">Load a song first: this effect processes the song, so it stays off until there is
    one. A character's own preset takes the song over while they hold the mic; Clean falls back to this effect.</p>
  <p class="hint">No song? Skip it and give each character a track under Racers. Their track is then the soundtrack, and
    Starts at scrubs every track.</p>
  <label>On-screen title <input type="text" id="title" placeholder="Song name" maxlength="60" /></label>
</section>


<section>
  <h2 id="racersTitle">Racers</h2>
  <ul id="racers"></ul>
  <div class="row">
    <button type="button" class="primary" id="addFromLibrary">Add from library</button>
    <button type="button" class="ghost" id="addRacer">Add blank</button>
    <button type="button" class="ghost" id="bulkVoices">Load voices</button>
  </div>
  <p class="hint" id="racersHint"></p>
</section>

<section>
  <h2 id="gameTitle">Game</h2>
  <div class="row">
    <label>Winner <select id="winner"></select></label>
    <label>Seed <input type="number" id="seed" value="1" min="1" max="999999" /></label>
  </div>
  <label class="check"><input type="checkbox" id="fresh" checked /> New seed every build</label>
  <div class="game-options" id="gameOptions"></div>
  <label>Song volume under voices <output id="bgOut">100%</output>
    <input type="range" id="backing" min="0" max="100" value="100" />
  </label>
  <p class="hint" id="gameHint"></p>
</section>

<section>
  <h2>Lyrics <span class="opt">optional</span></h2>
  <textarea id="lrc" rows="5" spellcheck="false" placeholder="[00:12.30] First line of the lyrics&#10;[00:16.80] Second line"></textarea>
  <div class="row">
    <button type="button" class="ghost" id="findLyrics">Find lyrics</button>
    <button type="button" class="ghost" id="lrcFile">Load .lrc file</button>
    <label class="grow">Shift <output id="shiftOut">0.0 s</output>
      <input type="range" id="shift" min="-5" max="5" step="0.1" value="0" />
    </label>
  </div>
  <p class="hint" id="lyricNote" hidden></p>
  <ul id="lyricHits" class="source-results"></ul>
  <p class="hint" id="lrcInfo">Paste synced lyrics in LRC format: lines that start with a [mm:ss.xx] timestamp. Lyric
    sites such as lrclib.net have them. Lyrics come last because they are optional and need a song to time against.</p>
</section>`;

const PREVIEW_DIALOG = `
<div class="picker-head">
  <h2 id="previewTitle">Pick a 30-second preview</h2>
  <button type="button" class="x" id="previewClose" aria-label="Close">×</button>
</div>
<p class="hint" id="previewSource"></p>
<div class="row">
  <input class="grow" type="search" id="previewQuery" placeholder="Song and artist" aria-label="Search iTunes for a song" autocomplete="off" />
  <button type="button" id="previewSearch">Search iTunes</button>
</div>
<p class="hint" id="previewStatus" role="status"></p>
<ul id="previewResults" class="source-results"></ul>
<p class="hint">iTunes previews are 30 seconds and are decoded in memory — no file is saved. You still need the rights
  to publish the song. If Clip length is 60 s, set it to 30 s or less after loading.</p>`;

const ARCHIVE_DIALOG = `
<div class="picker-head">
  <h2 id="archiveTitle">Royalty-free music</h2>
  <button type="button" class="x" id="archiveClose" aria-label="Close">×</button>
</div>
<form class="row" id="archiveForm">
  <input class="grow" type="search" id="archiveQuery" placeholder="Mood, instrument or genre" aria-label="Search Internet Archive" autocomplete="off" />
  <button type="submit" id="archiveSearch">Search</button>
</form>
<p class="hint">Audio from Internet Archive. Licences vary by item, so open the item page and check before publishing.</p>
<p class="hint" id="archiveStatus" role="status"></p>
<ul id="archiveResults" class="source-results"></ul>`;

const DIALOG = `
<div class="picker-head">
  <h2 id="pickerTitle">Pick a character</h2>
  <button type="button" class="x" id="pickerClose" aria-label="Close">×</button>
</div>
<div id="pickerBody">
  <div id="presetBlock" hidden>
    <h3>Built-in voices</h3>
    <p class="preset-hint" id="presetHint"></p>
    <ul id="presetGrid"></ul>
    <div class="row"><button type="button" class="ghost" id="audition">Hear it · 3 s</button></div>
    <p class="preset-note" id="presetNote"></p>
  </div>
  <input type="search" id="pickerSearch" placeholder="Search your characters…" aria-label="Search your characters and voices" autocomplete="off" />
  <div class="chips" id="pickerChips">
    <button type="button" class="chip-filter active" data-filter="all">All</button>
    <button type="button" class="chip-filter" data-filter="face">With face</button>
    <button type="button" class="chip-filter" data-filter="voice">With voice</button>
    <button type="button" class="ghost" id="newChar">New character</button>
    <button type="button" class="ghost" id="voiceFile" hidden>Choose a file…</button>
  </div>
  <ul id="pickerGrid"></ul>
</div>
<form id="charForm" hidden>
  <h3>New character</h3>
  <label>Name <input name="name" type="text" maxlength="14" required /></label>
  <label>Colour <input name="color" type="color" value="#3a46ff" /></label>
  <label>Face image (optional) <input name="face" type="file" accept="image/*" /></label>
  <label>Voice track (optional) <input name="voice" type="file" accept="audio/*" /></label>
  <p class="hint">A voice track belongs to one song, so only save one here if you keep reusing that song. You can also
    load voices per build with the Voice button.</p>
  <div class="row">
    <button type="submit" class="primary">Save to library</button>
    <button type="button" id="charCancel">Cancel</button>
  </div>
</form>`;

export class GamePanel {
  readonly root: HTMLElement;
  readonly racers: LineupRow[] = [];
  /** resolves once the saved board and its characters are back, so a page can draw its first frame with real names */
  readonly ready: Promise<void>;

  private ctx: AudioContext | null = null;
  private song: AudioBuffer | null = null;
  private wavePeaks: Float32Array | null = null;
  private waveFor: AudioBuffer | null = null; // peaks cache: which buffer they came from
  private chars: Character[] = [];
  private filter = 'all';
  private urls: string[] = [];
  private pickerMode: 'add' | 'voice' = 'add';
  private voiceTarget = -1;
  private songArtist = '';
  private lyricBusy = false;
  private boardReady = false; // never write the board back before it has been read
  private boardDirty = false;
  private boardWriting = false;
  private songBusy = false;
  private voicesBusy = false;
  private auditionSrc: AudioBufferSourceNode | null = null;
  private coverArt: CoverArt | null = null;
  /** Guards a slow cover fetch from overwriting a newer one (two pastes in a row). */
  private coverSeq = 0;
  private previewLoaded = false;
  private backupBusy = false;
  private readonly dlg: HTMLDialogElement;
  private readonly previewDlg: HTMLDialogElement;
  private readonly archiveDlg: HTMLDialogElement;
  private readonly minRacers: number;
  private readonly maxRacers: number;

  constructor(mount: HTMLElement, private readonly opts: GamePanelOptions) {
    this.root = mount;
    this.minRacers = opts.minRacers ?? 2;
    this.maxRacers = Math.min(opts.maxRacers ?? 12, NAMES.length, PALETTE.length);
    mount.innerHTML = MARKUP;

    const fill = (key: string, text: string) => {
      const el = mount.querySelector<HTMLElement>(`[data-fill="${key}"]`);
      if (el) el.textContent = text;
    };
    fill('name', opts.name);
    fill('blurb', opts.blurb);
    this.set('racersTitle', opts.racersTitle ?? 'Racers');
    this.set('racersHint', opts.racersHint ?? '');
    this.set('gameTitle', opts.gameTitle ?? 'Game');
    this.set('gameHint', opts.gameHint ?? '');

    this.dlg = document.createElement('dialog');
    this.dlg.id = 'picker';
    this.dlg.setAttribute('aria-labelledby', 'pickerTitle');
    this.dlg.innerHTML = DIALOG;
    document.body.append(this.dlg);

    this.previewDlg = document.createElement('dialog');
    this.previewDlg.className = 'source-dialog';
    this.previewDlg.setAttribute('aria-labelledby', 'previewTitle');
    this.previewDlg.innerHTML = PREVIEW_DIALOG;
    document.body.append(this.previewDlg);

    this.archiveDlg = document.createElement('dialog');
    this.archiveDlg.className = 'source-dialog';
    this.archiveDlg.setAttribute('aria-labelledby', 'archiveTitle');
    this.archiveDlg.innerHTML = ARCHIVE_DIALOG;
    document.body.append(this.archiveDlg);

    const first = Math.min(opts.starters ?? 4, this.maxRacers);
    for (let i = 0; i < first; i++) this.racers.push(this.blank());

    opts.options?.(this.q('gameOptions'));
    this.bind();
    // The yt-dlp helper listens only on loopback and answers only local origins, so a hosted page hides the way in
    // rather than offering a button that cannot work there.
    if (!/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) {
      this.q<HTMLElement>('helperLoad').hidden = true;
      this.q<HTMLElement>('helperHint').hidden = true;
    }
    this.renderRacers();
    this.ready = this.restore();
    mountTour(this.root);
  }

  // ---------- What a game reads ----------

  /** The one AudioContext for the page: decoding, auditioning and playback all share it. */
  audio(): AudioContext {
    if (!this.ctx) this.ctx = newAudioContext();
    return this.ctx;
  }

  /** The song, or with none, the longest racer track: whatever the clip is cut from. */
  get timeline(): AudioBuffer | null { return this.song ?? this.longestTrack(); }

  /** True when a song is loaded; with none, `timeline` is one racer's track and the mix is the whole soundtrack. */
  get hasSong(): boolean { return !!this.song; }

  /** Clip length in seconds, bounded by the timeline when there is one. */
  duration(): number {
    const total = this.timeline?.duration ?? 0;
    // Floor keeps the clip inside the decoded audio; the minimum stops a sub-second track from rounding to a 0 s clip,
    // which used to reach the mixer as a zero-frame OfflineAudioContext.
    return total ? Math.max(1, Math.min(this.length, Math.floor(total))) : this.length;
  }

  /** Where the clip starts in the song (or in each racer's own track). */
  get startSec(): number { return +this.q<HTMLInputElement>('start').value; }

  get title(): string { return this.q<HTMLInputElement>('title').value; }

  get backing(): number { return +this.q<HTMLInputElement>('backing').value / 100; }

  /** The built-in preset the song itself goes through; the panel's own picker, so every game gets it. */
  get songPreset(): PresetId { return (this.q<HTMLSelectElement>('songPreset')?.value || 'clean') as PresetId; }

  get winner(): number { return +this.q<HTMLSelectElement>('winner').value; }

  /** The seed to build with: re-rolled when "New seed every build" is ticked. */
  freshSeed(): number {
    const input = this.q<HTMLInputElement>('seed');
    if (this.q<HTMLInputElement>('fresh').checked) input.value = String(1 + Math.floor(Math.random() * 999999));
    return +input.value || 1;
  }

  get length(): number { return +this.q<HTMLSelectElement>('len').value; }

  views(): RacerView[] { return this.racers.map((r) => ({ name: r.name, color: r.color, face: r.face })); }

  /** Cover art from a YouTube link: drawn on the stage and in the exported MP4. */
  get cover(): CoverArt | null { return this.coverArt; }

  /** The lyrics inside the clip, re-timed to it, ready for a renderer. */
  subs(): SubLine[] { return clipSubs(parseLrc(this.q<HTMLTextAreaElement>('lrc').value), this.startSec, this.duration(), +this.q<HTMLInputElement>('shift').value); }

  /** How many racers have a voice track: the difference between a relay and a solo. */
  voiceCount(): number { return this.racers.filter((r) => r.voice).length; }

  /**
   * Mixes the clip against the current lineup, with `leader` deciding who sings on each frame. `start` defaults to the
   * current scrub; a game re-mixing a run passes the window it baked, so a moved scrub cannot drift the audio off it.
   */
  async mix(leader: Int16Array, seconds: number, fps: number, start = this.startSec): Promise<AudioBuffer> {
    return mixWindow({
      song: this.song,
      voices: this.racers.map((r) => r.voice),
      presets: this.racers.map((r) => r.preset),
      songPreset: this.songPreset,
      volumes: this.racers.map((r) => r.volume),
      leader,
      fps,
      start,
      seconds,
      backing: this.backing,
    });
  }

  // ---------- Helpers ----------

  private q<T extends HTMLElement>(id: string): T { return this.root.querySelector(`#${id}`) as T; }
  private d<T extends HTMLElement>(id: string): T { return this.dlg.querySelector(`#${id}`) as T; }
  private pd<T extends HTMLElement>(id: string): T { return this.previewDlg.querySelector(`#${id}`) as T; }
  private ad<T extends HTMLElement>(id: string): T { return this.archiveDlg.querySelector(`#${id}`) as T; }
  private set(id: string, text: string): void { const el = this.root.querySelector(`#${id}`); if (el) el.textContent = text; }
  private emit(kind: 'meta' | 'lineup' | 'overlay'): void { this.opts.onChange?.(kind); }
  private status(message: string): void { this.opts.onStatus(message); }

  /** A fresh row: the first name and colour nobody in the lineup is already using. The row cap matches both lists. */
  private blank(): LineupRow {
    const name = NAMES.find((n) => !this.racers.some((r) => r.name.trim().toLowerCase() === n.toLowerCase()))!;
    const color = PALETTE.find((c) => !this.racers.some((r) => r.color.toLowerCase() === c.toLowerCase()))!;
    return {
      name, color, face: null, faceName: '',
      voice: null, voiceName: '', preset: 'clean', volume: 1, charId: `builtin-${name.toLowerCase()}`,
    };
  }

  /** Opens a file chooser without a permanent input in the markup. */
  private pickFile(accept: string, cb: (f: File) => void): void {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = accept;
    i.onchange = () => { if (i.files?.[0]) cb(i.files[0]); };
    i.click();
  }

  private longestTrack(): AudioBuffer | null {
    return this.racers.reduce<AudioBuffer | null>((best, r) => (r.voice && (!best || r.voice.duration > best.duration) ? r.voice : best), null);
  }

  // ---------- Song, waveform, clip ----------

  private drawWave(): void {
    const wave = this.q<HTMLCanvasElement>('wave');
    const c = wave.getContext('2d')!;
    c.clearRect(0, 0, wave.width, wave.height);
    const buf = this.timeline;
    const empty = this.q<HTMLElement>('waveEmpty');
    if (empty) empty.hidden = !!buf;
    if (!buf) { this.wavePeaks = null; this.waveFor = null; return; }
    let p = this.wavePeaks;
    // Cached per buffer: this redraws on every scrub step and racer edit, and peaks() scans the whole track.
    if (buf !== this.waveFor || !p) { this.waveFor = buf; p = this.wavePeaks = peaks(buf, 400); }
    const bins = p.length, mid = wave.height / 2;
    c.fillStyle = '#bdb9e8';
    for (let b = 0; b < bins; b++) {
      const h = Math.max(2, (p[b] ?? 0) * (wave.height - 8));
      c.fillRect((b / bins) * wave.width, mid - h / 2, Math.max(1, wave.width / bins - 1), h);
    }
    const x0 = (this.startSec / buf.duration) * wave.width, w = (this.duration() / buf.duration) * wave.width;
    c.fillStyle = 'rgba(58,70,255,.22)'; c.fillRect(x0, 0, w, wave.height);
    c.fillStyle = '#3a46ff'; c.fillRect(x0, 0, 3, wave.height); c.fillRect(x0 + w - 3, 0, 3, wave.height);
  }

  private syncStartRange(): void {
    const start = this.q<HTMLInputElement>('start');
    const total = this.timeline?.duration ?? 0;
    start.disabled = total === 0;
    start.max = String(Math.max(0, total - this.duration()));
    if (+start.value > +start.max) start.value = start.max;
    this.q('startOut').textContent = fmt(+start.value);
    this.drawWave();
  }

  private applySong(buf: AudioBuffer, label: string, suggestedTitle: string, preview = false): void {
    this.song = buf;
    this.previewLoaded = preview;
    this.q('songLabel').textContent = `${label} (${fmt(buf.duration)})`;
    const title = this.q<HTMLInputElement>('title');
    if (!title.value) title.value = suggestedTitle;
    this.syncStartRange();
    this.renderPreviewNote();
    this.syncSongPreset();
  }

  /**
   * The song effect only exists once there is a song, so without one the picker is disabled and says why. It is never
   * left looking usable while it would silently do nothing.
   */
  private syncSongPreset(): void {
    const sel = this.q<HTMLSelectElement>('songPreset');
    const loaded = !!this.song;
    sel.disabled = !loaded;
    sel.title = loaded ? '' : 'Load a song to use an effect on it.';
    this.set('songPresetHint', loaded
      ? "The song goes through the same built-in effects as a character's voice, so a searched preview, a file or a link can be pitched or narrowed. While a character holds the mic their own preset takes the song over; Clean falls back to this effect."
      : 'Disabled: no song is loaded, so there is nothing for this effect to process. Load a song above, or give a character a voice below and use that character\'s own preset.');
  }

  /** A status line is replaced by the next action; this warning stays beside the song instead. */
  private renderPreviewNote(): void {
    const el = this.q<HTMLElement>('previewNote');
    if (!this.previewLoaded) {
      el.hidden = true;
      el.textContent = '';
      el.classList.remove('warn');
      return;
    }
    const over = this.length > 30;
    el.hidden = false;
    el.classList.toggle('warn', over);
    el.textContent = over
      ? `30-second iTunes preview loaded. Clip length is ${this.length} s, but the preview ends at 30 s — set Clip length to 30 s or less.`
      : '30-second iTunes preview loaded in memory. No audio file was saved.';
  }

  private async loadSong(file: File): Promise<void> {
    try {
      this.status('Decoding song…');
      this.songArtist = '';
      this.applySong(await decodeFile(this.audio(), file), file.name, file.name.replace(/\.[^.]+$/, ''));
      this.status('Ready. Pick a clip, then build.');
      this.opts.onTimeline?.();
    } catch {
      this.status('That file could not be decoded. Try an MP3, WAV, M4A or OGG file.');
    }
  }

  /** The video id behind a YouTube link, if the pasted text is one. */
  private youtubeIdFrom(raw: string): string | null {
    const link = parseSongLink(raw);
    return !link.ok && link.problem === 'platform' && link.platform === 'youtube' ? youtubeId(link.url) : null;
  }

  /** Loads the video's opening frame as cover art; the audio link is still refused, so a file is required. */
  private async useYoutubeCover(id: string, quiet = false): Promise<void> {
    const seq = ++this.coverSeq;
    if (!quiet) this.status("Fetching the video's first frame…");
    const art = await loadYoutubeCover(id);
    if (seq !== this.coverSeq) return;
    this.coverArt = art;
    this.renderCover();
    this.emit('overlay');
    if (quiet) return;
    const got = art.source === 'youtube'
      ? "Cover art added from the video's first frame."
      : 'That video has no usable thumbnail, so a placeholder cover is used.';
    const note = this.song
      ? 'Your loaded song stays as the soundtrack.'
      : 'Drop an audio file above to add the soundtrack.';
    this.status(`${got} ${note}`);
  }

  /** Paints the little sleeve in the panel, or hides the row when there is no artwork. */
  private renderCover(): void {
    const box = this.q('coverBox');
    if (!this.coverArt) { box.hidden = true; return; }
    box.hidden = false;
    const canvas = this.q<HTMLCanvasElement>('coverCanvas');
    const c = canvas.getContext('2d')!;
    c.clearRect(0, 0, canvas.width, canvas.height);
    drawSleeve(c, this.coverArt.image, 0, 0, canvas.width);
    this.set('coverLabel', this.coverArt.label);
  }

  /** A direct audio URL, fetched straight into the same decode path; the host must send CORS headers. */
  private async loadSongUrl(raw: string): Promise<void> {
    const link = parseSongLink(raw);
    if (!link.ok) {
      if (link.problem === 'platform') {
        if (link.platform === 'youtube' || link.platform === 'spotify') {
          if (link.platform === 'youtube') {
            const id = youtubeId(link.url);
            if (id) void this.useYoutubeCover(id, true);
          }
          await this.openPreview(link.url.href);
          return;
        }
        this.status(SOUNDCLOUD_HOWTO(link.url.href));
        return;
      }
      this.status(LINK_PROBLEMS[link.problem]);
      return;
    }
    if (this.songBusy) { this.status('Still loading the last link…'); return; }
    const u = link.url;
    const button = this.q<HTMLButtonElement>('songUrlLoad');

    this.songBusy = true;
    button.disabled = true;
    try {
      this.status('Downloading audio…');
      const res = await fetch(u).catch(() => null);
      if (!res) {
        this.status('Could not fetch that link. It may be wrong, or the host may block cross-origin audio. Download the file and drop it above instead.');
        return;
      }
      if (!res.ok) { this.status(`That link answered HTTP ${res.status}. It should point straight at an audio file.`); return; }
      if ((res.headers.get('content-type') ?? '').toLowerCase().startsWith('text/html')) {
        this.status('That link is a web page, not the audio file. Copy the address of the file itself (right-click the player), not the page that plays it.');
        return;
      }
      this.status('Decoding song…');
      const buf = await this.audio().decodeAudioData(await res.arrayBuffer()).catch(() => null);
      if (!buf) { this.status('That link loaded, but it is not audio this browser can decode. Try an MP3, WAV, M4A or OGG file.'); return; }
      const stem = linkStem(u);
      this.applySong(buf, `${stem} (link)`, stem.replace(/[-_]+/g, ' ').trim());
      this.status('Ready. Pick a clip, then build.');
      this.opts.onTimeline?.();
    } finally {
      this.songBusy = false;
      button.disabled = false;
    }
  }

  // ---------- Primary: 30-second iTunes previews ----------

  /** The song field takes a name or a link: a name searches iTunes, a link keeps its existing paths. */
  private async loadSongInput(raw: string): Promise<void> {
    const value = raw.trim();
    if (!value) { this.status('Type a song name, or paste a link first.'); return; }
    if (looksLikeLink(value)) await this.loadSongUrl(value);
    else await this.searchByTitle(value);
  }

  /** A typed song name opens the same picker a YouTube or Spotify track link opens. */
  private async searchByTitle(query: string): Promise<void> {
    if (this.songBusy) { this.status('Still loading the last song…'); return; }
    const button = this.q<HTMLButtonElement>('songUrlLoad');
    this.songBusy = true;
    button.disabled = true;
    try {
      this.status(`Searching iTunes for “${query}”…`);
      const found = await searchItunes(query);
      if (!found.ok) { this.status(PREVIEW_PROBLEMS[found.problem](found.status)); return; }
      this.pd('previewStatus').textContent = 'Pick the matching track. iTunes previews are 30 seconds and stay in memory.';
      this.showPreview(`Search: ${query}`, query, found.tracks);
      this.status('Pick the matching 30-second preview.');
    } finally {
      this.songBusy = false;
      button.disabled = false;
    }
  }

  /** Fills and opens the picker; the query stays editable, so a near miss can be fixed in place. */
  private showPreview(source: string, query: string, tracks: PreviewTrack[]): void {
    this.pd('previewSource').textContent = source;
    this.pd<HTMLInputElement>('previewQuery').value = query;
    this.renderPreviewTracks(tracks);
    if (!this.previewDlg.open) this.previewDlg.showModal();
    this.pd<HTMLInputElement>('previewQuery').focus();
  }

  private async openPreview(raw: string): Promise<void> {
    if (this.songBusy) { this.status('Still loading the last link…'); return; }
    const button = this.q<HTMLButtonElement>('songUrlLoad');
    this.songBusy = true;
    button.disabled = true;
    try {
      this.status('Reading the track page and asking iTunes for previews…');
      const found = await previewsForLink(raw);
      if (!found.ok) { this.status(PREVIEW_PROBLEMS[found.problem](found.status)); return; }
      this.pd('previewStatus').textContent = 'Pick the matching track. iTunes previews are 30 seconds and stay in memory.';
      this.showPreview(`${found.source.title}${found.source.artist ? ` — ${found.source.artist}` : ''}`, found.query, found.tracks);
      this.status('Pick the matching 30-second preview.');
    } finally {
      this.songBusy = false;
      button.disabled = false;
    }
  }

  private async searchPreview(): Promise<void> {
    const query = this.pd<HTMLInputElement>('previewQuery').value.trim();
    if (!query) { this.pd('previewStatus').textContent = 'Type a song and artist first.'; return; }
    const button = this.pd<HTMLButtonElement>('previewSearch');
    button.disabled = true;
    this.pd('previewStatus').textContent = 'Searching iTunes…';
    try {
      const found = await searchItunes(query);
      if (!found.ok) { this.pd('previewStatus').textContent = PREVIEW_PROBLEMS[found.problem](found.status); return; }
      this.renderPreviewTracks(found.tracks);
      this.pd('previewStatus').textContent = `${found.tracks.length} result${found.tracks.length === 1 ? '' : 's'}. Pick the matching track.`;
    } finally {
      button.disabled = false;
    }
  }

  private renderPreviewTracks(tracks: PreviewTrack[]): void {
    const list = this.pd<HTMLUListElement>('previewResults');
    list.replaceChildren();
    if (!tracks.length) {
      list.append(Object.assign(document.createElement('li'), { className: 'empty', textContent: 'No previews found. Try a shorter search, like just the song title.' }));
      return;
    }
    for (const track of tracks) {
      const li = document.createElement('li');
      const b = Object.assign(document.createElement('button'), { type: 'button', className: 'source-row' });
      const art = track.artwork
        ? Object.assign(document.createElement('img'), { src: track.artwork, alt: '', loading: 'lazy' })
        : Object.assign(document.createElement('span'), { className: 'source-art', textContent: '♪' });
      const meta = Object.assign(document.createElement('span'), { className: 'source-meta' });
      meta.append(
        Object.assign(document.createElement('strong'), { textContent: track.title }),
        Object.assign(document.createElement('span'), { textContent: [track.artist, track.album].filter(Boolean).join(' · ') || 'iTunes' }),
      );
      b.append(art, meta, Object.assign(document.createElement('span'), { className: 'source-tag', textContent: '30 s' }));
      b.onclick = () => void this.loadPreviewTrack(track);
      li.append(b);
      list.append(li);
    }
  }

  private async loadPreviewTrack(track: PreviewTrack): Promise<void> {
    this.previewDlg.close();
    if (this.songBusy) return;
    const button = this.q<HTMLButtonElement>('songUrlLoad');
    this.songBusy = true;
    button.disabled = true;
    try {
      this.status(`Downloading the 30-second preview of ${track.title}…`);
      const bytes = await fetchPreviewAudio(track.previewUrl);
      this.status('Decoding the preview…');
      const buf = await this.audio().decodeAudioData(bytes).catch(() => null);
      if (!buf) { this.status('That preview did not decode as audio. Try another iTunes result.'); return; }
      this.songArtist = track.artist || '';
      this.applySong(buf, `${track.title} · ${track.artist || 'iTunes'} · 30s preview`, track.title, true);
      const over = this.length > 30;
      this.status(`Loaded a 30-second iTunes preview.${over ? ` Clip length is ${this.length} s, but the preview only covers 30 s — choose 30 s or less.` : ' No file was saved.'}`);
      this.opts.onTimeline?.();
    } catch (e) {
      this.status(e instanceof PreviewAudioError ? e.message : 'Could not load that iTunes preview. Check your connection and try another result.');
    } finally {
      this.songBusy = false;
      button.disabled = false;
    }
  }

  // ---------- Backups: tab capture, local helper, royalty-free catalogue ----------

  private noteBackup(message: string): void {
    this.set('backupStatus', message);
  }

  private async captureFromTab(): Promise<void> {
    if (this.backupBusy || this.songBusy) { this.noteBackup('Another audio load is still running.'); return; }
    const button = this.q<HTMLButtonElement>('tabCapture');
    this.backupBusy = true;
    button.disabled = true;
    try {
      const seconds = this.length;
      this.noteBackup(`Share a Chrome tab with its audio and start the song. Recording ${seconds} s…`);
      this.status(`Choose a tab and start the song: recording the next ${seconds} s.`);
      const buf = await captureTabAudio(this.audio(), seconds);
      const peak = peaks(buf, 200).reduce((m, v) => Math.max(m, v), 0);
      if (peak < 0.001) {
        this.noteBackup('The capture was silent. Share the tab and turn on “Also share tab audio”; DRM players such as Spotify Web may intentionally share silence.');
        return;
      }
      this.applySong(buf, `Tab capture · ${seconds}s`, 'Tab capture');
      this.noteBackup(`Captured ${seconds} s from the shared tab in memory.`);
      this.status('Captured tab audio. Pick a clip, then build.');
      this.opts.onTimeline?.();
    } catch (e) {
      this.noteBackup(e instanceof CaptureError ? e.message : 'Tab capture failed.');
    } finally {
      this.backupBusy = false;
      button.disabled = false;
    }
  }

  private async loadFromHelper(): Promise<void> {
    const link = parseSongLink(this.q<HTMLInputElement>('songUrl').value);
    if (link.ok || link.problem !== 'platform' || link.platform !== 'youtube') {
      this.noteBackup('The local helper only accepts a YouTube video link.');
      this.status('Paste a YouTube link before using the local helper.');
      return;
    }
    if (this.backupBusy || this.songBusy) { this.noteBackup('Another audio load is still running.'); return; }
    const button = this.q<HTMLButtonElement>('helperLoad');
    this.backupBusy = true;
    button.disabled = true;
    try {
      this.noteBackup('Checking the local helper on 127.0.0.1:8787…');
      const health = await fetch(`${HELPER}/health`).catch(() => null);
      if (!health) {
        this.noteBackup('The local helper is not running. Start it with npm run audio-helper.');
        return;
      }
      const healthBody = (await health.json().catch(() => null)) as { ok?: boolean; problem?: string; version?: string } | null;
      if (!health.ok || !healthBody?.ok) {
        this.noteBackup(healthBody?.problem ?? `The local helper answered HTTP ${health.status}.`);
        return;
      }
      this.status(`Downloading full audio through yt-dlp ${healthBody.version ?? ''}…`);
      const res = await fetch(`${HELPER}/audio?url=${encodeURIComponent(link.url.href)}`);
      if (!res.ok) {
        const detail = (await res.text().catch(() => '')).trim();
        this.noteBackup(detail || `The local helper answered HTTP ${res.status}.`);
        return;
      }
      const buf = await this.audio().decodeAudioData(await res.arrayBuffer()).catch(() => null);
      if (!buf) { this.noteBackup('yt-dlp returned audio this browser could not decode.'); return; }
      const id = youtubeId(link.url) ?? 'YouTube';
      this.applySong(buf, `YouTube ${id} · yt-dlp helper`, 'YouTube audio');
      this.noteBackup('Full audio loaded through the local helper. Nothing was saved.');
      this.status('Ready. Pick a clip, then build.');
      this.opts.onTimeline?.();
    } catch {
      this.noteBackup('Could not reach the local helper. Start it with npm run audio-helper.');
    } finally {
      this.backupBusy = false;
      button.disabled = false;
    }
  }

  private openArchive(): void {
    const input = this.ad<HTMLInputElement>('archiveQuery');
    if (!input.value.trim()) input.value = this.title;
    if (!this.archiveDlg.open) this.archiveDlg.showModal();
    input.focus();
  }

  private async searchArchiveTracks(): Promise<void> {
    const query = this.ad<HTMLInputElement>('archiveQuery').value.trim();
    if (!query) { this.ad('archiveStatus').textContent = 'Type a mood, instrument or genre first.'; return; }
    const button = this.ad<HTMLButtonElement>('archiveSearch');
    const list = this.ad<HTMLUListElement>('archiveResults');
    button.disabled = true;
    this.ad('archiveStatus').textContent = 'Searching Internet Archive…';
    try {
      const found = await searchArchive(query);
      list.replaceChildren();
      if (!found.ok) {
        this.ad('archiveStatus').textContent = found.problem === 'empty'
          ? 'No audio items matched. Try a broader search, like “ambient” or “piano”.'
          : `Internet Archive search failed${found.status ? ` (HTTP ${found.status})` : ''}. Try again.`;
        return;
      }
      this.ad('archiveStatus').textContent = `${found.tracks.length} item${found.tracks.length === 1 ? '' : 's'}. Check the licence on the item page before publishing.`;
      for (const track of found.tracks) {
        const li = document.createElement('li');
        const b = Object.assign(document.createElement('button'), { type: 'button', className: 'source-row' });
        const art = Object.assign(document.createElement('span'), { className: 'source-art', textContent: 'IA' });
        const meta = Object.assign(document.createElement('span'), { className: 'source-meta' });
        meta.append(
          Object.assign(document.createElement('strong'), { textContent: track.title }),
          Object.assign(document.createElement('span'), { textContent: `${track.creator}${track.size ? ` · ${(track.size / 1_000_000).toFixed(1)} MB` : ''}` }),
          Object.assign(document.createElement('span'), { className: 'source-license', textContent: track.license ? 'Licence linked on the item page' : 'Licence not stated — check the item page' }),
        );
        b.append(art, meta);
        b.onclick = () => void this.loadArchiveTrack(track);
        li.append(b);
        li.append(Object.assign(document.createElement('a'), {
          className: 'source-item-link', href: track.itemUrl, target: '_blank', rel: 'noopener noreferrer',
          textContent: 'Open item page',
        }));
        list.append(li);
      }
    } finally {
      button.disabled = false;
    }
  }

  private async loadArchiveTrack(track: ArchiveTrack): Promise<void> {
    this.archiveDlg.close();
    if (this.backupBusy || this.songBusy) { this.noteBackup('Another audio load is still running.'); return; }
    this.backupBusy = true;
    try {
      this.noteBackup(`Downloading “${track.title}” from Internet Archive…`);
      this.status(`Downloading “${track.title}”…`);
      const res = await fetch(track.url).catch(() => null);
      if (!res) { this.noteBackup('Could not fetch that Internet Archive file.'); return; }
      if (!res.ok) { this.noteBackup(`Internet Archive answered HTTP ${res.status}.`); return; }
      const buf = await this.audio().decodeAudioData(await res.arrayBuffer()).catch(() => null);
      if (!buf) { this.noteBackup('That Internet Archive file could not be decoded. Try another item.'); return; }
      this.songArtist = track.creator || '';
      this.applySong(buf, `${track.title} · Internet Archive`, track.title);
      this.noteBackup(track.license
        ? 'Loaded in memory. The item page links a licence — check its terms before publishing.'
        : 'Loaded in memory. This item states no licence, so check the item page before publishing.');
      this.status('Royalty-free track loaded. Pick a clip, then build.');
      this.opts.onTimeline?.();
    } finally {
      this.backupBusy = false;
    }
  }

  // ---------- Lyrics lookup ----------

  /**
   * Asks LRCLIB for lyrics matching the on-screen title (plus the artist, when the song came from one) and lists the
   * matches under the box. It never transcribes audio: the text comes from a database, keyed by what the song is called.
   */
  private async findLyrics(): Promise<void> {
    if (this.lyricBusy) { this.status('Still looking up the last lyrics…'); return; }
    const text = [this.title.trim(), this.songArtist.trim()].filter(Boolean).join(' ').trim();
    const list = this.q<HTMLUListElement>('lyricHits');
    const note = this.q<HTMLElement>('lyricNote');
    list.replaceChildren();
    note.hidden = false;
    if (!text) {
      note.textContent = 'Give the song a title first (or load a song, which fills it in), then find its lyrics.';
      return;
    }
    note.textContent = `Searching LRCLIB for “${text}”…`;
    this.lyricBusy = true;
    try {
      const found = await searchLyrics({ text, duration: this.timeline?.duration });
      if (!found.ok) {
        note.textContent = found.problem === 'empty' ? 'Type the song title first.'
          : found.problem === 'network' ? 'Could not reach LRCLIB. Check your connection and try again.'
          : found.problem === 'http' ? `LRCLIB answered HTTP ${found.status ?? 'error'}. Try again in a moment.`
          : found.problem === 'json' ? 'LRCLIB sent a response this page could not read.'
          : `No lyrics found for “${text}”. LRCLIB is a community database: try adding the artist, or load an .lrc file.`;
        this.status(note.textContent);
        return;
      }
      note.textContent = `${found.hits.length} match${found.hits.length === 1 ? '' : 'es'} from LRCLIB. Pick one with timings to fill the box above.`;
      this.renderLyricHits(found.hits.slice(0, 8), list);
    } finally {
      this.lyricBusy = false;
    }
  }

  private renderLyricHits(hits: LyricHit[], list: HTMLUListElement): void {
    for (const hit of hits) {
      const li = document.createElement('li');
      const b = Object.assign(document.createElement('button'), { type: 'button', className: 'source-row' });
      const meta = Object.assign(document.createElement('span'), { className: 'source-meta' });
      const sub = [hit.artist, hit.album].filter(Boolean).join(' · ');
      meta.append(
        Object.assign(document.createElement('strong'), { textContent: hit.track }),
        Object.assign(document.createElement('span'), { textContent: [sub || 'LRCLIB', hit.duration ? fmt(hit.duration) : ''].filter(Boolean).join(' · ') }),
      );
      const tag = hit.synced ? 'timed' : hit.instrumental ? 'instrumental' : 'no timings';
      b.append(meta, Object.assign(document.createElement('span'), { className: 'source-tag', textContent: tag }));
      if (hit.synced) b.onclick = () => this.useLyrics(hit);
      else {
        b.disabled = true;
        b.title = hit.instrumental ? 'LRCLIB marks this track as instrumental.' : 'This record has no LRC timings, so it cannot be placed in the clip.';
      }
      li.append(b);
      list.append(li);
    }
  }

  /** Drops a timed record into the box and lets the normal LRC path take over: line count, shift and stage overlay. */
  private useLyrics(hit: LyricHit): void {
    if (!hit.synced) return;
    const lrc = this.q<HTMLTextAreaElement>('lrc');
    lrc.value = hit.synced;
    lrc.dispatchEvent(new Event('input'));
    this.q<HTMLUListElement>('lyricHits').replaceChildren();
    const note = this.q<HTMLElement>('lyricNote');
    note.hidden = true;
    note.textContent = '';
    this.status(`Lyrics loaded: “${hit.track}”${hit.artist ? ` — ${hit.artist}` : ''}, timed from LRCLIB.`);
  }

  // ---------- Lineup ----------

  private renderRacers(): void {
    const list = this.q('racers');
    list.innerHTML = '';
    this.racers.forEach((r, idx) => {
      const li = document.createElement('li');
      const color = Object.assign(document.createElement('input'), { type: 'color', value: r.color, ariaLabel: `Colour for ${r.name}` });
      color.oninput = () => { r.color = color.value; this.persistRacers(); this.emit('overlay'); };
      const name = Object.assign(document.createElement('input'), { type: 'text', value: r.name, maxLength: 14, ariaLabel: 'Racer name' });
      name.oninput = () => { r.name = name.value || `Racer ${idx + 1}`; this.fillWinner(); this.persistRacers(); this.emit('overlay'); };
      const face = Object.assign(document.createElement('button'), { type: 'button', className: 'chip' + (r.face ? ' set' : ''), textContent: r.faceName || 'Face', ariaLabel: `Face for ${r.name}` });
      face.onclick = () => this.pickFile('image/*', async (f) => { r.face = await createImageBitmap(f); r.faceName = f.name; this.renderRacers(); this.emit('overlay'); });
      // Opens your library's saved voices; a file chooser sits inside it for a one-off track.
      const label = (r.voiceName || 'Voice') + (r.preset === 'clean' ? '' : ` · ${presetOf(r.preset).label}`);
      const voice = Object.assign(document.createElement('button'), { type: 'button', className: 'chip' + (r.voice ? ' set' : ''), textContent: label, ariaLabel: `Voice for ${r.name}` });
      voice.onclick = () => void this.openPicker('voice', idx);
      const del = Object.assign(document.createElement('button'), { type: 'button', className: 'x', textContent: '×', ariaLabel: `Remove ${r.name}`, disabled: this.racers.length <= this.minRacers });
      del.onclick = () => {
        this.racers.splice(idx, 1);
        this.renderRacers();
        this.emit('lineup');
      };
      // This racer's own level: only its track is scaled, the song and every other racer stay put. Capped at 100%,
      // so no voice can push the mix past full scale against a full-volume song.
      const pct = Math.round(r.volume * 100);
      const vol = Object.assign(document.createElement('input'), { type: 'range', min: '0', max: '100', step: '5', value: String(pct), ariaLabel: `Voice level for ${r.name}` });
      const volOut = Object.assign(document.createElement('output'), { textContent: `${pct}%` });
      const volRow = Object.assign(document.createElement('label'), { className: 'vol' });
      vol.oninput = () => { r.volume = +vol.value / 100; volOut.textContent = `${vol.value}%`; }; // the label follows the thumb
      vol.onchange = () => { this.persistRacers(); this.emit('meta'); }; // re-mix on release, so one drag is one mix
      volRow.append(vol, volOut);
      li.append(color, name, face, voice, del, volRow);
      list.append(li);
    });
    const full = this.racers.length >= this.maxRacers;
    (this.q<HTMLButtonElement>('addRacer')).disabled = (this.q<HTMLButtonElement>('addFromLibrary')).disabled = full;
    this.fillWinner();
    this.syncStartRange(); // a voice's length can change the scrub range
    this.persistRacers();
  }

  private fillWinner(): void {
    const sel = this.q<HTMLSelectElement>('winner'), cur = sel.value;
    sel.innerHTML = '<option value="-1">Whoever wins</option>' + this.racers.map((r, i) => `<option value="${i}">${r.name}</option>`).join('');
    if ([...sel.options].some((o) => o.value === cur)) sel.value = cur;
  }

  /** Saves the board rows (names, colours, presets, levels, a game's own tag — not the audio) so the lineup comes back on reload. */
  /** Saves the board now, for a game control that edits a row in place (Mic Clash's power picker). */
  saveRows(): void { this.persistRacers(); }

  private persistRacers(): void {
    if (!this.boardReady) return;
    this.boardDirty = true;
    if (!this.boardWriting) void this.flushBoard();
  }

  /** Serialised and coalesced, so a burst of edits leaves one final board rather than an older write landing last. */
  private async flushBoard(): Promise<void> {
    this.boardWriting = true;
    while (this.boardDirty) {
      this.boardDirty = false;
      await saveBoard(this.racers.map(({ name, color, preset, volume, charId, power }) => ({ name, color, preset, volume, charId, power })));
    }
    this.boardWriting = false;
  }

  private addBlank(): void {
    this.racers.push(this.blank());
    this.renderRacers();
    this.emit('lineup');
  }

  // ---------- Picker dialog ----------

  private showGrid(show: boolean): void {
    this.d<HTMLElement>('pickerBody').hidden = !show;
    this.d<HTMLElement>('charForm').hidden = show;
    this.d('pickerTitle').textContent = !show ? 'New character'
      : this.pickerMode === 'voice' ? `Pick a voice for ${this.racers[this.voiceTarget]?.name ?? 'this racer'}` : 'Pick a character';
  }

  /** Switches the dialog between adding a character and giving one racer a voice. */
  private setPickerMode(mode: 'add' | 'voice', target = -1): void {
    this.pickerMode = mode;
    this.voiceTarget = target;
    this.dlg.querySelectorAll<HTMLElement>('.chip-filter').forEach((b) => { b.hidden = mode === 'voice'; });
    this.d<HTMLButtonElement>('newChar').hidden = mode === 'voice';
    this.d<HTMLButtonElement>('voiceFile').hidden = mode !== 'voice';
    this.d<HTMLElement>('presetBlock').hidden = mode !== 'voice';
    this.d<HTMLInputElement>('pickerSearch').placeholder = mode === 'voice' ? 'Search your saved voices…' : 'Search your characters…';
    if (mode === 'voice') this.renderPresets();
  }

  /** Applies a character's saved face and voice to a racer row. */
  private async fillFromCharacter(r: LineupRow, c: Character): Promise<void> {
    try { if (c.face) { r.face = await createImageBitmap(c.face); r.faceName = 'Face set'; } } catch { /* stale blob */ }
    try { if (c.voice) { r.voice = await decodeFile(this.audio(), c.voice); r.voiceName = 'Voice set'; } } catch { this.status(`${c.name}'s saved voice could not be decoded.`); }
  }

  private async addCharacter(c: Character): Promise<void> {
    if (this.racers.length >= this.maxRacers) { this.status(`Up to ${this.maxRacers} racers.`); return; }
    const r: LineupRow = { name: c.name, color: c.color, face: null, faceName: '', voice: null, voiceName: '', preset: c.preset ?? 'clean', volume: 1, charId: c.id };
    await this.fillFromCharacter(r, c);
    this.racers.push(r);
    this.renderRacers();
    this.emit('lineup');
  }

  private renderGrid(): void {
    this.urls.forEach((u) => URL.revokeObjectURL(u));
    this.urls = [];
    const grid = this.d('pickerGrid');
    const q = this.d<HTMLInputElement>('pickerSearch').value.trim().toLowerCase(), voicesOnly = this.pickerMode === 'voice';
    const shown = this.chars.filter((c) => c.name.toLowerCase().includes(q) && (voicesOnly ? !!c.voice : this.filter === 'all' || (this.filter === 'face' ? c.face : c.voice)));
    grid.innerHTML = '';
    if (!shown.length) {
      grid.innerHTML = voicesOnly
        ? '<li class="empty">No saved voices yet. Save a voice on a character, or choose a file.</li>'
        : '<li class="empty">Nothing here yet. Use New character to add one.</li>';
      return;
    }
    for (const c of shown) {
      const li = document.createElement('li');
      const pick = Object.assign(document.createElement('button'), { type: 'button', className: 'tile' });
      let av: HTMLElement;
      if (c.face) {
        const u = URL.createObjectURL(c.face);
        this.urls.push(u);
        av = Object.assign(document.createElement('img'), { src: u, alt: '', className: 'avatar' });
      } else {
        av = Object.assign(document.createElement('span'), { className: 'avatar', textContent: c.name.charAt(0).toUpperCase() });
        av.style.background = c.color;
      }
      const name = Object.assign(document.createElement('span'), { className: 'name', textContent: c.name });
      const tag = Object.assign(document.createElement('span'), { className: 'tag', textContent: c.voice && !voicesOnly ? 'has voice' : '' });
      pick.append(av, name, tag);
      pick.onclick = async () => {
        this.dlg.close();
        if (!voicesOnly) { await this.addCharacter(c); return; }
        if (c.voice) await this.setRacerVoice(this.voiceTarget, c.voice, c.name);
      };
      const del = Object.assign(document.createElement('button'), { type: 'button', className: 'tile-del', textContent: '×', ariaLabel: `Delete ${c.name} from the library` });
      del.onclick = async () => {
        if (!confirm(`Delete ${c.name} from your library?`)) return;
        await deleteCharacter(c.id);
        this.chars = this.chars.filter((x) => x.id !== c.id);
        this.renderGrid();
      };
      li.append(pick, del);
      grid.append(li);
    }
  }

  private renderPresets(): void {
    const racer = this.racers[this.voiceTarget];
    const current = racer?.preset;
    // Say where this preset will be heard: the song while they lead, their voice track, or both.
    this.d('presetHint').textContent = !racer ? '' : this.hasSong
      ? `While ${racer.name} holds the mic, the song takes this effect; Clean uses the song's own effect.${racer.voice ? ' Their voice track takes it too.' : ''}`
      : racer.voice ? `This effect processes ${racer.name}'s voice track.` : 'Load a song or a voice track to hear this effect.';
    this.d<HTMLButtonElement>('audition').disabled = !racer || (!racer.voice && !this.song);
    const grid = this.d('presetGrid');
    grid.innerHTML = '';
    for (const p of PRESETS) {
      const li = document.createElement('li');
      const b = Object.assign(document.createElement('button'), { type: 'button', className: 'preset' + (p.id === current ? ' active' : '') });
      b.setAttribute('aria-pressed', String(p.id === current));
      b.append(
        Object.assign(document.createElement('span'), { className: 'name', textContent: p.label }),
        Object.assign(document.createElement('span'), { className: 'tag', textContent: p.blurb }),
      );
      b.onclick = () => { this.setRacerPreset(this.voiceTarget, p.id); this.renderPresets(); }; // stays open, so the note is visible
      li.append(b);
      grid.append(li);
    }

    // The pick is a per-build override; say so when it is not what the character has saved.
    const note = this.d('presetNote');
    note.replaceChildren();
    const character = racer ? this.chars.find((x) => x.id === racer.charId) : undefined;
    if (!racer || !character) return;
    const saved = character.preset ?? 'clean'; // characters saved before presets existed are Clean
    if (saved === current) { note.textContent = `Matches ${racer.name}'s saved preset.`; return; }
    note.append(`Different from ${racer.name}'s saved preset (${presetOf(saved).label}). `);
    note.append(Object.assign(document.createElement('button'), {
      type: 'button', className: 'ghost', textContent: `Save as ${racer.name}'s preset`,
      onclick: () => void this.savePresetAsCharacter(),
    }));
  }

  /** The racer's own choice for this build; the character's saved preset only changes on the explicit save. */
  private setRacerPreset(i: number, id: PresetId): void {
    const r = this.racers[i];
    if (!r || r.preset === id) return;
    r.preset = id;
    this.renderRacers();
    const label = presetOf(id).label.toLowerCase();
    if (this.hasSong) {
      this.status(id === 'clean'
        ? `${r.name} uses the song's own effect while they lead.`
        : `${r.name} puts the song through ${label} while they lead${r.voice ? ' (and their take)' : ''}.`);
    } else if (r.voice) {
      this.status(id === 'clean' ? `${r.name} uses the take as recorded.` : `${r.name} sounds like ${label}.`);
    } else {
      this.status(`Load a song or a voice track to hear ${label}.`);
      return;
    }
    this.emit('meta');
  }

  /** Writes the racer's pick to its library character, so the character comes back sounding the same. */
  private async savePresetAsCharacter(): Promise<void> {
    const r = this.racers[this.voiceTarget];
    const c = r ? this.chars.find((x) => x.id === r.charId) : undefined;
    if (!r || !c) return;
    c.preset = r.preset; // keep the open picker's copy in step, so the note flips to "matches"
    await saveCharacterPreset(c.id, r.preset);
    this.renderPresets();
    this.status(`Saved ${presetOf(r.preset).label.toLowerCase()} as ${r.name}'s preset.`);
  }

  private async openPicker(mode: 'add' | 'voice', target = -1): Promise<void> {
    this.chars = await listCharacters(); // before the mode switch, which renders the preset note from these
    this.setPickerMode(mode, target);
    this.d<HTMLInputElement>('pickerSearch').value = '';
    this.showGrid(true);
    this.renderGrid();
    this.dlg.showModal();
    this.d<HTMLInputElement>('pickerSearch').focus();
  }

  private async setRacerVoice(i: number, blob: Blob, label: string): Promise<void> {
    const r = this.racers[i];
    if (!r) return;
    try {
      this.status(`Decoding ${label}…`);
      r.voice = await decodeFile(this.audio(), blob);
      r.voiceName = label;
      this.renderRacers();
      this.status(`${r.name} has a voice now.`);
      this.emit('meta');
    } catch {
      this.status('That voice file could not be decoded.');
    }
  }

  /**
   * A few seconds of this racer through their preset: their take when they have one, otherwise the song, so a preset
   * can be judged before building — and so a voiceless character still has something to preview.
   */
  private async auditionRacer(i: number): Promise<void> {
    const r = this.racers[i];
    if (!r) return;
    const source = r.voice ?? this.song;
    if (!source) { this.status(`Load a song or a voice for ${r.name}, then you can hear the preset.`); return; }
    // A song-only Clean character's lead uses the song's own effect, so preview that rather than a bare Clean pass.
    const preset = r.preset === 'clean' && !r.voice ? this.songPreset : r.preset;
    try {
      this.status(r.voice ? `Getting a clip of ${r.name}…` : 'Getting a clip of the song…');
      const buf = await auditionVoice(source, preset);
      this.opts.onAudition?.();
      const a = this.audio();
      void a.resume();
      try { this.auditionSrc?.stop(); } catch { /* not started */ }
      const src = a.createBufferSource();
      src.buffer = buf;
      const level = a.createGain();
      level.gain.value = r.volume;
      src.connect(level).connect(a.destination);
      src.start();
      this.auditionSrc = src;
      const label = presetOf(preset).label.toLowerCase();
      this.status(r.voice ? `Hearing ${r.name} through ${label}.` : `Hearing the song through ${label}.`);
    } catch (e) {
      console.error(e);
      this.status('Could not play that sample. Try again.');
    }
  }

  // ---------- Bulk voices ----------

  private async assignVoices(files: File[]): Promise<void> {
    if (this.voicesBusy) { this.status('Hold on: the voices you just picked are still loading.'); return; }
    const audio = files.filter((f) => f.type.startsWith('audio/') || /\.(mp3|wav|m4a|ogg|flac|aac)$/i.test(f.name));
    if (!audio.length) { this.status('None of those files look like audio. Pick MP3, WAV, M4A, OGG, FLAC or AAC files.'); return; }
    const match = matchVoices(audio.map((f) => f.name), this.racers.map((r) => r.name));
    const missed: string[] = [], broken: string[] = [];
    let ok = 0;
    const btn = this.q<HTMLButtonElement>('bulkVoices');
    this.voicesBusy = true;
    btn.disabled = true;
    try {
      for (let i = 0; i < audio.length; i++) {
        const target = this.racers[match[i] ?? -1];
        if (!target) { missed.push(audio[i]?.name ?? ''); continue; }
        this.status(`Decoding ${audio[i]!.name}…`);
        try { target.voice = await decodeFile(this.audio(), audio[i]!); target.voiceName = audio[i]!.name; ok++; }
        catch { broken.push(audio[i]!.name); }
      }
    } finally {
      this.voicesBusy = false;
      btn.disabled = false;
    }
    this.renderRacers();
    const bits = [ok ? `${ok} voice${ok === 1 ? '' : 's'} loaded` : 'No voices loaded'];
    if (broken.length) bits.push(`could not decode: ${broken.join(', ')}`);
    if (missed.length) bits.push(`no racer matches: ${missed.join(', ')}. Rename a file to include a racer's name, or load it with that racer's Voice button`);
    this.status(`${bits.join('. ')}.`);
    if (ok) this.emit('meta');
  }

  // ---------- Wiring ----------

  private bind(): void {
    // Song.
    this.q<HTMLInputElement>('songFile').addEventListener('change', (e) => {
      const f = (e.target as HTMLInputElement).files?.[0];
      if (f) void this.loadSong(f);
    });
    const drop = this.q('songDrop');
    drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('over'));
    drop.addEventListener('drop', (e) => {
      e.preventDefault();
      drop.classList.remove('over');
      const f = e.dataTransfer?.files[0];
      if (f) void this.loadSong(f);
    });
    const url = this.q<HTMLInputElement>('songUrl');
    this.q('songUrlLoad').addEventListener('click', () => void this.loadSongInput(url.value));
    url.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); void this.loadSongInput(url.value); } });
    // Pasting a YouTube page is enough to fetch its frame: no click needed, and no audio is claimed from it.
    url.addEventListener('paste', () => setTimeout(() => {
      const id = this.youtubeIdFrom(url.value);
      if (id) void this.useYoutubeCover(id);
    }, 0));
    this.q('coverClear').addEventListener('click', () => {
      this.coverSeq++;
      this.coverArt = null;
      this.renderCover();
      this.emit('overlay');
      this.status('Cover art removed.');
    });
    this.q('tabCapture').addEventListener('click', () => void this.captureFromTab());
    this.q('helperLoad').addEventListener('click', () => void this.loadFromHelper());
    this.q('archiveOpen').addEventListener('click', () => this.openArchive());

    // Preview and royalty-free dialogs.
    this.pd('previewClose').addEventListener('click', () => this.previewDlg.close());
    this.previewDlg.addEventListener('click', (e) => { if (e.target === this.previewDlg) this.previewDlg.close(); });
    this.pd('previewSearch').addEventListener('click', () => void this.searchPreview());
    this.pd<HTMLInputElement>('previewQuery').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); void this.searchPreview(); }
    });
    this.ad('archiveClose').addEventListener('click', () => this.archiveDlg.close());
    this.archiveDlg.addEventListener('click', (e) => { if (e.target === this.archiveDlg) this.archiveDlg.close(); });
    this.ad<HTMLFormElement>('archiveForm').addEventListener('submit', (e) => { e.preventDefault(); void this.searchArchiveTracks(); });

    const len = this.q<HTMLSelectElement>('len'), start = this.q<HTMLInputElement>('start');
    len.addEventListener('change', () => { this.syncStartRange(); this.renderPreviewNote(); this.opts.onTimeline?.(); });
    start.addEventListener('input', () => { this.syncStartRange(); this.opts.onTimeline?.(); });
    this.q<HTMLCanvasElement>('wave').addEventListener('click', (e) => {
      const buf = this.timeline;
      if (!buf) return;
      const r = (e.currentTarget as HTMLCanvasElement).getBoundingClientRect();
      start.value = String(Math.min(+start.max, Math.max(0, ((e.clientX - r.left) / r.width) * buf.duration - this.duration() / 2)));
      this.syncStartRange();
      this.opts.onTimeline?.();
    });
    const title = this.q<HTMLInputElement>('title');
    title.addEventListener('input', () => this.emit('overlay'));
    const songPreset = this.q<HTMLSelectElement>('songPreset');
    songPreset.innerHTML = PRESETS.map((p) => `<option value="${p.id}">${p.label} — ${p.blurb}</option>`).join('');
    songPreset.addEventListener('change', () => this.emit('meta')); // a built clip re-mixes with the new effect
    this.syncSongPreset();

    // Lyrics.
    const lrc = this.q<HTMLTextAreaElement>('lrc'), shift = this.q<HTMLInputElement>('shift');
    const refreshSubs = () => {
      this.q('shiftOut').textContent = `${(+shift.value).toFixed(1)} s`;
      const n = parseLrc(lrc.value).length;
      this.set('lrcInfo', !lrc.value.trim()
        ? 'Paste synced lyrics in LRC format: lines that start with a [mm:ss.xx] timestamp. Lyric sites such as lrclib.net have them.'
        : n ? `${n} timed lines found. Shift moves them later (+) or earlier (-) if they feel off.` : 'No timestamps found. Each line needs to start with something like [00:12.30].');
      this.emit('overlay');
    };
    lrc.addEventListener('input', refreshSubs);
    shift.addEventListener('input', refreshSubs);
    this.q('lrcFile').addEventListener('click', () => this.pickFile('.lrc,.txt,text/plain', async (f) => { lrc.value = await f.text(); refreshSubs(); }));
    this.q('findLyrics').addEventListener('click', () => void this.findLyrics());

    // Lineup buttons.
    this.q('addFromLibrary').addEventListener('click', () => void this.openPicker('add'));
    this.q('addRacer').addEventListener('click', () => this.addBlank());
    this.q('bulkVoices').addEventListener('click', () => {
      if (this.voicesBusy) return;
      const i = Object.assign(document.createElement('input'), { type: 'file', accept: 'audio/*', multiple: true });
      i.onchange = () => void this.assignVoices([...i.files ?? []]);
      i.click();
    });
    const list = this.q('racers');
    list.addEventListener('dragover', (e) => e.preventDefault());
    list.addEventListener('drop', (e) => { e.preventDefault(); void this.assignVoices([...(e.dataTransfer?.files ?? [])]); });

    // Picker dialog.
    this.d('pickerClose').addEventListener('click', () => this.dlg.close());
    this.dlg.addEventListener('click', (e) => { if (e.target === this.dlg) this.dlg.close(); });
    this.d('pickerSearch').addEventListener('input', () => this.renderGrid());
    this.d('pickerChips').addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('.chip-filter');
      if (!b) return;
      this.filter = b.dataset.filter!;
      this.dlg.querySelectorAll('.chip-filter').forEach((x) => x.classList.toggle('active', x === b));
      this.renderGrid();
    });
    this.d('newChar').addEventListener('click', () => { this.showGrid(false); this.d<HTMLFormElement>('charForm').querySelector<HTMLInputElement>('input[name=name]')?.focus(); });
    this.d('charCancel').addEventListener('click', () => { this.d<HTMLFormElement>('charForm').reset(); this.showGrid(true); });
    this.d<HTMLFormElement>('charForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const form = this.d<HTMLFormElement>('charForm');
      const fd = new FormData(form), face = fd.get('face') as File, voice = fd.get('voice') as File;
      const name = String(fd.get('name') ?? '').trim();
      if (!name) return;
      const c: Character = { id: crypto.randomUUID(), name, color: String(fd.get('color') ?? '#3a46ff'), face: face?.size ? face : null, voice: voice?.size ? voice : null, added: Date.now() };
      await saveCharacter(c);
      this.chars.unshift(c);
      form.reset();
      this.showGrid(true);
      this.renderGrid();
      this.emit('lineup');
    });
    this.d('voiceFile').addEventListener('click', () => {
      const target = this.voiceTarget;
      this.dlg.close();
      this.pickFile('audio/*', (f) => void this.setRacerVoice(target, f, f.name));
    });
    this.d('audition').addEventListener('click', () => void this.auditionRacer(this.voiceTarget));

    // Game section.
    this.q<HTMLInputElement>('backing').addEventListener('input', (e) => { this.q('bgOut').textContent = `${(e.target as HTMLInputElement).value}%`; });
    this.q<HTMLInputElement>('backing').addEventListener('change', () => this.emit('meta'));
  }

  /**
   * Puts the saved board back, then fills each racer's face and voice from its character. A racer's own preset is an
   * override, so it only takes the character's saved preset when there is no board yet.
   */
  private async restore(): Promise<void> {
    const rows = await loadBoard();
    if (rows?.length) {
      this.racers.splice(0, this.racers.length, ...rows.map((b) => ({
        // Boards saved while levels could be boosted may hold more than 1: levels are capped at 100% now.
        name: b.name, color: b.color, preset: presetOf(b.preset).id, volume: Math.min(1, b.volume ?? 1), charId: b.charId,
        power: b.power, face: null, faceName: '', voice: null, voiceName: '',
      })));
    }
    const chars = await listCharacters();
    for (const r of this.racers) {
      const c = r.charId ? chars.find((x) => x.id === r.charId) : undefined;
      if (!c) continue;
      if (!rows?.length) r.preset = c.preset ?? 'clean';
      await this.fillFromCharacter(r, c);
    }
    this.boardReady = true;
    this.renderRacers();
  }
}
