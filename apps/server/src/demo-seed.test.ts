import { JONAS_DEMO_SPEC } from '@envisix/cam';
import { describe, expect, it } from 'vitest';
import { seedDemo } from './demo-seed.ts';
import { harness } from './test-harness.ts';

type Job = { id: string; name: string; currentRevision: { id: string } | null };
type Diagnostic = { severity: string; code: string };

describe('demo seed (B-07)', () => {
  it('adds the JONAS and artwork jobs, ready to validate, once', async () => {
    const h = harness();
    const first = await seedDemo(h.app.actions, h.ctx.store);
    expect(first.seeded).toBe(true);
    const jobs = (await h.act('list_jobs')).json as Job[];
    expect(jobs).toHaveLength(2);
    expect(jobs.map((j) => j.name)).toEqual(
      expect.arrayContaining([JONAS_DEMO_SPEC.name, 'Demo logo']),
    );
    // Ready to validate: only the work zero is missing until the twin is referenced.
    for (const job of jobs) {
      const v = await h.act('validate_job', { revisionId: job.currentRevision!.id });
      const blocking = (v.json.report.diagnostics as Diagnostic[]).filter(
        (d) => d.severity === 'error' && d.code !== 'WORK_OFFSET_UNKNOWN',
      );
      expect(blocking, job.name).toEqual([]);
    }

    const again = await seedDemo(h.app.actions, h.ctx.store);
    expect(again).toMatchObject({ seeded: false, reason: 'already seeded' });
    expect((await h.act('list_jobs')).json).toHaveLength(2);
  }, 30_000);

  it('never adds demo jobs to a database that already has jobs', async () => {
    const h = harness();
    await h.act('create_job', JONAS_DEMO_SPEC);
    const r = await seedDemo(h.app.actions, h.ctx.store);
    expect(r).toMatchObject({ seeded: false, reason: 'database already has jobs' });
    expect((await h.act('list_jobs')).json).toHaveLength(1);
  });
});
