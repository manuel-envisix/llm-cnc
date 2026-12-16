import { describe, expect, it } from 'vitest';
import { chamferBand, depthForWidth, grooveCentre, grooveWidth, shifted, sideFromClick } from './side-band';

describe('engraving band beside the line', () => {
  it('moves a line drawn upwards to +X for right and to −X for left', () => {
    const up: [number, number][] = [
      [10, 30],
      [10, 50],
    ];
    expect(grooveCentre(up, 'right', 3)).toEqual([
      [11.5, 30],
      [11.5, 50],
    ]);
    expect(grooveCentre(up, 'left', 3)).toEqual([
      [8.5, 30],
      [8.5, 50],
    ]);
    expect(grooveCentre(up, 'centre', 3)).toEqual(up);
  });

  it('moves a counter-clockwise square inwards to its left', () => {
    const square: [number, number][] = [
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
      [0, 0],
    ];
    const inner = shifted(square, 1, true);
    expect(inner).toEqual([
      [1, 1],
      [9, 1],
      [9, 9],
      [1, 9],
      [1, 1],
    ]);
  });

  it('reads the side from the end nearest to the click, as Estlcam does', () => {
    const up: [number, number][] = [
      [10, 30],
      [10, 50],
    ];
    expect(sideFromClick(up, [10, 35], 'right')).toBe('right');
    expect(sideFromClick(up, [10, 45], 'right')).toBe('left');
    expect(sideFromClick(up, [10, 45], 'centre')).toBe('centre');
  });

  it('widens a V-bit groove with the depth, up to the tool diameter', () => {
    const vbit = { type: 'v-bit', diameterMm: 12.7, angleDeg: 90 };
    expect(grooveWidth(vbit, 1)).toBeCloseTo(2, 6);
    expect(grooveWidth(vbit, 2)).toBeCloseTo(4, 6);
    expect(grooveWidth(vbit, 20)).toBe(12.7);
    expect(grooveWidth({ type: 'flat-end-mill', diameterMm: 3 }, 2)).toBe(3);
  });

  it('puts the chamfer band into the material: inside a part, outside a pocket', () => {
    const cw: [number, number][] = [
      [0, 0],
      [0, 10],
      [10, 10],
      [10, 0],
      [0, 0],
    ];
    expect(chamferBand(cw, 0, true, 2)[0]).toEqual([1, 1]);
    expect(chamferBand(cw, 0, false, 2)[0]).toEqual([-1, -1]);
    expect(chamferBand(cw, 1, true, 2)[0]).toEqual([-1, -1]);
  });

  it('turns a carve width into the depth of the V-bit, and back', () => {
    const vbit = { type: 'v-bit', diameterMm: 12.7, angleDeg: 90 };
    expect(depthForWidth(vbit, 4)).toBeCloseTo(2, 6);
    expect(grooveWidth(vbit, depthForWidth(vbit, 6)!)).toBeCloseTo(6, 6);
    // Wider than the bit: the bit's own width is the most it cuts.
    expect(depthForWidth(vbit, 20)).toBeCloseTo(6.35, 6);
    expect(depthForWidth({ type: 'flat-end-mill', diameterMm: 3 }, 2)).toBeNull();
  });
});
