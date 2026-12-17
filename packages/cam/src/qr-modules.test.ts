import { describe, expect, it } from 'vitest';
import { planQr, readQrGrid } from './qr-modules.ts';

/** A picture of `rows` (# is dark), every module `px` pixels, with a white border. */
const picture = (rows: string[], px: number, border = 3) => {
  const width = rows[0]!.length * px + border * 2;
  const height = rows.length * px + border * 2;
  const rgba = new Uint8Array(width * height * 4).fill(255);
  rows.forEach((row, r) =>
    [...row].forEach((ch, c) => {
      if (ch !== '#') return;
      for (let dy = 0; dy < px; dy++) {
        for (let dx = 0; dx < px; dx++) {
          const i = ((border + r * px + dy) * width + border + c * px + dx) * 4;
          rgba[i] = rgba[i + 1] = rgba[i + 2] = 0;
        }
      }
    }),
  );
  return { width, height, rgba };
};

const CODE = ['#.###', '.#.#.', '###.#', '.#..#', '#####'];

describe('QR code from a picture', () => {
  it('reads the module grid, at any scale and inverted', () => {
    for (const px of [4, 9]) {
      const g = readQrGrid(picture(CODE, px));
      expect(g.rows.map((r) => r.map((d) => (d ? '#' : '.')).join(''))).toEqual(CODE);
    }
    const inv = readQrGrid(picture(CODE, 5), true);
    expect(inv.rows[0]!.map((d) => (d ? '#' : '.')).join('')).toBe('.#...');
  });

  it('refuses a picture without dark pixels', () => {
    const rgba = new Uint8Array(16 * 4).fill(255);
    expect(() => readQrGrid({ width: 4, height: 4, rgba })).toThrow(/no dark/);
  });

  it('joins neighbouring modules of a row for the pocket, with the overlap', () => {
    const g = readQrGrid(picture(CODE, 6));
    const plan = planQr(g, {
      style: 'pocket',
      sizeMm: 50,
      toolDiameterMm: 3,
      overlapMm: 0.2,
      x: 10,
      y: 20,
    });
    // Runs per row: 2, 2, 2, 2 and 1.
    expect(plan.contours.length).toBe(9);
    expect(plan.widthMm).toBeCloseTo(50);
    const top = plan.contours[0]!;
    expect(top[0]![0]).toBeCloseTo(10 - 0.1);
    expect(top[2]![1]).toBeCloseTo(20 + 4 * 10 + 10 + 0.1);
  });

  it('makes one hole per module, as far apart as the tool less the overlap', () => {
    const plan = planQr(readQrGrid(picture(CODE, 6)), {
      style: 'drill',
      sizeMm: 99,
      toolDiameterMm: 2,
      overlapMm: 0.5,
      x: 0,
      y: 0,
    });
    expect(plan.contours.length).toBe(CODE.join('').replaceAll('.', '').length);
    expect(plan.widthMm).toBeCloseTo(5 * 1.5);
  });
});
