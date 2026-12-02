import { describe, expect, it } from 'vitest';
import { probeFootprintTouches } from './simulated-adapter.ts';

const at = (x: number, y: number, rotationDeg = 0) => ({
  mode: 'fixed' as const,
  x,
  y,
  rotationDeg,
  base: 'stock' as const,
});

describe('probe footprint contact', () => {
  it('counts the tool radius at the plate edge (round plate)', () => {
    const circle = { kind: 'circle' as const, radiusMm: 15 };
    expect(probeFootprintTouches(circle, at(0, 0), { x: 16, y: 0 }, 1.5)).toBe(true);
    expect(probeFootprintTouches(circle, at(0, 0), { x: 17, y: 0 }, 1.5)).toBe(false);
    // A V-bit touches only with its tip.
    expect(probeFootprintTouches(circle, at(0, 0), { x: 16, y: 0 }, 0.1)).toBe(false);
  });

  it('rotates rectangular plates', () => {
    const rect = { kind: 'rect' as const, widthMm: 40, lengthMm: 10 };
    expect(probeFootprintTouches(rect, at(0, 0), { x: 18, y: 0 }, 0)).toBe(true);
    expect(probeFootprintTouches(rect, at(0, 0, 90), { x: 18, y: 0 }, 0)).toBe(false);
    expect(probeFootprintTouches(rect, at(0, 0, 90), { x: 0, y: 18 }, 0)).toBe(true);
  });
});
