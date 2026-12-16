import { describe, expect, it } from 'vitest';
import { textLineAt } from './text-line';

describe('textLineAt (Estlcam: text on a clicked line)', () => {
  const lines = [
    {
      index: 3,
      points: [
        [0, 20],
        [100, 20],
      ] as [number, number][],
    },
  ];
  it('starts at the end nearest the click', () => {
    expect(textLineAt(lines, [20, 20.5], 1)).toEqual({ line: 3, reverse: false });
    expect(textLineAt(lines, [80, 19.5], 1)).toEqual({ line: 3, reverse: true });
  });
  it('is free text away from any line', () => {
    expect(textLineAt(lines, [50, 30], 1)).toBeNull();
  });
});
