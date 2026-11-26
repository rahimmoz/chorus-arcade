/** Progress a game build can report while it searches seeds. No DOM or audio types, so the worker shares it. */
export interface BuildProgress {
  message: string;
  /** 1-based step, when the phase has a countable number of steps */
  attempt?: number;
  /** total steps for this phase */
  total?: number;
}

export type ProgressFn = (progress: BuildProgress) => void;
