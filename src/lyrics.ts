/**
 * Lyrics lookup against LRCLIB (lrclib.net), a community database that serves LRC files with [mm:ss.xx] timings and
 * allows cross-origin reads. Nothing is uploaded: the title and artist go out as a search, the lyrics stay in memory.
 *
 * A record can carry timed lyrics (`syncedLyrics`, already LRC) or only plain text (`plainLyrics`). The panel imports
 * LRC, so a hit without timings is offered but cannot be used as-is.
 */
export interface LyricHit {
  id: number;
  track: string;
  artist: string;
  album: string;
  /** track length in seconds, used to prefer the record that matches the loaded song */
  duration: number;
  /** LRC text with timestamps, when the record has them */
  synced: string | null;
  /** untimed lyrics, when that is all the record has */
  plain: string | null;
  instrumental: boolean;
}

export type LyricsProblem = 'empty' | 'network' | 'http' | 'json' | 'none';

export type LyricsResult =
  | { ok: true; hits: LyricHit[] }
  | { ok: false; problem: LyricsProblem; status?: number };

const API = 'https://lrclib.net/api/search';
/** LRCLIB asks clients to identify themselves, and allows this header through CORS. */
const CLIENT = 'Chorus Arcade (browser-only music video maker)';

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

function hitOf(raw: unknown): LyricHit | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const track = str(r.trackName) || str(r.name);
  if (!track) return null;
  const synced = str(r.syncedLyrics).trim();
  const plain = str(r.plainLyrics).trim();
  if (!synced && !plain) return null; // nothing to show
  return {
    id: typeof r.id === 'number' ? r.id : 0,
    track,
    artist: str(r.artistName),
    album: str(r.albumName),
    duration: typeof r.duration === 'number' ? r.duration : 0,
    synced: synced || null,
    plain: plain || null,
    instrumental: r.instrumental === true,
  };
}

/**
 * Searches LRCLIB for `text` (a title, or "title artist"). Records with timings come first, then the ones whose length
 * is closest to `duration` when the loaded song's length is known, so the obvious match is at the top of the list.
 */
export async function searchLyrics(q: { text: string; duration?: number }): Promise<LyricsResult> {
  const text = q.text.trim();
  if (!text) return { ok: false, problem: 'empty' };

  let res: Response;
  try {
    res = await fetch(`${API}?q=${encodeURIComponent(text)}`, { headers: { 'Lrclib-Client': CLIENT } });
  } catch {
    return { ok: false, problem: 'network' };
  }
  if (!res.ok) return { ok: false, problem: 'http', status: res.status };

  const body: unknown = await res.json().catch(() => null);
  if (!Array.isArray(body)) return { ok: false, problem: 'json' };

  const seen = new Set<string>();
  const hits: LyricHit[] = [];
  for (const raw of body) {
    const hit = hitOf(raw);
    if (!hit) continue;
    const key = `${hit.track.toLowerCase()}|${hit.artist.toLowerCase()}|${hit.album.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    hits.push(hit);
  }
  if (!hits.length) return { ok: false, problem: 'none' };

  const near = q.duration && q.duration > 0 ? q.duration : 0;
  hits.sort((a, b) => {
    const timed = Number(!!b.synced) - Number(!!a.synced); // timed lyrics first
    if (timed) return timed;
    if (near) {
      const da = a.duration ? Math.abs(a.duration - near) : Infinity;
      const db = b.duration ? Math.abs(b.duration - near) : Infinity;
      if (da !== db) return da - db;
    }
    return a.track.localeCompare(b.track);
  });
  return { ok: true, hits };
}
