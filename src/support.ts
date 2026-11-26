import '@fontsource-variable/bricolage-grotesque';
import './hub.css';
import './support.css';

/**
 * The ways to tip. Each one is a plain link: no backend, no accounts for players, no cut taken by the arcade.
 * Paste the real page into `url` once the account exists (for example `https://ko-fi.com/yourname`). Only tips with a
 * URL are listed, so the page never shows a card that goes nowhere.
 */
const TIPS = [
  { name: 'Ko-fi', pitch: 'One-off tips; donors need no account.', url: 'https://ko-fi.com/marblecut' },
  { name: 'Buy Me a Coffee', pitch: 'One-off tips, and memberships if you want them.', url: 'https://buymeacoffee.com/marblecut' },
  { name: 'Liberapay', pitch: 'Recurring support with no platform cut.', url: '' },
  { name: 'GitHub Sponsors', pitch: 'Recurring support through GitHub.', url: '' },
];

const list = document.getElementById('tips')!;
const live = TIPS.filter((tip) => tip.url);
document.getElementById('noTips')!.hidden = live.length > 0;

for (const tip of live) {
  const item = document.createElement('li');
  item.className = 'tip';

  const name = document.createElement('strong');
  name.textContent = tip.name;
  const pitch = document.createElement('span');
  pitch.className = 'pitch';
  pitch.textContent = tip.pitch;
  item.append(name, pitch);

  const link = document.createElement('a');
  link.className = 'go';
  link.href = tip.url;
  link.rel = 'noopener';
  link.target = '_blank';
  link.textContent = `Tip on ${tip.name}`;
  item.append(link);

  list.append(item);
}
