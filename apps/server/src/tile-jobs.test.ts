import { describe, expect, it } from 'vitest';
import { harness } from './test-harness.ts';

/** B-36: a drawing wider than the machine reaches, cut in tiles with the board moved between. */
const square = (x: number, s: number) =>
  [
    '0',
    'LWPOLYLINE',
    '8',
    '0',
    '90',
    '4',
    '70',
    '1',
    ...[
      [x, 0],
      [x + s, 0],
      [x + s, s],
      [x, s],
    ].flatMap(([px, py]) => ['10', String(px), '20', String(py)]),
  ].join('\n');
const dxf = (...shapes: string[]) =>
  ['0', 'SECTION', '2', 'ENTITIES', ...shapes, '0', 'ENDSEC', '0', 'EOF'].join('\n');

describe('tile jobs (B-36)', () => {
  const setup = async (drawing: string) => {
    const h = harness();
    const agent = { as: 'agent' as const };
    await h.act('set_workpiece', { widthMm: 600, depthMm: 100, thicknessMm: 19, material: 'MDF' });
    await h.act('stage_engraving_artwork', { name: 'Sign', dxf: drawing }, agent);
    await h.act('update_artwork', { allModes: 'outline', depthMm: 1 }, agent);
    return { h, agent };
  };

  it('makes one job per tile, the second moved by the pitch', async () => {
    // Drawing 0..490 mm, centred on the 600 mm board: board X 55..545.
    const { h, agent } = await setup(dxf(square(0, 40), square(450, 40)));
    const r = await h.act('create_tile_jobs', { pitchMm: 250 }, agent);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.count).toBe(2);
    const made = r.json.jobs as {
      tile: number;
      jobId: string;
      moveBoardMm: number;
      step: string;
      validation: { ok: boolean };
    }[];
    expect(made.map((m) => m.moveBoardMm)).toEqual([0, 250]);
    expect(made[1]!.step).toContain('move the board 250 mm in -X');
    const second = (await h.act('get_job', { jobId: made[1]!.jobId })).json;
    const bounds = second.camSummary.bounds;
    // The right square (board 505..545) is cut at 255..295 after the move, tool radius added.
    expect(bounds.minX).toBeCloseTo(253.5, 0);
    expect(bounds.maxX).toBeCloseTo(296.5, 0);
    // Again: the same jobs get new revisions instead of new jobs.
    const again = await h.act('create_tile_jobs', { pitchMm: 250 }, agent);
    expect((again.json.jobs as { jobId: string }[]).map((m) => m.jobId)).toEqual(
      made.map((m) => m.jobId),
    );
  }, 60_000);

  it('refuses an object across a tile edge and a drawing that fits in one tile', async () => {
    const { h, agent } = await setup(dxf(square(0, 40), square(220, 40), square(450, 40)));
    const r = await h.act('create_tile_jobs', { pitchMm: 250 }, agent);
    expect(r.json.error).toBe('TILE_SPLITS_OBJECT');
    const small = await setup(dxf(square(0, 40), square(100, 40)));
    const one = await small.h.act('create_tile_jobs', {}, small.agent);
    expect(one.json.error).toBe('ONE_TILE');
  }, 60_000);
});
