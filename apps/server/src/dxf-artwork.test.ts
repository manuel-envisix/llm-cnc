import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { harness } from './test-harness.ts';

const dxf = readFileSync(
  join(
    dirname(fileURLToPath(import.meta.url)),
    '..',
    '..',
    '..',
    'packages',
    'cam',
    'fixtures',
    'spielfiguren.dxf',
  ),
  'utf8',
);
const STOCK = { widthMm: 200, depthMm: 150, thicknessMm: 9, material: 'MDF' };
const SPOILBOARD = { thicknessMm: 9, cutThroughAllowanceMm: 2 };
type Diagnostic = { severity: string; code: string };

describe('DXF artwork: cutting parts out (Estlcam-style)', () => {
  it('stages the DXF at its real size and cuts every piece out as a part', async () => {
    const h = harness();
    expect((await h.act('set_workpiece', { ...STOCK, spoilboard: SPOILBOARD })).status).toBe(200);
    const staged = await h.act('stage_engraving_artwork', { name: 'Spielfiguren', dxf });
    expect(staged.status, JSON.stringify(staged.json)).toBe(200);
    expect(staged.json).toMatchObject({ source: 'dxf', sizeMm: [121, 121], contours: 13 });

    const art = (await h.act('get_artwork', {})).json;
    expect(art.widthMm).toBe(121);
    expect(art.shapes).toHaveLength(9);
    // A DXF loads without operations, as in Estlcam; the operator gives them.
    expect(art.shapes.every((s: { mode: string }) => s.mode === 'skip')).toBe(true);
    const empty = await h.act('create_engraving_job', {});
    expect(empty.json.error).toBe('NOTHING_TO_CUT');
    await h.act('update_artwork', { allModes: 'part' });
    expect((await h.act('get_artwork', {})).json.depthRequired).toBe(false);
    // No tabs until the operator places them, as in Estlcam.
    expect(art.tabs).toEqual({ count: 0, widthMm: 6, heightMm: 3 });

    // No engraving depth needed: parts go through the stock (0.5 mm into the spoilboard).
    const job = await h.act('create_engraving_job', {});
    expect(job.status, JSON.stringify(job.json)).toBe(200);
    const blocking = (job.json.validation.diagnostics as Diagnostic[]).filter(
      (d) => d.severity === 'error' && d.code !== 'WORK_OFFSET_UNKNOWN',
    );
    expect(blocking).toEqual([]);
    expect((job.json.validation.diagnostics as Diagnostic[]).map((d) => d.code)).toContain(
      'CUT_INTO_SPOILBOARD',
    );
  }, 60_000);

  it('refuses to cut through without a spoilboard', async () => {
    const h = harness();
    await h.act('set_workpiece', STOCK);
    await h.act('stage_engraving_artwork', { name: 'Spielfiguren', dxf });
    await h.act('update_artwork', { allModes: 'part' });
    const job = await h.act('create_engraving_job', {});
    expect(job.status).not.toBe(200);
    expect(JSON.stringify(job.json)).toContain('CUTOUT_NEEDS_SPOILBOARD');
  }, 60_000);

  it('takes tab settings and warns when parts would come loose', async () => {
    const h = harness();
    await h.act('set_workpiece', { ...STOCK, spoilboard: SPOILBOARD });
    await h.act('stage_engraving_artwork', { name: 'Spielfiguren', dxf });
    const updated = await h.act('update_artwork', {
      allModes: 'part',
      tabs: { count: 0 },
      overcutMm: 1,
    });
    expect(updated.status, JSON.stringify(updated.json)).toBe(200);
    expect(updated.json).toMatchObject({
      tabs: { count: 0, widthMm: 6, heightMm: 3 },
      overcutMm: 1,
    });
    const job = await h.act('create_engraving_job', {});
    expect(job.status, JSON.stringify(job.json)).toBe(200);
    const loose = (job.json.camDiagnostics as Diagnostic[]).filter((d) => d.code === 'LOOSE_PIECE');
    expect(loose).toHaveLength(9);
  }, 60_000);

  it('refuses a file that is not a DXF', async () => {
    const h = harness();
    const r = await h.act('stage_engraving_artwork', { name: 'x', dxf: 'not a dxf at all' });
    expect(r.json.error).toBe('ARTWORK_UNREADABLE');
  });
});

describe('DXF artwork: defaults like Estlcam', () => {
  const square = (layer: string, x: number, size: number) =>
    ['0', 'LWPOLYLINE', '8', layer, '90', '4', '70', '1']
      .concat(
        [
          [x, 0],
          [x + size, 0],
          [x + size, size],
          [x, size],
        ].flatMap(([px, py]) => ['10', String(px), '20', String(py)]),
      )
      .join('\n');
  const circle = (layer: string, x: number, y: number, r: number) =>
    ['0', 'CIRCLE', '8', layer, '10', String(x), '20', String(y), '40', String(r)].join('\n');
  const line = (layer: string, x0: number, y0: number, x1: number, y1: number) =>
    [
      '0',
      'LINE',
      '8',
      layer,
      '10',
      String(x0),
      '20',
      String(y0),
      '11',
      String(x1),
      '21',
      String(y1),
    ].join('\n');
  const file = (...entities: string[]) =>
    ['0', 'SECTION', '2', 'ENTITIES', ...entities, '0', 'ENDSEC', '0', 'EOF'].join('\n');

  it('cuts a bore on another layer out instead of making it a part with tabs', async () => {
    const h = harness();
    await h.act('set_workpiece', { ...STOCK, spoilboard: SPOILBOARD });
    const dxf = file(
      square('OUTLINE', 0, 40),
      circle('BORE', 20, 20, 4),
      square('OUTLINE', 60, 20),
    );
    expect((await h.act('stage_engraving_artwork', { name: 'Bore', dxf })).status).toBe(200);
    const art = (await h.act('get_artwork', {})).json;
    const modes = art.shapes.map((s: { layer: string; mode: string }) => [s.layer, s.mode]);
    // Nothing has an operation at load (Estlcam); the suggestion makes the bore a cut-out.
    expect(modes).toEqual([
      ['OUTLINE', 'skip'],
      ['BORE', 'skip'],
      ['OUTLINE', 'skip'],
    ]);
    const suggested = (await h.act('update_artwork', { useSuggestions: true })).json;
    expect(suggested.shapes.map((s: { mode: string }) => s.mode)).toEqual([
      'part',
      'cutout',
      'part',
    ]);
  }, 60_000);

  it('leaves open lines next to shapes out until they get an operation', async () => {
    const h = harness();
    await h.act('set_workpiece', { ...STOCK, spoilboard: SPOILBOARD });
    const dxf = file(square('0', 0, 40), line('0', 10, 10, 30, 30), line('0', 10, 30, 30, 10));
    expect((await h.act('stage_engraving_artwork', { name: 'Cross', dxf })).status).toBe(200);
    await h.act('update_artwork', { allModes: 'part' });
    const art = (await h.act('get_artwork', {})).json;
    expect(art.openLines.map((l: { mode: string }) => l.mode)).toEqual(['skip', 'skip']);
    const job = await h.act('create_engraving_job', {});
    expect(job.status, JSON.stringify(job.json)).toBe(200);

    // Engraving them needs a depth, as before.
    await h.act('update_artwork', { allLines: 'outline' });
    const refused = await h.act('create_engraving_job', {});
    expect(refused.json.error).toBe('DEPTH_REQUIRED');
  }, 60_000);

  it('mills a circular pocket and takes a job depth below the stock, as in Estlcam', async () => {
    const h = harness();
    await h.act('set_workpiece', { ...STOCK, spoilboard: SPOILBOARD });
    const dxf = file(square('OUTLINE', 0, 40), circle('BORE', 20, 20, 5));
    expect((await h.act('stage_engraving_artwork', { name: 'O', dxf })).status).toBe(200);
    const set = await h.act('update_artwork', {
      modes: { '0': 'part', '1': 'circle-pocket' },
      arcs: true,
      rampAngleDeg: 5,
      depthMm: 10,
    });
    expect(set.status, JSON.stringify(set.json)).toBe(200);
    expect(set.json.shapes.map((s: { mode: string }) => s.mode)).toEqual(['part', 'circle-pocket']);
    // Estlcam: 20 mm on 19 mm stock. Here 10 mm on 9 mm stock with 2 mm allowed.
    const job = await h.act('create_engraving_job', {});
    expect(job.status, JSON.stringify(job.json)).toBe(200);
    const { gcode } = (await h.act('get_job', { jobId: job.json.jobId })).json as {
      gcode: string;
    };
    expect(gcode).toMatch(/G[23] X[\d.]+ Y[\d.]+ Z-/);
    expect(job.json.summary.bounds.minZ).toBeCloseTo(-9.5);

    // Deeper than the spoilboard allows stays refused.
    await h.act('update_artwork', { depthMm: 12 });
    expect((await h.act('create_engraving_job', {})).status).not.toBe(200);
  }, 60_000);

  it('warns at once when a circular pocket is smaller than its tool (Estlcam complains)', async () => {
    const h = harness();
    await h.act('set_workpiece', { ...STOCK, spoilboard: SPOILBOARD });
    const dxf = file(square('OUTLINE', 0, 40), circle('BORE', 20, 20, 2));
    await h.act('stage_engraving_artwork', { name: 'O', dxf });
    const placed = await h.act('update_artwork', { modes: { '1': 'circle-pocket' }, depthMm: 2 });
    expect(placed.json.shapes[1].warning).toBeUndefined();
    // A 6 mm tool for the 4 mm circle: the warning comes with the change, before any job.
    const big = await h.act('update_artwork', { shapeSettings: { '1': { toolId: 'em-6' } } });
    expect(big.status, JSON.stringify(big.json)).toBe(200);
    expect(big.json.shapes[1].warning).toMatch(/6 mm tool is bigger than this 4 mm circle/);
    expect(big.json.shapes[0].warning).toBeUndefined();
  }, 60_000);

  it('travels at the job safety height, or the machine one (Estlcam Sicherheitshöhe)', async () => {
    const h = harness();
    await h.act('set_workpiece', { ...STOCK, spoilboard: SPOILBOARD });
    await h.act('stage_engraving_artwork', {
      name: 'O',
      dxf: file(square('OUTLINE', 0, 40), square('OUTLINE', 60, 20)),
    });
    await h.act('update_artwork', { allModes: 'part' });
    const topZ = async () => {
      const job = await h.act('create_engraving_job', {});
      expect(job.status, JSON.stringify(job.json)).toBe(200);
      const { gcode } = (await h.act('get_job', { jobId: job.json.jobId })).json as {
        gcode: string;
      };
      // Travels between cuts: the highest Z of the moves.
      return Math.max(...[...gcode.matchAll(/^G0 .*Z(-?[\d.]+)/gm)].map((m) => Number(m[1])));
    };
    const machine = await topZ();
    const set = await h.act('update_artwork', { safeZMm: 2 });
    expect(set.json.safeZMm).toBe(2);
    expect(await topZ()).toBeCloseTo(2, 3);
    expect(machine).not.toBeCloseTo(2, 3);
    await h.act('update_artwork', { safeZMm: null });
    expect(await topZ()).toBeCloseTo(machine, 3);
    expect((await h.act('update_artwork', { safeZMm: 0.2 })).status).not.toBe(200);
  }, 60_000);

  it('keeps the workpiece in place when objects move on it (Estlcam)', async () => {
    const h = harness();
    await h.act('set_workpiece', { ...STOCK, spoilboard: SPOILBOARD });
    // Drawing 0..100 × 0..40 on the 200 × 150 workpiece.
    await h.act('stage_engraving_artwork', {
      name: 'O',
      dxf: file(square('0', 0, 40), square('0', 80, 20)),
    });
    const first = await h.act('update_artwork', { allModes: 'pocket', depthMm: 1 });
    // Centred on what is cut until something moves.
    expect(first.json).toMatchObject({
      stockAtMm: [-50, -55],
      zeroMm: [-50, -55],
      stockPinned: false,
    });
    const bounds = async () => {
      const job = await h.act('create_engraving_job', {});
      expect(job.status, JSON.stringify(job.json)).toBe(200);
      return job.json.summary.bounds as { minX: number; minY: number; maxX: number; maxY: number };
    };
    const before = await bounds();

    // Moving the small square 30 mm right and 50 mm back moves only it: the zero stays.
    const moved = await h.act('update_artwork', {
      layout: { '1': { dxMm: 30, dyMm: 50, rotateDeg: 0 } },
    });
    expect(moved.json).toMatchObject({
      stockAtMm: [-50, -55],
      zeroMm: [-50, -55],
      stockPinned: true,
    });
    const after = await bounds();
    expect(after.minX).toBeCloseTo(before.minX, 3);
    expect(after.maxX).toBeCloseTo(before.maxX + 30, 3);
    // The small square (0..20 high) now reaches 70 mm above the drawing floor.
    expect(after.maxY).toBeCloseTo(before.minY + 70, 1);

    // Zero in the workpiece centre: the white area's centre.
    const centre = await h.act('update_artwork', { origin: 'stock-centre' });
    expect(centre.json.zeroMm).toEqual([50, 20]);

    // Centring again lets the workpiece follow what is cut.
    const again = await h.act('update_artwork', { origin: 'stock', stockAtMm: null });
    expect(again.json.stockPinned).toBe(false);
    expect(again.json.zeroMm).not.toEqual([-50, -55]);
  }, 60_000);

  it('checks the workpiece outline with the zero on the drawing too', async () => {
    const h = harness();
    await h.act('set_workpiece', { ...STOCK, spoilboard: SPOILBOARD });
    await h.act('stage_engraving_artwork', { name: 'O', dxf: file(square('0', 0, 40)) });
    await h.act('update_artwork', { allModes: 'pocket', depthMm: 1, origin: 'centre' });
    expect((await h.act('create_engraving_job', {})).status).toBe(200);
    // The workpiece 150 mm to the right: the square lies beside it.
    await h.act('update_artwork', { stockAtMm: [150, -55] });
    const off = await h.act('create_engraving_job', {});
    expect(off.status).not.toBe(200);
    expect(JSON.stringify(off.json)).toContain('OUTSIDE_STOCK');
  }, 60_000);

  it('engraves lines at their own depth, without a job depth (Estlcam Frästiefe of a line)', async () => {
    const h = harness();
    await h.act('set_workpiece', { ...STOCK, spoilboard: SPOILBOARD });
    const dxf = file(square('0', 0, 40), line('0', 10, 10, 30, 30), line('0', 10, 30, 30, 10));
    await h.act('stage_engraving_artwork', { name: 'Cross', dxf });
    await h.act('update_artwork', { allLines: 'outline' });
    expect((await h.act('get_artwork', {})).json.depthRequired).toBe(true);
    const set = await h.act('update_artwork', { lineDepths: { '0': 1, '1': 2 } });
    expect(set.status, JSON.stringify(set.json)).toBe(200);
    expect(set.json.openLines.map((l: { depthMm: number | null }) => l.depthMm)).toEqual([1, 2]);
    expect(set.json.depthRequired).toBe(false);
    const job = await h.act('create_engraving_job', {});
    expect(job.status, JSON.stringify(job.json)).toBe(200);
    const { gcode } = (await h.act('get_job', { jobId: job.json.jobId })).json as {
      gcode: string;
    };
    expect(gcode).toContain('Z-1');
    expect(gcode).toContain('Z-2');
    // null goes back to the job depth, which is missing again.
    await h.act('update_artwork', { lineDepths: { '1': null } });
    expect((await h.act('create_engraving_job', {})).json.error).toBe('DEPTH_REQUIRED');
    expect((await h.act('update_artwork', { lineDepths: { '9': 1 } })).json.error).toBe(
      'LINE_UNKNOWN',
    );
  }, 60_000);

  it('engraves beside a line or contour, right or left of its drawn direction (Estlcam Gravur rechts, links)', async () => {
    const h = harness();
    await h.act('set_workpiece', { ...STOCK, spoilboard: SPOILBOARD });
    // The line runs upwards right of the square: its groove is the rightmost cut.
    const dxf = file(square('0', 0, 40), line('0', 50, 0, 50, 30));
    await h.act('stage_engraving_artwork', { name: 'Side', dxf });
    await h.act('update_artwork', { allModes: 'outline', allLines: 'outline', depthMm: 1 });
    const maxX = async () => {
      const job = await h.act('create_engraving_job', {});
      expect(job.status, JSON.stringify(job.json)).toBe(200);
      const { gcode } = (await h.act('get_job', { jobId: job.json.jobId })).json as {
        gcode: string;
      };
      const xs = [...gcode.matchAll(/^G1[^\n]*X(-?[\d.]+)/gm)].map((m) => Number(m[1]));
      return Math.max(...xs);
    };
    const centre = await maxX();
    const right = await h.act('update_artwork', { lineSides: { '0': 'right' } });
    expect(right.status, JSON.stringify(right.json)).toBe(200);
    expect(right.json.openLines[0].side).toBe('right');
    const rightX = await maxX();
    await h.act('update_artwork', { lineSides: { '0': 'left' } });
    const leftX = await maxX();
    expect(rightX - centre).toBeGreaterThan(0.5);
    expect(rightX - centre).toBeCloseTo(centre - leftX, 3);
    // centre stores nothing and goes back to the line.
    const back = await h.act('update_artwork', { lineSides: { '0': 'centre' } });
    expect(back.json.openLines[0].side).toBe('centre');
    expect(await maxX()).toBeCloseTo(centre, 3);
    // A contour takes its side as a setting of the object.
    const shape = await h.act('update_artwork', { shapeSettings: { '0': { side: 'left' } } });
    expect(shape.status, JSON.stringify(shape.json)).toBe(200);
    expect(shape.json.shapes[0].side).toBe('left');
    expect((await h.act('update_artwork', { lineSides: { '4': 'left' } })).json.error).toBe(
      'LINE_UNKNOWN',
    );
  }, 60_000);

  it('keeps the lines of a drawing that has nothing else', async () => {
    const h = harness();
    await h.act('set_workpiece', STOCK);
    const dxf = file(line('0', 0, 0, 30, 0), line('0', 0, 10, 30, 10));
    expect((await h.act('stage_engraving_artwork', { name: 'Lines', dxf })).status).toBe(200);
    const art = (await h.act('get_artwork', {})).json;
    expect(art.openLines.map((l: { mode: string }) => l.mode)).toEqual(['outline', 'outline']);
  }, 60_000);
});
