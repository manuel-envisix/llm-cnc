import { describe, expect, it } from 'vitest';
import { harness } from './test-harness.ts';

/** B-40: the spindle switched by GRBL through a relay instead of by hand. */
const SQUARE = [
  '0',
  'SECTION',
  '2',
  'ENTITIES',
  '0',
  'LWPOLYLINE',
  '8',
  '0',
  '90',
  '4',
  '70',
  '1',
  '10',
  '0',
  '20',
  '0',
  '10',
  '40',
  '20',
  '0',
  '10',
  '40',
  '20',
  '40',
  '10',
  '0',
  '20',
  '40',
  '0',
  'ENDSEC',
  '0',
  'EOF',
].join('\n');

describe('spindle control (B-40)', () => {
  it('only the operator switches it; jobs then carry M3 and M5; approvals are withdrawn', async () => {
    const h = harness();
    const agent = { as: 'agent' as const };
    expect((await h.act('set_spindle_control', { control: 'grbl' }, agent)).status).toBe(403);

    await h.act('set_workpiece', { widthMm: 100, depthMm: 100, thicknessMm: 19, material: 'MDF' });
    await h.act('stage_engraving_artwork', { name: 'Square', dxf: SQUARE }, agent);
    await h.act('update_artwork', { allModes: 'outline', depthMm: 1 }, agent);
    const manual = await h.act('create_engraving_job', {}, agent);
    expect(manual.status, JSON.stringify(manual.json)).toBe(200);
    const ask = await h.act('request_job_execution', { revisionId: manual.json.revisionId });
    expect(ask.status, JSON.stringify(ask.json)).toBe(200);

    const set = await h.act('set_spindle_control', { control: 'grbl' });
    expect(set.status, JSON.stringify(set.json)).toBe(200);
    expect(set.json.control).toBe('grbl');
    expect(set.json.invalidatedApprovals).toBe(1);
    const state = (await h.act('get_workspace_state')).json;
    expect(state.profile.spindle.control).toBe('grbl');

    const relay = await h.act('create_engraving_job', {}, agent);
    const job = (await h.act('get_job', { jobId: relay.json.jobId })).json;
    const gcode: string[] = job.gcode ?? job.revisions?.at(-1)?.gcode?.split('\n') ?? [];
    const text = Array.isArray(gcode) ? gcode.join('\n') : String(gcode);
    expect(text).toMatch(/^M3 S\d+/m);
    expect(text).toMatch(/^M5$/m);
    expect(relay.json.validation.diagnostics.map((d: { code: string }) => d.code)).not.toContain(
      'MANUAL_SPINDLE',
    );

    expect((await h.act('set_spindle_control', { control: 'manual' })).json.control).toBe('manual');
  }, 60_000);
});
