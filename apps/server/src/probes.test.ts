import { describe, expect, it } from 'vitest';
import { probeLayout, type ProbeProfile } from '@envisix/shared';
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

describe('XYZ corner probing (B-03)', () => {
  /** Homed, Ottertools plate on the front-left corner, tool above the middle of the plate. */
  const overCornerPlate = async (toolId = 'em-3') => {
    const h = harness();
    await h.act('select_probe', { id: 'ottertools-xyz-90' });
    if (toolId !== 'em-3') await h.act('install_tool', { toolId });
    await h.act('connect_machine', {}, { advanceMs: 2_000 });
    await h.act('home_machine', {}, { advanceMs: 60_000 });
    await h.act('sim_goto_stock_corner', {}, { advanceMs: 30_000 });
    await h.advance(1_000);
    // Plate covers -10…80 mm from the corner: its middle is 35 mm in X and Y (±5 mm is fine).
    await h.act(
      'jog_machine',
      { distance: { X: 37, Y: 32 }, feedRateMmPerMin: 1000 },
      { advanceMs: 15_000 },
    );
    await h.advance(500);
    return h;
  };
  /** Work position of the tool tip minus where it should be relative to the true stock corner. */
  const originError = async (h: ReturnType<typeof harness>) => {
    const pos = (await h.act('get_machine_position')).json;
    const sim = (await h.act('get_simulation_state')).json;
    const tip = sim.physicalTip;
    const o = sim.stock.origin;
    return {
      x: pos.work.x - (tip.x - o.x),
      y: pos.work.y - (tip.y - o.y),
      z: pos.work.z - (tip.z - (o.z + sim.stock.size.z)),
      flags: pos.flags,
    };
  };

  for (const toolId of ['em-3', 'em-6']) {
    it(`sets X/Y/Z zero to the true stock corner with the ${toolId} tool`, async () => {
      const h = await overCornerPlate(toolId);
      const r = await h.act('probe_corner', { operation: 'xyz' }, { advanceMs: 600_000 });
      expect(r.status, JSON.stringify(r.json)).toBe(200);
      const e = await originError(h);
      expect(Math.abs(e.x)).toBeLessThan(0.05);
      expect(Math.abs(e.y)).toBeLessThan(0.05);
      expect(Math.abs(e.z)).toBeLessThan(0.05);
      expect(e.flags).toMatchObject({ workOffsetValid: true, zReferenced: true });
    });
  }

  it('measures the stock edge angle without changing offsets', async () => {
    const h = await overCornerPlate();
    const r = await h.act('probe_corner', { operation: 'rotation' }, { advanceMs: 600_000 });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(Math.abs(r.json.angleDeg)).toBeLessThan(0.01);
    expect((await h.act('get_machine_position')).json.flags.workOffsetValid).toBe(false);
  });

  it('refuses X/Y probing with a Z-only probe, for the GUI and the agent', async () => {
    const h = harness();
    const ui = await h.act('probe_corner', { operation: 'xyz' });
    expect(ui.json.error).toBe('PROBE_AXIS_UNSUPPORTED');
    const agent = await h.act('probe_corner', { operation: 'xy' }, { as: 'agent-approved' });
    expect(agent.json.error).toBe('PROBE_AXIS_UNSUPPORTED');
    // Without the operator's approval the agent is stopped before that.
    const unapproved = await h.act('probe_corner', {}, { as: 'agent' });
    expect(unapproved.json.error).toBe('APPROVAL_REQUIRED');
  });

  it('refuses X/Y probing with a V-bit', async () => {
    const h = harness();
    await h.act('select_probe', { id: 'ottertools-xyz-90' });
    await h.act('install_tool', { toolId: 'vbit-adj' });
    const r = await h.act('probe_corner', { operation: 'xyz' });
    expect(r.json.error).toBe('TOOL_UNSUITABLE');
  });
});

describe('probe in the 3D workspace (B-04)', () => {
  it('the simulated contact is the layout the 3D view draws, and follows edits', async () => {
    const h = harness();
    await h.act('select_probe', { id: 'ottertools-xyz-90' });
    const sim = h.ctx.runtime.sim!.adapter;
    const stock = sim.stock!.placement;
    const probes = async () => (await h.act('list_probes')).json.probes as ProbeProfile[];
    let probe = (await probes()).find((p) => p.id === 'ottertools-xyz-90')!;
    expect(sim.virtualTouchPlate).toEqual(probeLayout(probe, stock));
    // Front-left corner: lips 10 mm beyond the stock edges, body 5 mm on the stock.
    expect(sim.virtualTouchPlate).toMatchObject({
      thicknessMm: 5,
      heightMm: 8,
      placement: { mode: 'fixed', x: stock.origin.x - 10 + 45, y: stock.origin.y - 10 + 45 },
    });

    const r = await h.act('save_probe', {
      ...probe,
      geometry: { ...probe.geometry, widthMm: 100, heightMm: 9 },
      placement: { ...probe.placement, corner: 'back-right' },
    });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    probe = (await probes()).find((p) => p.id === 'ottertools-xyz-90')!;
    expect(sim.virtualTouchPlate).toEqual(probeLayout(probe, stock));
    expect(sim.virtualTouchPlate).toMatchObject({
      thicknessMm: 6,
      footprint: { kind: 'rect', widthMm: 100 },
      placement: { x: stock.origin.x + stock.size.x + 10 - 50 },
    });
  });
});

describe('tool length measurement on a fixed tool setter (B-05)', () => {
  const setter = {
    id: 'tool-setter',
    name: 'Tool setter',
    type: 'z-round',
    geometry: { diameterMm: 30, heightMm: 20 },
    offsets: { xMm: 0, yMm: 0, zMm: 20 },
    probing: { feedRateMmPerMin: 100, maxDistanceMm: 60, retractMm: 2 },
    axes: ['Z'],
    contact: 'normally-open',
    placement: { mode: 'bed-fixed', xMm: -40, yMm: -60 },
  };

  /** Homed, X/Y zeroed on the stock corner, Z referenced on the stock with the loose plate. */
  const referenced = async () => {
    const h = harness();
    expect((await h.act('save_probe', setter)).status).toBe(200);
    await h.act('connect_machine', {}, { advanceMs: 2_000 });
    await h.act('home_machine', {}, { advanceMs: 60_000 });
    await h.act('sim_goto_stock_corner', {}, { advanceMs: 30_000 });
    await h.advance(1_000);
    await h.act('set_work_zero', { axes: ['X', 'Y'] }, { advanceMs: 500 });
    const z = await h.act('probe_z', {}, { advanceMs: 90_000 });
    expect(z.status, JSON.stringify(z.json)).toBe(200);
    await raise(h);
    return h;
  };
  /** The operator lifts the tool above clamps and the stock before going to the setter. */
  const raise = (h: ReturnType<typeof harness>) =>
    h.act('jog_machine', { distance: { Z: 30 }, feedRateMmPerMin: 600 }, { advanceMs: 10_000 });
  /** Work Z of the tip minus its true height above the stock top: 0 when Z is right. */
  const zError = async (h: ReturnType<typeof harness>) => {
    const pos = (await h.act('get_machine_position')).json;
    const stock = h.ctx.runtime.sim!.adapter.stock!.placement;
    return pos.work.z - (pos.simulatedToolTip.z - (stock.origin.z + stock.size.z));
  };
  const measure = (h: ReturnType<typeof harness>) =>
    h.act('measure_tool_length', {}, { advanceMs: 120_000 });

  it('keeps the workpiece surface at Z0 across a tool change', async () => {
    const h = await referenced();
    expect(Math.abs(await zError(h))).toBeLessThan(0.05);
    const before = (await h.act('get_machine_position')).json;

    const first = await measure(h);
    expect(first.status, JSON.stringify(first.json)).toBe(200);
    expect(first.json.mode).toBe('reference');

    // Tool change: the 6 mm end mill sits differently in the collet; Z is no longer referenced.
    await h.act('install_tool', { toolId: 'em-6' });
    expect((await h.act('get_machine_position')).json.flags.zReferenced).toBe(false);
    expect(Math.abs(await zError(h))).toBeGreaterThan(1);

    const second = await measure(h);
    expect(second.status, JSON.stringify(second.json)).toBe(200);
    expect(second.json.mode).toBe('compensated');
    expect(second.json.previousToolId).toBe('em-3');
    const after = (await h.act('get_machine_position')).json;
    expect(after.flags.zReferenced).toBe(true);
    expect(Math.abs(await zError(h))).toBeLessThan(0.05);
    // X/Y work offsets untouched; the tool is back where it started.
    expect(after.work.x).toBeCloseTo(before.work.x, 3);
    expect(after.work.y).toBeCloseTo(before.work.y, 3);
  });

  it('is refused without a Z reference to carry over', async () => {
    const h = harness();
    await h.act('save_probe', setter);
    await h.act('connect_machine', {}, { advanceMs: 2_000 });
    await h.act('home_machine', {}, { advanceMs: 60_000 });
    const r = await measure(h);
    expect(r.status).not.toBe(200);
    expect(JSON.stringify(r.json)).toMatch(/Reference Z on the workpiece first/);
  });

  it('a new Z reference on the stock makes the old setter measurement stale', async () => {
    const h = await referenced();
    expect((await measure(h)).status).toBe(200);
    await h.act('install_tool', { toolId: 'em-6' });
    // Re-referencing on the stock instead of on the setter starts a new lineage …
    await h.act('sim_goto_stock_corner', {}, { advanceMs: 30_000 });
    await h.act(
      'jog_machine',
      { distance: { Z: -30 }, feedRateMmPerMin: 600 },
      { advanceMs: 10_000 },
    );
    await h.advance(1_000);
    const z = await h.act('probe_z', {}, { advanceMs: 90_000 });
    expect(z.status, JSON.stringify(z.json)).toBe(200);
    await raise(h);
    await h.act('install_tool', { toolId: 'em-3' });
    // … so the setter value measured with em-3 under the old reference is not reused.
    expect((await measure(h)).status).not.toBe(200);
  });

  it('needs the operator approval for the agent and a tool setter in the library', async () => {
    const h = await referenced();
    expect((await h.act('measure_tool_length', {}, { as: 'agent' })).json.error).toBe(
      'APPROVAL_REQUIRED',
    );
    await h.act('delete_probe', { id: 'tool-setter' });
    expect((await measure(h)).json.error).toBe('NO_TOOL_SETTER');
  });
});
