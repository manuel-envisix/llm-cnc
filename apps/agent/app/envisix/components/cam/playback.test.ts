import { describe, expect, it } from 'vitest';
import { playedAt, stepFrom, timeline } from './playback';

// A rapid of 10 mm, then two cuts of 10 mm.
const segments = [
  [0, 0, 0, 5, 10, 0, 5, 1],
  [1, 10, 0, 5, 10, 0, -5, 2],
  [1, 10, 0, -5, 20, 0, -5, 3],
].flat();

describe('preview playback (Estlcam)', () => {
  it('times the moves by length, rapids faster, scaled to the machining time', () => {
    const line = timeline(segments, 22);
    expect(line.total).toBeCloseTo(22, 6);
    expect(line.ends[0]).toBeCloseTo(2, 6);
    expect(line.ends[1]).toBeCloseTo(12, 6);
  });

  it('draws the moves done so far and puts the tool part way along the current one', () => {
    const line = timeline(segments, 22);
    const half = playedAt(segments, line, 17);
    expect(half.segments).toHaveLength(24);
    expect(half.at).toEqual([15, 0, -5]);
    expect(playedAt(segments, line, 0).at).toEqual([0, 0, 5]);
    expect(playedAt(segments, line, 99).at).toEqual([20, 0, -5]);
  });

  it('steps one move forward or back while paused', () => {
    const line = timeline(segments, 22);
    expect(stepFrom(line, 5, 1)).toBeCloseTo(12, 6);
    expect(stepFrom(line, 12, 1)).toBeCloseTo(22, 6);
    expect(stepFrom(line, 12, -1)).toBeCloseTo(2, 6);
    expect(stepFrom(line, 1, -1)).toBe(0);
  });
});
