/** Song-link parsing for the picker. No DOM here, so scripts/linktest.ts can run it headlessly. */

export type Platform = 'youtube' | 'spotify' | 'soundcloud';
export type LinkProblem = 'empty' | 'spaces' | 'invalid' | 'scheme';
export type SongLink =
  | { ok: true; url: URL }
  // A streaming page keeps its normalized URL: the download command needs the scheme even when the user typed none.
  | { ok: false; problem: 'platform'; platform: Platform; url: URL }
  | { ok: false; problem: LinkProblem };

const PLATFORM_HOSTS: [host: string, platform: Platform][] = [
  ['youtube.com', 'youtube'], ['youtu.be', 'youtube'], ['youtube-nocookie.com', 'youtube'],
  ['spotify.com', 'spotify'], ['spotify.link', 'spotify'],
  ['soundcloud.com', 'soundcloud'], ['snd.sc', 'soundcloud'],
];

/** The streaming site a link belongs to, if any: these serve pages, never audio a browser may read. */
export function platformOf(url: URL): Platform | null {
  const host = url.hostname.toLowerCase();
  return PLATFORM_HOSTS.find(([h]) => host === h || host.endsWith(`.${h}`))?.[1] ?? null;
}

/**
 * Validates what the user typed and returns the URL to fetch, or why it cannot be used.
 * "example.com/song.mp3" is a bare host and becomes https; only an explicit scheme is taken as typed.
 */
export function parseSongLink(raw: string): SongLink {
  const value = raw.trim();
  if (!value) return { ok: false, problem: 'empty' };
  // The URL parser percent-encodes spaces into the host, so free text would otherwise look fetchable.
  if (/\s/.test(value)) return { ok: false, problem: 'spaces' };
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(value);
  let url: URL;
  try { url = new URL(withScheme ? value : `https://${value}`); } catch { return { ok: false, problem: 'invalid' }; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { ok: false, problem: 'scheme' };
  const platform = platformOf(url);
  return platform ? { ok: false, problem: 'platform', platform, url } : { ok: true, url };
}

/**
 * Whether the song field's text is worth trying as a link. A name like "Blinding Lights" has no scheme and no dot,
 * so it goes to the iTunes search instead of being fetched as a host name.
 */
export function looksLikeLink(raw: string): boolean {
  const value = raw.trim();
  if (!value || /\s/.test(value)) return false;
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(value) || /\.[a-z0-9]{2,}(?:[/:?#]|$)/i.test(value);
}

/**
 * The 11-character video id of a YouTube page, for its artwork. Accepts watch links, youtu.be, shorts, embed and
 * live pages; returns null for anything else.
 */
export function youtubeId(url: URL): string | null {
  const host = url.hostname.toLowerCase();
  const id = (value: string | null | undefined) => (value && /^[A-Za-z0-9_-]{11}$/.test(value) ? value : null);
  if (host === 'youtu.be' || host.endsWith('.youtu.be')) return id(url.pathname.split('/')[1]);
  if (!(host === 'youtube.com' || host.endsWith('.youtube.com') || host === 'youtube-nocookie.com' || host.endsWith('.youtube-nocookie.com'))) return null;
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts[0] === 'watch') return id(url.searchParams.get('v'));
  if (parts[0] === 'shorts' || parts[0] === 'embed' || parts[0] === 'live' || parts[0] === 'v') return id(parts[1]);
  return null;
}

/** The thumbnail files tried for cover art, best first: the opening frame, then YouTube's fallbacks. */
export function youtubeThumbUrls(id: string): string[] {
  return ['0.jpg', 'hqdefault.jpg', 'mqdefault.jpg'].map((file) => `https://i.ytimg.com/vi/${id}/${file}`);
}

/** The file name without its extension, percent-decoded when it can be, for the song label and title. */
export function linkStem(url: URL): string {
  const file = url.pathname.split('/').pop() ?? '';
  let stem = file;
  try { stem = decodeURIComponent(file); } catch { /* malformed % escape: keep the name as typed */ }
  return stem.replace(/\.[^.]+$/, '') || 'Song';
}
