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
