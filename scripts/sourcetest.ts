import assert from 'node:assert/strict';
import { searchArchive } from '../src/archive';
import { cleanSongTitle, parseItunesResults, previewsForLink, searchItunes } from '../src/preview';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json' },
});

async function main(): Promise<void> {
  assert.equal(cleanSongTitle('Rick Astley - Never Gonna Give You Up (Official Video)'), 'Rick Astley - Never Gonna Give You Up');
  assert.equal(cleanSongTitle('[HD] Song [Lyrics] (Official Audio)'), 'Song');
  assert.equal(cleanSongTitle('Song (feat. Someone)'), 'Song (feat. Someone)'); // a featured artist is part of the title

  const parsed = parseItunesResults({
    results: [
      { trackId: 7, trackName: 'Song', artistName: 'Artist', collectionName: 'Album', artworkUrl100: 'https://img/100x100bb.jpg', previewUrl: 'https://audio/preview.m4a', trackTimeMillis: 30100 },
      { trackId: 8, trackName: 'Song', previewUrl: 'https://audio/preview.m4a' }, // duplicate preview
      { trackId: 9, trackName: 'No Preview' },
      { trackId: 10, trackName: 'Bad', previewUrl: 'http://insecure/preview.m4a' },
    ],
  });
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0]?.artist, 'Artist');
  assert.equal(parsed[0]?.artwork, 'https://img/200x200bb.jpg');

  assert.deepEqual(parseItunesResults(null), []);
  assert.deepEqual(parseItunesResults({ results: 'no' }), []);

  const calls: string[] = [];
  const youtubeFetch = async (raw: string): Promise<Response> => {
    calls.push(raw);
    if (raw.includes('youtube.com/oembed')) {
      return json({ title: 'Rick Astley - Never Gonna Give You Up (Official Video)', author_name: 'Rick Astley', thumbnail_url: 'https://img/cover.jpg' });
    }
    if (raw.includes('itunes.apple.com/search')) {
      return json({ results: [{ trackId: 1, trackName: 'Never Gonna Give You Up', artistName: 'Rick Astley', previewUrl: 'https://audio/rick.m4a' }] });
    }
    return json({}, 404);
  };
  const lookup = await previewsForLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ', youtubeFetch);
  assert.ok(lookup.ok);
  assert.equal(lookup.ok && lookup.source.title, 'Rick Astley - Never Gonna Give You Up');
  assert.equal(lookup.ok && lookup.query, 'Rick Astley - Never Gonna Give You Up');
  assert.equal(lookup.ok && lookup.tracks[0]?.previewUrl, 'https://audio/rick.m4a');
  assert.ok(calls.some((u) => u.includes(encodeURIComponent('https://www.youtube.com/watch?v=dQw4w9WgXcQ'))));

  const spotifyFetch = async (raw: string): Promise<Response> => {
    if (raw.includes('open.spotify.com/oembed')) return json({ title: 'Never Gonna Give You Up', thumbnail_url: 'https://img/s.jpg' });
    if (raw.includes('itunes.apple.com/search')) return json({ results: [{ trackName: 'Never Gonna Give You Up', previewUrl: 'https://audio/s.m4a' }] });
    return json({}, 404);
  };
  const spotify = await previewsForLink('https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT', spotifyFetch);
  assert.ok(spotify.ok);
  assert.equal(spotify.ok && spotify.source.artist, '');

  const fallbackCalls: string[] = [];
  const fallback = await previewsForLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ', async (raw: string): Promise<Response> => {
    fallbackCalls.push(raw);
    if (raw.includes('youtube.com/oembed')) return json({ title: 'Noisy - Song (Official Video)' });
    if (raw.includes('itunes.apple.com/search')) {
      const term = new URL(raw).searchParams.get('term');
      return term === 'Noisy - Song'
        ? json({ results: [] })
        : json({ results: [{ trackName: 'Song', previewUrl: 'https://audio/fallback.m4a' }] });
    }
    return json({}, 404);
  });
  assert.ok(fallback.ok);
  assert.equal(fallback.ok && fallback.tracks[0]?.previewUrl, 'https://audio/fallback.m4a');
  assert.ok(fallbackCalls.some((u) => u.includes(encodeURIComponent('Noisy - Song (Official Video)'))));

  const direct = await previewsForLink('https://example.com/song.mp3', youtubeFetch);
  assert.equal(!direct.ok && direct.problem, 'not-link');
  const privatePage = await previewsForLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ', async () => json({}, 404));
  assert.equal(!privatePage.ok && privatePage.problem, 'metadata');

  const httpFailure = await searchItunes('song', async () => json({}, 503));
  assert.equal(!httpFailure.ok && httpFailure.problem, 'http');
  assert.equal(!httpFailure.ok && httpFailure.status, 503);
  const networkFailure = await searchItunes('song', async () => { throw new TypeError('offline'); });
  assert.equal(!networkFailure.ok && networkFailure.problem, 'network');

  const archiveCalls: string[] = [];
  const archive = await searchArchive('ambient', async (raw: string): Promise<Response> => {
    archiveCalls.push(raw);
    if (raw.includes('advancedsearch.php')) {
      return json({ response: { docs: [{ identifier: 'test item', title: 'Test', creator: 'Someone', licenseurl: 'https://license/' }] } });
    }
    if (raw.includes('archive.org/metadata/')) {
      return json({
        metadata: { title: 'Test', creator: 'Someone', licenseurl: 'https://license/' },
        files: [
          { name: 'Folder/My Song.mp3', size: '1000000', format: 'VBR MP3' },
          { name: 'Huge.mp3', size: '90000000' },
          { name: 'Hidden.mp3', size: '100', private: true },
          { name: 'notes.txt', size: '10' },
        ],
      });
    }
    return json({}, 404);
  });
  assert.ok(archive.ok);
  assert.equal(archive.ok && archive.tracks[0]?.url, 'https://archive.org/download/test%20item/Folder/My%20Song.mp3');
  assert.equal(archive.ok && archive.tracks[0]?.license, 'https://license/');
  assert.ok(archiveCalls[0]?.includes('mediatype%3Aaudio'));

  const emptyArchive = await searchArchive('nothing', async () => json({ response: { docs: [] } }));
  assert.equal(!emptyArchive.ok && emptyArchive.problem, 'empty');

  console.log('sourcetest: preview, oEmbed, iTunes and Internet Archive parsing OK');
}

main().catch((e) => { console.error(e); process.exit(1); });
