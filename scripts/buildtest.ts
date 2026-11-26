import { buildRace, FPS } from '../src/sim';
for (const secs of [15, 30, 60]) {
  for (const [seed, rig] of [[1, -1], [2, -1], [3, 5], [4, 0]] as const) {
    const t0 = performance.now();
    const { race, riggedOk, attempts } = await buildRace({ racers: 8, seconds: secs, seed, rigWinner: rig });
    console.log(`${secs}s seed${seed} rig${rig}: winner=${race.winner} at ${(race.winnerFrame / FPS).toFixed(1)}s g=${race.gravity.toFixed(2)} ok=${riggedOk} tries=${attempts} (${((performance.now() - t0) / 1000).toFixed(1)}s)`);
  }
}
