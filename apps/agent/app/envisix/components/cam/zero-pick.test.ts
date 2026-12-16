import { describe, expect, it } from 'vitest';
import { evalNumber } from '@/envisix/lib/calc';
import { squareGrid } from './grid';
import {
  circleOf,
  circleThrough,
  distinctivePoints,
  intersection,
  lineAt,
  parseMargin,
  snapPoint,
  type Pt,
} from '@/envisix/components/cam/zero-pick';

const ring = (cx: number, cy: number, r: number, n = 48): Pt[] => {
  const pts: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const a = (2 * Math.PI * i) / n;
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return pts;
};

/** A 20 × 10 rectangle whose right end is a half circle, as a DXF gives it: arcs as short lines. */
const slot = (): Pt[] => {
  const pts: Pt[] = [
    [0, 0],
    [20, 0],
  ];
  for (let i = 1; i < 12; i++) {
    const a = -Math.PI / 2 + (Math.PI * i) / 12;
    pts.push([20 + 5 * Math.cos(a), 5 + 5 * Math.sin(a)]);
  }
  pts.push([20, 10], [0, 10], [0, 0]);
  return pts;
};

describe('zero point picking (Estlcam point functions)', () => {
  it('marks the first corner of a loop that ends on it twice (as the server sends loops)', () => {
    const square: Pt[] = [
      [30, 30],
      [50, 30],
      [50, 50],
      [30, 50],
      [30, 30],
      [30, 30],
    ];
    expect(distinctivePoints([square])).toContainEqual([30, 30]);
    expect(distinctivePoints([square])).toHaveLength(4);
  });

  it('marks circle centres, corners and line-to-arc joints, not points along arcs', () => {
    expect(circleOf(ring(5, 5, 3))?.centre[0]).toBeCloseTo(5);
    // Uneven spacing, as DXF circles come: many points on one side.
    const uneven = [...ring(5, 5, 3, 96).slice(0, 40), ...ring(5, 5, 3, 12).slice(5)];
    expect(circleOf(uneven)?.centre[0]).toBeCloseTo(5, 1);
    expect(circleOf(uneven)?.centre[1]).toBeCloseTo(5, 1);
    const points = distinctivePoints([ring(50, 50, 10), slot()]);
    const has = (x: number, y: number) => points.some((p) => Math.hypot(p[0] - x, p[1] - y) < 1e-6);
    expect(has(50, 50)).toBe(true);
    expect(has(0, 0)).toBe(true);
    expect(has(0, 10)).toBe(true);
    expect(has(20, 0)).toBe(true);
    expect(has(20, 10)).toBe(true);
    // Nothing on the circle itself and nothing in the middle of the half circle.
    expect(points.some((p) => Math.abs(Math.hypot(p[0] - 50, p[1] - 50) - 10) < 1e-6)).toBe(false);
    expect(has(25, 5)).toBe(false);
  });

  it('snaps to the nearest point in reach, else to the grid, else stays free', () => {
    const pts: Pt[] = [[10, 10]];
    expect(snapPoint(pts, [10.4, 9.8], 1)).toEqual({ at: [10, 10], kind: 'point' });
    expect(snapPoint(pts, [13.4, 9.8], 1, squareGrid(1))).toEqual({ at: [13, 10], kind: 'grid' });
    expect(snapPoint(pts, [13.4, 9.8], 1)).toEqual({ at: [13.4, 9.8], kind: 'free' });
  });

  it('crosses two clicked lines where both are extended', () => {
    const polys: Pt[][] = [
      [
        [0, 0],
        [5, 5],
        [10, 10],
      ],
      [
        [20, 0],
        [15, 5],
      ],
    ];
    // A line split into two pieces counts as one line.
    expect(lineAt(polys, [2, 2.2], 1)).toEqual([
      [0, 0],
      [10, 10],
    ]);
    const a = lineAt(polys, [2, 2.2], 1)!;
    const b = lineAt(polys, [17, 3], 1)!;
    const x = intersection(a, b)!;
    expect(x[0]).toBeCloseTo(10);
    expect(x[1]).toBeCloseTo(10);
    expect(
      intersection(
        [
          [0, 0],
          [1, 0],
        ],
        [
          [0, 1],
          [1, 1],
        ],
      ),
    ).toBeNull();
    expect(lineAt(polys, [40, 40], 1)).toBeNull();
  });

  it('finds the centre of the circle through three clicked points', () => {
    const c = circleThrough([13, 5], [5, 13], [-3, 5])!;
    expect(c.centre[0]).toBeCloseTo(5);
    expect(c.centre[1]).toBeCloseTo(5);
    expect(c.radius).toBeCloseTo(8);
    expect(circleThrough([0, 0], [1, 1], [2, 2])).toBeNull();
  });

  it('reads Estlcam margin texts', () => {
    expect(parseMargin('10', evalNumber)).toEqual({ leftMm: 10, frontMm: 10 });
    expect(parseMargin('R5 F10', evalNumber)).toEqual({ rightMm: 5, frontMm: 10 });
    expect(parseMargin('l2,5b3', evalNumber)).toEqual({ leftMm: 2.5, backMm: 3 });
    expect(parseMargin('C 5+25/2+1', evalNumber)).toEqual({
      centreLine: true,
      leftMm: 18.5,
      frontMm: 18.5,
    });
    expect(parseMargin('C R5', evalNumber)).toEqual({ centreLine: true, rightMm: 5 });
    expect(parseMargin('', evalNumber)).toBeNull();
    expect(parseMargin('X5', evalNumber)).toBeNull();
    expect(parseMargin('-3', evalNumber)).toBeNull();
  });
});
