import { defineConfig } from 'vite';

// Relative base so the build works on GitHub Pages under /<repo>/ without extra config.
// The shelf at the root, the how-to guide, plus one page per game. A new game is a page listed here plus an entry in src/games.ts.
export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    rollupOptions: {
      input: {
        shelf: 'index.html', guide: 'how-to-make-a-marble-race-video.html',
        support: 'support.html', privacy: 'privacy.html', terms: 'terms.html', notFound: '404.html',
        race: 'race.html', onbeat: 'onbeat.html', clash: 'clash.html', hotmic: 'hotmic.html', rush: 'rush.html',
      },
    },
  },
});
