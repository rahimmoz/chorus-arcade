import type { PresetId } from './presets';

/** Your personal character library, kept in this browser's IndexedDB (falls back to memory if unavailable). */
export interface Character {
  id: string;
  name: string;
  color: string;
  face: Blob | null;
  /** optional voice track; remember it belongs to one specific song */
  voice: Blob | null;
  /** built-in voice preset for this character's track; absent means Clean */
  preset?: PresetId;
  builtin?: boolean;
  added: number;
}

/** One row of the race board: enough to put the same racers back after a reload. */
export interface RacerRecord {
  name: string;
  color: string;
  preset: PresetId;
  /** this racer's level in the mix, 1 being the track as recorded; absent on older boards means 1 */
  volume?: number;
  /** the library character this racer came from, if any */
  charId?: string;
  /** Mic Clash only: the power this fighter was given, so a hand-picked roster survives a reload */
  power?: string;
}

// Version 3 adds the board store; the contains() checks make an older database fill in what it is missing.
const DB = 'marblecut', STORE = 'characters', BOARD = 'board', SEEDED = 'marblecut.library.seeded', VERSION = 3;
const BOARD_KEY = 'board';
const mem: Character[] = [];
let boardMem: RacerRecord[] | null = null;

const STARTERS: [string, string][] = [
  ['Ruby', '#ff4d6d'], ['Amber', '#ff9f1c'], ['Sunny', '#ffd166'], ['Teal', '#2ec4b6'], ['Azul', '#3a86ff'], ['Violet', '#8338ec'],
  ['Pinky', '#f72585'], ['Mint', '#06d6a0'], ['Coral', '#e76f51'], ['Sky', '#4cc9f0'], ['Plum', '#b5179e'], ['Lime', '#a7c957'],
];
const defaults = (): Character[] =>
  STARTERS.map(([name, color], i) => ({ id: `builtin-${name.toLowerCase()}`, name, color, face: null, voice: null, builtin: true, added: i }));

const open = () =>
  new Promise<IDBDatabase>((res, rej) => {
    const r = indexedDB.open(DB, VERSION);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(BOARD)) db.createObjectStore(BOARD);
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });

const run = <T,>(db: IDBDatabase, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>, name = STORE) =>
  new Promise<T>((res, rej) => {
    const req = fn(db.transaction(name, mode).objectStore(name));
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });

// Your own characters first (newest first), then the starter colours in their original order.
const order = (a: Character, b: Character) => Number(!!a.builtin) - Number(!!b.builtin) || (a.builtin ? a.added - b.added : b.added - a.added);

export async function listCharacters(): Promise<Character[]> {
  let all: Character[];
  try {
    const db = await open();
    if (!localStorage.getItem(SEEDED)) {
      for (const c of defaults()) await run(db, 'readwrite', (s) => s.put(c));
      localStorage.setItem(SEEDED, '1');
    }
    all = await run(db, 'readonly', (s) => s.getAll());
  } catch {
    if (!mem.length) mem.push(...defaults());
    all = [...mem];
  }
  return all.sort(order);
}

export async function saveCharacter(c: Character): Promise<void> {
  try { await run(await open(), 'readwrite', (s) => s.put(c)); }
  catch { const i = mem.findIndex((m) => m.id === c.id); if (i >= 0) mem[i] = c; else mem.push(c); }
}

export async function deleteCharacter(id: string): Promise<void> {
  try { await run(await open(), 'readwrite', (s) => s.delete(id)); }
  catch { const i = mem.findIndex((m) => m.id === id); if (i >= 0) mem.splice(i, 1); }
}

/** Saves a preset onto a saved character, so it comes back with the character after a reload. */
export async function saveCharacterPreset(id: string, preset: PresetId): Promise<void> {
  const c = (await listCharacters()).find((x) => x.id === id);
  if (c) await saveCharacter({ ...c, preset });
}

/** The board rows (names, colours, presets, levels), so the racers you added are still there next time. */
export async function saveBoard(rows: RacerRecord[]): Promise<void> {
  boardMem = rows;
  try { await run(await open(), 'readwrite', (s) => s.put(rows, BOARD_KEY), BOARD); }
  catch { /* memory only */ }
}

export async function loadBoard(): Promise<RacerRecord[] | null> {
  try {
    const rows = await run<RacerRecord[] | undefined>(await open(), 'readonly', (s) => s.get(BOARD_KEY), BOARD);
    return rows ?? boardMem;
  } catch {
    return boardMem;
  }
}
