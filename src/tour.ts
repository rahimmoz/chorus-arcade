import './tour.css';

interface TourStep {
  target: HTMLElement;
  title: string;
  body: string;
}

const reducedMotion = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * An optional coach-mark tour over the real panel. It never writes a setting and never opens on its own: a click on
 * "Take the 60-second tour" is the only way in, so it is useful on a first visit and invisible when it is not wanted.
 */
export function mountTour(panel: HTMLElement): void {
  const found = panel.querySelector<HTMLButtonElement>('#tourOpen');
  if (!found) return;
  const trigger = found;
  const sections = [...panel.querySelectorAll<HTMLElement>(':scope > section')];
  const actions = document.querySelector<HTMLElement>('.stagebar .actions')
    ?? document.querySelector<HTMLElement>('.stage .actions');
  if (sections.length < 4 || !actions) return;

  // Point at the control each step is talking about, not the whole tall section. A small target leaves the tip a
  // place to sit beside or above it, instead of forcing the card over the controls it is explaining.
  const songTarget = sections[0].querySelector<HTMLElement>('.row.url') ?? sections[0];
  const racerTarget = sections[1].querySelector<HTMLElement>('#racers li') ?? sections[1];
  const runTarget = sections[2].querySelector<HTMLElement>('.row') ?? sections[2];
  const lyricTarget = sections[3].querySelector<HTMLElement>('#lrc') ?? sections[3];

  const steps: TourStep[] = [
    {
      target: songTarget,
      title: 'Start with a song',
      body: 'Type a song name and press Load for a 30-second preview, or drop in a file. The waveform and Starts at choose the section. Nothing is uploaded.',
    },
    {
      target: racerTarget,
      title: 'Cast the lineup',
      body: 'Rename each racer, pick a colour and a face, or add preset characters. Voices are optional — a song on its own is enough.',
    },
    {
      target: runTarget,
      title: 'Tune the run',
      body: 'Choose a winner and a seed, or leave New seed every build on. The controls that belong to this game show up here too.',
    },
    {
      target: lyricTarget,
      title: 'Lyrics are optional',
      body: 'Paste timed lyrics or use Find lyrics. They are re-timed to the clip, so you can skip this section entirely.',
    },
    {
      target: actions,
      title: 'Build, then export',
      body: 'Press the build button to make the preview, then Export to download a vertical 1080×1920 clip. No account and no watermark.',
    },
  ];

  const layer = document.createElement('div');
  layer.className = 'tour-layer';
  layer.id = 'tourLayer';
  layer.hidden = true;
  layer.innerHTML = `
    <div class="tour-spot" aria-hidden="true"></div>
    <div class="tour-tip" role="dialog" aria-modal="true" aria-labelledby="tourTitle" aria-describedby="tourBody" tabindex="-1">
      <p class="tour-kicker">Quick tour · <span class="tour-count"></span></p>
      <h2 id="tourTitle"></h2>
      <p id="tourBody"></p>
      <div class="tour-progress" aria-hidden="true"><span></span></div>
      <div class="tour-actions">
        <button type="button" class="tour-skip">Skip tour</button>
        <div class="tour-nav">
          <button type="button" class="tour-prev">Back</button>
          <button type="button" class="tour-next">Next</button>
        </div>
      </div>
      <p class="tour-guide"><a href="./how-to-make-a-marble-race-video.html">Prefer screenshots? Read the full guide →</a></p>
    </div>`;
  document.body.append(layer);

  const spot = layer.querySelector<HTMLElement>('.tour-spot')!;
  const tip = layer.querySelector<HTMLElement>('.tour-tip')!;
  const title = layer.querySelector<HTMLElement>('#tourTitle')!;
  const body = layer.querySelector<HTMLElement>('#tourBody')!;
  const count = layer.querySelector<HTMLElement>('.tour-count')!;
  const progress = layer.querySelector<HTMLElement>('.tour-progress span')!;
  const prev = layer.querySelector<HTMLButtonElement>('.tour-prev')!;
  const next = layer.querySelector<HTMLButtonElement>('.tour-next')!;
  let index = 0;
  let previous: HTMLElement | null = null;

  function position(): void {
    if (layer.hidden) return;
    const rect = steps[index].target.getBoundingClientRect();
    const pad = 7, margin = 12, gap = 12;
    const viewportW = document.documentElement.clientWidth;
    const viewportH = window.innerHeight;
    const spotTop = Math.max(4, Math.min(viewportH - 4 - 28, rect.top - pad));
    const spotLeft = Math.max(4, Math.min(viewportW - 4 - 28, rect.left - pad));
    const spotWidth = Math.max(0, Math.min(viewportW - spotLeft - 4, rect.width + pad * 2));
    const spotHeight = Math.max(0, Math.min(viewportH - spotTop - 4, rect.height + pad * 2));
    const spotRight = spotLeft + spotWidth;
    const spotBottom = spotTop + spotHeight;
    spot.style.cssText = `top:${spotTop}px;left:${spotLeft}px;width:${spotWidth}px;height:${spotHeight}px;`;

    // Reset every inline placement and the sheet classes, so the next step starts from the CSS defaults.
    tip.classList.remove('tour-tip--sheet', 'tour-tip--top', 'tour-tip--bottom');
    tip.style.left = '';
    tip.style.right = '';
    tip.style.top = '';
    tip.style.bottom = '';
    tip.style.maxHeight = '';
    const tipWidth = tip.offsetWidth;
    let tipHeight = tip.offsetHeight;

    // With a side-by-side layout, prefer the dark stage: the card then covers neither the panel nor the target.
    if (viewportW > 900) {
      const rightSpace = viewportW - spotRight - margin;
      const leftSpace = spotLeft - margin;
      const preferRight = rightSpace >= tipWidth && (rightSpace >= leftSpace || spotLeft < viewportW / 2);
      if (preferRight) {
        tip.style.left = `${spotRight + gap}px`;
        tip.style.top = `${Math.max(margin, Math.min(viewportH - tipHeight - margin, spotTop))}px`;
        return;
      }
      if (leftSpace >= tipWidth) {
        tip.style.left = `${spotLeft - gap - tipWidth}px`;
        tip.style.top = `${Math.max(margin, Math.min(viewportH - tipHeight - margin, spotTop))}px`;
        return;
      }
      const below = spotBottom + gap;
      const above = spotTop - gap - tipHeight;
      if (below + tipHeight <= viewportH - margin) {
        tip.style.left = `${Math.max(margin, Math.min(viewportW - tipWidth - margin, spotLeft))}px`;
        tip.style.top = `${below}px`;
        return;
      }
      if (above >= margin) {
        tip.style.left = `${Math.max(margin, Math.min(viewportW - tipWidth - margin, spotLeft))}px`;
        tip.style.top = `${above}px`;
        return;
      }
    }

    // Narrow, or no side room: a compact sheet. Choose the side with more room and cap the sheet to that room, so a
    // wrapped target row on a short screen cannot end up under the card. The extra content scrolls inside the sheet.
    const topRoom = spotTop - gap - margin;
    const bottomRoom = viewportH - spotBottom - gap - margin;
    const topSheet = index === steps.length - 1 ? topRoom >= bottomRoom : topRoom > bottomRoom;
    tip.classList.add('tour-tip--sheet', topSheet ? 'tour-tip--top' : 'tour-tip--bottom');
    tipHeight = tip.offsetHeight;
    tip.style.maxHeight = `${Math.max(96, Math.min(tipHeight, topSheet ? topRoom : bottomRoom))}px`;

    // If a very short screen still makes the sheet touch the target, try the other side once.
    const tipBox = tip.getBoundingClientRect();
    const spotBox = spot.getBoundingClientRect();
    const overlap = !(tipBox.right <= spotBox.left || tipBox.left >= spotBox.right || tipBox.bottom <= spotBox.top || tipBox.top >= spotBox.bottom);
    if (overlap) {
      tip.classList.toggle('tour-tip--top', !topSheet);
      tip.classList.toggle('tour-tip--bottom', topSheet);
    }
  }

  function show(): void {
    const step = steps[index];
    title.textContent = step.title;
    body.textContent = step.body;
    count.textContent = `Step ${index + 1} of ${steps.length}`;
    progress.style.width = `${((index + 1) / steps.length) * 100}%`;
    prev.disabled = index === 0;
    next.textContent = index === steps.length - 1 ? 'Done' : 'Next';
    tip.scrollTop = 0;
    // Park the target at the top (or the action bar at the bottom on the last step). The card then owns the rest of
    // the viewport and can show its full text without ever sitting on the control it is describing.
    step.target.scrollIntoView({
      block: index === steps.length - 1 ? 'end' : 'start',
      inline: 'nearest',
      behavior: reducedMotion() ? 'auto' : 'smooth',
    });
    window.setTimeout(position, reducedMotion() ? 0 : 280);
    position();
    tip.focus({ preventScroll: true });
  }

  function close(): void {
    if (layer.hidden) return;
    layer.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    window.removeEventListener('resize', position);
    window.removeEventListener('scroll', position, true);
    window.removeEventListener('keydown', onKey);
    (previous ?? trigger).focus();
    previous = null;
  }

  function go(delta: number): void {
    const target = index + delta;
    if (target < 0) return;
    if (target >= steps.length) { close(); return; }
    index = target;
    show();
  }

  function onKey(event: KeyboardEvent): void {
    if (layer.hidden) return;
    if (event.key === 'Escape') { event.preventDefault(); close(); return; }
    if (event.key === 'ArrowRight') { event.preventDefault(); go(1); return; }
    if (event.key === 'ArrowLeft') { event.preventDefault(); go(-1); return; }
    if (event.key !== 'Tab') return;
    const focusables = [...tip.querySelectorAll<HTMLElement>('button:not([disabled])')];
    if (!focusables.length) return;
    const first = focusables[0], last = focusables[focusables.length - 1];
    if (document.activeElement === tip) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    } else if (event.shiftKey && document.activeElement === first) {
      event.preventDefault(); last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault(); first.focus();
    }
  }

  function open(): void {
    if (!layer.hidden) return;
    previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    index = 0;
    layer.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    window.addEventListener('keydown', onKey);
    show();
  }

  trigger.setAttribute('aria-haspopup', 'dialog');
  trigger.setAttribute('aria-controls', 'tourLayer');
  trigger.setAttribute('aria-expanded', 'false');
  trigger.addEventListener('click', open);
  layer.querySelector('.tour-skip')?.addEventListener('click', close);
  prev.addEventListener('click', () => go(-1));
  next.addEventListener('click', () => go(1));
}
