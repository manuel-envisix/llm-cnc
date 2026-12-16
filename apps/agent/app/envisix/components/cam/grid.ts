/**
 * The grid of the edit panel (Estlcam Raster): a spacing in X and one in Y, aligned to the job's
 * X0 Y0. A 0 in either field turns it off, as in Estlcam.
 */
export type Pt = [number, number];

export interface Grid {
  x: number;
  y: number;
  /** The point the grid lines run through: the job's zero. */
  at?: Pt | undefined;
}

export const NO_GRID: Grid = { x: 0, y: 0 };

/** A square grid through 0, 0. */
export const squareGrid = (mm: number): Grid => ({ x: mm, y: mm });

export const gridOn = (g: Grid): boolean => g.x > 0 && g.y > 0;

const round = (v: number) => Math.round(v * 1e6) / 1e6;

/** The grid point nearest `p`; `p` itself when the grid is off. */
export function gridPoint(p: Pt, g: Grid): Pt {
  if (!gridOn(g)) return p;
  const [ox, oy] = g.at ?? [0, 0];
  return [
    round(ox + Math.round((p[0] - ox) / g.x) * g.x),
    round(oy + Math.round((p[1] - oy) / g.y) * g.y),
  ];
}
