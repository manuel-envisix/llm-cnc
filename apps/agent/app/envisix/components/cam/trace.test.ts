import { describe, expect, it } from 'vitest';
import { buildGraph, closes, enclosedArea, route, snap, type Pt } from './trace';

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

  it('finds no way between separate drawings', () => {
    const two = buildGraph([
      ...square,
      [
        [20, 0],
        [30, 0],
      ],
    ]);
    expect(route(two, snap(two, [5, 0], 0.5)!, snap(two, [25, 0], 0.5)!)).toBeNull();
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
