import { describe, expect, it } from 'vitest';
import { harness } from './test-harness.ts';

describe('CAM selection shared with the agent', () => {
  it('reports the page selection in view_screen and lets the agent select shapes', async () => {
    const h = harness();
    const events: unknown[] = [];
    h.ctx.hub.subscribe((e) => events.push(e));

    // Page → agent: the operator selected shapes 1 and 3 with the Select tool.
    await h.act('set_ui_context', {
      tab: 'cam',
      cam: { artworkId: 'a1', selection: [1, 3], tool: 'select' },
    });
    const screen = (await h.act('view_screen', {}, { as: 'agent' })).json;
    expect(screen).toMatchObject({
      tab: 'cam',
      cam: { artworkId: 'a1', selection: [1, 3], tool: 'select' },
    });

    // Agent → page: select shapes (sorted, without duplicates); nothing else changes.
    const r = await h.act('select_cam_objects', { shapes: [4, 2, 4] }, { as: 'agent' });
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ ok: true, selected: [2, 4] });
    expect(events).toContainEqual({ type: 'ui', command: { tab: 'cam', camSelection: [2, 4] } });
  });

  it('keeps the CAM context to the page', async () => {
    const h = harness();
    const raw = await h.act(
      'set_ui_context',
      { cam: { artworkId: null, selection: [0], tool: 'select' } },
      { as: 'agent' },
    );
    expect(raw.status).toBe(403);
  });
});
