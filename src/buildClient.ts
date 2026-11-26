import type { BuildProgress, ProgressFn } from './buildProgress';
import type { BuildKind, BuildPayload, BuildRequest, BuildResponse, BuildResults, OnbeatBuildData } from './buildTypes';
import type { DuelBuild, DuelOptions } from './clash';
import type { HotMicBuild, HotMicOptions } from './hotmic';
import type { OnbeatOptions } from './onbeat';
import type { RushBuild, RushOptions } from './rush';
import type { BuildOptions, BuildResult } from './sim';

export interface BuildJob<T> {
  /** Resolves with the build, or null when this job was cancelled. */
  readonly promise: Promise<T | null>;
  cancel(): void;
}

interface Pending {
  progress: ProgressFn;
  resolve(value: unknown): void;
  reject(error: unknown): void;
}

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, Pending>();

function failAll(error: Error): void {
  for (const task of pending.values()) task.reject(error);
  pending.clear();
}

function ensureWorker(): Worker {
  if (worker) return worker;
  const w = new Worker(new URL('./buildWorker.ts', import.meta.url), { type: 'module' });
  w.onmessage = (event: MessageEvent<BuildResponse>) => {
    const message = event.data;
    const task = pending.get(message.id);
    if (!task) return;
    if (message.type === 'progress') {
      task.progress(message.progress);
      return;
    }
    pending.delete(message.id);
    if (message.type === 'done') task.resolve(message.result);
    else task.reject(new Error(message.message));
  };
  w.onerror = (event) => {
    if (worker !== w) return; // a terminated worker's late error must not fail a new job
    console.error('Build worker failed:', event.message);
    failAll(new Error(event.message || 'The build worker failed.'));
    worker = null;
    w.terminate();
  };
  worker = w;
  return w;
}

/** Starts one build in the shared worker. Cancel terminates it, so even a synchronous seed search stops at once. */
export function startBuild<K extends BuildKind>(
  payload: Extract<BuildPayload, { kind: K }>,
  onProgress: ProgressFn,
): BuildJob<BuildResults[K]> {
  const w = ensureWorker();
  const id = nextId++;
  let settled = false;
  let cancel = (): void => {};

  const promise = new Promise<BuildResults[K] | null>((resolve, reject) => {
    const task: Pending = {
      progress: onProgress,
      resolve: (value) => {
        if (settled) return;
        settled = true;
        pending.delete(id);
        resolve(value as BuildResults[K]);
      },
      reject: (error) => {
        if (settled) return;
        settled = true;
        pending.delete(id);
        reject(error);
      },
    };

    cancel = () => {
      if (settled) return;
      settled = true;
      pending.delete(id);
      // A job is the unit of cancel: terminate the worker so a long synchronous search stops immediately.
      if (worker === w) {
        worker = null;
        w.terminate();
      }
      for (const [otherId, other] of pending) {
        if (otherId === id) continue;
        other.reject(new Error('The build worker was cancelled.'));
      }
      pending.clear();
      resolve(null);
    };

    pending.set(id, task);
    try {
      w.postMessage({ ...payload, id } as BuildRequest);
    } catch (e) {
      settled = true;
      pending.delete(id);
      reject(e);
    }
  });

  return { promise, cancel: () => cancel() };
}

export const buildRaceInWorker = (options: BuildOptions, onProgress: ProgressFn): BuildJob<BuildResult> =>
  startBuild({ kind: 'race', options }, onProgress);

export const buildOnbeatInWorker = (options: OnbeatOptions, onProgress: ProgressFn): BuildJob<OnbeatBuildData> =>
  startBuild({ kind: 'onbeat', options }, onProgress);

export const buildDuelInWorker = (
  options: DuelOptions & { rigWinner: number }, onProgress: ProgressFn,
): BuildJob<DuelBuild> => startBuild({ kind: 'clash', options }, onProgress);

export const buildHotMicInWorker = (
  options: HotMicOptions & { rigWinner: number }, onProgress: ProgressFn,
): BuildJob<HotMicBuild> => startBuild({ kind: 'hotmic', options }, onProgress);

export const buildRushInWorker = (
  options: RushOptions & { rigWinner: number }, onProgress: ProgressFn,
): BuildJob<RushBuild> => startBuild({ kind: 'rush', options }, onProgress);

export type { BuildProgress };
