/// <reference lib="webworker" />
import { buildDuel } from './clash';
import { buildHotMic } from './hotmic';
import { buildOnbeat, runData } from './onbeat';
import { buildRush } from './rush';
import { buildRace } from './sim';
import type { BuildProgress } from './buildProgress';
import type { BuildRequest, BuildResponse } from './buildTypes';

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = (event: MessageEvent<BuildRequest>) => {
  const request = event.data;
  const post = (response: BuildResponse): void => { ctx.postMessage(response); };
  const progress = (p: BuildProgress): void => { post({ id: request.id, type: 'progress', progress: p }); };
  const done = (result: unknown): void => { post({ id: request.id, type: 'done', result }); };

  void (async () => {
    try {
      if (request.kind === 'race') {
        done(await buildRace(request.options, progress));
      } else if (request.kind === 'onbeat') {
        const built = buildOnbeat(request.options, progress);
        done({ level: built.level, run: runData(built.run), riggedOk: built.riggedOk, attempts: built.attempts });
      } else if (request.kind === 'clash') {
        done(buildDuel(request.options, progress));
      } else if (request.kind === 'hotmic') {
        done(buildHotMic(request.options, progress));
      } else {
        done(buildRush(request.options, progress));
      }
    } catch (e) {
      post({ id: request.id, type: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  })();
};
