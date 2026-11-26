import { bake, FPS } from '../src/sim';
for (const secs of [15, 30, 60]) {
  for (const spS of [3, 4, 5]) {
    const sections = Math.round(secs / spS);
    const t0 = performance.now();
    const res: string[] = [];
    for (let seed = 1; seed <= 4; seed++) {
      const r = bake({ seed, racers: 8, seconds: secs, gravity: 1, sections });
      res.push(r.winnerFrame < 0 ? 'DNF' : (r.winnerFrame / FPS).toFixed(1));
    }
    console.log(`${secs}s sections=${sections} (spS ${spS}): finish times ${res.join(', ')}  [${((performance.now() - t0) / 4).toFixed(0)}ms/bake]`);
  }
}
