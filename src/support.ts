import '@fontsource-variable/bricolage-grotesque';
import './hub.css';
import './support.css';
import { mountFeedback } from './feedback';
import { LIVE_TIPS } from './tips';

const list = document.getElementById('tips')!;
document.getElementById('noTips')!.hidden = LIVE_TIPS.length > 0;

for (const tip of LIVE_TIPS) {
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

mountFeedback();
