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

  const steps: TourStep[] = [
    {
      target: sections[0],
      title: 'Start with a song',
      body: 'Type a song name and press Load for a 30-second preview, or drop in a file. The waveform and Starts at choose the section. Nothing is uploaded.',
    },
    {
      target: sections[1],
      title: 'Cast the lineup',
      body: 'Rename each racer, pick a colour and a face, or add preset characters. Voices are optional — a song on its own is enough.',
    },
    {
      target: sections[2],
      title: 'Tune the run',
      body: 'Choose a winner and a seed, or leave New seed every build on. The controls that belong to this game show up here too.',
    },
    {
      target: sections[3],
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
    const pad = 7, margin = 14, gap = 10;
    const spotTop = Math.max(pad, Math.min(innerHeight - pad - 24, rect.top - pad));
    const spotLeft = Math.max(pad, Math.min(innerWidth - pad - 24, rect.left - pad));
    const spotWidth = Math.max(0, Math.min(innerWidth - spotLeft - pad, rect.width + pad * 2));
    const spotHeight = Math.max(0, Math.min(innerHeight - spotTop - pad, rect.height + pad * 2));
    spot.style.cssText = `top:${spotTop}px;left:${spotLeft}px;width:${spotWidth}px;height:${spotHeight}px;`;

    const tipWidth = tip.offsetWidth;
    const tipHeight = tip.offsetHeight;
    const left = Math.max(margin, Math.min(rect.left, innerWidth - tipWidth - margin));
    let top: number;
    if (rect.bottom + gap + tipHeight <= innerHeight - margin) top = rect.bottom + gap;
    else if (rect.top - gap - tipHeight >= margin) top = rect.top - gap - tipHeight;
    else top = Math.max(margin, innerHeight - tipHeight - margin);
    tip.style.left = `${left}px`;
    tip.style.top = `${top}px`;
  }

  function show(): void {
    const step = steps[index];
    title.textContent = step.title;
    body.textContent = step.body;
    count.textContent = `Step ${index + 1} of ${steps.length}`;
    progress.style.width = `${((index + 1) / steps.length) * 100}%`;
    prev.disabled = index === 0;
    next.textContent = index === steps.length - 1 ? 'Done' : 'Next';
    step.target.scrollIntoView({ block: 'center', inline: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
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
