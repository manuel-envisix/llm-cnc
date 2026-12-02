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

describe('probing with the probe geometry (B-02)', () => {
  /** Connected, homed, tool over the stock's front-left corner with X/Y zeroed there. */
  const atStockCorner = async (probeId?: string) => {
    const h = harness();
    if (probeId) await h.act('select_probe', { id: probeId });
    await h.act('connect_machine', {}, { advanceMs: 2_000 });
    await h.act('home_machine', {}, { advanceMs: 60_000 });
    await h.act('sim_goto_stock_corner', {}, { advanceMs: 30_000 });
    await h.advance(1_000);
    await h.act('set_work_zero', { axes: ['X', 'Y'] }, { advanceMs: 500 });
    return h;
  };
  const position = async (h: ReturnType<typeof harness>) =>
    (await h.act('get_machine_position')).json;
  const moveTo = async (h: ReturnType<typeof harness>, x: number, y: number) => {
    const p = await position(h);
    await h.act(
      'jog_machine',
      { distance: { X: x - p.work.x, Y: y - p.work.y }, feedRateMmPerMin: 1000 },
      { advanceMs: 15_000 },
    );
    await h.advance(500);
  };

  it('a loose Z plate is under the tool: probing at the stock corner works as before', async () => {
    const h = await atStockCorner();
    const r = await h.act('probe_z', {}, { advanceMs: 60_000 });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const p = await position(h);
    expect(p.flags.zReferenced).toBe(true);
    // Contact at the plate top = work Z of the Z offset (10), then the probe's 2 mm retract.
    expect(p.work.z).toBeCloseTo(12, 1);
  });

  it('a plate at a fixed spot is only found when the tool is over it', async () => {
    const h = harness();
    await h.act('save_probe', {
      ...zPlate,
      placement: { mode: 'stock-top', xMm: 60, yMm: 40 },
    });
    await h.act('select_probe', { id: zPlate.id });
    const ready = await atStockCornerOn(h);
    // Tool at the stock corner, plate centred at (60, 40) with radius 15: no contact.
    const miss = await ready.act('probe_z', {}, { advanceMs: 90_000 });
    expect(miss.status).not.toBe(200);
    expect((await position(ready)).flags.zReferenced).toBe(false);
  });

  it('touches a fixed round plate when the tool is over it', async () => {
    const h = harness();
    await h.act('save_probe', { ...zPlate, placement: { mode: 'stock-top', xMm: 60, yMm: 40 } });
    await h.act('select_probe', { id: zPlate.id });
    const ready = await atStockCornerOn(h);
    await moveTo(ready, 66, 44); // inside the 15 mm radius
    const hit = await ready.act('probe_z', {}, { advanceMs: 90_000 });
    expect(hit.status, JSON.stringify(hit.json)).toBe(200);
    // Physical plate 12.1 mm, calibrated offset 12.05 mm, retract 2 mm.
    expect((await position(ready)).work.z).toBeCloseTo(14.05, 1);
  });

  it('probes Z on the Ottertools corner plate resting on the stock corner', async () => {
    const h = await atStockCorner('ottertools-xyz-90');
    await moveTo(h, 40, 40); // over the plate body (it covers -10…80 mm from the corner)
    const r = await h.act('probe_z', {}, { advanceMs: 90_000 });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    // Body 8 − 3 = 5 mm on the stock = effective Z offset 5, then 2 mm retract.
    expect((await position(h)).work.z).toBeCloseTo(7, 1);
  });

  it('misses the corner plate outside its footprint', async () => {
    const h = await atStockCorner('ottertools-xyz-90');
    await moveTo(h, 120, 100);
    const r = await h.act('probe_z', {}, { advanceMs: 90_000 });
    expect(r.status).not.toBe(200);
    expect((await position(h)).flags.zReferenced).toBe(false);
  });

  /** Like atStockCorner, on an existing harness. */
  async function atStockCornerOn(h: ReturnType<typeof harness>) {
    await h.act('connect_machine', {}, { advanceMs: 2_000 });
    await h.act('home_machine', {}, { advanceMs: 60_000 });
    await h.act('sim_goto_stock_corner', {}, { advanceMs: 30_000 });
    await h.advance(1_000);
    await h.act('set_work_zero', { axes: ['X', 'Y'] }, { advanceMs: 500 });
    return h;
  }
});
