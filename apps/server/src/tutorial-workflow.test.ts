import { describe, expect, it } from 'vitest';
import { ArtworkService } from './services/artwork.ts';
import { harness } from './test-harness.ts';

/**
 * The Estlcam beginner tutorial (Tic Tac Toe, "Unterteil innen") as the agent does it from the
 * chat: a drawing with the inside of a box on the left and its other side on the right, construction
 * lines, a box outline whose inner hole holds pockets, magnet holes in the floor of a ledge.
 */
const poly = (points: number[][]) =>
  [
    '0',
    'LWPOLYLINE',
    '8',
    '0',
    '90',
    String(points.length),
    '70',
    '1',
    ...points.flatMap(([x, y]) => ['10', String(x), '20', String(y)]),
  ].join('\n');
const square = (x: number, y: number, s: number) =>
  poly([
    [x, y],
    [x + s, y],
    [x + s, y + s],
    [x, y + s],
  ]);
const line = (x0: number, y0: number, x1: number, y1: number) =>
  ['0', 'LINE', '8', '0', '10', x0, '20', y0, '11', x1, '21', y1].map(String).join('\n');
const DXF = [
  '0',
  'SECTION',
  '2',
  'ENTITIES',
  // Left: box outline 0..100 with the ledge edge 10..90, a magnet hole 3..7 and a pocket 40..60.
  square(0, 0, 100),
  square(10, 10, 80),
  square(3, 3, 4),
  square(40, 40, 20),
  // An engraving line inside the ledge, a construction line, and the other side far right.
  line(20, 30, 80, 30),
  line(-20, 120, 100, 120),
  square(200, 0, 100),
  '0',
  'ENDSEC',
  '0',
  'EOF',
].join('\n');

describe('Estlcam tutorial workflow from the chat', () => {
  it('plans the inside of the box with a tool that is not installed yet', async () => {
    const h = harness();
    const agent = { as: 'agent' as const };
    await h.act('save_tool', {
      id: 'fraeser-3175',
      name: 'Fräser 3,175 mm',
      type: 'flat-end-mill',
      diameterMm: 3.175,
      depthPerPassMm: 3,
      feedRateMmPerMin: 500,
      plungeRateMmPerMin: 500,
    });
    await h.act('set_workpiece', {
      widthMm: 130,
      depthMm: 130,
      thicknessMm: 19,
      material: 'MDF',
      spoilboard: { thicknessMm: 10, cutThroughAllowanceMm: 1.5 },
    });
    const staged = await h.act('stage_engraving_artwork', { name: 'Unterteil', dxf: DXF }, agent);
    expect(staged.status, JSON.stringify(staged.json)).toBe(200);
    const art = await h.act('get_artwork', {}, agent);
    const box = (art.json.shapes as { index: number; holes: number; holeBoxes: number[][] }[])[0]!;
    expect(box.holes).toBe(2);
    // Drawing coordinates start at the leftmost line (x −20).
    expect(box.holeBoxes).toContainEqual([25, 5, 4, 4]);
    const magnetLoop = box.holeBoxes.findIndex((b) => b[2] === 4) + 1;
    const ledgeLoop = box.holeBoxes.findIndex((b) => b[2] === 80) + 1;
    const lines = art.json.openLines as { index: number; bounds: number[] }[];
    const engrave = lines.find((l) => l.bounds[1] === 30)!.index;
    expect(lines).toHaveLength(2);

    const n = (art.json.shapes as unknown[]).length;
    const setup = await h.act(
      'update_artwork',
      {
        toolId: 'fraeser-3175',
        allModes: 'skip',
        allLines: 'skip',
        lineModes: { [String(engrave)]: 'outline' },
        depthMm: 1,
        overcutMm: 1,
        tabs: { count: 4, widthMm: 8, heightMm: 4 },
        copies: [
          { shape: 0, loop: 0 },
          { shape: 0, loop: ledgeLoop },
          { shape: 0, loop: magnetLoop },
        ],
      },
      agent,
    );
    expect(setup.status, JSON.stringify(setup.json)).toBe(200);
    expect(setup.json.toolId).toBe('fraeser-3175');
    const [ledge, edge, magnet] = [n, n + 1, n + 2];
    const pocket = (art.json.shapes as { index: number; label: string }[]).findIndex(
      (s, i) => i > 0 && s.label.includes('20 × 20'),
    );
    const modes = await h.act(
      'update_artwork',
      {
        modes: {
          '0': 'part',
          [String(pocket)]: 'pocket',
          [String(ledge)]: 'pocket',
          [String(edge)]: 'island',
          [String(magnet)]: 'pocket',
        },
        shapeSettings: {
          '0': { holes: false },
          [String(pocket)]: { depthMm: 10.5, finishMm: -0.3 },
          [String(ledge)]: { depthMm: 5 },
          [String(magnet)]: { depthMm: 10, startDepthMm: 5 },
        },
      },
      agent,
    );
    expect(modes.status, JSON.stringify(modes.json)).toBe(200);

    // Planned with the chosen tool although the installed one is another: the job is made, and
    // validation refuses it until the tool is installed.
    const job = await h.act('create_engraving_job', { name: 'Unterteil innen' }, agent);
    expect(job.status, JSON.stringify(job.json)).toBe(200);
    const codes = (job.json.validation.diagnostics as { code: string }[]).map((d) => d.code);
    expect(codes).toContain('TOOL_MISMATCH');
    const errors = (job.json.camDiagnostics as { severity: string }[]).filter(
      (d) => d.severity === 'error',
    );
    expect(errors).toEqual([]);

    // Centred on what is cut (the left box), not on the whole drawing with its other side.
    const b = job.json.summary.bounds as { minX: number; maxX: number; minY: number; minZ: number };
    expect(b.minX).toBeGreaterThan(0);
    expect(b.maxX).toBeLessThan(130);
    expect((b.minX + b.maxX) / 2).toBeCloseTo(65, 0);
    expect(b.minZ).toBeCloseTo(-20, 3);

    // The G-code: the magnet hole from 5 down to 15 mm, the box only along its outside.
    const full = await h.act('get_job', { jobId: job.json.jobId }, agent);
    const gcode = JSON.stringify(full.json);
    expect(gcode).toContain('Z-15');
    expect(gcode).not.toContain('Z-120');
  }, 60_000);

  it('makes one job per tool when objects have their own tool', async () => {
    const h = harness();
    const agent = { as: 'agent' as const };
    await h.act('set_workpiece', {
      widthMm: 130,
      depthMm: 130,
      thicknessMm: 19,
      material: 'MDF',
      spoilboard: { thicknessMm: 10, cutThroughAllowanceMm: 1.5 },
    });
    await h.act('stage_engraving_artwork', { name: 'Deckel', dxf: DXF }, agent);
    const tools = (await h.act('list_tools', {}, agent)).json as {
      id: string;
      diameterMm: number;
    }[];
    const big = tools.find((t) => t.diameterMm === 6)!.id;
    const small = tools.find((t) => t.diameterMm === 3)!.id;
    const n = ((await h.act('get_artwork', {}, agent)).json.shapes as unknown[]).length;
    const u = await h.act(
      'update_artwork',
      {
        toolId: small,
        allModes: 'skip',
        allLines: 'skip',
        copies: [{ shape: 0, loop: 1 }],
        modes: { '0': 'part' },
        shapeSettings: { '0': { holes: false } },
      },
      agent,
    );
    expect(u.status, JSON.stringify(u.json)).toBe(200);
    const set = await h.act(
      'update_artwork',
      {
        modes: { [String(n)]: 'pocket' },
        shapeSettings: { [String(n)]: { depthMm: 3, toolId: big } },
      },
      agent,
    );
    expect(set.json.tools).toEqual([small, big]);

    const refused = await h.act('create_engraving_job', {}, agent);
    expect(refused.json.error).toBe('ONE_JOB_PER_TOOL');
    const a = await h.act('create_engraving_job', { toolId: big }, agent);
    const b = await h.act('create_engraving_job', { toolId: small }, agent);
    expect(a.status, JSON.stringify(a.json)).toBe(200);
    expect(b.status, JSON.stringify(b.json)).toBe(200);
    expect(a.json.jobId).not.toBe(b.json.jobId);
    const ba = a.json.summary.bounds as { minX: number; maxX: number; minZ: number };
    const bb = b.json.summary.bounds as { minX: number; maxX: number; minZ: number };
    // The pocket job only reaches 3 mm; the cut-out goes through. Both share one zero.
    expect(ba.minZ).toBeCloseTo(-3, 3);
    expect(bb.minZ).toBeCloseTo(-19.5, 3);
    expect((ba.minX + ba.maxX) / 2).toBeCloseTo((bb.minX + bb.maxX) / 2, 0);
    // Again with the same tool: the job is updated, not duplicated.
    const again = await h.act('create_engraving_job', { toolId: big }, agent);
    expect(again.json.jobId).toBe(a.json.jobId);
  }, 60_000);

  it('engraves text along an open line of the drawing', async () => {
    const h = harness();
    const agent = { as: 'agent' as const };
    await h.act('set_workpiece', { widthMm: 130, depthMm: 130, thicknessMm: 19, material: 'MDF' });
    await h.act('stage_engraving_artwork', { name: 'Deckel', dxf: DXF }, agent);
    const before = (await h.act('get_artwork', {}, agent)).json.openLines as unknown[];
    const refused = await h.act('update_artwork', { texts: [{ text: '€', heightMm: 5 }] }, agent);
    expect(refused.json.error).toBe('TEXT_UNSUPPORTED');
    const u = await h.act(
      'update_artwork',
      {
        allModes: 'skip',
        allLines: 'skip',
        depthMm: 0.5,
        texts: [{ text: 'TIC TAC TOE', heightMm: 6, line: 0 }],
      },
      agent,
    );
    expect(u.status, JSON.stringify(u.json)).toBe(200);
    const lines = u.json.openLines as { index: number; mode: string; fromText?: number }[];
    const text = lines.filter((l) => l.fromText === 0);
    expect(lines).toHaveLength(before.length + text.length);
    expect(text.length).toBeGreaterThan(5);
    // allLines skip came before the text: text lines are engraved unless skipped by index.
    expect(text.every((l) => l.mode === 'outline')).toBe(true);
    const job = await h.act('create_engraving_job', {}, agent);
    expect(job.status, JSON.stringify(job.json)).toBe(200);
    expect(job.json.summary.bounds.minZ).toBeCloseTo(-0.5, 3);
  }, 60_000);

  it('engraves text in another font and italic, as in the video (Estlcam Geo1, kursiv)', async () => {
    const h = harness();
    const agent = { as: 'agent' as const };
    await h.act('set_workpiece', { widthMm: 130, depthMm: 130, thicknessMm: 19, material: 'MDF' });
    await h.act('stage_engraving_artwork', { name: 'Deckel', dxf: DXF }, agent);
    // The stroke font has capitals only and no Ö; the other fonts have both.
    const refused = await h.act(
      'update_artwork',
      { texts: [{ text: 'Größe', heightMm: 5 }] },
      agent,
    );
    expect(refused.json.error).toBe('TEXT_UNSUPPORTED');
    const u = await h.act(
      'update_artwork',
      {
        allModes: 'skip',
        allLines: 'skip',
        depthMm: 1,
        texts: [{ text: 'Tic Tac Töe', heightMm: 6, line: 0, font: 'sans', italic: true }],
      },
      agent,
    );
    expect(u.status, JSON.stringify(u.json)).toBe(200);
    expect(u.json.texts[0]).toMatchObject({ font: 'sans', italic: true });
    const job = await h.act('create_engraving_job', {}, agent);
    expect(job.status, JSON.stringify(job.json)).toBe(200);
    expect(job.json.summary.bounds.minZ).toBeCloseTo(-1, 3);
  }, 60_000);

  it('engraves an open line drawn by hand (B-34)', async () => {
    const h = harness();
    const agent = { as: 'agent' as const };
    await h.act('set_workpiece', { widthMm: 130, depthMm: 130, thicknessMm: 19, material: 'MDF' });
    await h.act('stage_engraving_artwork', { name: 'Deckel', dxf: DXF }, agent);
    const art = (await h.act('get_artwork', {}, agent)).json;
    const before = art.openLines as unknown[];
    // Drawn on the workpiece: 10 mm in from its front-left corner.
    const [sx, sy] = art.stockAtMm as [number, number];
    const u = await h.act(
      'update_artwork',
      {
        allModes: 'skip',
        allLines: 'skip',
        depthMm: 0.5,
        drawnLines: [
          [
            [sx + 10, sy + 10],
            [sx + 40, sy + 10],
            [sx + 40, sy + 30],
          ],
        ],
      },
      agent,
    );
    expect(u.status, JSON.stringify(u.json)).toBe(200);
    const lines = u.json.openLines as { index: number; mode: string; fromHand?: number }[];
    expect(lines).toHaveLength(before.length + 1);
    const hand = lines.find((l) => l.fromHand === 0)!;
    expect(hand.index).toBe(before.length);
    // allLines skip comes with the line: switch it on again by its index.
    const on = await h.act('update_artwork', { lineModes: { [hand.index]: 'outline' } }, agent);
    expect(on.status, JSON.stringify(on.json)).toBe(200);
    expect(u.json.drawnLines).toHaveLength(1);
    const job = await h.act('create_engraving_job', {}, agent);
    expect(job.status, JSON.stringify(job.json)).toBe(200);
    const b = job.json.summary.bounds;
    expect(b.minZ).toBeCloseTo(-0.5, 3);
    // The line runs 30 mm in X and 20 mm in Y; the bounds add the 3 mm tool. Nothing else is cut.
    expect(b.maxX - b.minX).toBeCloseTo(33, 0);
    expect(b.maxY - b.minY).toBeCloseTo(23, 0);
  }, 60_000);

  it('replaces the drawing and keeps the objects; drawings can be listed and opened', async () => {
    const h = harness();
    const agent = { as: 'agent' as const };
    await h.act('set_workpiece', { widthMm: 130, depthMm: 130, thicknessMm: 19, material: 'MDF' });
    const first = await h.act('stage_engraving_artwork', { name: 'Unterteil', dxf: DXF }, agent);
    const id = first.json.artworkId as string;
    const shapes = (await h.act('get_artwork', {}, agent)).json.shapes as {
      index: number;
      label: string;
    }[];
    const pocket = shapes.findIndex((s) => s.label.includes('20 × 20'));
    await h.act(
      'update_artwork',
      {
        allModes: 'skip',
        modes: { [String(pocket)]: 'pocket' },
        shapeSettings: { [String(pocket)]: { depthMm: 7 } },
        copies: [{ shape: 0, loop: 1 }],
      },
      agent,
    );
    // Version 2 of the drawing: one more square at the front, the rest unchanged.
    const v2 = DXF.replace('\n0\nENDSEC', `\n${square(120, 120, 5)}\n0\nENDSEC`);
    expect(v2).not.toBe(DXF);
    const r = await h.act(
      'stage_engraving_artwork',
      { name: 'Unterteil v2', dxf: v2, replaceArtworkId: id },
      agent,
    );
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.artworkId).toBe(id);
    expect(r.json.replaced.lost).toEqual([]);
    expect(r.json.replaced.added).toHaveLength(1);
    const after = (await h.act('get_artwork', {}, agent)).json;
    const moved = (after.shapes as { label: string; mode: string; depthMm: number }[]).find((s) =>
      s.label.includes('20 × 20'),
    )!;
    expect(moved).toMatchObject({ mode: 'pocket', depthMm: 7 });
    expect(after.copies).toHaveLength(1);

    await h.act('stage_engraving_artwork', { name: 'Other', dxf: DXF }, agent);
    const list = (await h.act('list_artworks', {}, agent)).json as {
      artworkId: string;
      current: boolean;
    }[];
    expect(list).toHaveLength(2);
    expect(list.find((a) => a.current)!.artworkId).not.toBe(id);
    const opened = await h.act('open_artwork', { artworkId: id }, agent);
    expect(opened.json.name).toBe('Unterteil v2');
    expect((await h.act('get_artwork', {}, agent)).json.artworkId).toBe(id);

    // B-33: delete removes a drawing; the drawing used last becomes the current one.
    const del = await h.act('delete_artwork', { artworkId: id }, agent);
    expect(del.status, JSON.stringify(del.json)).toBe(200);
    const rest = (await h.act('list_artworks', {}, agent)).json as {
      name: string;
      current: boolean;
    }[];
    expect(rest).toEqual([expect.objectContaining({ name: 'Other', current: true })]);
    expect((await h.act('delete_artwork', { artworkId: id }, agent)).status).toBe(404);
  }, 60_000);
});

describe('saved drawings (B-33)', () => {
  it('keeps a drawing whose old 30-day expiry has passed', () => {
    const day = 24 * 60 * 60_000;
    const old = {
      id: 'a',
      name: 'Old',
      svg: '<svg/>',
      aspect: 1,
      expiresAt: Date.now() - 400 * day,
    };
    let saved: unknown = null;
    const service = new ArtworkService({
      load: () => ({ items: [old as never], currentId: 'a' }),
      save: (state) => {
        saved = state;
      },
    });
    expect(service.list()).toEqual([expect.objectContaining({ artworkId: 'a', current: true })]);
    expect(service.get('a').name).toBe('Old');
    service.save();
    expect(
      (saved as { items: { usedAt: number; expiresAt?: number }[] }).items[0],
    ).not.toHaveProperty('expiresAt');
  });
});
