import '@fontsource-variable/bricolage-grotesque';
import './hub.css';
import { probedFormat } from './exportSupport';
import { mountFeedback } from './feedback';
import { GAMES } from './games';
import { LIVE_TIPS } from './tips';

/** The shelf: one card per game in the registry. Live games link out, the rest say so instead of pretending. */
const shelf = document.getElementById('shelf')!;

for (const g of GAMES) {
  const live = g.status === 'live';
  const li = document.createElement('li');
  li.className = `card ${g.status}`;

  const tile = document.createElement(live ? 'a' : 'div');
  tile.className = 'thumb';
  tile.dataset.game = g.id;
  if (live) (tile as HTMLAnchorElement).href = g.href;

  const badge = document.createElement('span');
  badge.className = 'badge';
  badge.textContent = live ? 'Play' : 'Soon';

  const label = document.createElement('span');
  label.className = 'label';
  const name = document.createElement('span');
  name.className = 'name';
  name.textContent = g.name;
  const pitch = document.createElement('span');
  pitch.className = 'pitch';
  pitch.textContent = g.pitch;
  label.append(name, pitch);

  tile.append(badge, label);
  li.append(tile);
  shelf.append(li);
}

// The support card under the shelf, built from the Support page's tip list so a real URL is pasted once. With no live
// tip it stays hidden, exactly like the empty note on that page.
const tipsCtaLinks = document.getElementById('tipsCtaLinks')!;
for (const tip of LIVE_TIPS) {
  const link = document.createElement('a');
  link.href = tip.url;
  link.rel = 'noopener';
  link.target = '_blank';
  link.textContent = `Tip on ${tip.name}`;
  tipsCtaLinks.append(link);
}
document.getElementById('tipsCta')!.hidden = LIVE_TIPS.length === 0;

// Tell a visitor up front what their browser can save. The probe is the same one the Export button uses, so the
// landing page cannot promise an MP4 that this browser will hand over as a WebM.
const browserCheck = document.getElementById('browserCheck');
if (browserCheck) {
  void probedFormat().then((format) => {
    browserCheck.textContent = format === 'mp4'
      ? 'This browser can export MP4 — 1080×1920, no watermark.'
      : format === 'webm'
        ? 'This browser has no MP4 encoder, so Export saves a WebM clip in real time. Keep the tab visible.'
        : 'This browser cannot save video. Chrome, Edge or Safari 26+ can; previews still work here.';
  }).catch(() => {
    browserCheck.textContent = 'Browser check unavailable — the games still work.';
  });
}

mountFeedback();
