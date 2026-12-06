import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dxfToSvg, generateJob, parseDxf } from '@envisix/cam';
import { interpret } from '@envisix/gcode';
import { StockHeightmap } from '@envisix/simulator';
import { describe, expect, it } from 'vitest';

const fixture = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
  'packages',
  'cam',
  'fixtures',
  'spielfiguren.dxf',
);
const { svg, width } = dxfToSvg(parseDxf(readFileSync(fixture, 'utf8')));
const spec = (linkRings: boolean) => ({
  version: 1 as const,
  name: 'rings',
  stock: {
    widthMm: 300,
    depthMm: 400,
    thicknessMm: 9,
    material: 'Plywood',
    spoilboard: { thicknessMm: 9, cutThroughAllowanceMm: 2 },
  },
  tool: { type: 'flat-end-mill' as const, diameterMm: 3 },
  cutting: {
    feedRateMmPerMin: 800,
    plungeRateMmPerMin: 200,
    depthPerPassMm: 1,
    safeZMm: 5,
    linkRings,
  },
  operations: [
    {
      type: 'engrave-artwork' as const,
      svg,
      widthMm: width,
      depthMm: 1,
      defaultMode: 'part' as const,
      tabs: { count: 2, widthMm: 4, heightMm: 2 },
      overcutMm: 0.2,
    },
  ],
});

/** The stock after running a program (2.5D heightmap, 0.25 mm cells). */
function carve(gcode: string[]) {
  const map = new StockHeightmap(
    { origin: { x: 0, y: 0, z: -9 }, size: { x: 300, y: 400, z: 9 } },
    0.25,
  );
  let rapidsBelowSurface = 0;
  for (const s of interpret(gcode).segments) {
    if (s.kind === 'rapid') {
      const moveXY = s.from.x !== s.to.x || s.from.y !== s.to.y;
      if (moveXY && Math.min(s.from.z, s.to.z) < -0.001) rapidsBelowSurface++;
      continue;
    }
    map.carve(s.from, s.to, 1.5);
  }
  return { heights: map.heights, rapidsBelowSurface };
}

describe('rings of a milled-out hole', () => {
  const joined = generateJob(spec(true));
  const lifted = generateJob(spec(false));

  it('are joined at depth: far fewer lifts and plunges', () => {
    expect(joined.ok && lifted.ok).toBe(true);
    const count = (g: string[], re: RegExp) => g.filter((l) => re.test(l)).length;
    // Before: every ring lifted to the safe height and came down again (419 lifts here).
    expect(count(lifted.gcode, /^G0 Z/)).toBeGreaterThan(400);
    expect(count(joined.gcode, /^G0 Z/)).toBeLessThan(50);
    expect(count(joined.gcode, /^G0 X/)).toBeLessThan(count(lifted.gcode, /^G0 X/) / 5);
    expect(joined.summary.estimatedSeconds).toBeLessThan(lifted.summary.estimatedSeconds * 0.85);
  }, 60_000);

  it('remove exactly the same material and never rapid sideways below the surface', () => {
    const a = carve(lifted.gcode);
    const b = carve(joined.gcode);
    let different = 0;
    for (let i = 0; i < a.heights.length; i++) {
      if (Math.abs(a.heights[i]! - b.heights[i]!) > 0.01) different++;
    }
    expect(different).toBe(0);
    expect(a.rapidsBelowSurface).toBe(0);
    expect(b.rapidsBelowSurface).toBe(0);
  }, 120_000);
});
