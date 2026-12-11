import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { dxfToSvg, parseDxf } from './dxf.ts';
import { generateJob } from './generate.ts';

/**
 * B-35: the Spielfiguren with the settings of the Estlcam export (open question E7). Estlcam's
 * program has 1032 mm of rapid moves; with the parts in drawing order this job had 1249 mm.
 */
it('cuts the Spielfiguren parts along a shorter rapid way than Estlcam', () => {
  const { svg, width } = dxfToSvg(
    parseDxf(readFileSync(new URL('../fixtures/spielfiguren.dxf', import.meta.url), 'utf8')),
  );
  const job = generateJob({
    version: 1,
    name: 'c7',
    stock: {
      widthMm: 200,
      depthMm: 200,
      thicknessMm: 9,
      material: 'MDF',
      spoilboard: { thicknessMm: 10, cutThroughAllowanceMm: 0.5 },
    },
    tool: { id: 't', name: 't', type: 'flat-end-mill', diameterMm: 3 },
    cutting: {
      feedRateMmPerMin: 800,
      plungeRateMmPerMin: 200,
      depthPerPassMm: 3,
      safeZMm: 5,
      rampAngleDeg: 20,
    },
    operations: [
      {
        type: 'engrave-artwork',
        svg,
        widthMm: width,
        depthMm: 3,
        defaultMode: 'part',
        throughDepthMm: 9.5,
        tabs: { count: 2, widthMm: 8, heightMm: 4, round: true },
      },
    ],
  } as never);
  expect(job.ok).toBe(true);
  // The summary counts every rapid with both safe-height moves: 897 mm on 2026-12-09 (Estlcam's
  // way, counted the same, 1032 mm).
  expect(job.summary.rapidLengthMm).toBeLessThan(950);
});
