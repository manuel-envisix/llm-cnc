import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { interpret } from '@envisix/gcode';
import { describe, expect, it } from 'vitest';
import { artworkGeometry } from './artwork.ts';
import { dxfToSvg, parseDxf } from './dxf.ts';
import { generateJob } from './generate.ts';

const fixture = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'spielfiguren.dxf');
const drawing = parseDxf(readFileSync(fixture, 'utf8'));
const { svg, width } = dxfToSvg(drawing);

/** The Tic-Tac-Toe pieces as parts, centred on 200 × 150 × 9 mm MDF on a spoilboard. */
const spec = (overrides: Record<string, unknown> = {}, stock: Record<string, unknown> = {}) => ({
  version: 1 as const,
  name: 'Spielfiguren',
  stock: {
    widthMm: 200,
    depthMm: 150,
    thicknessMm: 9,
    material: 'MDF',
    spoilboard: { thicknessMm: 9, cutThroughAllowanceMm: 2 },
    ...stock,
  },
  tool: { type: 'flat-end-mill' as const, diameterMm: 3 },
  cutting: { feedRateMmPerMin: 500, plungeRateMmPerMin: 150, depthPerPassMm: 3, safeZMm: 5 },
  operations: [
    {
      type: 'engrave-artwork' as const,
      svg,
      widthMm: width,
      depthMm: 1,
      defaultMode: 'part' as const,
      tabs: { count: 3, widthMm: 6, heightMm: 3 },
      overcutMm: 0.5,
      ...overrides,
    },
  ],
});

/** Distances of the deepest-pass tool positions of the given source lines from a centre. */
const radiiAround = (
  segments: { to: { x: number; y: number; z: number }; line: number }[],
  cx: number,
  cy: number,
  maxR: number,
) =>
  segments
    .filter((s) => s.to.z < -9.4 && Math.hypot(s.to.x - cx, s.to.y - cy) < maxR)
    .map((s) => Math.hypot(s.to.x - cx, s.to.y - cy));

describe('DXF import (Spielfiguren.dxf)', () => {
  it('reads 13 closed outlines in millimetres: 9 pieces, the 4 O’s with a hole', () => {
    expect(drawing.unitScale).toBe(1);
    expect(drawing.loops).toHaveLength(13);
    expect(drawing.lines).toHaveLength(0);
    expect([drawing.minX, drawing.minY, drawing.maxX, drawing.maxY]).toEqual([
      39.5, 39.5, 160.5, 160.5,
    ]);
    const g = artworkGeometry(svg, width);
    expect(g.regions).toHaveLength(9);
    expect(g.regions.filter((r) => r.loops.length === 2)).toHaveLength(4);
    expect(g.widthMm).toBeCloseTo(121, 6);
  });

  it('cuts the pieces out: holes milled out first, outside with tabs, 0.5 mm into the spoilboard', () => {
    const r = generateJob(spec());
    expect(r.ok, JSON.stringify(r.diagnostics)).toBe(true);
    expect(r.diagnostics.filter((d) => d.severity !== 'info')).toEqual([]);
    const seg = interpret(r.gcode).segments;
    expect(Math.min(...seg.map((s) => s.to.z))).toBeCloseTo(-9.5, 6);
    // First O (DXF centre 56,56 → stock 56,31 when centred): hole pocket out to r 5.5 (Ø14 − tool),
    // outside at r 18 (Ø33 + tool).
    const hole = radiiAround(seg, 56, 31, 6);
    expect(Math.max(...hole)).toBeCloseTo(5.5, 2);
    expect(Math.min(...hole)).toBeLessThan(1.6); // milled from the centre: nothing comes loose
    const outside = radiiAround(seg, 56, 31, 19).filter((d) => d > 17);
    // Within 0.02 mm (arcs are approximated to 0.01 mm; tab split points lie on chords).
    expect(Math.abs(Math.min(...outside) - 18)).toBeLessThan(0.02);
    expect(Math.abs(Math.max(...outside) - 18)).toBeLessThan(0.02);
    // The hole is finished before the outside is cut.
    const lastHole = Math.max(
      ...seg
        .filter((s) => s.to.z < -9.4 && Math.hypot(s.to.x - 56, s.to.y - 31) < 6)
        .map((s) => s.line),
    );
    const firstOutside = Math.min(
      ...seg
        .filter((s) => Math.abs(Math.hypot(s.to.x - 56, s.to.y - 31) - 18) < 0.05)
        .map((s) => s.line),
    );
    expect(lastHole).toBeLessThan(firstOutside);
  });

  it('leaves tabs: on the last passes the tool lifts to 3 mm above the stock bottom', () => {
    const r = generateJob(spec());
    const seg = interpret(r.gcode).segments;
    const onOutside = seg.filter(
      (s) => s.kind === 'feed' && Math.abs(Math.hypot(s.to.x - 56, s.to.y - 31) - 18) < 0.05,
    );
    const tabZ = onOutside.filter(
      (s) => Math.abs(s.to.z + 6) < 1e-6 && Math.abs(s.from.z + 6) < 1e-6,
    );
    // The regular −6 mm pass is one full lap; on top of it the two passes below the tab top (−9,
    // −9.5) run over 3 tabs each at −6 mm, each ~9 mm long (6 mm bridge + tool).
    const atTabTop = tabZ.reduce((a, s) => a + Math.hypot(s.to.x - s.from.x, s.to.y - s.from.y), 0);
    const tabLength = atTabTop - 2 * Math.PI * 18;
    expect(tabLength).toBeGreaterThan(2 * 3 * 8.5);
    expect(tabLength).toBeLessThan(2 * 3 * 9.5);
  });

  it('refuses to cut through without a spoilboard', () => {
    const r = generateJob(spec({}, { spoilboard: null }));
    expect(r.ok).toBe(false);
    expect(r.diagnostics.map((d) => d.code)).toContain('CUTOUT_NEEDS_SPOILBOARD');
  });

  it('warns about loose pieces for holes cut only along their edge', () => {
    const r = generateJob(spec({ defaultMode: 'part-open' }));
    expect(r.ok).toBe(true);
    expect(r.diagnostics.filter((d) => d.code === 'LOOSE_PIECE')).toHaveLength(4);
  });
});

describe('DXF layers (CAM-06)', () => {
  const square = (layer: string, x: number) =>
    ['0', 'LWPOLYLINE', '8', layer, '90', '4', '70', '1']
      .concat(
        [
          [x, 0],
          [x + 10, 0],
          [x + 10, 10],
          [x, 10],
        ].flatMap(([px, py]) => ['10', String(px), '20', String(py)]),
      )
      .join('\n');
  const text = [
    '0',
    'SECTION',
    '2',
    'ENTITIES',
    square('CUT', 0),
    square('ENGRAVE', 30),
    '0',
    'ENDSEC',
    '0',
    'EOF',
  ].join('\n');

  it('keeps the layer of every outline', () => {
    const d = parseDxf(text);
    expect(d.layers).toEqual(['CUT', 'ENGRAVE']);
    expect(d.loopLayers).toEqual(['CUT', 'ENGRAVE']);
  });

  it('carries the layer through the SVG to the regions', () => {
    const { svg: layered, width: w } = dxfToSvg(parseDxf(text));
    expect(layered).toContain('data-layer="CUT"');
    const regions = artworkGeometry(layered, w).regions;
    expect(regions.map((r) => r.layer).sort()).toEqual(['CUT', 'ENGRAVE']);
  });
});
