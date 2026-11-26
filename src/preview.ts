/**
 * The no-file primary path: a YouTube or Spotify page gives us a title, iTunes gives us a licensed 30-second
 * preview, and the browser decodes the preview in memory. No DOM and no storage, so this can be tested headlessly.
 */
import { parseSongLink } from './link';

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface LinkSource {
  title: string;
  artist: string;
}

export interface PreviewTrack {
  title: string;
  artist: string;
  album: string;
  artwork: string;
  previewUrl: string;
}

export type SourceProblem = 'not-link' | 'metadata' | 'network' | 'http' | 'json' | 'empty';

export type PreviewLookup =
  | { ok: true; source: LinkSource; query: string; tracks: PreviewTrack[] }
  | { ok: false; problem: SourceProblem; status?: number };

export type PreviewSearch =
  | { ok: true; tracks: PreviewTrack[] }
  | { ok: false; problem: SourceProblem; status?: number };

class HttpError extends Error {
  constructor(readonly status: number) { super(`HTTP ${status}`); }
}

const TIMEOUT = 12000;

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
  return typeof value === 'string' ? value.trim() : '';
}

/** Removes video-page noise so "Artist - Song (Official Video)" becomes a useful iTunes query. */
export function cleanSongTitle(title: string): string {
  return title
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\((?:official|lyrics?|audio|video|visuali[sz]er|remaster(?:ed)?|hd|4k|mv|music video)[^)]*\)/gi, ' ')
    .replace(/\b(?:official|lyrics?|audio|video|visuali[sz]er|remaster(?:ed)?|4k|hd)\b/gi, ' ')
    .replace(/\s*[-–—]\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Audio previews from an iTunes Search API response, in the API's relevance order. */
export function parseItunesResults(data: unknown): PreviewTrack[] {
  if (!data || typeof data !== 'object') return [];
  const results = (data as { results?: unknown }).results;
  if (!Array.isArray(results)) return [];
  const out: PreviewTrack[] = [];
  const seen = new Set<string>();
  for (const entry of results) {
    if (!entry || typeof entry !== 'object') continue;
    const r = entry as Record<string, unknown>;
    const previewUrl = text(r.previewUrl);
    if (!previewUrl || !/^https:\/\//i.test(previewUrl) || seen.has(previewUrl)) continue;
    const title = text(r.trackName);
    if (!title) continue;
    seen.add(previewUrl);
    const artwork = text(r.artworkUrl100) || text(r.artworkUrl60);
    out.push({
      title,
      artist: text(r.artistName),
      album: text(r.collectionName),
      artwork: artwork.replace(/\/\d+x\d+bb\./, '/200x200bb.'),
      previewUrl,
    });
  }
  return out;
}

/** Searches iTunes for songs with playable previews. The UI also calls this when the user edits the query. */
export async function searchItunes(rawQuery: string, fetchImpl: FetchLike = fetch): Promise<PreviewSearch> {
  const query = rawQuery.trim();
  if (!query) return { ok: false, problem: 'empty' };
  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&entity=song&limit=8`;
  let data: unknown;
  try {
    data = await getJson(url, fetchImpl);
  } catch (e) {
    if (e instanceof HttpError) return { ok: false, problem: 'http', status: e.status };
    return { ok: false, problem: e instanceof SyntaxError ? 'json' : 'network' };
  }
  const tracks = parseItunesResults(data);
  return tracks.length ? { ok: true, tracks } : { ok: false, problem: 'empty' };
}

/**
 * Resolves a YouTube or Spotify page to an iTunes query and its matches. The public oEmbed endpoints are CORS
 * friendly; Spotify rarely includes an artist, so the caller should let the user pick/fix the query.
 */
export async function previewsForLink(raw: string, fetchImpl: FetchLike = fetch): Promise<PreviewLookup> {
  const link = parseSongLink(raw);
  if (link.ok || link.problem !== 'platform' || (link.platform !== 'youtube' && link.platform !== 'spotify')) {
    return { ok: false, problem: 'not-link' };
  }
  const platform = link.platform;
  const pageUrl = link.url.href;
  const oembed = platform === 'youtube'
    ? `https://www.youtube.com/oembed?url=${encodeURIComponent(pageUrl)}&format=json`
    : `https://open.spotify.com/oembed?url=${encodeURIComponent(pageUrl)}`;
  let meta: unknown;
  try {
    meta = await getJson(oembed, fetchImpl);
  } catch {
    return { ok: false, problem: 'metadata' };
  }
  if (!meta || typeof meta !== 'object') return { ok: false, problem: 'metadata' };
  const m = meta as Record<string, unknown>;
  const rawTitle = text(m.title);
  if (!rawTitle) return { ok: false, problem: 'metadata' };
  const title = cleanSongTitle(rawTitle) || rawTitle;
  const artist = text(m.author_name);
  let searched = await searchItunes(title, fetchImpl);
  if (!searched.ok && searched.problem === 'empty' && title !== rawTitle) searched = await searchItunes(rawTitle, fetchImpl);
  if (!searched.ok) return searched;
  return { ok: true, source: { title, artist }, query: title, tracks: searched.tracks };
}

export class PreviewAudioError extends Error {}

/** Fetches a 30-second preview into memory. The iTunes preview CDN sends CORS headers, so no proxy is needed. */
export async function fetchPreviewAudio(url: string, fetchImpl: FetchLike = fetch): Promise<ArrayBuffer> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const res = await fetchImpl(url, { signal: ctrl.signal, redirect: 'follow' });
    if (!res.ok) throw new PreviewAudioError(`The preview host answered HTTP ${res.status}.`);
    const type = (res.headers.get('content-type') ?? '').toLowerCase();
    if (type.startsWith('text/html') || type.startsWith('application/json')) {
      throw new PreviewAudioError('The preview host returned a web page instead of audio.');
    }
    const bytes = await res.arrayBuffer();
    if (bytes.byteLength < 1024) throw new PreviewAudioError('The preview host returned an empty file.');
    return bytes;
  } finally {
    clearTimeout(timer);
  }
}
