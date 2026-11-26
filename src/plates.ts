/**
 * Nameplate placement for Mic Clash. Pure geometry, no canvas: the renderer measures names and hands the plates in,
 * so the same layout can be stress-tested headlessly.
 */

/** Nameplate and bar geometry, in world units (the whole world is then scaled by the renderer's zoom). */
export const PLATE = {
  minW: 136, h: 66, gap: 8, pad: 10, radius: 12,
  barH: 18, barTop: 35,
  nameFont: 26, nameBaseline: 25, hpFont: 14, hpBaseline: 14,
  /** The power tag shares the name line, so a crowded ring never needs a second label. */
  powerFont: 15,
  /** How far the plate top sits above the orb's edge, and how far the mic chip sits above the plate. */
  lift: -92, chip: 47,
};

/** The visible rectangle a plate has to stay inside. */
export interface PlateBounds { left: number; right: number; top: number; bottom: number }

export interface PlateItem {
  /** Fighter index, used for stable ordering. */
  i: number;
  /** Preferred centre x. */
  x: number;
  /** Preferred top y. */
  top: number;
  w: number;
  /** Holds the mic, so its chip needs room above the plate too. */
  mic: boolean;
}

const OVERLAP_GAP = 4;
const EDGE = 8;

function collides(a: PlateItem, b: PlateItem): boolean {
  const aTop = a.top - (a.mic ? PLATE.chip : 0), bTop = b.top - (b.mic ? PLATE.chip : 0);
  return Math.abs(a.x - b.x) < (a.w + b.w) / 2 + OVERLAP_GAP &&
    aTop < b.top + PLATE.h + OVERLAP_GAP && bTop < a.top + PLATE.h + OVERLAP_GAP;
}

function place<T extends PlateItem>(item: T, placed: T[], bounds: PlateBounds): T {
  const minTop = bounds.top + EDGE + (item.mic ? PLATE.chip : 0);
  const maxTop = bounds.bottom - PLATE.h - EDGE;
  const minX = bounds.left + EDGE + item.w / 2;
  const maxX = bounds.right - EDGE - item.w / 2;
  const clampX = (x: number) => Math.max(minX, Math.min(maxX, x));
  const clampTop = (top: number) => Math.max(minTop, Math.min(maxTop, top));
  const fits = (cand: T) => !placed.some((p) => collides(cand, p));

  // First choice: near the orb, stepping up a row and then outwards by a plate width.
  const home = clampTop(item.top);
  for (let row = 0; row < 5; row++) {
    const top = clampTop(home - row * (PLATE.h + 6));
    for (const nudge of [0, 1, -1, 2, -2, 3, -3, 4, -4]) {
      const cand = { ...item, x: clampX(item.x + nudge * (item.w + PLATE.gap)), top };
      if (fits(cand)) return cand;
    }
  }

  // Fallback: the free spot closest to home, scanned over the whole frame. Only crowded frames reach this.
  const ys: number[] = [];
  for (let y = minTop; y <= maxTop; y += 12) ys.push(y);
  ys.sort((a, b) => Math.abs(a - item.top) - Math.abs(b - item.top) || a - b);
  const xs: number[] = [];
  for (let x = minX; x <= maxX; x += 12) xs.push(x);
  xs.sort((a, b) => Math.abs(a - item.x) - Math.abs(b - item.x) || a - b);
  for (const top of ys) for (const x of xs) {
    const cand = { ...item, x, top };
    if (fits(cand)) return cand;
  }

  // No free spot (impossible for the supported lineups): keep it on-frame at home rather than dropping it.
  return { ...item, x: clampX(item.x), top: home };
}

/** Places every plate so no two overlap and none leaves the frame, keeping them as close to their orbs as possible. */
export function layoutPlates<T extends PlateItem>(items: T[], bounds: PlateBounds): T[] {
  const placed: T[] = [];
  for (const item of [...items].sort((a, b) => a.top - b.top || a.i - b.i)) placed.push(place(item, placed, bounds));
  return placed;
}
