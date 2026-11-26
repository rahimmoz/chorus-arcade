import assert from 'node:assert/strict';
import { linkStem, looksLikeLink, parseSongLink, platformOf, youtubeId, youtubeThumbUrls } from '../src/link';

function loaded(raw: string): URL {
  const r = parseSongLink(raw);
  assert.ok(r.ok, `expected "${raw}" to load, got ${r.ok ? 'ok' : r.problem}`);
  return r.url;
}

function rejected(raw: string, problem: string) {
  const r = parseSongLink(raw);
  assert.ok(!r.ok, `expected "${raw}" to be rejected`);
  assert.equal(r.problem, problem, `"${raw}" failed with the wrong reason`);
}

function platformLink(raw: string) {
  const r = parseSongLink(raw);
  if (r.ok || r.problem !== 'platform') throw new Error(`expected "${raw}" to be refused as a streaming page, got ${r.ok ? 'ok' : r.problem}`);
  return r;
}

// --- scheme defaulting: a bare host is https, an explicit scheme is kept ---
assert.equal(loaded('example.com/song.mp3').href, 'https://example.com/song.mp3');
assert.equal(loaded('  example.com/a.mp3  ').href, 'https://example.com/a.mp3'); // outer spaces are trimmed
assert.equal(loaded('http://example.com/a.mp3').href, 'http://example.com/a.mp3');
assert.equal(loaded('HTTPS://Example.COM/a.mp3').href, 'https://example.com/a.mp3');
assert.equal(loaded('example.com:8080/a.mp3').href, 'https://example.com:8080/a.mp3'); // port, not a scheme

// --- empties, whitespace and unusable links ---
rejected('', 'empty');
rejected('  ', 'empty');
rejected('not a url', 'spaces'); // spaces would be encoded into the host and "look" fetchable
rejected('http://', 'invalid');
rejected('file:///C:/MUSIC', 'scheme');

// --- streaming pages are named, and keep the normalized URL the download command needs ---
assert.equal(platformLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ').platform, 'youtube');
assert.equal(platformLink('youtu.be/dQw4w9WgXcQ?t=10').url.href, 'https://youtu.be/dQw4w9WgXcQ?t=10');
assert.equal(platformLink('https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT').platform, 'spotify');
assert.equal(platformLink('on.soundcloud.com/abc123').url.href, 'https://on.soundcloud.com/abc123');
assert.equal(platformOf(new URL('https://notyoutube.com/a.mp3')), null); // host suffix must not match
assert.equal(loaded('https://cdn.example.com/audio/youtube.mp3').href, 'https://cdn.example.com/audio/youtube.mp3'); // path is not a host

// --- YouTube artwork: the id behind a page, and the frames tried for cover art ---
const ytId = (url: string) => youtubeId(new URL(url));
assert.equal(ytId('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10'), 'dQw4w9WgXcQ');
assert.equal(ytId('https://youtu.be/dQw4w9WgXcQ?t=10'), 'dQw4w9WgXcQ');
assert.equal(ytId('https://m.youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
assert.equal(ytId('https://youtube.com/shorts/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
assert.equal(ytId('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
assert.equal(ytId('https://www.youtube.com/live/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
assert.equal(ytId('https://www.youtube.com/watch?v=short'), null);
assert.equal(ytId('https://example.com/watch?v=dQw4w9WgXcQ'), null);
assert.equal(ytId('https://www.youtube.com/watch?v=dQw4w9WgXcQextra'), null);
assert.deepEqual(youtubeThumbUrls('dQw4w9WgXcQ'), [
  'https://i.ytimg.com/vi/dQw4w9WgXcQ/0.jpg',
  'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
  'https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg',
]);

// --- the song field: names search iTunes, links keep their old paths ---
const linkish = (raw: string) => looksLikeLink(raw);
assert.equal(linkish('Blinding Lights'), false); // a space makes it a song name
assert.equal(linkish('BlindingLights'), false); // no scheme, no dot: a search, not a host
assert.equal(linkish('AC/DC'), false);
assert.equal(linkish(''), false);
assert.equal(linkish('example.com/song.mp3'), true);
assert.equal(linkish('https://youtu.be/dQw4w9WgXcQ'), true);
assert.equal(linkish('open.spotify.com/track/abc'), true);
assert.equal(linkish('http://localhost:5173/a.mp3'), true); // a scheme is enough, even without a dot
assert.equal(linkish('song.mp3'), true); // looks like a file, so it is tried as a link

// --- file name -> song label ---
const stem = (url: string) => linkStem(new URL(url));
assert.equal(stem('https://h/My%20Song.mp3'), 'My Song');
assert.equal(stem('https://h/a/song.v2.mp3?v=1'), 'song.v2');
assert.equal(stem('https://h/song'), 'song');
assert.equal(stem('https://h/'), 'Song');
assert.equal(stem('https://h/Caf%C3%A9.mp3'), 'Café');
// malformed % escapes used to throw after the audio had decoded: they now fall back to the raw name
assert.equal(stem('https://h/a%zz.mp3'), 'a%zz');

console.log('link parser ok:', [
  loaded('example.com/song.mp3').href,
  platformLink('https://youtu.be/x').platform,
  stem('https://h/a%zz.mp3'),
  ytId('https://youtu.be/dQw4w9WgXcQ?t=10'),
].join(' | '));
