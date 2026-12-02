import { JONAS_DEMO_SPEC } from '@envisix/cam';
import type { JobBundle } from '@envisix/shared';
import { describe, expect, it } from 'vitest';
import { demoLogo } from './demo-seed.ts';
import { harness } from './test-harness.ts';

type Harness = ReturnType<typeof harness>;

/** JONAS with the operator's request, and an artwork job with two revisions. */
async function twoJobs(h: Harness) {
  const jonas = await h.act('create_job', {
    ...JONAS_DEMO_SPEC,
    request: 'Engrave JONAS on the name plate, 0.5 mm deep',
  });
  expect(jonas.status, JSON.stringify(jonas.json)).toBe(200);
  const staged = await h.act('stage_engraving_artwork', { name: 'Logo', ...demoLogo() });
  const artworkId = staged.json.artworkId as string;
  await h.act('update_artwork', { artworkId, useSuggestions: true });
  const v1 = await h.act('create_engraving_job', { artworkId, depthMm: 0.5, widthMm: 60 });
  expect(v1.status, JSON.stringify(v1.json)).toBe(200);
  const v2 = await h.act('create_engraving_job', {
    artworkId,
    depthMm: 0.8,
    widthMm: 60,
    request: 'a bit deeper',
  });
  return { jonasId: jonas.json.jobId as string, logoId: v2.json.jobId as string };
}

const exportBundle = async (h: Harness, jobId: string) => {
  const r = await h.act('export_job_bundle', { jobId });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  // Through a file: what is written is what is read back.
  return JSON.parse(JSON.stringify(r.json)) as JobBundle;
};

describe('job reproducibility bundle (B-09)', () => {
  it('records what each revision was made from', async () => {
    const h = harness();
    const { jonasId, logoId } = await twoJobs(h);
    const jonas = await exportBundle(h, jonasId);
    const ctx = jonas.revisions[0]!.context as Record<string, any>;
    expect(ctx.request).toBe('Engrave JONAS on the name plate, 0.5 mm deep');
    expect(ctx.tool.id).toBe('em-3');
    expect(ctx.probe.id).toBe('generic-z-plate');
    expect(ctx.workpiece.widthMm).toBeGreaterThan(0);
    expect(ctx.machineProfile.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(ctx.workCoordinates).toMatchObject({ wcs: 'G54', units: 'mm', workOffsetValid: false });
    expect(ctx.mode).toBe('simulation');
    expect(jonas.revisions[0]!.validations.length).toBeGreaterThan(0);

    const logo = await exportBundle(h, logoId);
    expect(logo.revisions.map((r) => r.revision)).toEqual([1, 2]);
    const geometry = (logo.revisions[1]!.context as Record<string, any>).sourceGeometry;
    expect(geometry).toMatchObject({ kind: 'artwork', name: 'Logo', depthMm: 0.8 });
    expect(geometry.svg).toContain('<svg');
  }, 30_000);

  it('round-trips: export → import gives the same G-code hash and spec per revision', async () => {
    const source = harness();
    const { jonasId, logoId } = await twoJobs(source);
    const target = harness();
    for (const jobId of [jonasId, logoId]) {
      const bundle = await exportBundle(source, jobId);
      const imported = await target.act('import_job_bundle', { bundle });
      expect(imported.status, JSON.stringify(imported.json)).toBe(200);
      expect(imported.json.revisions).toBe(bundle.revisions.length);

      const again = await exportBundle(target, imported.json.job.id);
      expect(again.job.name).toBe(bundle.job.name);
      expect(again.revisions.map((r) => r.gcodeHash)).toEqual(
        bundle.revisions.map((r) => r.gcodeHash),
      );
      expect(again.revisions.map((r) => r.spec)).toEqual(bundle.revisions.map((r) => r.spec));
      const ctx = again.revisions.at(-1)!.context as Record<string, any>;
      expect(ctx.imported).toMatchObject({ fromJobId: jobId, revision: bundle.currentRevision });
      // Validated again here; the original validations are kept as context only.
      expect(again.revisions.at(-1)!.validations).toHaveLength(1);
    }
    expect((await target.act('list_jobs')).json).toHaveLength(2);
  }, 60_000);

  it('refuses a bundle whose G-code was changed', async () => {
    const h = harness();
    const { jonasId } = await twoJobs(h);
    const bundle = await exportBundle(h, jonasId);
    bundle.revisions[0]!.gcode = bundle.revisions[0]!.gcode.replace('F', 'F9');
    const r = await h.act('import_job_bundle', { bundle });
    expect(r.json.error).toBe('BUNDLE_HASH_MISMATCH');
    expect((await h.act('list_jobs')).json).toHaveLength(2);
  }, 30_000);

  it('refuses something that is not a bundle', async () => {
    const h = harness();
    const r = await h.act('import_job_bundle', { bundle: { format: 'other' } });
    expect(r.status).toBe(400);
  });
});
