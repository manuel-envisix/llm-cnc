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
    expect(art.shapes.every((s: { mode: string }) => s.mode === 'part')).toBe(true);
    expect(art.depthRequired).toBe(false);
    expect(art.tabs).toEqual({ count: 3, widthMm: 6, heightMm: 3 });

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
    const job = await h.act('create_engraving_job', {});
    expect(job.status).not.toBe(200);
    expect(JSON.stringify(job.json)).toContain('CUTOUT_NEEDS_SPOILBOARD');
  }, 60_000);

  it('takes tab settings and warns when parts would come loose', async () => {
    const h = harness();
    await h.act('set_workpiece', { ...STOCK, spoilboard: SPOILBOARD });
    await h.act('stage_engraving_artwork', { name: 'Spielfiguren', dxf });
    const updated = await h.act('update_artwork', { tabs: { count: 0 }, overcutMm: 1 });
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
