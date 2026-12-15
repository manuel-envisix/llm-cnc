import { describe, expect, it } from 'vitest';

import { contourAt, type Pt } from './contour-pick';

const rect = (x0: number, y0: number, x1: number, y1: number): Pt[] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
];
// An O: a 60 × 40 outline with a 30 × 20 hole, and a square of its own beside it.
const shapes = [
  { index: 0, loops: [rect(0, 0, 60, 40), rect(15, 10, 45, 30)] },
  { index: 1, loops: [rect(80, 0, 110, 30)] },
];

describe('contourAt (Estlcam Auto picking)', () => {
  it('picks the outer outline near its line', () => {
    expect(contourAt(shapes, [30, 0.5], 1)).toEqual({ shape: 0, loop: 0 });
  });
  it('picks the hole near its line, not the shape around it', () => {
    expect(contourAt(shapes, [30, 10.4], 1)).toEqual({ shape: 0, loop: 1 });
  });
  it('picks nothing in the material between two contours', () => {
    expect(contourAt(shapes, [5, 5], 1)).toBeNull();
    expect(contourAt(shapes, [30, 20], 1)).toBeNull();
  });
  it('takes the nearer line when two are within reach', () => {
    const close = [{ index: 0, loops: [rect(0, 0, 10, 10), rect(1, 1, 9, 9)] }];
    expect(contourAt(close, [0.7, 5], 1)).toEqual({ shape: 0, loop: 1 });
    expect(contourAt(close, [0.3, 5], 1)).toEqual({ shape: 0, loop: 0 });
  });
});
