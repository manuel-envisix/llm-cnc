import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { harness, type Harness } from './test-harness.ts';

/**
 * The Spielfiguren of the Estlcam tutorial, cut out as parts and run to the end on the simulated
 * machine: drawing, job with Estlcam-style G-code (arcs, ramp), approval, start, completion.
 */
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

async function prepareMachine(h: Harness) {
  expect((await h.act('connect_machine', {}, { advanceMs: 2_000 })).status).toBe(200);
  await h.advance(500);
  expect((await h.act('home_machine', {}, { advanceMs: 60_000 })).status).toBe(200);
  await h.advance(500);
  expect((await h.act('sim_goto_stock_corner', {}, { advanceMs: 30_000 })).status).toBe(200);
  await h.advance(1_000);
  await h.act('set_work_zero', { axes: ['X', 'Y'] }, { advanceMs: 500 });
  const probe = await h.act('probe_z', { touchPlateThicknessMm: 10 }, { advanceMs: 120_000 });
  expect(probe.status, JSON.stringify(probe.json)).toBe(200);
  await h.advance(5_000);
}

describe('Estlcam tutorial parts on the simulator', () => {
  it('cuts the Spielfiguren out with tabs and runs the program to the end', async () => {
    const h = harness();
    await h.act('set_workpiece', {
      widthMm: 200,
      depthMm: 150,
      thicknessMm: 9,
      material: 'MDF',
      spoilboard: { thicknessMm: 9, cutThroughAllowanceMm: 2 },
    });
    expect((await h.act('stage_engraving_artwork', { name: 'Spielfiguren', dxf })).status).toBe(
      200,
    );
    await h.act('update_artwork', {
      allModes: 'part',
      depthPerPassMm: 3,
      rampAngleDeg: 20,
      tabs: { count: 2, widthMm: 6, heightMm: 3 },
    });
    const job = await h.act('create_engraving_job', { name: 'Spielfiguren' });
    expect(job.status, JSON.stringify(job.json)).toBe(200);
    const gcode = (await h.act('get_job', { jobId: job.json.jobId })).json;
    const text = JSON.stringify(gcode);
    // Estlcam style: rounded corners and circles as arcs.
    expect(text).toMatch(/G[23] X/);
    const blocking = (
      job.json.validation.diagnostics as { severity: string; code: string }[]
    ).filter((d) => d.severity === 'error' && d.code !== 'WORK_OFFSET_UNKNOWN');
    expect(blocking).toEqual([]);

    await prepareMachine(h);
    const revisionId = job.json.validation.revisionId ?? job.json.revisionId;
    expect(revisionId).toBeTruthy();
    const approval = (await h.act('request_job_execution', { revisionId })).json;
    expect((await h.act('approve_job', { approvalId: approval.id })).status).toBe(200);
    const started = await h.act('start_job', {
      approvalId: approval.id,
      spindleConfirmed: true,
      areaClear: true,
    });
    expect(started.status, JSON.stringify(started.json)).toBe(200);
    let latest;
    for (let t = 0; t < 60 * 60_000; t += 10_000) {
      await h.advance(10_000);
      [latest] = (await h.act('list_executions')).json;
      if (latest && latest.status !== 'running') break;
    }
    expect(latest?.status, JSON.stringify(latest)).toBe('completed');
  }, 300_000);
});
