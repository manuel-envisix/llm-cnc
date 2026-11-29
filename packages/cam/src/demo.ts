import type { MachiningSpecInput } from './spec.ts';

/**
 * Demonstration scenario from the project brief: engrave "JONAS" centred into a
 * 235 × 145 × 19 mm wooden board with a 3 mm tool, 3 mm deep.
 */
export const JONAS_DEMO_SPEC: MachiningSpecInput = {
  version: 1,
  name: 'JONAS name plate',
  stock: { widthMm: 235, depthMm: 145, thicknessMm: 19, material: 'wood' },
  workOrigin: 'stock-front-left-top',
  tool: { name: '3 mm flat end mill', type: 'flat-end-mill', diameterMm: 3 },
  cutting: { feedRateMmPerMin: 800, plungeRateMmPerMin: 200, depthPerPassMm: 1, safeZMm: 5 },
  operations: [
    { type: 'engrave-text', text: 'JONAS', depthMm: 3, placement: { anchor: 'center' } },
  ],
};
