import { describe, expect, it } from 'vitest';
import { gridPoint, squareGrid } from './grid';

describe('grid snapping (Estlcam Raster)', () => {
  it('puts a free point on the nearest grid point', () => {
    expect(gridPoint([12.4, 7.6], squareGrid(1))).toEqual([12, 8]);
    expect(gridPoint([12.4, -7.6], squareGrid(0.5))).toEqual([12.5, -7.5]);
    expect(gridPoint([0.33, 0.67], squareGrid(0.1))).toEqual([0.3, 0.7]);
  });

  it('leaves the point free without a grid', () => {
    expect(gridPoint([12.4, 7.6], squareGrid(0))).toEqual([12.4, 7.6]);
  });

  it('runs X and Y spacing separately', () => {
    expect(gridPoint([12.4, 7.6], { x: 5, y: 2 })).toEqual([10, 8]);
  });

  it('is off when either spacing is 0', () => {
    expect(gridPoint([12.4, 7.6], { x: 5, y: 0 })).toEqual([12.4, 7.6]);
  });

  it("runs through the job's zero", () => {
    expect(gridPoint([12.4, 7.6], { x: 5, y: 5, at: [1.5, -0.5] })).toEqual([11.5, 9.5]);
  });
});
