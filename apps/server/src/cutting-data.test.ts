import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.ts';
import { createAppContext } from './context.ts';
import { harness } from './test-harness.ts';

/** A filled 18 × 10 px block in a 24 × 16 px image. */
function block() {
  const width = 24;
  const height = 16;
  const rgba = Buffer.alloc(width * height * 4);
  for (let y = 3; y < 13; y++)
    for (let x = 3; x < 21; x++) rgba.fill(255, (y * width + x) * 4, (y * width + x + 1) * 4);
  return { width, height, rgba: rgba.toString('base64') };
}

describe('cutting data per tool and material', () => {
  it('reports the values for the workpiece material with their source', async () => {
    const h = harness();
    await h.act('set_workpiece', { widthMm: 100, depthMm: 80, thicknessMm: 10, material: 'MDF' });
    const c = await h.act('get_cutting_data', {});
    expect(c.status, JSON.stringify(c.json)).toBe(200);
    expect(c.json).toMatchObject({ toolId: 'em-3', material: 'MDF', depthPerPassMm: 1.5 });
    expect(c.json.source.depthPerPassMm).toBe('material');

    const other = await h.act('get_cutting_data', { material: 'Aluminium' });
    expect(other.json).toMatchObject({ material: null, depthPerPassMm: 1 });
    const tool = await h.act('get_current_tool', {});
    expect(tool.json.cutting.depthPerPassMm).toBe(1.5);
  });

  it('saves edited material rows and deletes tools, but not the installed one', async () => {
    const h = harness();
    const tools = (await h.act('list_tools', {})).json as { id: string }[];
    const em6 = (await h.act('get_cutting_data', { toolId: 'em-6' })).json;
    expect(em6.toolId).toBe('em-6');
    const saved = await h.act('save_tool', {
      id: 'em-6',
      name: '6 mm flat end mill',
      type: 'flat-end-mill',
      diameterMm: 6,
      feedRateMmPerMin: 1000,
      plungeRateMmPerMin: 250,
      depthPerPassMm: 2,
      materials: [{ material: 'Birch', depthPerPassMm: 1.2 }],
    });
    expect(saved.status, JSON.stringify(saved.json)).toBe(200);
    expect(
      (await h.act('get_cutting_data', { toolId: 'em-6', material: 'birch' })).json.depthPerPassMm,
    ).toBe(1.2);

    expect((await h.act('delete_tool', { id: 'em-3' })).status).not.toBe(200);
    expect((await h.act('delete_tool', { id: 'em-6' })).status).toBe(200);
    const after = (await h.act('list_tools', {})).json as { id: string }[];
    expect(after).toHaveLength(tools.length - 1);
  });

  it('does not seed deleted default tools again on restart', () => {
    const dir = mkdtempSync(join(tmpdir(), 'envisix-tools-'));
    const env = {
      ENVISIX_LOG_LEVEL: 'silent',
      ENVISIX_DATABASE: join(dir, 'db.sqlite'),
      ENVISIX_AGENT_TOKEN: 'test-agent-token-0123456789',
    };
    try {
      const first = createAppContext(loadConfig(env), { manualClock: true });
      first.workspace.deleteTool('em-6');
      first.close();
      const second = createAppContext(loadConfig(env), { manualClock: true });
      const ids = second.workspace.listTools().map((t) => t.id);
      second.close();
      expect(ids).not.toContain('em-6');
      expect(ids).toContain('em-3');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("uses the job's depth per pass for an artwork job", async () => {
    const h = harness();
    await h.act('set_workpiece', { widthMm: 100, depthMm: 80, thicknessMm: 10, material: 'MDF' });
    const staged = await h.act('stage_engraving_artwork', { name: 'Box', ...block() });
    expect(staged.status, JSON.stringify(staged.json)).toBe(200);
    const summary = async () => {
      const job = await h.act('create_engraving_job', { widthMm: 40, depthMm: 3 });
      expect(job.status, JSON.stringify(job.json)).toBe(200);
      return job.json.summary;
    };
    // MDF row of the 3 mm end mill: 1.5 mm per pass, so 3 mm takes two passes.
    expect((await summary()).passes).toBe(2);
    await h.act('update_artwork', { depthPerPassMm: 3 });
    expect((await h.act('get_artwork', {})).json.depthPerPassMm).toBe(3);
    expect((await summary()).passes).toBe(1);
  });

  it("uses the job's plunge feed and stepover (Estlcam Räumzustellung)", async () => {
    const h = harness();
    await h.act('set_workpiece', { widthMm: 100, depthMm: 80, thicknessMm: 10, material: 'MDF' });
    await h.act('stage_engraving_artwork', { name: 'Box', ...block() });
    await h.act('update_artwork', { allModes: 'pocket' });
    const gcode = async () => {
      const job = await h.act('create_engraving_job', { widthMm: 40, depthMm: 1 });
      expect(job.status, JSON.stringify(job.json)).toBe(200);
      const rev = (await h.act('get_job', { jobId: job.json.jobId })).json;
      return String(rev.gcode ?? rev.revisions?.at(-1)?.gcode ?? '');
    };
    const before = await gcode();
    expect(before).not.toContain('F123');
    const changed = await h.act('update_artwork', {
      plungeRateMmPerMin: 123,
      stepoverPercent: 75,
    });
    expect(changed.status, JSON.stringify(changed.json)).toBe(200);
    expect(changed.json).toMatchObject({ plungeRateMmPerMin: 123, stepoverPercent: 75 });
    const after = await gcode();
    expect(after).toContain('F123');
    // Wider stepover: fewer rings, so fewer lines.
    expect(after.split('\n').length).toBeLessThan(before.split('\n').length);
    expect((await h.act('update_artwork', { stepoverPercent: 99 })).status).toBe(400);
  });
});

describe('material library', () => {
  type Mat = { name: string; feedFactor: number };
  type Tool = { id: string; materials: { material: string; depthPerPassMm?: number }[] };
  const names = async (h: ReturnType<typeof harness>) =>
    ((await h.act('list_materials')).json as Mat[]).map((m) => m.name);
  const rowsOf = async (h: ReturnType<typeof harness>, id: string) =>
    ((await h.act('list_tools')).json as Tool[])
      .find((t) => t.id === id)!
      .materials.map((r) => r.material);

  it('starts from the defaults and adds, renames and deletes materials', async () => {
    const h = harness();
    expect(await names(h)).toEqual(['MDF', 'Plywood', 'Softwood', 'Hardwood', 'Acrylic', 'HDPE']);

    const added = await h.act('save_material', {
      name: 'Birch plywood',
      feedFactor: 0.9,
      depthPerPassOfDiameter: 0.3,
      stepoverPercent: 40,
    });
    expect(added.status, JSON.stringify(added.json)).toBe(200);
    expect(await names(h)).toContain('Birch plywood');
    const dup = await h.act('save_material', { name: 'mdf' });
    expect(dup.status).not.toBe(200);

    // Rename: every tool row and the workpiece follow.
    await h.act('set_workpiece', { widthMm: 100, depthMm: 80, thicknessMm: 10, material: 'MDF' });
    const renamed = await h.act('save_material', {
      name: 'MDF board',
      previousName: 'MDF',
      feedFactor: 1,
      depthPerPassOfDiameter: 0.5,
    });
    expect(renamed.status, JSON.stringify(renamed.json)).toBe(200);
    expect(await rowsOf(h, 'em-3')).toContain('MDF board');
    expect(await rowsOf(h, 'em-3')).not.toContain('MDF');
    expect((await h.act('get_workpiece')).json.material).toBe('MDF board');
    const c = await h.act('get_cutting_data', {});
    expect(c.json).toMatchObject({ material: 'MDF board', depthPerPassMm: 1.5 });

    // Not while the workpiece uses it; otherwise also its tool rows.
    expect((await h.act('delete_material', { name: 'MDF board' })).status).not.toBe(200);
    const del = await h.act('delete_material', { name: 'Acrylic' });
    expect(del.status, JSON.stringify(del.json)).toBe(200);
    expect(del.json.toolRowsRemoved).toBeGreaterThan(0);
    expect(await names(h)).not.toContain('Acrylic');
    expect(await rowsOf(h, 'em-3')).not.toContain('Acrylic');
  });
});
