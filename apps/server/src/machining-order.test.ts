import { describe, expect, it } from 'vitest';
import { harness } from './test-harness.ts';

const square = (x: number, y: number, s: number) =>
  ['0', 'LWPOLYLINE', '8', '0', '90', '4', '70', '1']
    .concat(
      [x, y, x + s, y, x + s, y + s, x, y + s].flatMap((v, i) => [i % 2 ? '20' : '10', String(v)]),
    )
    .join('\n');
const line = (x0: number, y0: number, x1: number, y1: number) =>
  ['0', 'LINE', '8', '0', '10', x0, '20', y0, '11', x1, '21', y1].map(String).join('\n');
const DXF = [
  ...['0', 'SECTION', '2', 'ENTITIES'],
  square(5, 5, 20),
  square(85, 5, 20),
  line(45, 35, 65, 35),
  ...['0', 'ENDSEC', '0', 'EOF'],
].join('\n');

describe('Machining order per object (Estlcam Nr.)', () => {
  it('stores the numbers of shapes and lines and cuts the numbered ones first', async () => {
    const h = harness();
    const agent = { as: 'agent' as const };
    const staged = await h.act('stage_engraving_artwork', { name: 'Order', dxf: DXF }, agent);
    expect(staged.status, JSON.stringify(staged.json)).toBe(200);
    const set = await h.act(
      'update_artwork',
      {
        allModes: 'outline',
        allLines: 'outline',
        depthMm: 1,
        shapeSettings: { '1': { order: 10 }, '0': { order: -5 } },
        lineOrders: { '0': 20 },
      },
      agent,
    );
    expect(set.status, JSON.stringify(set.json)).toBe(200);
    const art = await h.act('get_artwork', {}, agent);
    const shapes = art.json.shapes as { index: number; order: number | null }[];
    expect(shapes.map((s) => s.order)).toEqual([-5, 10]);
    expect((art.json.openLines as { order: number | null }[])[0]!.order).toBe(20);

    const job = await h.act('create_engraving_job', { name: 'Order' }, agent);
    expect(job.status, JSON.stringify(job.json)).toBe(200);
    const objects = (job.json.summary.pathLines as { object: string }[]).map(
      (p) => p.object.split(':')[1],
    );
    expect([...new Set(objects)]).toEqual(['s1', 'l0', 's0']);

    // 0 and null go back to automatic.
    await h.act(
      'update_artwork',
      { shapeSettings: { '1': { order: 0 }, '0': { order: null } }, lineOrders: { '0': null } },
      agent,
    );
    const back = await h.act('get_artwork', {}, agent);
    expect((back.json.shapes as { order: number | null }[]).map((s) => s.order)).toEqual([
      null,
      null,
    ]);
    expect((back.json.openLines as { order: number | null }[])[0]!.order).toBeNull();
  });
});

describe('Lock and Unlock all (Estlcam Sperren)', () => {
  it('locks objects and lines without changing the cut, and unlocks them all', async () => {
    const h = harness();
    const agent = { as: 'agent' as const };
    await h.act('stage_engraving_artwork', { name: 'Lock', dxf: DXF }, agent);
    await h.act('update_artwork', { allModes: 'outline', allLines: 'outline', depthMm: 1 }, agent);
    const before = await h.act('create_engraving_job', { name: 'Lock' }, agent);
    const set = await h.act(
      'update_artwork',
      { shapeSettings: { '0': { locked: true, order: 5 } }, lineLocks: { '0': true } },
      agent,
    );
    expect(set.status, JSON.stringify(set.json)).toBe(200);
    const art = await h.act('get_artwork', {}, agent);
    expect((art.json.shapes as { locked: boolean }[]).map((s) => s.locked)).toEqual([true, false]);
    expect((art.json.openLines as { locked: boolean }[])[0]!.locked).toBe(true);
    // Still cut: the same paths as before, only the order number moved shape 0 first.
    const after = await h.act('create_engraving_job', { name: 'Lock' }, agent);
    expect(after.json.summary.pathLines.length).toBe(before.json.summary.pathLines.length);

    await h.act('update_artwork', { unlockAll: true }, agent);
    const back = await h.act('get_artwork', {}, agent);
    const shapes = back.json.shapes as { locked: boolean; order: number | null }[];
    expect(shapes.map((s) => s.locked)).toEqual([false, false]);
    // Unlocking keeps the other settings of the object.
    expect(shapes[0]!.order).toBe(5);
    expect((back.json.openLines as { locked: boolean }[])[0]!.locked).toBe(false);
  });
});

describe('Erase with the Drawing filter (Estlcam Delete)', () => {
  it('removes drawing elements from the cut and brings them back with their operation', async () => {
    const h = harness();
    const agent = { as: 'agent' as const };
    await h.act('stage_engraving_artwork', { name: 'Erase', dxf: DXF }, agent);
    await h.act('update_artwork', { allModes: 'outline', allLines: 'outline', depthMm: 1 }, agent);
    const full = await h.act('create_engraving_job', { name: 'Erase' }, agent);
    const set = await h.act(
      'update_artwork',
      { erase: { shapes: { '1': true }, lines: { '0': true } } },
      agent,
    );
    expect(set.status, JSON.stringify(set.json)).toBe(200);
    const art = await h.act('get_artwork', {}, agent);
    const shapes = art.json.shapes as { erased: boolean; mode: string }[];
    expect(shapes.map((s) => [s.erased, s.mode])).toEqual([
      [false, 'outline'],
      [true, 'skip'],
    ]);
    const lines = art.json.openLines as { erased: boolean; mode: string }[];
    expect([lines[0]!.erased, lines[0]!.mode]).toEqual([true, 'skip']);
    // An operation set on an erased element does not bring it back.
    await h.act('update_artwork', { allModes: 'outline', lineModes: { '0': 'outline' } }, agent);
    const still = await h.act('get_artwork', {}, agent);
    expect((still.json.shapes as { mode: string }[])[1]!.mode).toBe('skip');
    expect((still.json.openLines as { mode: string }[])[0]!.mode).toBe('skip');
    const cut = await h.act('create_engraving_job', { name: 'Erase' }, agent);
    expect(cut.json.summary.pathLines.length).toBeLessThan(full.json.summary.pathLines.length);

    await h.act(
      'update_artwork',
      { erase: { shapes: { '1': false }, lines: { '0': false } } },
      agent,
    );
    const back = await h.act('get_artwork', {}, agent);
    expect((back.json.shapes as { mode: string }[]).map((s) => s.mode)).toEqual([
      'outline',
      'outline',
    ]);
    expect((back.json.openLines as { mode: string; erased: boolean }[])[0]).toMatchObject({
      mode: 'outline',
      erased: false,
    });
  });
});

describe('Object name (Estlcam name box)', () => {
  it('labels the object with its name, and an empty name goes back to the automatic label', async () => {
    const h = harness();
    const agent = { as: 'agent' as const };
    await h.act('stage_engraving_artwork', { name: 'Name', dxf: DXF }, agent);
    const auto = (await h.act('get_artwork', {}, agent)).json.shapes as { label: string }[];
    await h.act('update_artwork', { shapeSettings: { '0': { name: ' Lid ' } } }, agent);
    const named = (await h.act('get_artwork', {}, agent)).json.shapes as {
      label: string;
      name: string | null;
    }[];
    expect(named[0]).toMatchObject({ label: 'Lid', name: 'Lid' });
    expect(named[1]!.label).toBe(auto[1]!.label);
    await h.act('update_artwork', { shapeSettings: { '0': { name: '' } } }, agent);
    const back = (await h.act('get_artwork', {}, agent)).json.shapes as { label: string }[];
    expect(back[0]!.label).toBe(auto[0]!.label);
  });
});

describe('Text in an outline font (Estlcam text styles)', () => {
  const stage = async (h: ReturnType<typeof harness>) => {
    await h.act('set_workpiece', {
      widthMm: 200,
      depthMm: 150,
      thicknessMm: 9,
      material: 'MDF',
      spoilboard: { thicknessMm: 9, cutThroughAllowanceMm: 2 },
    });
    // A drawing with one far away square, so the text is the only thing near the origin.
    const staged = await h.act(
      'stage_engraving_artwork',
      {
        name: 'Text',
        dxf: [
          '0',
          'SECTION',
          '2',
          'ENTITIES',
          square(150, 100, 10),
          '0',
          'ENDSEC',
          '0',
          'EOF',
        ].join('\n'),
      },
      { as: 'agent' as const },
    );
    expect(staged.status, JSON.stringify(staged.json)).toBe(200);
  };
  const add = (h: ReturnType<typeof harness>, style: string, extra: object = {}) =>
    h.act(
      'update_artwork',
      {
        allModes: 'skip',
        outlineText: { text: 'Oa', sizeMm: 10, xMm: 20, yMm: 30, style, depthMm: 1, ...extra },
      },
      { as: 'agent' as const },
    );
  const shapes = async (h: ReturnType<typeof harness>) =>
    (await h.act('get_artwork', {}, { as: 'agent' as const })).json as {
      shapes: { mode: string; side?: string; label: string }[];
      groups: number[][];
    };

  it('adds the letters as one group with the operations of the style', async () => {
    const h = harness();
    await stage(h);
    const set = await add(h, 'pocket');
    expect(set.status, JSON.stringify(set.json)).toBe(200);
    const art = await shapes(h);
    // Shape 0 is the square; then O, its counter, a, its counter.
    expect(art.shapes.map((s) => s.mode)).toEqual(['skip', 'pocket', 'island', 'pocket', 'island']);
    expect(art.groups).toEqual([[1, 2, 3, 4]]);
  });

  it('runs inner and outer beside the outline, and the outside styles cut a frame', async () => {
    const h = harness();
    await stage(h);
    await add(h, 'inner');
    expect((await shapes(h)).shapes.slice(1).map((s) => [s.mode, s.side])).toEqual([
      ['outline', 'left'],
      ['outline', 'left'],
      ['outline', 'left'],
      ['outline', 'left'],
    ]);
    const g2 = harness();
    await stage(g2);
    await add(g2, 'carve-outside', { frame: 'rectangle' });
    const out = await shapes(g2);
    expect(out.shapes.slice(1).map((s) => s.mode)).toEqual([
      'vcarve',
      'island',
      'vcarve',
      'island',
      'vcarve',
    ]);
  });

  it('cuts inner paths inside the letters and outer paths outside them', async () => {
    const extent = async (style: string) => {
      const h = harness();
      await stage(h);
      await add(h, style);
      const job = await h.act('create_engraving_job', { name: 'Text' }, { as: 'agent' as const });
      expect(job.status, JSON.stringify(job.json)).toBe(200);
      const b = job.json.summary.bounds as {
        minX: number;
        maxX: number;
        minY: number;
        maxY: number;
      };
      return { w: b.maxX - b.minX, h: b.maxY - b.minY };
    };
    const [inner, centre, outer] = [
      await extent('inner'),
      await extent('engraving'),
      await extent('outer'),
    ];
    expect(inner.w).toBeLessThan(centre.w);
    expect(outer.w).toBeGreaterThan(centre.w);
    expect(outer.h).toBeGreaterThan(centre.h);
  });

  it('creates jobs for pocket and for the negative with its frame', async () => {
    for (const style of ['pocket', 'pocket-outside']) {
      const h = harness();
      await stage(h);
      await add(h, style, { sizeMm: 20 });
      const job = await h.act('create_engraving_job', { name: 'Text' }, { as: 'agent' as const });
      expect(job.status, `${style}: ${JSON.stringify(job.json).slice(0, 300)}`).toBe(200);
      expect(job.json.summary.pathLines.length, style).toBeGreaterThan(0);
    }
  });

  it('refuses characters the font lacks', async () => {
    const h = harness();
    await stage(h);
    const bad = await add(h, 'pocket', { text: 'A€' });
    expect(bad.status).toBe(400);
  });
});

describe('QR code from a picture (Estlcam QR function)', () => {
  // A 5 × 5 module code, 4 pixels per module, as a PNG.
  const png = async () => {
    const { PNG } = await import('pngjs');
    const rows = ['#.###', '.#.#.', '###.#', '.#..#', '#####'];
    const px = 4;
    const img = new PNG({ width: 5 * px + 8, height: 5 * px + 8 });
    img.data.fill(255);
    rows.forEach((row, r) =>
      [...row].forEach((ch, c) => {
        if (ch !== '#') return;
        for (let y = 0; y < px; y++) {
          for (let x = 0; x < px; x++) {
            const i = ((4 + r * px + y) * img.width + 4 + c * px + x) * 4;
            img.data[i] = img.data[i + 1] = img.data[i + 2] = 0;
          }
        }
      }),
    );
    return PNG.sync.write(img).toString('base64');
  };
  const stage = async (h: ReturnType<typeof harness>) => {
    await h.act('set_workpiece', {
      widthMm: 200,
      depthMm: 150,
      thicknessMm: 9,
      material: 'MDF',
      spoilboard: { thicknessMm: 9, cutThroughAllowanceMm: 2 },
    });
    await h.act(
      'stage_engraving_artwork',
      {
        name: 'QR',
        dxf: [
          '0',
          'SECTION',
          '2',
          'ENTITIES',
          square(150, 100, 10),
          '0',
          'ENDSEC',
          '0',
          'EOF',
        ].join('\n'),
      },
      { as: 'agent' as const },
    );
  };
  it('turns the dark modules into pockets and holes, grouped', async () => {
    const agent = { as: 'agent' as const };
    const h = harness();
    await stage(h);
    const set = await h.act(
      'update_artwork',
      {
        allModes: 'skip',
        qrCode: {
          pngBase64: await png(),
          style: 'pocket',
          sizeMm: 25,
          overlapMm: 0.2,
          xMm: 20,
          yMm: 20,
          depthMm: 1,
        },
      },
      agent,
    );
    expect(set.status, JSON.stringify(set.json)).toBe(200);
    const art = (await h.act('get_artwork', {}, agent)).json as {
      shapes: { mode: string }[];
      groups: number[][];
    };
    // The square, then the 9 runs of dark modules.
    expect(art.shapes.map((s) => s.mode)).toEqual(['skip', ...Array(9).fill('pocket')]);
    expect(art.groups[0]!.length).toBe(9);
    const job = await h.act('create_engraving_job', { name: 'QR' }, agent);
    expect(job.status, JSON.stringify(job.json).slice(0, 300)).toBe(200);

    const d = harness();
    await stage(d);
    await d.act(
      'update_artwork',
      {
        allModes: 'skip',
        qrCode: {
          pngBase64: await png(),
          style: 'drill',
          sizeMm: 25,
          xMm: 20,
          yMm: 20,
          depthMm: 1,
        },
      },
      agent,
    );
    const holes = (await d.act('get_artwork', {}, agent)).json.shapes as { mode: string }[];
    expect(holes.filter((s) => s.mode === 'drill').length).toBe(17);
  });

  it('refuses a picture that is not a PNG', async () => {
    const h = harness();
    await stage(h);
    const bad = await h.act(
      'update_artwork',
      {
        qrCode: {
          pngBase64: Buffer.from('not a picture at all really').toString('base64'),
          style: 'pocket',
          sizeMm: 25,
          xMm: 0,
          yMm: 0,
        },
      },
      { as: 'agent' as const },
    );
    expect(bad.status).toBe(400);
  });
});

describe('Toolpath to drawing (Estlcam)', () => {
  it('turns the contour paths into drawn contours without operation', async () => {
    const h = harness();
    const agent = { as: 'agent' as const };
    await h.act('set_workpiece', {
      widthMm: 200,
      depthMm: 150,
      thicknessMm: 9,
      material: 'MDF',
      spoilboard: { thicknessMm: 9, cutThroughAllowanceMm: 2 },
    });
    await h.act('stage_engraving_artwork', { name: 'Offset', dxf: DXF }, agent);
    const set = await h.act(
      'update_artwork',
      { modes: { '0': 'part', '1': 'pocket' }, depthMm: 1 },
      agent,
    );
    expect(set.status, JSON.stringify(set.json)).toBe(200);
    const done = await h.act('update_artwork', { toolpathToDrawing: [0, 1] }, agent);
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    const art = await h.act('get_artwork', { includeGeometry: true }, agent);
    const shapes = art.json.shapes as { mode: string; bounds: number[] }[];
    expect(shapes).toHaveLength(4);
    expect(shapes.map((s) => s.mode)).toEqual(['skip', 'skip', 'skip', 'skip']);
    const width = (s: { bounds: number[] }) => s.bounds[2]! - s.bounds[0]!;
    // The part path lies outside the 20 mm square, the pocket wall inside, both by the radius.
    const grown = width(shapes[2]!) - 20;
    const shrunk = 20 - width(shapes[3]!);
    expect(grown).toBeGreaterThan(1);
    expect(grown).toBeCloseTo(shrunk, 2);

    // A drill has no contour path.
    await h.act('update_artwork', { modes: { '2': 'drill' } }, agent);
    const refused = await h.act('update_artwork', { toolpathToDrawing: [2] }, agent);
    expect(refused.status).toBe(400);
    expect(JSON.stringify(refused.json)).toContain('TOOLPATH_NONE');
  });
});
