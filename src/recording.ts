/**
 * What every game bakes. A game owns its own rules; this is the part the mixer, the renderers and the exporter all
 * understand, so a new game only has to produce one of these.
 *
 * `leader` is the contract: the racer at `leader[f]` is the one whose voice plays on frame f, so "whoever wins the
 * exchange sings" works the same in a race, a jump run or a duel.
 */
export interface Recording {
  fps: number;
  frames: number;
  n: number;
  /** x, y, angle for every racer on every frame: [(frame * n + i) * 3] */
  pos: Float32Array;
  /** index of whoever is singing on each frame */
  leader: Int16Array;
  /** racer that won, or -1 if nobody finished */
  winner: number;
  winnerFrame: number;
}
