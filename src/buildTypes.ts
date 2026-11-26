import type { BuildProgress } from './buildProgress';
import type { DuelBuild, DuelOptions } from './clash';
import type { HotMicBuild, HotMicOptions } from './hotmic';
import type { OnbeatBuild, OnbeatOptions, OnbeatRunData } from './onbeat';
import type { RushBuild, RushOptions } from './rush';
import type { BuildOptions, BuildResult } from './sim';

/** Onbeat's worker result: its run is plain data, because a class loses its prototype through postMessage. */
export type OnbeatBuildData = Omit<OnbeatBuild, 'run'> & { run: OnbeatRunData };

/** What each kind of build returns, serialized for structured clone. */
export interface BuildResults {
  race: BuildResult;
  onbeat: OnbeatBuildData;
  clash: DuelBuild;
  hotmic: HotMicBuild;
  rush: RushBuild;
}

export type BuildKind = keyof BuildResults;

export type BuildPayload =
  | { kind: 'race'; options: BuildOptions }
  | { kind: 'onbeat'; options: OnbeatOptions }
  | { kind: 'clash'; options: DuelOptions & { rigWinner: number } }
  | { kind: 'hotmic'; options: HotMicOptions & { rigWinner: number } }
  | { kind: 'rush'; options: RushOptions & { rigWinner: number } };

export type BuildRequest =
  | { id: number; kind: 'race'; options: BuildOptions }
  | { id: number; kind: 'onbeat'; options: OnbeatOptions }
  | { id: number; kind: 'clash'; options: DuelOptions & { rigWinner: number } }
  | { id: number; kind: 'hotmic'; options: HotMicOptions & { rigWinner: number } }
  | { id: number; kind: 'rush'; options: RushOptions & { rigWinner: number } };

export type BuildResponse =
  | { id: number; type: 'progress'; progress: BuildProgress }
  | { id: number; type: 'done'; result: unknown }
  | { id: number; type: 'error'; message: string };
