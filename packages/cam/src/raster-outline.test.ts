import { describe, expect, it } from 'vitest';
import { traceRasterOutline } from './raster-outline.ts';

/** Builds an RGBA image from a coverage function (1 = ink, 0 = dark background), anti-aliased. */
function image(w: number, h: number, ink: (x: number, y: number) => boolean, samples = 4) {
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let hits = 0;
      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          if (ink(x + (sx + 0.5) / samples, y + (sy + 0.5) / samples)) hits++;
        }
      }
      const c = Math.round(10 + (230 * hits) / samples ** 2);
      rgba.set([c / 4, c / 2, c, 255], (y * w + x) * 4);
    }
  }
  return rgba;
}

const polygons = (svg: string) =>
  [...svg.matchAll(/points="([^"]+)"/g)].map((m) => m[1]!.split(' ').length);

describe('traceRasterOutline', () => {
  it('keeps a thin gap between two shapes apart (logo marks)', () => {
    // Two bars separated by a 1.2 px gap.
    const rgba = image(
      60,
      30,
      (x, y) => y > 5 && y < 25 && ((x > 5 && x < 29) || (x > 30.2 && x < 55)),
    );
    const { svg } = traceRasterOutline(60, 30, rgba);
    expect(polygons(svg)).toHaveLength(2);
  });

  it('traces a diagonal edge as a straight line, not a pixel staircase', () => {
    // A triangle with a 1:3 slope hypotenuse.
    const rgba = image(100, 40, (x, y) => y > 5 && y < 35 && x > 5 && x < 5 + (y - 5) * 3);
    const { svg, width, height } = traceRasterOutline(100, 40, rgba);
    expect(polygons(svg)).toEqual([expect.any(Number)]);
    expect(polygons(svg)[0]).toBeLessThanOrEqual(6);
    // The acute tip thinner than a pixel is cut back slightly.
    expect(Math.abs(width - 90)).toBeLessThan(2);
    expect(height).toBeCloseTo(30, 0);
  });

  it('keeps holes of letters as separate outlines', () => {
    const rgba = image(40, 40, (x, y) => {
      const r = Math.hypot(x - 20, y - 20);
      return r < 15 && r > 8;
    });
    expect(polygons(traceRasterOutline(40, 40, rgba).svg)).toHaveLength(2);
  });

  it('rejects images without contrast', () => {
    expect(() =>
      traceRasterOutline(
        10,
        10,
        image(10, 10, () => false),
      ),
    ).toThrow(/No engraving/);
  });
});
