import { describe, expect, it } from 'vitest';
import { fitArcs } from './arc-fit.ts';

const corner = (cx: number, cy: number, r: number, from: number, to: number, n: number) =>
  Array.from({ length: n + 1 }, (_, i) => {
    const a = ((from + ((to - from) * i) / n) * Math.PI) / 180;
    const x = Math.round((cx + r * Math.cos(a)) * 1000) / 1000;
    const y = Math.round((cy + r * Math.sin(a)) * 1000) / 1000;
    return `G1 X${x} Y${y}`;
  });

describe('fitArcs', () => {
  it('turns the chords of a rounded corner into one G3', () => {
    const lines = ['G0 X65 Y3.5', ...corner(65, 5, 1.5, -90, 0, 8).slice(1), 'G1 Y45'];
    const out = fitArcs(lines);
    expect(out).toHaveLength(3);
    expect(out[1]).toMatch(/^G3 X66\.5 Y5 I0(\.\d+)? J1\.5|^G3 X66\.5 Y5 I-?0\.00\d J1\.49\d/);
    expect(out[2]).toBe('G1 Y45');
  });

  it('uses G2 for a clockwise run', () => {
    const lines = ['G0 X66.5 Y5', ...corner(65, 5, 1.5, 0, -90, 8).slice(1)];
    expect(fitArcs(lines)[1]).toMatch(/^G2 X65 Y3\.5/);
  });

  it('keeps straight moves, short runs and moves with Z as they are', () => {
    const lines = [
      'G0 X0 Y0',
      'G1 X10 Y0',
      'G1 X10 Y10',
      'G1 X20 Y10 Z-1',
      ...corner(0, 0, 5, 0, 20, 2).slice(1),
    ];
    expect(fitArcs(lines)).toEqual(lines);
  });

  it('carries the feed of the first move onto the arc', () => {
    const lines = ['G0 X65 Y3.5', ...corner(65, 5, 1.5, -90, 0, 8).slice(1)];
    lines[1] += ' F600';
    expect(fitArcs(lines)[1]).toMatch(/ F600$/);
  });

  it('starts from the position before the given line', () => {
    const lines = ['G0 X65 Y3.5', 'G0 Z5', ...corner(65, 5, 1.5, -90, 0, 8).slice(1)];
    expect(fitArcs(lines, 2)[0]).toMatch(/^G3 X66\.5 Y5/);
  });
});
