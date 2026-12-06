import { describe, expect, it } from 'vitest';
import { harness } from './test-harness.ts';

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
});
