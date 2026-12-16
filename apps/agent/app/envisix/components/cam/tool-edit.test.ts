import { describe, expect, it } from 'vitest';
import type { Tool } from '@/envisix/lib/types';
import { usersOf, withCell } from './tool-edit';

const tool: Tool = {
  id: 'em-3',
  name: 'End mill 3',
  type: 'flat-end-mill',
  diameterMm: 3,
  feedRateMmPerMin: 600,
  plungeRateMmPerMin: 200,
  depthPerPassMm: 1,
  materials: [{ material: 'MDF', feedRateMmPerMin: 900 }],
};

describe('tool table cells', () => {
  it('changes size and angle on the tool itself', () => {
    expect(withCell(tool, 'MDF', 'diameterMm', 3.175).diameterMm).toBe(3.175);
  });

  it('puts cutting data into the row of the current material', () => {
    const next = withCell(tool, 'mdf', 'feedRateMmPerMin', 1200);
    expect(next.feedRateMmPerMin).toBe(600);
    expect(next.materials).toEqual([{ material: 'MDF', feedRateMmPerMin: 1200 }]);
    const oak = withCell(tool, 'Oak', 'depthPerPassMm', 0.5);
    expect(oak.materials).toEqual([
      { material: 'MDF', feedRateMmPerMin: 900 },
      { material: 'Oak', depthPerPassMm: 0.5 },
    ]);
  });

  it('changes the defaults without a material', () => {
    expect(withCell(tool, null, 'plungeRateMmPerMin', 150).plungeRateMmPerMin).toBe(150);
  });
});

describe('usersOf', () => {
  it('finds own, installed default, chamfer, finishing and pocketing users', () => {
    const shapes = [
      { index: 0, mode: 'part', toolId: null },
      { index: 1, mode: 'pocket', toolId: 'a', pocketToolId: 'b' },
      { index: 2, mode: 'part', toolId: 'a', chamferToolId: 'v' },
      { index: 3, mode: 'skip', toolId: null },
      { index: 4, mode: 'part', toolId: 'a', finishToolId: 'b' },
    ];
    expect(usersOf(shapes, 'inst', 'inst')).toEqual([0]);
    expect(usersOf(shapes, 'a', 'inst')).toEqual([1, 2, 4]);
    expect(usersOf(shapes, 'b', 'inst')).toEqual([1, 4]);
    expect(usersOf(shapes, 'v', 'inst')).toEqual([2]);
  });
});
