/**
 * The Support page's contract, shared by every check that opens it. The tip list has to be in one of two honest
 * states — cards that are all real https links, or the empty note — and the page has to offer a way back to the
 * shelf. A typo in `src/support.ts` shows up here as a missing element, a dead card or a console error.
 */
export async function checkSupportPage(page, check) {
  try {
    await page.waitForFunction(() => {
      const cards = document.querySelectorAll('#tips li').length;
      return cards > 0 || !document.getElementById('noTips')?.hidden;
    }, undefined, { timeout: 15000 });
  } catch {
    throw new Error('the Support page never rendered its tip list or its empty note: src/support.ts did not run, or its'
      + ' element ids no longer match support.html');
  }

  const tips = await page.evaluate(() => ({
    cards: [...document.querySelectorAll('#tips li')].map((li) => ({
      name: li.querySelector('strong')?.textContent?.trim() ?? '',
      href: li.querySelector('a')?.getAttribute('href') ?? '',
    })),
    empty: !document.getElementById('noTips')?.hidden,
    back: document.querySelector('a.back')?.getAttribute('href') ?? '',
  }));

  check(tips.cards.length > 0 || tips.empty, 'the Support page shows neither a tip nor its empty note');
  for (const card of tips.cards) {
    check(card.name.length > 0, 'a Support tip has no name');
    check(/^https:\/\//.test(card.href), `the ${card.name} tip is not an https link (${card.href})`);
  }
  check(tips.back.endsWith('index.html'), 'the Support page has no way back to the shelf');
  return tips;
}
