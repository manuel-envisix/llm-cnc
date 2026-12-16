import { describe, expect, it } from 'vitest';
import { harness } from './test-harness.ts';

const rect = (x0: number, y0: number, x1: number, y1: number) =>
  ['0', 'LWPOLYLINE', '8', '0', '90', '4', '70', '1']
    .concat(
      [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
      ].flatMap(([x, y]) => ['10', String(x), '20', String(y)]),
    )
    .join('\n');
const file = (...entities: string[]) =>
  ['0', 'SECTION', '2', 'ENTITIES', ...entities, '0', 'ENDSEC', '0', 'EOF'].join('\n');

describe('groups (Estlcam Gruppieren)', () => {
  it('stores groups, one group per object, and refuses unknown objects', async () => {
    const h = harness();
    const dxf = file(rect(0, 0, 10, 10), rect(20, 0, 30, 10), rect(40, 0, 50, 10));
    expect((await h.act('stage_engraving_artwork', { name: 'G', dxf })).status).toBe(200);
    // A later group takes over an object; a group left with one object is dropped.
    const set = await h.act('update_artwork', {
      groups: [
        [0, 1],
        [1, 2],
      ],
    });
    expect(set.status, JSON.stringify(set.json)).toBe(200);
    expect((await h.act('get_artwork', {})).json.groups).toEqual([[1, 2]]);
    expect((await h.act('update_artwork', { groups: [[0, 7]] })).status).toBe(400);
    await h.act('update_artwork', { groups: [] });
    expect((await h.act('get_artwork', {})).json.groups).toEqual([]);
  }, 60_000);
});
