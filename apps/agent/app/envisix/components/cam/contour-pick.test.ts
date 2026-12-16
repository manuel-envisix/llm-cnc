import { describe, expect, it } from 'vitest';

import {
  contourAt,
  dissolvePlan,
  islandPlan,
  onLoop,
  overcutMark,
  type Pt,
} from './contour-pick';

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

describe('islandPlan (Estlcam Island)', () => {
  const objects = [
    { index: 0, mode: 'part', loops: [rect(0, 0, 60, 40)] },
    { index: 1, mode: 'cutout', loops: [rect(15, 10, 45, 30)] },
    { index: 2, mode: 'skip', loops: [rect(2, 2, 6, 6)] },
    { index: 3, mode: 'part', loops: [rect(80, 0, 110, 30)] },
  ];
  it('makes the selected outer object a pocket and the objects inside it islands', () => {
    expect(islandPlan(objects, [0])).toEqual({ pockets: [0], islands: [1] });
  });
  it('gives the same result with the inner object selected as well', () => {
    expect(islandPlan(objects, [0, 1])).toEqual({ pockets: [0], islands: [1] });
  });
  it('leaves contours without an operation and objects outside alone', () => {
    expect(islandPlan(objects, [3])).toEqual({ pockets: [3], islands: [] });
  });
  it('takes only the selected islands when some inside are selected', () => {
    const more = [...objects, { index: 4, mode: 'part', loops: [rect(50, 2, 55, 7)] }];
    // Without a choice both objects inside stay standing; with 4 chosen, 1 is cleared over.
    expect(islandPlan(more, [0])).toEqual({ pockets: [0], islands: [1, 4] });
    expect(islandPlan(more, [0, 4])).toEqual({ pockets: [0], islands: [4] });
  });
});

describe('dissolvePlan (Island on a pocket with islands)', () => {
  const objects = [
    { index: 0, mode: 'pocket', loops: [rect(0, 0, 60, 40)] },
    { index: 1, mode: 'island', loops: [rect(15, 10, 45, 30)] },
    { index: 2, mode: 'island', loops: [rect(80, 0, 90, 10)] },
    { index: 3, mode: 'pocket', loops: [rect(100, 0, 110, 10)] },
  ];
  it('gives the pocket and its islands back their operation and selects them', () => {
    expect(dissolvePlan(objects, [0], { 0: 'cutout', 1: 'part' })).toEqual({
      modes: { 0: 'cutout', 1: 'part' },
      select: [0, 1],
    });
  });
  it('falls back to Hole when the operation before is not known', () => {
    expect(dissolvePlan(objects, [0])?.modes).toEqual({ 0: 'cutout', 1: 'cutout' });
  });
  it('leaves a pocket without islands to Island', () => {
    expect(dissolvePlan(objects, [3])).toBeNull();
  });
});

describe('onLoop (tab dot on the tool path)', () => {
  const square = rect(0, 0, 10, 10);
  it('lies outside the contour for a positive offset, whichever way the loop runs', () => {
    expect(onLoop([5, -3], square, 1.5).at).toEqual([5, -1.5]);
    expect(onLoop([5, -3], [...square].reverse(), 1.5).at).toEqual([5, -1.5]);
  });
  it('lies inside for a negative offset', () => {
    expect(onLoop([5, 2], square, -1.5).at).toEqual([5, 1.5]);
  });
});

describe('overcutMark (Freifräsen)', () => {
  const r = 1.5;
  const k = r / Math.SQRT2;
  it('puts the tool inside a hole at its corner', () => {
    const at = overcutMark([rect(0, 0, 10, 10)], 'cutout', [0, 0], r)!;
    expect(at[0]).toBeCloseTo(k, 6);
    expect(at[1]).toBeCloseTo(k, 6);
  });
  it('puts the tool outside a part at an inside corner of its outline', () => {
    // An L shape: (10, 10) is an inside corner of the outline.
    const l: Pt[] = [[0, 0], [20, 0], [20, 10], [10, 10], [10, 20], [0, 20], [0, 0]];
    const at = overcutMark([l], 'part', [10, 10], r)!;
    expect(at[0]).toBeCloseTo(10 + k, 6);
    expect(at[1]).toBeCloseTo(10 + k, 6);
  });
  it('is null for a point that is no corner', () => {
    expect(overcutMark([rect(0, 0, 10, 10)], 'cutout', [5, 5], r)).toBeNull();
  });
});
