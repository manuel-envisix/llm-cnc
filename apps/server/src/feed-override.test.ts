import { JONAS_DEMO_SPEC } from '@envisix/cam';
import { describe, expect, it } from 'vitest';
import { harness, type Harness } from './test-harness.ts';

describe('feed override from the workspace', () => {
  it('goes up and down by +10 / -10 from the value the server knows', async () => {
    const h = harness();
    expect((await h.act('connect_machine', {}, { advanceMs: 2_000 })).status).toBe(200);
    await h.advance(500);
    const feed = async () => (await h.act('get_workspace_state')).json.machine.feedOverridePercent;
    expect(await feed()).toBe(100);

    // Clicks in quick succession: each adds to what the server commanded, whatever the report says.
    for (const expected of [110, 120, 130, 140, 150]) {
      const r = await h.act('set_feed_override', { deltaPercent: 10 });
      expect(r.status, JSON.stringify(r.json)).toBe(200);
      expect(r.json.percent).toBe(expected);
    }
    expect(await feed()).toBe(150);
    for (const expected of [140, 130]) {
      expect((await h.act('set_feed_override', { deltaPercent: -10 })).json.percent).toBe(expected);
    }
    // The machine really has that override.
    await h.advance(4_000);
    const status = (await h.act('get_workspace_state')).json.machine.status;
    expect(status.overrides.feed).toBe(130);

    // A value, and the limits.
    expect((await h.act('set_feed_override', { percent: 100 })).json.percent).toBe(100);
    expect((await h.act('set_feed_override', { deltaPercent: 5 })).json.percent).toBe(105);
    expect((await h.act('set_feed_override', {})).status).toBe(400);
    expect((await h.act('set_feed_override', { percent: 100, deltaPercent: 10 })).status).toBe(400);
  }, 60_000);

  it('warns above 100 % while a job with deep passes runs', async () => {
    const h = harness();
    await prepare(h);
    // JONAS 3 mm deep with a 3 mm end mill in 1.5 mm passes: half the diameter, a deep pass.
    const job = await h.act('create_job', {
      ...JONAS_DEMO_SPEC,
      cutting: { ...JONAS_DEMO_SPEC.cutting, depthPerPassMm: 1.5 },
    });
    expect(job.status, JSON.stringify(job.json)).toBe(200);
    // Before the job: no warning, whatever the override.
    expect((await h.act('set_feed_override', { percent: 120 })).json.warning).toBeNull();
    await h.act('set_feed_override', { percent: 100 });
    const approval = (await h.act('request_job_execution', { revisionId: job.json.revisionId }))
      .json;
    expect((await h.act('approve_job', { approvalId: approval.id })).status).toBe(200);
    const started = await h.act('start_job', {
      approvalId: approval.id,
      spindleConfirmed: true,
      areaClear: true,
    });
    expect(started.status, JSON.stringify(started.json)).toBe(200);
    await h.advance(2_000);
    expect((await h.act('set_feed_override', { deltaPercent: 10 })).json.warning).toContain(
      '1.5 mm per pass',
    );
    expect((await h.act('get_machine_status')).json.feedWarning).toContain('110 %');
    expect((await h.act('set_feed_override', { percent: 100 })).json.warning).toBeNull();
    expect((await h.act('software_stop', {}, { advanceMs: 5_000 })).status).toBe(200);
  }, 120_000);
});

async function prepare(h: Harness) {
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
