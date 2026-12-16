import { describe, expect, it } from 'vitest';
import { project } from './view3d';

// A feed from (0,0,0) down to (0,0,-5) and along X to (10,0,-5); a rapid up.
const moves = [1, 0, 0, 0, 0, 0, -5, 1, 1, 0, 0, -5, 10, 0, -5, 2, 0, 10, 0, -5, 10, 0, 5, 3];

describe('project (Estlcam: the preview turned in 3D)', () => {
  it('shows the top view without depth', () => {
    const top = project(moves, 0, 0);
    expect(top.box[2]).toBeCloseTo(10);
    expect(top.box[3]).toBeCloseTo(0);
  });
  it('shows the depth when tilted to the front', () => {
    const front = project(moves, 0, 90);
    // The view fits the cuts: 5 mm deep; the rapid above them may run past it.
    expect(front.box[3]).toBeCloseTo(5);
    expect(front.rapid).not.toBe('');
    expect(front.cut.split('M')).toHaveLength(3);
  });
  it('turns about Z', () => {
    const turned = project(moves, 90, 0);
    expect(turned.box[2]).toBeCloseTo(0);
    expect(turned.box[3]).toBeCloseTo(10);
  });
});
