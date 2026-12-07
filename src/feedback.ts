import './feedback.css';

const BUG_LINK = 'https://github.com/rahimmoz/chorus-arcade/issues/new?template=bug_report.yml';
const IDEA_LINK = 'https://github.com/rahimmoz/chorus-arcade/issues/new?template=feature_request.yml';

// Set this to a public role address (not a personal inbox) to turn on the one-click email path. It is deliberately
// blank so the site never invents or scrapes an address; copying a complete note works without it.
const FEEDBACK_EMAIL = '';

type FeedbackKind = 'bug' | 'idea';

function pageDetails(): string {
  return [
    `Page: ${location.href}`,
    `Browser: ${navigator.userAgent}`,
    `Viewport: ${innerWidth}x${innerHeight}`,
  ].join('\n');
}

/**
 * One feedback control for every page: a floating button where there is room, and a footer button on a game page,
 * where the fixed action bar owns the bottom of the screen. The dialog composes a note locally and only copies it or
 * opens an external destination when the person chooses; the page still sends nothing on its own.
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
        <p class="feedback-kicker">No account on Chorus Arcade</p>
        <h2 id="feedbackTitle">Send feedback</h2>
      </div>
      <button type="button" class="feedback-close" aria-label="Close feedback">×</button>
    </div>
    <p class="feedback-lede">Tell me what broke or what would make the arcade better. Write a note, then copy it to
      send your way — or continue on GitHub. Nothing is sent until you choose.</p>
    <div class="feedback-tabs" role="group" aria-label="Feedback type">
      <button type="button" class="feedback-tab active" data-kind="bug" aria-pressed="true">🐞 Report a bug</button>
      <button type="button" class="feedback-tab" data-kind="idea" aria-pressed="false">💡 Suggest an idea</button>
    </div>
    <label class="feedback-field" for="feedbackMessage">Your note</label>
    <textarea id="feedbackMessage" class="feedback-message" rows="4" placeholder="What happened, and what did you expect? If you can, include the steps."></textarea>
    <div class="feedback-copy-row">
      <button type="button" class="feedback-copy">Copy feedback</button>
      <span class="feedback-copied" role="status" aria-live="polite"></span>
    </div>
    <div class="feedback-actions">
      <a class="feedback-github" href="${BUG_LINK}" target="_blank" rel="noopener">Continue on GitHub (optional) →</a>
      <span class="feedback-email-wrap" hidden><a class="feedback-email" href="#">Send by email</a></span>
    </div>
    <pre class="feedback-debug" hidden></pre>
    <p class="feedback-note">Page details are added to the copy. GitHub needs a free account; copying never does.
      Chorus Arcade has no server and collects nothing.</p>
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
  const message = dialog.querySelector<HTMLTextAreaElement>('.feedback-message')!;
  const github = dialog.querySelector<HTMLAnchorElement>('.feedback-github')!;
  const copy = dialog.querySelector<HTMLButtonElement>('.feedback-copy')!;
  const tabs = [...dialog.querySelectorAll<HTMLButtonElement>('.feedback-tab')];
  let kind: FeedbackKind = 'bug';
  let email: HTMLAnchorElement | null = null;

  const noteText = (): string => {
    const body = message.value.trim();
    return [
      kind === 'bug' ? 'A Chorus Arcade bug report' : 'A Chorus Arcade suggestion',
      pageDetails(),
      '',
      body || '(No note yet.)',
    ].join('\n');
  };

  const syncEmail = (): void => {
    if (!email) return;
    const subject = kind === 'bug' ? 'Chorus Arcade bug report' : 'Chorus Arcade suggestion';
    email.href = `mailto:${FEEDBACK_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(noteText())}`;
  };

  const setKind = (next: FeedbackKind): void => {
    kind = next;
    for (const tab of tabs) {
      const active = tab.dataset.kind === next;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-pressed', String(active));
    }
    github.href = next === 'bug' ? BUG_LINK : IDEA_LINK;
    github.title = 'Copy your note first, then paste it into the issue form.';
    message.placeholder = next === 'bug'
      ? 'What happened, and what did you expect? If you can, include the steps.'
      : 'What would you like to see, and what would it help with?';
    syncEmail();
  };

  const reset = (): void => {
    copied.textContent = '';
    debug.hidden = true;
    debug.textContent = '';
  };

  if (FEEDBACK_EMAIL) {
    const wrap = dialog.querySelector<HTMLElement>('.feedback-email-wrap')!;
    wrap.hidden = false;
    email = wrap.querySelector<HTMLAnchorElement>('.feedback-email')!;
    email.addEventListener('click', (event) => {
      if (message.value.trim()) return;
      event.preventDefault();
      copied.textContent = 'Write a note first.';
      message.focus();
    });
    message.addEventListener('input', syncEmail);
    syncEmail();
  }

  for (const tab of tabs) {
    tab.addEventListener('click', () => setKind(tab.dataset.kind === 'idea' ? 'idea' : 'bug'));
  }
  setKind('bug');

  trigger.addEventListener('click', () => {
    reset();
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
    message.focus();
  });
  dialog.querySelector('.feedback-close')?.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', reset);
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
  copy.addEventListener('click', async () => {
    if (!message.value.trim()) {
      copied.textContent = 'Write a note first.';
      message.focus();
      return;
    }
    const text = noteText();
    try {
      await navigator.clipboard.writeText(text);
      copied.textContent = 'Copied — paste it wherever you send it.';
      window.setTimeout(() => { if (copied.textContent?.startsWith('Copied')) copied.textContent = ''; }, 5000);
    } catch {
      debug.hidden = false;
      debug.textContent = text;
      copied.textContent = 'Copy the details below.';
    }
  });
}
