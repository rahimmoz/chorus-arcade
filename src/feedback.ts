import './feedback.css';

const BUG_LINK = 'https://github.com/rahimmoz/marblecut/issues/new?template=bug_report.yml';
const IDEA_LINK = 'https://github.com/rahimmoz/marblecut/issues/new?template=feature_request.yml';

function pageDetails(): string {
  return [
    `Page: ${location.href}`,
    `Browser: ${navigator.userAgent}`,
    `Viewport: ${innerWidth}x${innerHeight}`,
  ].join('\n');
}

/**
 * One feedback control for every page: a floating button where there is room, and a footer button on a game page,
 * where the fixed action bar owns the bottom of the screen. The dialog only links to GitHub and copies the page
 * details locally, so the no-server, no-analytics promise holds.
 */
export function mountFeedback(): void {
  if (document.querySelector('.feedback-dialog')) return;

  const dialog = document.createElement('dialog');
  dialog.className = 'feedback-dialog';
  dialog.id = 'feedbackDialog';
  dialog.setAttribute('aria-labelledby', 'feedbackTitle');
  dialog.innerHTML = `
    <div class="feedback-head">
      <div>
        <p class="feedback-kicker">No account on MarbleCut</p>
        <h2 id="feedbackTitle">Send feedback</h2>
      </div>
      <button type="button" class="feedback-close" aria-label="Close feedback">×</button>
    </div>
    <p class="feedback-lede">Found a bug or have an idea? Open an issue on GitHub. It is free, public, and this page
      sends nothing.</p>
    <div class="feedback-options">
      <a class="feedback-option" href="${BUG_LINK}" target="_blank" rel="noopener">
        <span class="feedback-emoji" aria-hidden="true">🐞</span>
        <span><strong>Report a bug</strong><small>Something broke, looked wrong, or confused you</small></span>
      </a>
      <a class="feedback-option" href="${IDEA_LINK}" target="_blank" rel="noopener">
        <span class="feedback-emoji" aria-hidden="true">💡</span>
        <span><strong>Suggest a game or feature</strong><small>A format, a control, a way to make it easier</small></span>
      </a>
    </div>
    <div class="feedback-copy-row">
      <button type="button" class="feedback-copy">Copy page details</button>
      <span class="feedback-copied" role="status" aria-live="polite"></span>
    </div>
    <pre class="feedback-debug" hidden></pre>
    <p class="feedback-note">GitHub needs a free account to post. You can also
      <a href="./support.html">visit the support page</a>. MarbleCut has no server and collects nothing.</p>
  `;

  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.setAttribute('aria-haspopup', 'dialog');
  trigger.setAttribute('aria-controls', 'feedbackDialog');

  const footer = document.querySelector('.site-foot');
  if (document.querySelector('.stagebar') && footer) {
    // A game page already has a fixed action bar at the bottom of a phone, so its feedback control lives in the
    // footer instead of floating over the stage.
    trigger.className = 'feedback-foot';
    trigger.innerHTML = '<span aria-hidden="true">💬</span> Feedback';
    footer.append(trigger);
  } else {
    trigger.className = 'feedback-fab';
    trigger.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h16v12H8l-4 4V4Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg><span>Feedback</span>';
    document.body.append(trigger);
  }
  document.body.append(dialog);

  const copied = dialog.querySelector<HTMLElement>('.feedback-copied')!;
  const debug = dialog.querySelector<HTMLPreElement>('.feedback-debug')!;
  const reset = (): void => {
    copied.textContent = '';
    debug.hidden = true;
    debug.textContent = '';
  };

  trigger.addEventListener('click', () => {
    reset();
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  });
  dialog.querySelector('.feedback-close')?.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', reset);
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
  dialog.querySelector('.feedback-copy')?.addEventListener('click', async () => {
    const details = pageDetails();
    try {
      await navigator.clipboard.writeText(details);
      copied.textContent = 'Copied — paste it into the issue.';
      setTimeout(() => { if (copied.textContent?.startsWith('Copied')) copied.textContent = ''; }, 5000);
    } catch {
      debug.hidden = false;
      debug.textContent = details;
      copied.textContent = 'Copy the details below.';
    }
  });
}
