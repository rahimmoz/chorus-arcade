# Chorus Arcade

**Live: [rahimmoz.github.io/chorus-arcade](https://rahimmoz.github.io/chorus-arcade/)** — free, no account, no watermark, and everything runs in the browser.

The repo and GitHub Pages path now use the `chorus-arcade` slug; any tip handles remain separate. Canonical and share URLs point at the new Pages path; the prepared custom-domain migration is documented in [docs/custom-domain.md](docs/custom-domain.md) and is not active.

Marble Race is the first game in Chorus Arcade: a free, browser-only maker for music videos where the winner
sings. Drop in a song (or paste a direct audio link), name
the marbles, and export a 1080×1920 MP4 where the marble in the lead is the one "singing". The song is optional:
give the racers their own tracks instead and the lead racer's track is the soundtrack. Nothing is uploaded
anywhere: physics, audio mixing, rendering and video encoding all run in your browser.

Type a song name and the app searches iTunes for it; paste a YouTube or Spotify **track** link instead and it asks
the public oEmbed endpoint for the title first. Either way you pick from the official **30-second previews**. The preview is fetched and
decoded in memory: no audio file is written anywhere. iTunes previews are 30 seconds, so the panel warns you when
**Clip length** is set to 60 s. A YouTube link also sets the **cover art** from the video's first frame, falling
back to a drawn sleeve when the video has no usable thumbnail.

A direct audio link is fetched straight from its host, so the host has to serve audio with CORS headers (your own
bucket, a CDN, a podcast host). The `https://` is optional: `example.com/song.mp3` is read as
`https://example.com/song.mp3`. SoundCloud still exposes no browser-fetchable audio, so the app shows the `yt-dlp`
command for it. The backups under **More ways to load music** cover the cases a 30-second preview cannot: tab
capture, a local yt-dlp helper and an Internet Archive search (see *Music without a file* below).

```bash
npm install
npm test           # headless gate: typecheck + every suite in scripts/ that asserts
npm run dev        # http://localhost:5173 — the shelf; the race is /race.html
npm run build      # type-check + production build into dist/
npm run smoketest # headless Chrome/Edge: every page loads clean, and each game builds a preview
npm run lazyexport # headless: the encoder loads only at Export (live and built), and the export finishes
npm run lazyexport:firefox # the same pass in Playwright's Firefox, where Export records WebM in real time
npm run lazyexport:webkit # the same pass in Playwright's WebKit, whose build here cannot export at all
npm run exporttest # headless Chrome/Edge: export MP4 + WebM, plus a real Rush clip checked against its preview
npm run buildcheck # headless: worker vs main determinism, progress and cancel
npm run catchsoundcheck # headless: unticked Catch sound leaves no duck or scratch
npm run rushtest   # headless: Rush's arena, hearts, pressure, determinism and rigging
npm run racetest   # headless: the race, its course and camera, determinism and the winner search
```

`npm test` is the one command that gates the arcade: the type-check, then every suite in `scripts/` that asserts —
links, presets, LRC timings, iTunes/Archive parsing, the beat grid, the custom-domain switch, Marble Race, Onbeat,
Mic Clash, Hot Mic, Rush and the local audio helper — and a last headless Chrome pass that opens every game page. That pass also opens
`/support.html`, which is not a game and so is loaded by nothing else in the gate: its tip cards have to be real `https`
links (or its empty note has to stand in) with no console errors, so a typo in `src/support.ts` fails the gate instead of
shipping. Then it builds a clip on Rush and clicks **Export** once. That pass
fails if any game page fetched the encoder, if the encoder chunk was fetched at any point before the click, or if the
export never reaches its done status with a full progress bar, so the lazy split cannot quietly regress. It needs Chrome or Edge (set `CHROME_PATH` if they
live somewhere unusual) and the whole gate takes about a minute. That pass also builds the site, serves `dist/` and
checks that no built page references or fetches the encoder chunk, so the production half of the split is covered too.
The Firefox and WebKit passes are separate (`npm run lazyexport:firefox`, `npm run lazyexport:webkit`) and local-only: a
headless Linux Firefox has no audio device, so its real-time export cannot run on a runner. The Pages workflow runs
`npm test` and `npm run smoketest` on every push; the other browser checks (`exporttest`, `buildcheck`,
`catchsoundcheck`) stay local because they are the slow ones, and `simtest`/`buildtest` are calibration loggers that
print timings rather than assert, so they are not a gate.

TypeScript 7's compiler is a signed native binary in an optional platform package. If antivirus software quarantines
it, `npm run typecheck` and `npm run build` detect the missing file and restore only that package from npm, without
changing `package.json` or the lockfile. If it keeps disappearing, exclude the project folder (or
`node_modules/@typescript/typescript-win32-x64/lib/tsc.exe`) in your antivirus after checking its Microsoft signature.

Export prefers WebCodecs: a recent Chrome or Edge (Safari 26+ should also work) encodes an MP4 frame by frame.
Browsers without it fall back to recording a WebM clip in real time from the canvas and the mix, so keep the tab
visible while it records — current Firefox ships WebCodecs too, so the fallback is for older or stripped-down builds. If neither API is available, the export button is disabled and previews still work.
The button names the file the visitor will actually get: the page asks the encoders, not just for the WebCodecs
objects, so a Chrome on Linux — which has `VideoEncoder`/`AudioEncoder` but no H.264 or AAC encoder behind them —
reads **Export WebM**, and its finished line says it recorded a WebM because this browser has no MP4 encoder.
`npm run lazyexport:firefox` runs the export pass in Playwright's Firefox (`npx playwright-core install firefox`
fetches it) with WebCodecs removed, so the fallback — Firefox's own MediaRecorder, canvas capture and WebAudio — is
exercised in a second engine instead of only as a branch inside Chrome. It asserts that the button offers **Export
WebM** there and that the export really produces a WebM.

`npm run lazyexport:webkit` runs the same pass in Playwright's WebKit, Safari's engine (`npx playwright-core install
webkit`). That build reports a Safari 27 user agent but ships no `VideoEncoder`/`AudioEncoder`, no `MediaRecorder` and no
`canvas.captureStream`, so the Safari export itself cannot be exercised there; the pass keeps the other promise instead —
the Export button is disabled, the page says it cannot save video, and the encoder is never fetched. That build has no
`AudioContext` either, so the pass does not ask it to build a clip. On a WebKit build that does ship WebCodecs the same pass expects **Export MP4** and a finished MP4, so it turns
into the Safari export check as soon as the engine can run one.

## The arcade shelf

The home page is a picker of games that all end in a vertical video where the winner sings. `src/games.ts` is the list
it renders (`src/hub.ts`), so adding a game is one entry plus its page; the pages themselves are registered in
`vite.config.ts`. Marble Race, Onbeat, Mic Clash, Hot Mic and Rush are live, at `/race.html`, `/onbeat.html`,
`/clash.html`, `/hotmic.html` and `/rush.html`. The shelf also links to `/support.html`, the tip page (see
*Publishing*).

`npm run smoketest` is the quick guard over the whole arcade: it starts Vite, opens the shelf and then every game its
cards link to — a new card is covered without editing the test — in headless Chrome (or Edge). It fails on any console
error, page error or 4xx/5xx response, then loads a short click track into each game and builds it, checking that the
build finishes and the 1080×1920 preview is a real picture. Every page it opens — shelf, support and each game — must
also carry `og:title`, `twitter:card` and a `theme-color`, so a new page cannot ship as a bare link. Onbeat then builds a second, 30-second level in the
Portals & flight style and waits for the page to draw a ship frame, because the short clip never reaches one. Mic
Clash rebuilds on **The pit** and Rush on the **pulse grid**, and each status line has to name the variant that was
baked, so a non-default floor is covered in the browser and not only in the headless suites. The **Support** page gets its
own pass: the shelf must link to it, and every tip it lists must be a real `https` link — with none configured, its
empty note has to stand in. Each
game then gets a 390 px phone pass: the build buttons must be on screen and clickable at the top of the page, and the
page must not scroll sideways. Last, it builds `dist/` and serves it under `/arcade/` the way Pages serves a project
site: the built `404.html`, opened at `/arcade/deep/missing/page`, must reference no `/assets/…` path and no module
script, and every one of its links and its icon must resolve inside that root and answer. It needs no song or login.

Every game bakes a **recording** (`src/recording.ts`): each racer's position per frame, who is singing on each frame,
and the winner. The mixer, the renderer and the exporters only need that, so a new game is rules plus a renderer —
nothing in the audio or encoding pipeline changes.

## Onbeat

`/onbeat.html` (`src/onbeat.ts`, `src/renderOnbeat.ts`): a one-button runner whose level *is* the song. The beat grid
is fitted over the whole track, then **re-fitted every four bars**, so a recording whose tempo drifts keeps its grid
on the beat (a live march in the test suite moves ~10 BPM from start to end, and a single fit walks off it). Hazards
land on beat times.

### Level design

A level is a seeded sequence of two-bar sections, each one a designed shape rather than one hazard per beat:
**singles** (scattered hits), **doubles** (wide, low hits), **stairs** (two or three hits walking up the beat),
**blocks** (a tall pillar that needs a full jump), **gauntlets** (a dense run on consecutive beats) and **breathers**.
The **style** picks the mix of shapes (Balanced, Spikes, Doubles, Gauntlets, Portals & flight), **density** says how
much of the beat the chart uses, and the **seed** makes a level reproducible — the same seed is always the same level,
a new seed a new one. Hazards stay at least 0.62 s apart (a block further, because it is too tall to skim), and the
finished chart is played by the perfect bot once: anything it cannot clear is dropped, so a generated level is always
clearable.

A level of 24 s or more can also drop in a **ship section**: a portal ring (labelled SHIP) flips the runner into flight
until the landing portal, where holding the button is a thruster and letting go sinks. The hazards inside are blocks
hanging from the floor and the ceiling, one every second beat, so the section is a slalom rather than a corridor; the
runner grows a thruster and the HUD switches to **HOLD TO FLY**. Portals & flight puts two of these in a 30 s level,
Balanced slips one into a longer one, and the bot flies its own sections, so they are checked for clearability like
everything else.

### Autoplay, or play it yourself

**Build & autoplay** charts the level and runs it, so a video is one button away — the same contract as the marble
race. The bot presses on the frame that clears each hazard with the most room, and misses at the **autoplay skill** you
set: those misses are the hand-offs, so the relay still changes character. **Play it yourself** throws the bot's run
away and hands you the same level: hold space, up arrow or the canvas to jump, and release early for a lower hop.

Whoever is running holds the mic, and a crash hands it to the next character on the spot, so the recorded `leader`
track is a relay. **Winner** re-rolls level seeds until the bot's last hand-off leaves your pick on the mic for at
least a fifth of the clip (a 100% bot never hands over, so rigging needs the skill a little below perfect; the page
says so when it cannot be done). Exporting mixes each character's saved voice on the frames they held the mic, so a
clean run sounds like one take and a messy one sounds like a relay of takes. Levels, the bot and the winner search are
checked headlessly with `npm run onbeattest`.

## Mic Clash

`/clash.html` (`src/clash.ts`, `src/renderClash.ts`): a free-for-all in the ring. Every character in the lineup is an
orb bouncing inside the circle, carrying one power from the **power set**. The roster is a book of eighteen: the four
core weapons (Beam, Dash blade, Shield, Shockwave) plus anime powers by name — Kamehameha, Rasengan, Chidori, Getsuga
Tenshō, Hollow Purple, Domain Expansion, Thunder Breathing, Water Breathing, Fire Fist, Gum-Gum Bazooka, Detroit Smash,
One Punch, Spirit Gun and Senbonzakura. The drawings are original canvas art; the names are the reference. Sets range
from **Anime all-stars** (the whole book) to themed pools: Balanced, Beams, Blades, Chaos, Energy blasts, Brawl, Cursed
energy and Breathing styles.

Every orb carries its weapon visibly, as a tinted sigil orbiting the ball, and its power's short name sits inside the
nameplate next to the fighter's name — the plate layout already keeps plates apart, so a crowded ring never collides
power labels. **Fighter powers** adds one picker per character: lock in a specific power, or leave that fighter on the
set to draw one at build time (with a button to send everyone back to the set). A chosen power is saved with the board,
so a hand-picked roster survives a reload. The plate layout is stress-tested headlessly at twelve fighters using the
measured width of a 14-character name plus the longest tag (`npm run clashtest`), including the widest name the panel
allows. Exchanges land on every
other beat — or at seeded random moments when **Strikes land on the beat** is switched off, which makes the fight feel
improvised instead of charted. The attacker lunges, and the strike connects depending on its power's reach — a
Kamehameha or Spirit Gun hits across the ring, a Rasengan, Chidori or One Punch has to get close, a shockwave punishes
anyone nearby, and a **shield** can block a landed strike and steal the mic.

Every orb has a **health bar** sized to the fight: the bar is budgeted from the strikes the clip will throw and how
often each power's reach lets one land, so a longer clip, a smaller lineup or a long-range set gets a bigger bar and
nobody shatters in the opening seconds. The bar shows its live
HP number, and the build note reports the starting bar (for example `141 HP each`), so the scaling with lineup and
clip length is visible rather than implied. A landed strike takes health, but only the scheduled blows can end a
fighter: the ring gangs up on one orb at a time with a few hits from its nearest neighbour and then the finisher, and
those hits are what empties the bar — an ordinary strike stops at the last sliver. No bar drains on its own, so the
knockouts read as damage. They span from roughly a third of the way in to 1.8 s before the end (the finish card's
stretch), so a longer song simply takes longer to thin the crew (a 60 s clip spaces them four times wider than a 15 s
one). Exactly one orb is left standing; the last knockout hands it the mic, so the survivor wins and sings the outro —
its take covers the finish card instead of a last instant under the fade. The fight's `leader` track is still a relay
of takes, and the destroyed orbs freeze into debris where they fell. The renderer zooms the ring to fill the frame and animates each power on
its own: a gradient beam with a muzzle flare, a charged Kamehameha wave with rings along it, a spiralling Rasengan, a
jagged Chidori bolt, a black-and-red Getsuga crescent, a Hollow Purple orb, a Domain Expansion barrier ringed with
slashes, a Thunder Breathing bolt, a curling water dragon, a flame plume, a dashed Gum-Gum punch, Detroit Smash
shockwaves, a One Punch white flash, drifting Senbonzakura petals, a crescent slash and lunge trail, expanding
shockwave rings and a shield ripple on a counter. On top of that: hit sparks, damage numbers, a white flash and squash
on the victim, camera shake (bigger on a knockout), a crowd and painted mat around the ring. Nameplates are laid out after the orbs: in a crowded ring they
step aside so no plate covers another's HP number, and they stay inside the frame.

**Venue** picks the floor. **The ring** is the classic open circle; **The pit** raises a post in the middle that the
simulation collides every standing orb with — they reflect off it with a little damping and can never cross the
centre — and the renderer draws the same post, its hazard stripes and its lamp. It is a different fight, not a
re-skin: distances, lunges and who is nearest all follow the annulus, while the knockout schedule and health budget
are unchanged.

**Winner** re-rolls seeds (up to eighty) until an honest fight leaves your pick as the last orb standing, the same
contract as the race and Onbeat, and the build note says so when no run could do it; the finish card is the shared one (`drawFinish` in `src/render.ts`): flash,
confetti and a K.O. card. The powers are named after popular anime but drawn as original shapes, and no character art
is borrowed. `npm run clashtest` checks the recording shape, damage, health, the elimination schedule (every clip ends with exactly
one survivor, knockouts paced by its length, bars that only drop on hits and a winner who keeps the mic through the
outro), reach, the power roster and its sets, chosen powers and their budget, strike timing, the pit venue (every
standing orb kept outside the post, still down to one survivor), determinism and rigging headlessly.

## Hot Mic

`/hotmic.html` (`src/hotmic.ts`, `src/renderHotMic.ts`): musical chairs with a mic. The whole lineup circles a dance
floor; the mic changes hands on the beat, and whenever the music stops, whoever is holding it is **caught** and walks
to the bench. The circle closes up as the crew thins, so a crowded floor turns into a duel, and whoever is holding the
mic when the clip ends sings it out. The `leader` track is the mic itself, so an export trades takes on every hand-off
and ends on the winner's take.

**Heat** sets how fast the mic moves: a pass every three beats on Warm up, every two on Hot, every beat on Scorching.
Catches are spread evenly across the clip, and they close up when the lineup is big or the clip short — a freeze plus
a beat of dancing between them whenever the clip has room, and never less than a freeze plus a couple of frames — so
only the winner is left at the end. **Floor** picks the game: **Musical chairs** is the classic clip, and **False
stops** salts it with bluff stops — the music cuts, the floor freezes mid-step, and nobody is out, a beat before the
next real catch. Bluffs land on beats and clear every catch freeze, so they read as a gag rather than a missed catch,
and the catch sound lifts the song for their short freeze too. A catch freezes the floor for half a
second while the lights find the victim, and the soundtrack stops with it: `src/hotmicAudio.ts` ducks the mix through
the freeze and lands a needle scratch on the frame, so the stop is heard as well as seen. **Catch sound** turns that
off: untick it and the song plays straight through the catches, re-mixing the audio only, so the dance, the seed and
the export stay exactly as built. `npm run catchsoundcheck` proves it, with and without character voices. The
renderer stamps the
catch with `CAUGHT!` under a banner naming who is out. **Winner** re-rolls seeds until an honest clip ends with your
pick on the mic for at least a fifth of the clip, the same contract as the other games. The renderer draws the club
and its crowd, the pulsing dance floor, the mic's arc between hands, the spotlight and stamp on each catch, the bench
the caught dancers sit out on, and closes on the shared finish card. `npm run hotmictest` checks the recording shape,
the hand-offs, the catches thinning to one, the circle's geometry, the heat, the false stops and their short duck,
the freeze's duck and scratch, determinism and rigging headlessly.

## Rush

`/rush.html` (`src/rush.ts`, `src/renderRush.ts`): a bullet-heaven arena charted from the song. The whole lineup
orbits the floor at once and the **swarm** spawns on the beat — every enemy appears on a beat, crawls in a straight
line at whoever was standing where it spawned, and then holds there, so the replay is a pure function of the seed.
Every orb **auto-fires** at the nearest enemy; a touch costs a heart and destroys that enemy, and losing the last
heart puts that dancer **OUT** and hands the mic on. The last one left cannot be knocked out — an enemy that reaches
them just breaks on them, without costing a heart — so the arena always ends with someone holding the mic. The mic also changes hands every three beats, so the
soundtrack is a relay and whoever holds it when the clip ends sings. **Pressure** (Chill, Rush, Swarm, Gauntlet) sets how much
spawns on a beat and how fast it crawls, and a Rush clip longer than 45 s holds at most 40 enemies alive at once
(56 otherwise), so a doubled clip cannot pile into an unavoidable near-wipe. **Arena** adds the floor's own hazard.
**Open floor** is the classic run; **Pulse grid** leaves a mark on every sixth beat, aimed near a dancer, and lets it
telegraph for two beats before it blows: anyone still standing in the radius loses a heart, with the same last-stand
immunity as the swarm. A mark is pulled towards the centre until its whole blast circle fits on the floor, so the
warning pad never hangs over the rim; the blast that follows is painted inside the floor too, so its shockwave
stops at the rim instead of sweeping over it. The warning and the blast are both recorded, so the sim and the renderer show the
same mark.
**Winner** re-rolls seeds until an honest run ends with your pick on the mic,
the same contract as the other games. The renderer draws the lit arena with a grid that breathes on the beat, diamonds
and hexes for the swarm, tracer fire, hearts under every orb, the touch rings, knockouts and the shared finish card.
`npm run rushtest` checks the recording shape, arena bounds, beat-aligned spawns, hearts and knockouts, the pulse
grid's telegraphs and blasts, determinism, pressure scaling and rigging headlessly.

## Publishing

The build is static, so any static host works, and `base: './'` means the same `dist/` runs at a project page
(`https://you.github.io/your-repo/`) or on a custom domain. The repo ships a GitHub Pages workflow:
`.github/workflows/deploy.yml` runs `npm test`, `npm run smoketest` and `npm run build` on every push to `main`, then
publishes `dist/`. The smoke pass is what guards the built 404 at a sub-path: GitHub Pages answers a missing URL with
`404.html` but keeps the address, so a relative link there would resolve inside the folder that does not exist.

1. Push the repo to GitHub, then set Settings → Pages → Source to **GitHub Actions**.
2. The first push runs the gate (the runner image has Chrome) and publishes the site.
3. A custom domain needs DNS pointing at GitHub Pages and a `public/CNAME` in the build. The switch is prepared but not active: read [docs/custom-domain.md](docs/custom-domain.md) before running `npm run domain:switch`.

The local yt-dlp helper is hidden outside `localhost`/`127.0.0.1`: it only listens on loopback and only answers local
origins, so a hosted page cannot use it. Previews, tab capture, Internet Archive and LRCLIB work from any origin.

### Link previews

Every shareable page — the shelf, the support and legal pages and all five game pages — carries Open Graph and Twitter
card tags plus a `theme-color` matching the shelf's background (`#e9e7f4`), so a pasted `race.html` or `rush.html` link
previews with that game's title instead of a bare URL. They also carry an absolute `og:url`, an `og:image` and a
canonical link, and the card is `summary_large_image`. The URLs currently point at the GitHub Pages origin
(`https://rahimmoz.github.io/chorus-arcade/`). The prepared `npm run domain:switch` updates the page heads,
`public/robots.txt` and `public/sitemap.xml` together; see [docs/custom-domain.md](docs/custom-domain.md).

`public/og.png` (1200×630) and `public/hero.jpg` are real race frames, not stock art. `npm run ogimage` redraws both;
commit the result after a visual or renderer change so the share card never shows a version of the game that no longer
exists.

### For visitors

Every page carries a footer linking the shelf, the support page, `privacy.html` and `terms.html`, so someone who arrives
on a shared `race.html` or `rush.html` can still find the tip page and the small print. `privacy.html` says what stays on
the device (songs, clips, and the IndexedDB/localStorage library) and names the third parties the features contact;
`terms.html` covers content rights, the no-warranty export and exactly what a tip does and does not buy; `404.html`
turns a stale link into a list of games instead of GitHub's default page, and `public/favicon.svg` is the tab icon.
`404.html` is deliberately self-contained — inline style, no module script — because GitHub Pages answers a missing URL
with that file while keeping the URL, where a relative `./assets/...` path would resolve inside a folder that does not
exist; a few lines of inline script walk up the path until the arcade answers and then point the links at it. The
smoke test loads all three and fails if any of them 404s or loses a way back, and fails if a page's footer drops the
support link; it also serves the built 404 from a sub-path, which is where the relative links would break.

These are plain-language pages written for this site, not legal advice: have a lawyer read them before you rely on them,
and replace the contact line in each with whichever address you actually want to publish (both point at the Buy Me a
Coffee page today).

### Support page

`/support.html` (`src/support.ts`) lists the ways to tip: Ko-fi, Buy Me a Coffee, Liberapay and GitHub Sponsors are
pre-wired as plain links. Only tips with a URL are listed — paste each account's URL into the `TIPS` list in
`src/tips.ts` and its card appears; until then the page says no tip links are live. Nothing there needs a server, and
the arcade stays free and accountless.

The same list makes tipping visible without leaving the games: the shelf closes with a support card (`#tipsCta`, filled
by `src/hub.ts`) whose buttons go straight to each live tip page, its masthead carries a filled *♥ Support Chorus Arcade*
button, and the Support link in every footer is a filled pill instead of one more grey link. Add a tip to `src/tips.ts`
and it appears in all of those at once.

## Customisation

Every game gets the marble race's control column, not a cut-down version of it. `src/gameui.ts` is one shared panel:
song by file, drag-and-drop, direct link or 30-second preview; clip length and a waveform scrub for the start; a voice
effect on the song; an on-screen title that wraps onto a second line when a long name would otherwise meet the cover
art; LRC lyrics with a shift; a lineup with colours, names, faces, voices, presets
and per-racer levels, added from the library or blank and loaded in bulk; seed and "new seed every build"; winner;
and the song's level under the voices. A game page is a `<main class="controls" id="panel">`, its stage, and
`new GamePanel(panel, options)` — its own knobs (level style, bot skill, gravity, whatever the game needs) go in
`options`, in the same section as seed and winner. Additions to the customisation belong in the panel, so every game
and every future game gets them at once.

All five games mount it, so there is one implementation of the controls: `src/main.ts` (Marble Race),
`src/onbeatMain.ts` (Onbeat), `src/clashMain.ts` (Mic Clash), `src/hotmicMain.ts` (Hot Mic) and `src/rushMain.ts` (Rush) only add their own bake,
preview, re-mix and export. A game still owns its stage, because what is drawn and what is recorded differ; only the
controls are shared. On screens up to 900 px wide the stage's action row and status line become a bar fixed to the
bottom of the screen, so **Build** stays reachable while the long control column scrolls behind it.

## Music without a file

Chorus Arcade never writes song audio to disk, and the primary path needs no local tools at all:

1. **30-second iTunes preview (primary).** Type a song name and press **Load**, or paste a YouTube or Spotify track
   link (the app reads its page title through oEmbed first), then pick the matching result in the dialog. Either way
   the search goes to the iTunes Search API and the chosen preview is fetched from the iTunes CDN into an
   `AudioBuffer`. The panel keeps a visible note when the preview is loaded,
   and warns if **Clip length** is 60 s because the preview ends at 30 s. You can edit the search text in the dialog
   if the automatic match is wrong. Login, DRM and Spotify's deprecated preview URLs are not involved; iTunes
   previews are official 30-second clips.
2. **Capture from a tab.** **Capture from a tab** calls `getDisplayMedia` and records the current clip length from a
   shared Chrome tab (choose *Also share tab audio*). It is real-time, so start the song when the sharing prompt
   closes. DRM players such as Spotify Web may intentionally share silence; the panel detects a silent capture and
   says so. No file is produced.
3. **Local yt-dlp helper.** Download both binaries into `tools/` from a fresh checkout, then run
   `npm run audio-helper`:

   ```bash
   mkdir -p tools
   curl -L -o tools/yt-dlp.exe https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe
   curl -L -o deno.zip https://github.com/denoland/deno/releases/latest/download/deno-x86_64-pc-windows-msvc.zip
   unzip -oq deno.zip deno.exe -d tools && rm deno.zip
   ```

   Both files are gitignored (`tools/yt-dlp.exe`, `tools/deno.exe`), so they are never committed: every checkout
   downloads them once, and `npm run audio-helper` picks them up without PATH changes. On other platforms use `yt-dlp`
   and `deno` (no `.exe`) in `tools/` or on PATH. Paste a YouTube video link, then **Load with local yt-dlp**. The
   helper listens only on `127.0.0.1:8787`, accepts only YouTube URLs and only the local Vite origins, and streams
   `yt-dlp -f bestaudio/best -o -` to the browser, which decodes it in memory. It uses `tools/yt-dlp.exe` when present,
   otherwise `yt-dlp` from PATH, and puts `tools/` on yt-dlp's PATH so the local `deno.exe` is found. Set
   `AUDIO_HELPER_YTDLP`, `AUDIO_HELPER_PORT` or `AUDIO_HELPER_ORIGINS` if needed. Nothing is saved.
4. **Internet Archive search.** **Search royalty-free** queries Internet Archive audio items, picks a playable file
   from each and loads it into memory. Licences vary, so the dialog links each item and the panel tells you to check
   the item page before publishing. It is a catalogue of public audio, not a guarantee that a track is cleared for
   your use.

All four paths feed the same `GamePanel` song, clip, waveform and export code. The preview parser lives in
`src/preview.ts`, tab capture in `src/capture.ts`, Archive search in `src/archive.ts`, and the helper in
`scripts/audio-helper.mjs`. `npm run sourcetest` checks the preview and Archive parsing (including oEmbed searches and
file selection) headlessly. `npm run helpertest` starts the helper with `scripts/fake-ytdlp.mjs` and checks a real
successful `/audio` stream, its CORS header and its rejection of requests without a local Origin. You are still
responsible for the rights to anything you publish.

## How it works

1. **Bake the race** (`src/sim.ts`, `src/course.ts`). A seeded Matter.js simulation runs the whole race up front
   at a fixed 60 fps and records every marble's position, plus *who leads on each frame* and a smoothed camera
   track. Same seed, same race. The course is a seeded run of sections — peg fields, zigzags, funnels, bumper
   clusters, windmills (crossed bars turning over a hub), sliding gates that sweep side to side and launch pads that
   give a marble back more speed than it landed with — so a longer clip simply gets more of them. Course length is
   sized to the clip, gravity is tuned so the winner finishes near
   the end, and "Winner" re-rolls seeds until an honest run produces your pick.    The page runs this in a Web Worker (`src/buildWorker.ts`), so a long winner search never freezes the controls; the same functions still run on the main thread for the headless checks. `npm run racetest` holds the race to that contract: the recording shape, the course geometry, the camera track inside the world, determinism, the calibration that lands the winner late in the clip, and the winner search.
2. **Mix the audio** (`src/audio.ts`). An `OfflineAudioContext` plays the song (when there is one) and, for each
   racer that has a voice file, gates that track on only while the racer leads (20 ms crossfades on each overtake).
   With no song, those gated tracks are the whole soundtrack.
3. **Render** (`src/render.ts`). Pure replay of the recording onto a 2D canvas: camera, obstacles, marbles, HUD.
   Loudness of the clip drives a subtle pulse on the background and bumpers.
4. **Export** (`src/encode.ts`). Every frame is drawn to the canvas and encoded with WebCodecs (H.264 + AAC) via
   [Mediabunny](https://mediabunny.dev), then muxed to MP4 and downloaded. Without WebCodecs, the same canvas and
   mix are recorded in real time with MediaRecorder to WebM instead. The encoder is its own chunk, fetched on the
   first **Export** click: each page's export handler is one `saveClip` call in `src/exportSupport.ts`, which owns the
   progress bar, the download and the lazy `import('./encode')`, so browsing a game or building a clip never loads
   the muxer. `npm test` clicks Export once in a headless browser and fails if the encoder arrived any earlier, then builds the
   site and checks that no page references the encoder chunk.

Because the race is recorded before anything plays, audio, preview and export can never drift apart.

`npm run exporttest` opens `/exportcheck.html` in headless Chrome or Edge (through the installed browser, not a
downloaded one) and exports a deterministic clip through the production path. It then decodes the MP4 and the WebM
fallback back with Mediabunny and checks their duration, 180×320 video, frame count, moving-bar pixels, and audio
length, level and 440 Hz pitch. It also bakes a real 4-second Rush clip, mixes its soundtrack, exports it, and holds
the file against the preview it came from: the decoded frames must match the renderer's own frames pixel for pixel,
and the AAC track must be the same mix at the same level in the same 440 Hz. Set `CHROME_PATH` if Chrome or Edge is
installed somewhere unusual.

Builds are non-blocking: the pages show attempt progress in the existing progress bar, keep the previous build while
the new one runs, and expose a **Cancel** button that terminates the worker immediately. `npm run buildcheck` opens
`/buildcheck.html` and runs every game twice with the same options — once on the main thread and once through the
worker — then compares positions, leaders, events, levels and camera tracks exactly. It also starts a long build,
cancels it, and checks that a fresh worker can build again.

`npm run catchsoundcheck` drives `/hotmic.html` in headless Chrome or Edge and builds a 15 s clip twice — once on a
plain song and once with a character voice on every dancer — with **Catch sound** unticked. It records the buffer the
page hands to the `AudioContext` and decodes the exported MP4 back, then compares the quietest 100 ms window with the
median: a deep dip is the catch duck, and the duck is the same `stopForCuts` call that writes the needle scratch, so an
untouched profile means neither happened. Ticking the box afterwards must bring the duck back, which keeps the check
from passing by measuring nothing, and the seed, the winner, the build state and the final frame must be unchanged.
It uses a generated 120 BPM bed and generated voice tracks, so it needs no audio files.

## Character library

**Add from library** opens a searchable picker. Each character is a name, colour, optional face image,
optional voice track and voice preset, saved in your browser (IndexedDB), so you build it once and reuse it.
The race board is saved too — names, colours, presets, each racer's voice level and (in Mic Clash) their chosen
power — so the racers you added are still there after a reload; their faces and voices come back from the character
they belong to. New installs start with twelve plain
colour characters. Nothing is synced or uploaded; clearing site data clears the library.

A preset picked on a racer is a **per-race override**: it applies immediately, and the picker says when it
differs from the character's saved preset, with a **Save as …'s preset** button to make it the default. The
eight starters are the library's built-in characters, so their saved presets come back on reload.

Chorus Arcade cannot offer a catalogue of ready-made AI voices: those come from hosted services that generate them
on their servers. You bring the audio, the library just remembers it.

## Subtitles

Paste synced lyrics in LRC format (or load a `.lrc` file) in the Lyrics section. Lines look like
`[00:12.30] First line`. The current line shows at the bottom and fills in between its timestamp and the next
one. **Shift** nudges everything earlier or later, and updates live. Lyrics are re-timed to your chosen clip
automatically. Parsing lives in `src/subs.ts` (check it with `npx tsx scripts/subtest.ts`).

**Find lyrics** asks [LRCLIB](https://lrclib.net) for the song: it searches by the on-screen title, plus the artist
when the song came from iTunes or the Internet Archive, lists the matches with their timings and drops the one you
pick into the box. LRCLIB is a community database with no key; nothing is uploaded, only the title is searched, and
records without LRC timings are listed but disabled because the app places lyrics by timestamp. Transcription from
the audio itself (speech-to-text with word times) is still on the roadmap: singing transcribes badly and the models
are large, so timed lyrics come from the database or an `.lrc` file first.

## Voices

The "leader sings" effect usually needs one aligned track per racer: the same song, same timing, sung in that
racer's voice. Chorus Arcade does not generate voices. Options for making them:

- Make AI covers elsewhere (hosted voice-cover sites, or local tools such as RVC / Applio), export each, and load them all at once with **Load voices**: each file is assigned to the racer whose name is in its file name (`Ruby.wav`, `Ruby_cover.mp3`, or `song - Ruby.wav`). Anything that matches no racer is listed so you can rename it or load it from that racer's **Voice** button, which lists the voices already saved in your library (with a file chooser for a one-off track).
- Use vocal-only stems over the song and set **Song volume** to your taste so the instrumental stays constant.
- Use no voices at all: the song just plays and the visuals still work.
- Skip the song entirely and use the voices as the songs (see *Voices only, no song* above).

Once a race is built, setting or changing a racer's voice re-mixes the current clip and plays it immediately: no
second **Build race** needed to audition takes. A racer's level and **Song volume** work the same way — release
the slider and the built clip re-mixes.

### Per-racer volume

Every racer has a level slider under its row, 0–100% by default 100%. It scales only that racer's own track — the
song and the other racers stay where they are — which is what you want for takes recorded at very different
levels, or for a character that should sit behind the lead. The level is saved with the race board, so it survives a
reload, and it is capped at 100% so no voice adds gain on top of what was recorded. Since a full-scale take over
a full-scale song still adds up, the mixer also finishes with one cheap peak pass (`limitPeak` in
`src/audio.ts`): if the finished mix would go over −0.3 dBFS it turns the whole mix down by exactly that much,
no compression and no distortion, so both the preview and the exported MP4 stay under full scale with the
song-to-voice balance unchanged. **Hear it · 3 s** auditions at the racer's current level, so the preview follows
the slider. Adding or removing a racer invalidates the built clip — the
next level change says so rather than mixing the old race against the new board; build again to hear it.

### Voices only, no song

You do not have to add a song. Leave the Song section empty and each racer's **Voice** file becomes that racer's
song: only the leading marble's track is audible, and it hands over on overtakes, so different characters can be
completely different songs. The clip length comes from **Clip length**, capped at the longest track, and
**Starts at** scrubs every racer's own track (bounded by the longest one), so you can cut the clip from the
chorus instead of the intro. The waveform strip then shows the longest racer's track (the song's own shape
takes over as soon as there is a song), with the clip window highlighted over it, and the background pulse
follows the mixed voices instead of a song. These tracks do not need to be aligned with anything — any audio works.

### Built-in voice presets

A racer's **Voice** picker also lists six built-in voices: **Clean**, **Chipmunk**, **Deep**, **Robot** (ring modulation),
**Radio** and **Phone** (band-limiting plus soft saturation). They run entirely in the browser and are applied to that
racer's track inside the mixer, and to the song while that racer leads, so one recorded cover gives several clearly
different characters. The pitch shift is
done by resampling in overlapping grains, which moves pitch without changing length, so every preset stays exactly in
time with the song and the leader hand-offs are unaffected. Pick the same take for three racers and give each a
different preset. A racer's preset processes their voice track and takes over the song while they hold the mic, so a
character with no voice track still changes the soundtrack while they lead; Clean leaves the take as recorded and uses
the song's own effect. The Song section has its own **Voice effect on the song** picker: it runs the backing track (a
30-second preview, a file, or a direct link) through the same six presets as the fallback for a Clean mic holder, so a
whole track can be pitched or narrowed when the lead has no effect of their own. It
shifts pitch without changing length, so the clip, the race and the export stay in sync, and Clean is the default. With
no song loaded the picker is disabled and says why: it processes the song, so there is nothing for it to change until
one is loaded. **Hear it · 3 s** plays a
few seconds of that racer's take — or, when they have no voice track, the song — through the effect their lead will
actually use, including the song's own effect for a Clean character, and at the racer's current level, so a preset can
be judged before building. `src/presets.ts` holds the
table and the shifter (`npm run presettest`).

Make sure you have the rights to the songs and voices you use. Cloned voices of real people are a legal and
ethical minefield; platforms also take down uploads that use songs you don't have rights to.

## Roadmap

- [x] An arcade shelf, so more games share the mixer, renderer and exporter
- [x] Onbeat: a one-button runner charted from the song's beat grid
- [x] Seeded level design, autoplay and winner rigging for Onbeat
- [x] Mic Clash: a free-for-all ring where weapons land on the beat and the mic is the prize
- [x] Hot Mic: musical chairs where the music catches the mic holder and the last one holding it sings
- [x] Rush: a bullet-heaven arena where everything spawns on the beat
- [x] One shared customisation panel (`src/gameui.ts`) that every game gets
- [x] Move the marble race onto the shared panel
- [x] A deterministic browser export check (MP4 and real-time WebM fallback) that decodes video and audio back
- [x] Move baking and winner searching into a Web Worker with real progress, Cancel and a main-vs-worker check
- [ ] More formats: Musical Path, Loop Path, Marble Drop (the renderer and mixer are format-agnostic: a format
      only needs to produce a `Race`-shaped recording with a `leader` track)
- [ ] Lyric timing straight from the audio (in-browser speech-to-text with word timestamps; heavy model download,
      and singing is hard to transcribe, so timed lyrics come from LRCLIB or an `.lrc` file first)
- [ ] Beat-synced obstacles from onset detection
- [ ] Course themes and per-racer trails
- [ ] Optional local voice conversion pipeline

## Layout

```
src/recording.ts what every game bakes: positions, who sings, who won
src/buildWorker.ts  the worker: dispatches every game's bake and winner search
src/buildClient.ts  typed worker jobs, progress forwarding and cancel-by-terminate
src/buildProgress.ts shared progress shape
src/buildTypes.ts   worker request/result protocol
src/games.ts    the arcade shelf's game list
src/support.ts  the support page's tip list (paste the donation URLs here)
src/hub.ts      the shelf page
src/gameui.ts   the shared customisation panel: song, clip, lyrics, lineup, seed, winner
src/beat.ts     beat detection from the loudness envelope, re-fitted every four bars
src/onbeat.ts   Onbeat's chart and run simulation
src/renderOnbeat.ts  Onbeat's canvas renderer
src/onbeatMain.ts    the Onbeat page
src/clash.ts    Mic Clash's ring simulation and weapon mix
src/renderClash.ts   Mic Clash's canvas renderer
src/clashMain.ts     the Mic Clash page
src/hotmic.ts   Hot Mic's circle, mic hand-offs and catches
src/renderHotMic.ts  Hot Mic's club renderer
src/hotmicAudio.ts   the optional catch sound: ducked song and needle scratch
src/catchsoundprobe.ts  loudness measurement for the Catch sound check
src/hotmicMain.ts    the Hot Mic page
src/rush.ts     Rush's arena: beat-driven spawns, auto-fire, hearts and the mic relay
src/renderRush.ts    Rush's canvas renderer
src/rushMain.ts      the Rush page
src/lyrics.ts   LRCLIB lyrics lookup (Find lyrics)
src/course.ts   obstacle generation
src/sim.ts      physics bake, calibration, winner rigging
src/audio.ts    decode, waveform, loudness, leader-gated mix
src/presets.ts  built-in voice presets and the grain pitch shifter
src/library.ts  saved characters (IndexedDB)
src/bulk.ts     file name -> racer matching for Load voices
src/link.ts     song-link parsing: https default, platform detection, file names
src/preview.ts  YouTube/Spotify oEmbed -> iTunes search -> 30-second preview
src/capture.ts  tab/system audio capture into an AudioBuffer
src/archive.ts  Internet Archive audio search
scripts/audio-helper.mjs  localhost yt-dlp bridge (npm run audio-helper)
scripts/fake-ytdlp.mjs    fake downloader used by npm run helpertest
scripts/helpertest.ts     helper health and successful-stream test
scripts/rushtest.ts       Rush's arena, hearts, determinism and rigging check
src/subs.ts     LRC parsing and clip re-timing
src/render.ts   canvas renderer
src/encode.ts   MP4 export and WebM fallback, loaded on the first Export click
src/exportSupport.ts  the export flow: button label, progress, download; loads the encoder on demand
src/exportcheck.ts  deterministic export check (MP4 + WebM)
exportcheck.html    dev-only page that runs the export check
src/buildcheck.ts   worker-vs-main determinism check
buildcheck.html     dev-only page that runs the build check
src/main.ts     the Marble Race page
scripts/exportcheck.mjs  headless Chrome/Edge export check (npm run exporttest)
scripts/buildcheck.mjs   headless Chrome/Edge determinism check (npm run buildcheck)
scripts/catchsoundcheck.mjs  headless Catch sound check (npm run catchsoundcheck)
scripts/        headless checks (npm run simtest, npm run racetest, npm run linktest, npm run presettest, npm run beattest,
                npm run onbeattest, npm run clashtest, npm run hotmictest, npm run exporttest, npm run buildcheck,
                npm run catchsoundcheck, npm run sourcetest, npm run helpertest, npm run frames)
```
