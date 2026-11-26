/**
 * The ways to tip, shared by the Support page and the shelf's support card, so a real URL is pasted once. Each one is a
 * plain link: no backend, no accounts for players, no cut taken by the arcade. Only tips with a `url` are offered, so
 * neither page ever shows a card that goes nowhere.
 */
export type Tip = { name: string; pitch: string; url: string };

const TIPS: Tip[] = [
  { name: 'Ko-fi', pitch: 'One-off tips; donors need no account.', url: 'https://ko-fi.com/marblecut' },
  { name: 'Buy Me a Coffee', pitch: 'One-off tips, and memberships if you want them.', url: 'https://buymeacoffee.com/marblecut' },
  { name: 'Liberapay', pitch: 'Recurring support with no platform cut.', url: '' },
  { name: 'GitHub Sponsors', pitch: 'Recurring support through GitHub.', url: '' },
];

/** The tips that actually go somewhere. */
export const LIVE_TIPS = TIPS.filter((tip) => tip.url);
