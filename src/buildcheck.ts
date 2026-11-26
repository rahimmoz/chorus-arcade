import type { BeatGrid } from './beat';
import { buildDuelInWorker, buildHotMicInWorker, buildOnbeatInWorker, buildRaceInWorker } from './buildClient';
import type { BuildProgress } from './buildProgress';
import { buildDuel } from './clash';
import { buildHotMic } from './hotmic';
import { buildOnbeat, runData } from './onbeat';
import { buildRace } from './sim';

interface Result {
  ok: boolean;
  error?: string;
  checks: string[];
  log: string[];
}

const checks: string[] = [];
const log: string[] = [];
const note = (message: string): void => {
  log.push(message);
  const el = document.getElementById('log');
  if (el) el.textContent = log.join('\n');
};
function check(ok: unknown, message: string): asserts ok { if (!ok) throw new Error(message); }
const same = (a: ArrayLike<number>, b: ArrayLike<number>): boolean => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};
const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const pass = (message: string): void => { checks.push(message); note(`ok: ${message}`); };

/** A plain 120 BPM grid: no audio is needed to exercise the chart-driven builders. */
function grid(seconds: number): BeatGrid {
  const beats: number[] = [];
  for (let t = 0; t < seconds; t += 0.5) beats.push(t);
  return { bpm: 120, period: 0.5, offset: 0, beats: Float32Array.from(beats), onsets: new Float32Array(0), segments: [] };
}

function finish(result: Result): void {
  const w = window as unknown as { __buildCheck?: Result };
  w.__buildCheck = result;
  document.title = result.ok ? 'PASS' : 'FAIL';
  const el = document.getElementById('log');
  if (el) el.textContent = `${result.ok ? 'PASS' : `FAIL: ${result.error}`}\n${log.join('\n')}`;
}

async function run(): Promise<void> {
  const beatGrid = grid(5);

  note('Checking the marble race main thread vs worker…');
  const raceOptions = { racers: 6, seconds: 4, seed: 314, rigWinner: 3 };
  const raceMain = await buildRace(raceOptions);
  const raceProgress: BuildProgress[] = [];
  const raceWorker = await buildRaceInWorker(raceOptions, (p) => raceProgress.push(p)).promise;
  check(raceWorker, 'worker race returned null');
  check(raceWorker.attempts === raceMain.attempts && raceWorker.riggedOk === raceMain.riggedOk, 'race result metadata differs');
  check(raceWorker.race.winner === raceMain.race.winner && raceWorker.race.winnerFrame === raceMain.race.winnerFrame, 'race winner differs');
  check(same(raceWorker.race.pos, raceMain.race.pos), 'race positions differ');
  check(same(raceWorker.race.leader, raceMain.race.leader), 'race leaders differ');
  check(same(raceWorker.race.camY, raceMain.race.camY), 'race camera differs');
  check(sameJson(raceWorker.race.course, raceMain.race.course), 'race course differs');
  check(raceProgress.length > 0 && raceProgress.some((p) => p.total), 'race worker sent no countable progress');
  pass('race: main thread and worker match, with progress');

  note('Checking Onbeat main thread vs worker…');
  const onbeatOptions = {
    grid: beatGrid, seconds: 4,
    level: { seed: 91, density: 0.8, style: 'balanced' as const },
    racers: 4, skill: 0.75, rigWinner: 2,
  };
  const onbeatMain = buildOnbeat(onbeatOptions);
  const onbeatRun = runData(onbeatMain.run);
  const onbeatProgress: BuildProgress[] = [];
  const onbeatWorker = await buildOnbeatInWorker(onbeatOptions, (p) => onbeatProgress.push(p)).promise;
  check(onbeatWorker, 'worker Onbeat build returned null');
  check(onbeatWorker.attempts === onbeatMain.attempts && onbeatWorker.riggedOk === onbeatMain.riggedOk, 'Onbeat metadata differs');
  check(sameJson(onbeatWorker.level, onbeatMain.level), 'Onbeat level differs');
  check(onbeatWorker.run.winner === onbeatRun.winner, 'Onbeat winner differs');
  check(same(onbeatWorker.run.pos, onbeatRun.pos), 'Onbeat positions differ');
  check(same(onbeatWorker.run.leader, onbeatRun.leader), 'Onbeat leaders differ');
  check(sameJson(onbeatWorker.run.crashes, onbeatRun.crashes), 'Onbeat crashes differ');
  check(onbeatProgress.length > 0 && onbeatProgress.some((p) => p.total), 'Onbeat worker sent no countable progress');
  pass('Onbeat: main thread and worker match, with progress');

  note('Checking Mic Clash main thread vs worker…');
  const clashOptions = {
    grid: beatGrid, seconds: 4, seed: 55, racers: 4,
    mix: 'balanced' as const, onBeat: true, rigWinner: 1,
  };
  const clashMain = buildDuel(clashOptions);
  const clashProgress: BuildProgress[] = [];
  const clashWorker = await buildDuelInWorker(clashOptions, (p) => clashProgress.push(p)).promise;
  check(clashWorker, 'worker clash build returned null');
  check(clashWorker.attempts === clashMain.attempts && clashWorker.riggedOk === clashMain.riggedOk, 'clash metadata differs');
  check(clashWorker.duel.winner === clashMain.duel.winner && clashWorker.duel.maxHp === clashMain.duel.maxHp, 'clash winner or health differs');
  check(same(clashWorker.duel.pos, clashMain.duel.pos), 'clash positions differ');
  check(same(clashWorker.duel.leader, clashMain.duel.leader), 'clash leaders differ');
  check(same(clashWorker.duel.hp, clashMain.duel.hp), 'clash health differs');
  check(sameJson(clashWorker.duel.clashes, clashMain.duel.clashes), 'clash events differ');
  check(sameJson(clashWorker.duel.weapons, clashMain.duel.weapons), 'clash weapons differ');
  check(clashProgress.length > 0 && clashProgress.some((p) => p.total), 'clash worker sent no countable progress');
  pass('Mic Clash: main thread and worker match, with progress');

  note('Checking Hot Mic main thread vs worker…');
  const hotOptions = {
    grid: beatGrid, seconds: 4, seed: 44, racers: 4, heat: 'hot' as const, rigWinner: 1,
  };
  const hotMain = buildHotMic(hotOptions);
  const hotProgress: BuildProgress[] = [];
  const hotWorker = await buildHotMicInWorker(hotOptions, (p) => hotProgress.push(p)).promise;
  check(hotWorker, 'worker Hot Mic build returned null');
  check(hotWorker.attempts === hotMain.attempts && hotWorker.riggedOk === hotMain.riggedOk, 'Hot Mic metadata differs');
  check(hotWorker.battle.winner === hotMain.battle.winner, 'Hot Mic winner differs');
  check(same(hotWorker.battle.pos, hotMain.battle.pos), 'Hot Mic positions differ');
  check(same(hotWorker.battle.leader, hotMain.battle.leader), 'Hot Mic leaders differ');
  check(same(hotWorker.battle.beats, hotMain.battle.beats), 'Hot Mic beats differ');
  check(sameJson(hotWorker.battle.passes, hotMain.battle.passes), 'Hot Mic passes differ');
  check(sameJson(hotWorker.battle.cuts, hotMain.battle.cuts), 'Hot Mic catches differ');
  check(hotProgress.length > 0 && hotProgress.some((p) => p.total), 'Hot Mic worker sent no countable progress');
  pass('Hot Mic: main thread and worker match, with progress');

  note('Cancelling a long worker build…');
  let wake!: () => void;
  const firstProgress = new Promise<void>((resolve) => { wake = resolve; });
  const longJob = buildRaceInWorker({ racers: 10, seconds: 30, seed: 123456, rigWinner: 4 }, wake);
  await Promise.race([
    firstProgress,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error('the worker never reported progress')), 10000)),
  ]);
  longJob.cancel();
  check(await longJob.promise === null, 'cancel did not resolve the job as null');
  pass('cancel: a running worker build stops and resolves null');

  note('Checking the worker can start again after a cancel…');
  const recovered = await buildRaceInWorker({ racers: 2, seconds: 1, seed: 1, rigWinner: -1 }, () => {}).promise;
  check(recovered, 'worker did not recover after cancel');
  check(recovered.race.frames === 60, 'recovered race has the wrong length');
  pass('cancel: the next build starts a fresh worker');

  finish({ ok: true, checks, log });
}

void run().catch((error: unknown) => {
  console.error(error);
  finish({ ok: false, error: error instanceof Error ? error.message : String(error), checks, log });
});
