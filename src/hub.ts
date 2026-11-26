import '@fontsource-variable/bricolage-grotesque';
import './hub.css';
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
const tipsCta = document.getElementById('tipsCta');
const tipsCtaLinks = document.getElementById('tipsCtaLinks');
if (tipsCta && tipsCtaLinks && LIVE_TIPS.length > 0) {
  for (const tip of LIVE_TIPS) {
    const link = document.createElement('a');
    link.href = tip.url;
    link.rel = 'noopener';
    link.target = '_blank';
    link.textContent = `Tip on ${tip.name}`;
    tipsCtaLinks.append(link);
  }
  tipsCta.hidden = false;
}
