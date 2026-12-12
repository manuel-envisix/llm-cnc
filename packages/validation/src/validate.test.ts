import { generateJob, JONAS_DEMO_SPEC } from '@envisix/cam';
import { createCyclneRouterProfile } from '@envisix/shared';
import { describe, expect, it } from 'vitest';
import { validateProgram, type ValidationContext } from './validate.ts';

const profile = createCyclneRouterProfile();
/** Work zero at the default simulated stock corner: machine X -255, Y -290. */
const context: ValidationContext = {
  profile,
  workOffset: { x: -255, y: -290, z: -60 },
  installedTool: { id: 'em-3', diameterMm: 3 },
  expectedTool: { diameterMm: 3 },
  stock: { widthMm: 235, depthMm: 145, thicknessMm: 19 },
};
const codes = (r: ReturnType<typeof validateProgram>, severity?: string) =>
  r.diagnostics.filter((d) => !severity || d.severity === severity).map((d) => d.code);

describe('validateProgram', () => {
  const jonas = generateJob(JONAS_DEMO_SPEC).gcode;

  it('accepts the JONAS demo job in the default setup', () => {
    const r = validateProgram(jonas, context);
    expect(codes(r, 'error')).toEqual([]);
    expect(r.ok).toBe(true);
    expect(codes(r)).toContain('MANUAL_SPINDLE');
    expect(codes(r)).toContain('Z_ENVELOPE_UNTRUSTED');
    expect(r.machineBounds?.min.x).toBeGreaterThan(-270);
    expect(r.stats.estimatedSeconds).toBeGreaterThan(30);
  });

  it('rejects the job when the work offset is unknown, the tool is missing or different', () => {
    expect(codes(validateProgram(jonas, { ...context, workOffset: null }), 'error')).toContain(
      'WORK_OFFSET_UNKNOWN',
    );
    expect(codes(validateProgram(jonas, { ...context, installedTool: null }), 'error')).toContain(
      'NO_TOOL',
    );
    expect(
      codes(
        validateProgram(jonas, { ...context, installedTool: { id: 'em-6', diameterMm: 6 } }),
        'error',
      ),
    ).toContain('TOOL_MISMATCH');
  });

  it('rejects toolpaths outside the machine envelope', () => {
    // Work zero near the right end: the text would run past X 0.
    const r = validateProgram(jonas, { ...context, workOffset: { x: -100, y: -290, z: -60 } });
    expect(codes(r, 'error')).toContain('OUT_OF_ENVELOPE');
  });

  it('checks the spindle axis against the travel, not the cutter edge', () => {
    // A rapid back to work X0 Y0 with work zero 0.5 mm inside the 1 mm margin fails; 0.2 mm
    // outside it passes, although the 3 mm cutter's edge reaches past it.
    const program = ['G0 Z5', 'G0 X10 Y10', 'G0 X0 Y0'];
    const near = { ...context, workOffset: { x: -269.5, y: -290, z: -60 } };
    expect(codes(validateProgram(program, near), 'error')).toContain('OUT_OF_ENVELOPE');
    const inside = { ...context, workOffset: { x: -268.8, y: -290, z: -60 } };
    expect(codes(validateProgram(program, inside), 'error')).not.toContain('OUT_OF_ENVELOPE');
  });

  it('keeps the pull-off distance from a limit switch', () => {
    // Seen on the target machine: work zero at machine Y -298.8, 1.2 mm before the Y switch
    // (Y homes toward the front); the closing G0 X0 Y0 tripped it (ALARM:1).
    const program = ['G0 Z5', 'G0 X10 Y10', 'G0 X0 Y0'];
    const atSwitch = { ...context, workOffset: { x: -255, y: -298.8, z: -60 } };
    const r = validateProgram(program, atSwitch);
    expect(codes(r, 'error')).toContain('OUT_OF_ENVELOPE');
    expect(r.diagnostics.find((d) => d.code === 'OUT_OF_ENVELOPE')?.message).toContain(
      'limit switch',
    );
    // 5 mm (the pull-off) from the switch is fine.
    const clear = { ...context, workOffset: { x: -255, y: -295, z: -60 } };
    expect(codes(validateProgram(program, clear), 'error')).not.toContain('OUT_OF_ENVELOPE');
  });

  it('checks the stock outline where the zero lies inside the stock', () => {
    const cut = 'G21 G90\nG0 Z5\nG0 X-10 Y-10\nG1 Z-1 F300\nG1 X10 F500\nG0 Z5\n';
    const stock = (xMm?: number, yMm?: number) =>
      codes(
        validateProgram(cut, {
          ...context,
          stock: { widthMm: 40, depthMm: 40, thicknessMm: 19, xMm, yMm },
        }),
      );
    // Zero in the stock's centre: the stock spans −20..20, the cut fits.
    expect(stock(-20, -20)).not.toContain('CUT_OUTSIDE_STOCK');
    // Zero at the stock's corner: the cut at −10 lies beside it.
    expect(stock()).toContain('CUT_OUTSIDE_STOCK');
  });

  it('rejects cuts through the stock, rapids in material and tool changes', () => {
    expect(codes(validateProgram(['G0 X10 Y10 Z5', 'G1 Z-20 F100'], context), 'error')).toContain(
      'CUT_THROUGH_STOCK',
    );
    expect(
      codes(validateProgram(['G0 X10 Y10 Z5', 'G1 Z-1 F100', 'G0 X20'], context), 'error'),
    ).toContain('RAPID_IN_MATERIAL');
    expect(
      codes(validateProgram(['G0 X10 Y10 Z5', 'T2 M6', 'G1 Z-1 F100'], context), 'error'),
    ).toContain('TOOL_CHANGE_UNSUPPORTED');
    expect(codes(validateProgram(['G55 G0 X1 Y1 Z5'], context), 'error')).toContain(
      'WCS_UNSUPPORTED',
    );
  });

  describe('spoilboard (cut-through allowance)', () => {
    const through = (z: number) => ['G0 X10 Y10 Z5', `G1 Z${z} F100`, 'G1 X40', 'G0 Z5'];
    const withSpoilboard: ValidationContext = {
      ...context,
      stock: {
        widthMm: 235,
        depthMm: 145,
        thicknessMm: 19,
        spoilboard: { thicknessMm: 12, cutThroughAllowanceMm: 0.5 },
      },
    };

    it('refuses −19.5 mm on 19 mm stock without a spoilboard, as before', () => {
      const r = validateProgram(through(-19.5), context);
      expect(r.ok).toBe(false);
      expect(codes(r, 'error')).toContain('CUT_THROUGH_STOCK');
      expect(
        codes(
          validateProgram(through(-19.5), {
            ...context,
            stock: { ...context.stock!, spoilboard: null },
          }),
          'error',
        ),
      ).toContain('CUT_THROUGH_STOCK');
    });

    it('accepts −19.5 mm with a 0.5 mm allowance and reports the spoilboard cut', () => {
      const r = validateProgram(through(-19.5), withSpoilboard);
      expect(codes(r, 'error')).toEqual([]);
      expect(r.ok).toBe(true);
      const d = r.diagnostics.find((x) => x.code === 'CUT_INTO_SPOILBOARD');
      expect(d?.severity).toBe('warning');
      expect(d?.message).toContain('0.5 mm into the spoilboard');
    });

    it('refuses −20 mm: deeper than the allowance', () => {
      const r = validateProgram(through(-20), withSpoilboard);
      expect(r.ok).toBe(false);
      expect(codes(r, 'error')).toEqual(['CUT_BEYOND_SPOILBOARD_ALLOWANCE']);
    });

    it('does not report a spoilboard cut for jobs that stay in the stock', () => {
      const r = validateProgram(through(-5), withSpoilboard);
      expect(codes(r)).not.toContain('CUT_INTO_SPOILBOARD');
      expect(r.ok).toBe(true);
    });
  });

  it('warns about spindle commands on a manual spindle and capped feeds', () => {
    const r = validateProgram(
      ['M3 S10000', 'G0 X10 Y10 Z5', 'G1 Z-1 F100', 'G1 X50 F5000'],
      context,
    );
    expect(codes(r, 'warning')).toEqual(expect.arrayContaining(['SPINDLE_MANUAL', 'FEED_CAPPED']));
    expect(r.ok).toBe(true);
  });

  it('passes interpreter errors through', () => {
    expect(codes(validateProgram(['G0 X1 Y1 Z5', 'G1 X2'], context), 'error')).toContain(
      'FEED_UNDEFINED',
    );
  });
});
