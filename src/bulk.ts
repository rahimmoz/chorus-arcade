const stem = (f: string) => f.replace(/\.[^.]+$/, '');
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');

/**
 * For each file name, the index of the racer it belongs to, or -1.
 * Exact name match first ("Ruby.mp3"), then "file name contains racer name" ("Ruby_cover.wav"), longest racer name wins.
 * Each racer is used at most once.
 */
export function matchVoices(files: string[], names: string[]): number[] {
  const n = names.map(norm);
  const used = new Set<number>();
  return files.map((f) => {
    const k = norm(stem(f));
    let best = n.findIndex((x, i) => x !== '' && x === k && !used.has(i));
    if (best < 0) {
      let len = 0;
      n.forEach((x, i) => { if (x && k.includes(x) && x.length > len && !used.has(i)) { best = i; len = x.length; } });
    }
    if (best >= 0) used.add(best);
    return best;
  });
}
