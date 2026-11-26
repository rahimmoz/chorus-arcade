/**
 * The arcade shelf. Every page listed here is a game that ends in a vertical video where the winner sings; the hub
 * renders this list, so adding a game is one entry plus its page.
 */
export type GameStatus = 'live' | 'soon';

export interface Game {
  id: string;
  name: string;
  /** one line, shown on the card */
  pitch: string;
  /** where the game lives, relative to the hub */
  href: string;
  status: GameStatus;
}

export const GAMES: Game[] = [
  {
    id: 'race',
    name: 'Marble Race',
    pitch: 'Marbles race a course; whoever leads sings.',
    href: './race.html',
    status: 'live',
  },
  {
    id: 'onbeat',
    name: 'Onbeat',
    pitch: 'A one-button runner charted from the song — autoplay it or run it yourself.',
    href: './onbeat.html',
    status: 'live',
  },
  {
    id: 'clash',
    name: 'Mic Clash',
    pitch: 'A ring full of orbs, weapons on the beat, and the mic as the prize.',
    href: './clash.html',
    status: 'live',
  },
  {
    id: 'hotmic',
    name: 'Hot Mic',
    pitch: 'Musical chairs with a mic: the beat passes it, and whoever is holding it when the music stops sits out.',
    href: './hotmic.html',
    status: 'live',
  },
  {
    id: 'rush',
    name: 'Rush',
    pitch: 'A bullet-heaven arena where everything spawns on the beat.',
    href: './rush.html',
    status: 'live',
  },
];
