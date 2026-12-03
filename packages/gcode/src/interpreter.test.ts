import { describe, expect, it } from 'vitest';
import { hasErrors, interpret } from './interpreter.ts';
import type { DiagnosticCode } from './types.ts';

const codes = (src: string) => interpret(src).diagnostics.map((d) => d.code);
const errorCodes = (src: string): DiagnosticCode[] =>
  interpret(src)
    .diagnostics.filter((d) => d.severity === 'error')
    .map((d) => d.code);

describe('interpret: motion and modal state', () => {
  it('produces rapid and feed segments with bounds', () => {
    const r = interpret([
      'G21 G90 G54',
      'G0 X0 Y0 Z5',
      'G1 Z-1 F100',
      'G1 X10 Y20 F600',
      'G0 Z5',
      'M30',
    ]);
    expect(hasErrors(r)).toBe(false);
    expect(r.segments.map((s) => s.kind)).toEqual(['feed', 'feed', 'rapid']);
    expect(r.segments[1]).toMatchObject({
      from: { x: 0, y: 0, z: -1 },
      to: { x: 10, y: 20, z: -1 },
      feed: 600,
      line: 4,
    });
    expect(r.bounds).toEqual({ min: { x: 0, y: 0, z: -1 }, max: { x: 10, y: 20, z: 5 } });
    expect(r.cutBounds).toEqual({ min: { x: 0, y: 0, z: -1 }, max: { x: 10, y: 20, z: 5 } });
    expect(r.programEnded).toBe(true);
    expect(r.wcsUsed).toEqual(['G54']);
  });

  it('uses modal motion for bare axis words', () => {
    const r = interpret('G0 X0 Y0 Z0\nG1 F100 X1\nX2\nY3');
    expect(r.segments.map((s) => [s.kind, s.to.x, s.to.y])).toEqual([
      ['feed', 1, 0],
      ['feed', 2, 0],
      ['feed', 2, 3],
    ]);
  });

  it('handles incremental mode', () => {
    const r = interpret('G0 X1 Y1 Z1\nG91\nG0 X2 Z-1');
    expect(r.finalPosition).toEqual({ x: 3, y: 1, z: 0 });
  });

  it('rejects incremental moves from an unknown position', () => {
    expect(errorCodes('G91 G0 X1')).toEqual(['INCREMENTAL_FROM_UNKNOWN']);
  });

  it('notes an unknown start position without emitting segments', () => {
    const r = interpret('G0 Z5\nG0 X1 Y1\nG1 X2 F100');
    expect(r.segments).toHaveLength(1);
    expect(r.diagnostics.map((d) => [d.severity, d.code])).toEqual([
      ['info', 'UNKNOWN_START_POSITION'],
    ]);
  });

  it('converts inches to mm', () => {
    const r = interpret('G20 G0 X0 Y0 Z0\nG1 X1 F10');
    expect(r.segments[0]?.to.x).toBeCloseTo(25.4);
    expect(r.segments[0]?.feed).toBeCloseTo(254);
    expect(codes('G20 G0 X1 Y1 Z1')).toContain('INCHES');
  });

  it('applies GRBL program-end resets', () => {
    const r = interpret('G91 G55 M3 S1000\nM2');
    expect(r.finalState).toMatchObject({
      distance: 'G90',
      wcs: 'G54',
      spindle: 'M5',
      motion: 'G1',
    });
  });

  it('records tool changes at segment boundaries without failing', () => {
    const r = interpret('G0 X0 Y0 Z5\nG1 X1 F100\nT2 M6\nG1 X2');
    expect(hasErrors(r)).toBe(false);
    expect(r.toolChanges).toEqual([{ line: 3, tool: 2, segmentIndex: 1 }]);
  });
});

describe('interpret: arcs', () => {
  it('linearizes a full circle with IJ and stays on the radius', () => {
    const r = interpret('G0 X10 Y0 Z0\nG2 X10 Y0 I-10 J0 F300', { arcToleranceMm: 0.01 });
    expect(hasErrors(r)).toBe(false);
    expect(r.segments.length).toBeGreaterThan(50);
    for (const s of r.segments) expect(Math.hypot(s.to.x, s.to.y)).toBeCloseTo(10, 6);
    expect(r.cutBounds?.min.x).toBeCloseTo(-10, 2);
    expect(r.cutBounds?.max.y).toBeCloseTo(10, 2);
    expect(r.feedLengthMm).toBeCloseTo(2 * Math.PI * 10, 1);
  });

  it('supports R arcs in both directions', () => {
    const cw = interpret('G0 X0 Y0 Z0\nG2 X10 Y0 R5 F100');
    const ccw = interpret('G0 X0 Y0 Z0\nG3 X10 Y0 R5 F100');
    expect(cw.cutBounds?.max.y).toBeCloseTo(5, 2);
    expect(ccw.cutBounds?.min.y).toBeCloseTo(-5, 2);
  });

  it('interpolates helical Z', () => {
    const r = interpret('G0 X5 Y0 Z0\nG3 X5 Y0 I-5 Z-2 F100');
    expect(r.finalPosition.z).toBe(-2);
    expect(r.cutBounds?.min.z).toBe(-2);
  });

  it('rejects inconsistent arcs', () => {
    expect(errorCodes('G0 X0 Y0 Z0\nG2 X10 Y0 I3 F100')).toEqual(['ARC_INVALID']);
    expect(errorCodes('G0 X0 Y0 Z0\nG2 X20 Y0 R5 F100')).toEqual(['ARC_INVALID']);
    expect(errorCodes('G0 X0 Y0 Z0\nG2 X1 F100')).toEqual(['ARC_INVALID']);
  });
});

describe('interpret: rejected constructs', () => {
  it.each<[string, DiagnosticCode]>([
    ['$H', 'SYSTEM_COMMAND_IN_PROGRAM'],
    ['G1 X1', 'FEED_UNDEFINED'],
    ['G93 G1 X1 F1', 'INVERSE_TIME_UNSUPPORTED'],
    ['G0 G1 X1', 'MODAL_GROUP_CONFLICT'],
    ['G0 X1 X2', 'DUPLICATE_WORD'],
    ['G0 A10', 'UNSUPPORTED_AXIS'],
    ['G41 X1', 'UNSUPPORTED_GCODE'],
    ['M98 P100', 'UNSUPPORTED_MCODE'],
    ['G0 Q1', 'UNSUPPORTED_WORD'],
    ['G38.2 Z-10 F50', 'PROBE_IN_PROGRAM'],
    ['G10 L20 P1 X0', 'COORDINATE_CHANGE_IN_PROGRAM'],
    ['G92 X0', 'COORDINATE_CHANGE_IN_PROGRAM'],
    ['G28', 'MACHINE_COORDINATE_MOVE'],
    ['G53 G0 Z0', 'MACHINE_COORDINATE_MOVE'],
    ['G80 X1', 'AXIS_WORDS_WITHOUT_MOTION'],
    ['G4', 'DWELL_MISSING_P'],
    ['/G0 X1', 'BLOCK_DELETE_UNSUPPORTED'],
    ['G1 X(', 'SYNTAX'],
  ])('%s -> %s', (src, code) => {
    expect(errorCodes(src)).toEqual([code]);
  });

  it('warns on pauses, tool length offsets and content after program end', () => {
    expect(codes('M0')).toEqual(['PROGRAM_PAUSE']);
    expect(codes('G43.1 Z1')).toEqual(['TOOL_LENGTH_OFFSET', 'UNKNOWN_START_POSITION']);
    expect(codes('M30\nG0 X1')).toContain('CONTENT_AFTER_PROGRAM_END');
  });

  it('skips the whole line on error, like GRBL', () => {
    const r = interpret('G0 X0 Y0 Z0\nG1 X5 F100 A1');
    expect(r.finalPosition.x).toBe(0);
    expect(r.finalState.feed).toBeNull();
  });
});

describe('interpret: arcs keep their start point', () => {
  it('the first segment of an arc starts at the arc start, not at a later position', () => {
    // Estlcam-style: helical arcs with omitted words, then a final move elsewhere.
    const r = interpret(
      [
        'G21 G90',
        'G0 X51.1736 Y28.3646 Z5',
        'G1 Z0 F500',
        'G02 X53.0246 Y35.6246 Z-3 I4.8264 J2.6354',
        'G02 Y30.0257 I0 J-2.79945',
        'G0 Z5',
        'G0 X0 Y0',
      ].join('\n'),
    );
    const arcs = r.segments.filter((s) => s.arc);
    const firstOfLine = (line: number) => arcs.find((s) => s.line === line)!;
    expect(firstOfLine(4).from).toEqual({ x: 51.1736, y: 28.3646, z: 0 });
    expect(firstOfLine(5).from).toMatchObject({ x: 53.0246, y: 35.6246, z: -3 });
    // Every segment is connected to the one before it.
    for (let i = 1; i < r.segments.length; i++) {
      expect(r.segments[i]!.from).toEqual(r.segments[i - 1]!.to);
    }
  });
});
