import { describe, expect, it } from 'vitest';
import { buildGraph, closes, enclosedArea, gridPoint, route, snap, type Pt } from './trace';

// A 10 × 10 square as four separate lines (as DXF LINE entities), and a diagonal from the
// lower-left corner to a point outside the square.
const square: Pt[][] = [
  [
    [0, 0],
    [10, 0],
  ],
  [
    [10, 0],
    [10, 10],
  ],
  [
    [10, 10],
    [0, 10],
  ],
  [
    [0, 10],
    [0, 0],
  ],
];

describe('manual contour route', () => {
  const g = buildGraph(square);

  it('merges coinciding ends into one point', () => {
    expect(g.xs.length).toBe(4);
    expect(g.segs.length).toBe(4);
  });

  it('snaps to a corner before a segment', () => {
    expect(snap(g, [0.3, 0.2], 1)).toMatchObject({ kind: 'node', at: [0, 0] });
    expect(snap(g, [5, 0.4], 1)).toMatchObject({ kind: 'edge', at: [5, 0] });
    expect(snap(g, [5, 5], 1)).toBeNull();
  });

  it('follows the drawing around a corner', () => {
    const from = snap(g, [5, 0], 0.5)!;
    const to = snap(g, [10, 5], 0.5)!;
    expect(route(g, from, to)).toEqual([
      [5, 0],
      [10, 0],
      [10, 5],
    ]);
  });

  it('takes the shorter way round', () => {
    const from = snap(g, [2, 0], 0.5)!;
    const to = snap(g, [0, 2], 0.5)!;
    expect(route(g, from, to)).toEqual([
      [2, 0],
      [0, 0],
      [0, 2],
    ]);
  });

  it('goes straight along one segment', () => {
    const from = snap(g, [2, 0], 0.5)!;
    const to = snap(g, [8, 0], 0.5)!;
    expect(route(g, from, to)).toEqual([
      [2, 0],
      [8, 0],
    ]);
  });

  it('bridges the smallest gap between separate lines (Estlcam Nahpunkt)', () => {
    const two = buildGraph([
      ...square,
      [
        [12, 0],
        [30, 0],
      ],
    ]);
    expect(route(two, snap(two, [5, 0], 0.5)!, snap(two, [25, 0], 0.5)!)).toEqual([
      [5, 0],
      [10, 0],
      [12, 0],
      [25, 0],
    ]);
  });

  it('bridges from a line end to the middle of another line', () => {
    const t = buildGraph([
      ...square,
      [
        [5, -3],
        [5, -20],
      ],
    ]);
    expect(route(t, snap(t, [2, 0], 0.5)!, snap(t, [5, -15], 0.5)!)).toEqual([
      [2, 0],
      [5, 0],
      [5, -3],
      [5, -15],
    ]);
  });

  it('changes lines where they cross without a shared point (Estlcam Schnittpunkt)', () => {
    const x = buildGraph([
      [
        [0, 0],
        [10, 10],
      ],
      [
        [0, 10],
        [10, 0],
      ],
    ]);
    expect(route(x, snap(x, [1, 1], 0.1)!, snap(x, [9, 1], 0.1)!)).toEqual([
      [1, 1],
      [5, 5],
      [9, 1],
    ]);
  });

  it('prefers a way over shared points to one over a crossing, like Estlcam', () => {
    // The square's diagonal crosses a line through the square; the start and end share the
    // square's outline, so the search keeps to it.
    const g2 = buildGraph([
      ...square,
      [
        [-2, 5],
        [12, 5],
      ],
    ]);
    const r = route(g2, snap(g2, [3, 0], 0.1)!, snap(g2, [7, 0], 0.1)!);
    expect(r).toEqual([
      [3, 0],
      [7, 0],
    ]);
  });

  it('connects a line that ends on a segment (T joint)', () => {
    // The square split by a line from the middle of the bottom to the middle of the top.
    const t = buildGraph([
      ...square,
      [
        [5, 0],
        [5, 10],
      ],
    ]);
    expect(route(t, snap(t, [2, 0], 0.5)!, snap(t, [5, 8], 0.5)!)).toEqual([
      [2, 0],
      [5, 0],
      [5, 8],
    ]);
  });

  it('closes at the start and measures the area', () => {
    const pts: Pt[] = [
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
    ];
    expect(closes(pts, [0.2, 0.1], 0.5)).toBe(true);
    expect(closes(pts.slice(0, 2), [0, 0], 0.5)).toBe(false);
    expect(enclosedArea(pts)).toBe(100);
  });
});

describe('grid snapping (Estlcam Raster)', () => {
  it('puts a free point on the nearest grid point', () => {
    expect(gridPoint([12.4, 7.6], 1)).toEqual([12, 8]);
    expect(gridPoint([12.4, -7.6], 0.5)).toEqual([12.5, -7.5]);
    expect(gridPoint([0.33, 0.67], 0.1)).toEqual([0.3, 0.7]);
  });

  it('leaves the point free without a grid', () => {
    expect(gridPoint([12.4, 7.6], 0)).toEqual([12.4, 7.6]);
  });
});
