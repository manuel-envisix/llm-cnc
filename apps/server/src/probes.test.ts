import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.ts';
import { createHardwareAdapterFactory } from './hardware.ts';
import { harness } from './test-harness.ts';

const zPlate = {
  id: 'my-round-plate',
  name: 'Round plate 30 mm',
  type: 'z-round',
  geometry: { diameterMm: 30, heightMm: 12.1 },
  offsets: { xMm: 0, yMm: 0, zMm: 12.05 },
  probing: { feedRateMmPerMin: 40, maxDistanceMm: 15, retractMm: 2 },
  axes: ['Z'],
  contact: 'normally-open',
};

describe('probe library', () => {
  it('starts with the presets and the generic Z plate active in simulation', async () => {
    const h = harness();
    const lib = (await h.act('list_probes')).json;
    const ids = lib.probes.map((p: { id: string }) => p.id);
    expect(ids).toEqual(expect.arrayContaining(['generic-z-plate', 'ottertools-xyz-90']));
    expect(lib.activeProbeId).toBe('generic-z-plate');
    const otter = lib.probes.find((p: { id: string }) => p.id === 'ottertools-xyz-90');
    expect(otter.offsets).toEqual({ xMm: 10, yMm: 10, zMm: 5 });
    expect(otter.axes).toEqual(['X', 'Y', 'Z']);
    // The former single plate thickness is the active probe's Z offset (simulation: 10 mm).
    const ws = (await h.act('get_workspace_state')).json.workspace;
    expect(ws.touchPlateThicknessMm).toBe(10);
  });

  it('lets the GUI and the agent create, duplicate, select and delete probes', async () => {
    const h = harness();
    expect((await h.act('save_probe', zPlate)).status).toBe(200);
    const copy = await h.act('duplicate_probe', { id: zPlate.id }, { as: 'agent' });
    expect(copy.json).toMatchObject({
      id: 'my-round-plate-copy',
      name: 'Round plate 30 mm (copy)',
    });
    expect((await h.act('select_probe', { id: 'my-round-plate' }, { as: 'agent' })).status).toBe(
      200,
    );
    let ws = (await h.act('get_workspace_state')).json.workspace;
    expect(ws.activeProbeId).toBe('my-round-plate');
    expect(ws.touchPlateThicknessMm).toBe(12.05);
    // The thickness field edits the active probe's effective Z offset only.
    await h.act('set_touch_plate_thickness', { thicknessMm: 12 });
    const saved = (await h.act('list_probes')).json.probes.find(
      (p: { id: string }) => p.id === 'my-round-plate',
    );
    expect(saved.offsets.zMm).toBe(12);
    expect(saved.geometry.heightMm).toBe(12.1);
    // Deleting the active probe leaves none active.
    expect((await h.act('delete_probe', { id: 'my-round-plate' })).status).toBe(200);
    ws = (await h.act('get_workspace_state')).json.workspace;
    expect(ws.activeProbeId).toBeNull();
    expect(ws.touchPlateThicknessMm).toBeNull();
    const audit = (await h.act('get_audit_log', { limit: 20 })).json as { action: string }[];
    expect(audit.some((e) => e.action === 'action.duplicate_probe')).toBe(true);
  });

  it('refuses invalid profiles', async () => {
    const h = harness();
    const xyOnZPlate = await h.act('save_probe', { ...zPlate, axes: ['X', 'Z'] });
    expect(xyOnZPlate.status).toBe(400);
    expect(xyOnZPlate.json.message).toMatch(/Z plates can only probe Z/);
    const noDiameter = await h.act('save_probe', {
      ...zPlate,
      geometry: { heightMm: 10 },
    });
    expect(noDiameter.json.message).toMatch(/diameter/);
    expect((await h.act('select_probe', { id: 'nope' })).status).toBe(400);
  });

  it('never activates an unmeasured probe in live mode', async () => {
    const env = { ENVISIX_MACHINE_MODE: 'hardware', ENVISIX_SERIAL_PORT: 'emulator' };
    const h = harness(env, {
      createHardwareAdapter: await createHardwareAdapterFactory(loadConfig(env)),
    });
    const ws = (await h.act('get_workspace_state')).json.workspace;
    expect(ws.activeProbeId).toBeNull();
    expect(ws.touchPlateThicknessMm).toBeNull();
    expect(ws.probes.length).toBeGreaterThanOrEqual(2);
  });
});
