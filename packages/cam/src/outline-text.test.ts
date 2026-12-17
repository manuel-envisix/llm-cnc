import { describe, expect, it } from 'vitest';
import {
  layoutOutlineText,
  planOutlineText,
  unsupportedOutlineCharacters,
} from './outline-text.ts';

const bounds = (loops: [number, number][][]) => {
  const xs = loops.flat().map((p) => p[0]);
  const ys = loops.flat().map((p) => p[1]);
  return { w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
};

describe('Text in an outline font', () => {
  it('lays letters out with counters inside, outlines counter-clockwise, counters clockwise', () => {
    const t = layoutOutlineText('Oa', 10);
    expect(t.letters.map((l) => [l.char, l.holes.length])).toEqual([
      ['O', 1],
      ['a', 1],
    ]);
    const area = (l: [number, number][]) =>
      l.reduce(
        (s, p, i) => s + p[0] * l[(i + 1) % l.length]![1] - l[(i + 1) % l.length]![0] * p[1],
        0,
      ) / 2;
    expect(area(t.letters[0]!.outer)).toBeGreaterThan(0);
    expect(area(t.letters[0]!.holes[0]!)).toBeLessThan(0);
    // The capital O of a 10 mm text is 13.7 mm tall, as in Estlcam.
    expect(bounds([t.letters[0]!.outer]).h).toBeCloseTo(13.7, 0);
    expect(t.widthMm).toBeGreaterThan(15);
  });

  it('gives each style the operations Estlcam describes', () => {
    const ops = (style: Parameters<typeof planOutlineText>[1]['style']) =>
      planOutlineText('O', { sizeMm: 10, style, x: 0, y: 0 }).operations;
    expect(ops('engraving')).toEqual([{ mode: 'outline' }, { mode: 'outline' }]);
    expect(ops('inner')).toEqual([
      { mode: 'outline', side: 'left' },
      { mode: 'outline', side: 'left' },
    ]);
    expect(ops('outer')[0]).toEqual({ mode: 'outline', side: 'right' });
    expect(ops('pocket')).toEqual([{ mode: 'pocket' }, { mode: 'island' }]);
    expect(ops('carve')).toEqual([{ mode: 'vcarve' }, { mode: 'island' }]);
    // A negative: the frame is cut, the letter stands, its counter is cut again.
    expect(ops('pocket-outside')).toEqual([
      { mode: 'pocket' },
      { mode: 'island' },
      { mode: 'pocket' },
    ]);
    expect(ops('carve-outside')[0]).toEqual({ mode: 'vcarve' });
    expect(ops('layer')).toEqual([{ mode: 'skip' }, { mode: 'skip' }]);
  });

  it('puts the frame 0.75 of the size round the text', () => {
    const p = planOutlineText('Oa', {
      sizeMm: 10,
      style: 'pocket-outside',
      x: 0,
      y: 0,
      frame: 'rectangle',
    });
    const frame = p.contours[0]!;
    expect(frame.role).toBe('frame');
    expect(bounds([frame.points]).w).toBeCloseTo(p.widthMm + 15, 1);
  });

  it('reports characters the font lacks', () => {
    expect(unsupportedOutlineCharacters('A€☃')).toEqual(['€', '☃']);
  });
});
