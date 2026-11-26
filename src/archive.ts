/**
 * Backup catalogue: Internet Archive audio search. No API key, no storage and CORS enabled; licences vary per item,
 * so the panel labels these as "check the item's licence" rather than pretending every result is free to reuse.
 */

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface ArchiveTrack {
  title: string;
  creator: string;
  license: string;
  itemUrl: string;
  url: string;
  size: number;
}

export type ArchiveSearch =
  | { ok: true; tracks: ArchiveTrack[] }
  | { ok: false; problem: 'network' | 'http' | 'json' | 'empty'; status?: number };

class HttpError extends Error {
  constructor(readonly status: number) { super(`HTTP ${status}`); }
}

const TIMEOUT = 15000;

async function getJson(url: string, fetchImpl: FetchLike): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT);
  try {
    const res = await fetchImpl(url, { signal: ctrl.signal, redirect: 'follow' });
    if (!res.ok) throw new HttpError(res.status);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function text(value: unknown): string {
  if (Array.isArray(value)) return value.map(text).filter(Boolean).join(', ');
  return typeof value === 'string' ? value.trim() : '';
}

function sizeOf(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

/** The playable files in an item, smallest MP3 first; the browser can also decode M4A, OGG and WAV. */
function audioFile(files: unknown): { name: string; size: number } | null {
  if (!Array.isArray(files)) return null;
  const candidates = files
    .filter((f): f is Record<string, unknown> => !!f && typeof f === 'object')
    .map((f) => ({ name: text(f.name), size: sizeOf(f.size), format: text(f.format), private: f.private === true }))
    .filter((f) => f.name && !f.private && /\.(mp3|m4a|ogg|oga|wav)$/i.test(f.name) && (f.size === 0 || f.size <= 45_000_000));
  const rank = (f: { name: string; format: string }) => (/\.mp3$/i.test(f.name) || /mp3/i.test(f.format) ? 0 : 1);
  candidates.sort((a, b) => rank(a) - rank(b) || (a.size || Infinity) - (b.size || Infinity));
  const best = candidates[0];
  return best ? { name: best.name, size: best.size } : null;
}

/** Searches Internet Archive for audio items and adds the first suitable file from each item's metadata. */
export async function searchArchive(query: string, fetchImpl: FetchLike = fetch): Promise<ArchiveSearch> {
  const term = query.trim();
  if (!term) return { ok: false, problem: 'empty' };
  const q = `${term} AND mediatype:audio`;
  const url = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(q)}`
    + '&fl%5B%5D=identifier&fl%5B%5D=title&fl%5B%5D=creator&fl%5B%5D=licenseurl'
    + '&rows=6&page=1&output=json&sort%5B%5D=downloads+desc';
  let data: unknown;
  try {
    data = await getJson(url, fetchImpl);
  } catch (e) {
    if (e instanceof HttpError) return { ok: false, problem: 'http', status: e.status };
    return { ok: false, problem: e instanceof SyntaxError ? 'json' : 'network' };
  }
  const docs = (data as { response?: { docs?: unknown } } | null)?.response?.docs;
  if (!Array.isArray(docs)) return { ok: false, problem: 'json' };
  const tracks = (await Promise.all(docs.slice(0, 6).map(async (doc): Promise<ArchiveTrack | null> => {
    if (!doc || typeof doc !== 'object') return null;
    const d = doc as Record<string, unknown>;
    const identifier = text(d.identifier);
    if (!identifier) return null;
    let meta: unknown;
    try { meta = await getJson(`https://archive.org/metadata/${encodeURIComponent(identifier)}`, fetchImpl); }
    catch { return null; }
    if (!meta || typeof meta !== 'object') return null;
    const m = meta as Record<string, unknown>;
    const file = audioFile(m.files);
    if (!file) return null;
    const metadata = (m.metadata ?? {}) as Record<string, unknown>;
    const encodedName = file.name.split('/').map(encodeURIComponent).join('/');
    return {
      title: text(d.title) || text(metadata.title) || file.name.replace(/\.[^.]+$/, ''),
      creator: text(d.creator) || text(metadata.creator) || 'Internet Archive',
      license: text(d.licenseurl) || text(metadata.licenseurl),
      itemUrl: `https://archive.org/details/${encodeURIComponent(identifier)}`,
      url: `https://archive.org/download/${encodeURIComponent(identifier)}/${encodedName}`,
      size: file.size,
    };
  }))).filter((t): t is ArchiveTrack => !!t);
  return tracks.length ? { ok: true, tracks } : { ok: false, problem: 'empty' };
}
