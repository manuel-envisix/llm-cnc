import { describeMachineAdapterContract, EventRecorder } from '@envisix/machine-core/testing';
import { AdapterCommandError, VirtualClock } from '@envisix/machine-core';
import { createCyclneRouterProfile } from '@envisix/shared';
import { describe, expect, it } from 'vitest';
import { defaultStockPlacement, SimulatedMachineAdapter } from './simulated-adapter.ts';

describeMachineAdapterContract('SimulatedMachineAdapter', () => {
  const clock = new VirtualClock();
  const profile = createCyclneRouterProfile();
  return { adapter: new SimulatedMachineAdapter({ profile, clock }), clock, profile };
});

function setup(options: Partial<ConstructorParameters<typeof SimulatedMachineAdapter>[0]> = {}) {
  const clock = new VirtualClock();
  const profile = createCyclneRouterProfile();
  const sim = new SimulatedMachineAdapter({ profile, clock, ...options });
  const rec = new EventRecorder(sim);
  const run = async <T>(p: Promise<T>, ms = 60_000): Promise<T> => {
    await clock.advanceAsync(ms);
    return p;
  };
  const status = async () => {
    sim.requestStatus();
    await clock.advanceAsync(20);
    const s = rec.lastStatus;
    if (!s) throw new Error('no status');
    return s;
  };
  /** Connect, home and set G54 zero at the stock's front-left top corner. */
  const prepare = async () => {
    await run(sim.connect());
    await run(sim.home(), 120_000);
    const stock = defaultStockPlacement();
    await run(
      sim.jog({ machineTarget: { X: stock.origin.x, Y: stock.origin.y }, feedRateMmPerMin: 2000 }),
    );
    await run(
      sim
        .jog({ machineTarget: { Z: (await status()).mpos.z }, feedRateMmPerMin: 250 })
        .catch(() => undefined),
      10,
    );
    // Reference Z on the stock top with the virtual 10 mm touch plate.
    const probe = await run(sim.probe({ axis: 'Z', travelMm: -80, feedRateMmPerMin: 500 }), 60_000);
    await sim.setWorkOffset({ wcs: 'G54', values: { X: 0, Y: 0, Z: 10 } });
    return { stock, probe };
  };
  return { clock, profile, sim, rec, run, status, prepare };
}

describe('SimulatedMachineAdapter: target machine fidelity', () => {
  it('reports 0,0,0 at power-up although the physical position differs', async () => {
    const t = setup({ powerOnPosition: { x: -100, y: -120, z: -30 } });
    await t.run(t.sim.connect());
    const s = await t.status();
    expect(s.mpos).toEqual({ x: 0, y: 0, z: 0 });
    expect(s.activeState).toBe('Alarm');
    expect(t.sim.physicalPosition()).toEqual({ x: -100, y: -120, z: -30 });
  });

  it('homes X/Y only and keeps Z unreferenced', async () => {
    const t = setup({ powerOnPosition: { x: -100, y: -120, z: -30 } });
    await t.run(t.sim.connect());
    await t.run(t.sim.home(), 120_000);
    const s = await t.status();
    expect(s.mpos.x).toBeCloseTo(-5);
    expect(s.mpos.y).toBeCloseTo(-295);
    expect(s.mpos.z).toBeCloseTo(0);
    expect(t.sim.physicalPosition().z).toBeCloseTo(-30);
  });

  it('seeks both switches, locates them again, then backs off without moving Z', async () => {
    const t = setup({ powerOnPosition: { x: -100, y: -120, z: -30 } });
    await t.run(t.sim.connect());
    const home = t.sim.home();
    await t.clock.advanceAsync(7_000);
    expect(t.sim.physicalPosition()).toMatchObject({ x: 0, z: -30 });
    expect(t.sim.physicalPosition().y).toBeLessThan(-120);
    expect(t.sim.physicalPosition().y).toBeGreaterThan(-300);
    expect((await t.status()).pins).toMatchObject({ limitX: true, limitY: false });
    await t.clock.advanceAsync(4_700);
    const locating = t.sim.physicalPosition();
    expect(locating.x).toBeGreaterThan(-5);
    expect(locating.x).toBeLessThan(0);
    await t.run(home);
    expect(t.sim.physicalPosition()).toEqual({ x: -5, y: -295, z: -30 });
    expect((await t.status()).pins).toMatchObject({ limitX: false, limitY: false });
  });

  it('times homing like GRBL 1.1: acceleration per axis and $26 after every phase', async () => {
    const t = setup({ powerOnPosition: { x: -100, y: -120, z: -30 } });
    await t.run(t.sim.connect());
    const { homing, axes } = t.profile;
    const debounce = 250;
    // Each phase of the slowest axis: up to speed with its acceleration, stop at once on the
    // switch, slow down at the end of a pull-off.
    const move = (d: number, rate: number, accel: number, onSwitch: boolean) => {
      const v = rate / 60_000;
      const a = accel / 1_000_000;
      const ramp = (v * v) / (2 * a);
      if (onSwitch) return d <= ramp ? Math.sqrt((2 * d) / a) : (d - ramp) / v + v / a;
      return d <= 2 * ramp ? 2 * Math.sqrt(d / a) : (d - 2 * ramp) / v + (2 * v) / a;
    };
    const phases = (axis: 'X' | 'Y', seekMm: number) => {
      const a = axes[axis].accelerationMmPerS2;
      const p = homing.pullOffMm;
      return [
        move(seekMm, homing.seekRateMmPerMin, a, true),
        move(p, homing.seekRateMmPerMin, a, false),
        move(p, homing.feedRateMmPerMin, a, true),
        move(p, homing.seekRateMmPerMin, a, false),
      ];
    };
    const x = phases('X', 100);
    const y = phases('Y', 300 - 120);
    const expected = x.reduce((sum, ms, i) => sum + Math.max(ms, y[i]!), 0) + 4 * debounce;
    const startedAt = t.clock.now();
    let doneAt = 0;
    const home = t.sim.home().then(() => (doneAt = t.clock.now()));
    while (!doneAt) await t.clock.advanceAsync(10);
    await home;
    expect(doneAt - startedAt).toBeGreaterThan(expected - 20);
    expect(doneAt - startedAt).toBeLessThan(expected + 20);
  });

  it('keeps the physical position when homing is interrupted and reconnect resets the DRO', async () => {
    const t = setup();
    await t.run(t.sim.connect());
    const interrupted = t.sim.home().catch((error: unknown) => error);
    await t.clock.advanceAsync(3_000);
    const physical = t.sim.physicalPosition();
    await t.sim.disconnect();
    expect(await interrupted).toBeInstanceOf(AdapterCommandError);
    await t.run(t.sim.connect());
    const status = await t.status();
    expect(status.activeState).toBe('Alarm');
    expect(status.mpos).toEqual({ x: 0, y: 0, z: 0 });
    expect(t.sim.physicalPosition()).toEqual(physical);
  });

  it('triggers a hard limit alarm when jogging into the X switch', async () => {
    const t = setup();
    await t.run(t.sim.connect());
    await t.run(t.sim.home(), 120_000);
    await t.sim.jog({ distance: { X: 20 }, feedRateMmPerMin: 1000 });
    await t.clock.advanceAsync(5_000);
    expect(t.rec.ofType('alarm').at(-1)).toMatchObject({ code: 1 });
    expect((await t.status()).activeState).toBe('Alarm');
  });

  it('loses Z steps at the mechanical top instead of alarming (no Z switch)', async () => {
    const t = setup({ powerOnPosition: { x: -100, y: -100, z: -20 } });
    await t.run(t.sim.connect());
    await t.run(t.sim.unlock());
    await t.sim.jog({ distance: { Z: 50 }, feedRateMmPerMin: 250 });
    await t.clock.advanceAsync(30_000);
    expect(t.rec.ofType('alarm')).toHaveLength(0);
    expect((await t.status()).mpos.z).toBeCloseTo(50);
    expect(t.sim.physicalPosition().z).toBeCloseTo(0);
    expect(t.sim.drainWarnings().some((w) => w.kind === 'mechanical-limit')).toBe(true);
  });

  it('probes the stock top through the virtual touch plate', async () => {
    const t = setup();
    const { stock, probe } = await t.prepare();
    const contactPhysical =
      probe.position.z + (t.sim.physicalPosition().z - (await t.status()).mpos.z);
    expect(contactPhysical).toBeCloseTo(stock.origin.z + stock.size.z + 10, 2);
  });

  it('raises ALARM 5 when the probe touches nothing', async () => {
    const t = setup({ touchPlate: null });
    await t.run(t.sim.connect());
    await t.run(t.sim.home(), 120_000);
    const probing = t.sim
      .probe({ axis: 'Z', travelMm: -10, feedRateMmPerMin: 200 })
      .catch((e: unknown) => e);
    await t.clock.advanceAsync(10_000);
    expect(await probing).toBeInstanceOf(AdapterCommandError);
    expect(t.rec.ofType('alarm').at(-1)).toMatchObject({ code: 5 });
  });
});

describe('SimulatedMachineAdapter: program execution', () => {
  const square = [
    'G21 G90 G17 G94 G54',
    'G0 Z5',
    'G0 X10 Y10',
    'G1 Z-1 F200',
    'G1 X40 F800',
    'G1 Y40',
    'G1 X10',
    'G1 Y10',
    'G0 Z5',
    'M30',
  ];

  it('streams a program, reports progress and removes material', async () => {
    const t = setup();
    const { stock } = await t.prepare();
    const before = t.sim.stock?.heightAt(stock.origin.x + 25, stock.origin.y + 10);
    await t.run(t.sim.stream(square), 120_000);
    const progress = t.rec.ofType('streamProgress').map((e) => e.progress.completedLines);
    expect(progress.at(-1)).toBe(square.length);
    expect([...progress].sort((a, b) => a - b)).toEqual(progress);
    const s = await t.status();
    expect(s.activeState).toBe('Idle');
    const after = t.sim.stock?.heightAt(stock.origin.x + 25, stock.origin.y + 10);
    expect(before).toBeCloseTo(stock.origin.z + stock.size.z);
    expect(after).toBeCloseTo(stock.origin.z + stock.size.z - 1, 1);
    // Centre of the square is untouched.
    expect(t.sim.stock?.heightAt(stock.origin.x + 25, stock.origin.y + 25)).toBeCloseTo(
      stock.origin.z + stock.size.z,
    );
  });

  it('pauses on feed hold and completes after cycle start', async () => {
    const t = setup();
    await t.prepare();
    const job = t.sim.stream(square);
    await t.clock.advanceAsync(3_000);
    t.sim.feedHold();
    const held = await t.status();
    expect(held.activeState).toBe('Hold');
    await t.clock.advanceAsync(30_000);
    expect((await t.status()).mpos).toEqual(held.mpos);
    t.sim.cycleStart();
    await t.run(job, 120_000);
    expect((await t.status()).activeState).toBe('Idle');
  });

  it('rejects the stream on connection loss', async () => {
    const t = setup();
    await t.prepare();
    const job = t.sim.stream(square).catch((e: unknown) => e);
    await t.clock.advanceAsync(2_000);
    t.sim.inject({ kind: 'connection-loss' });
    expect(await job).toBeInstanceOf(AdapterCommandError);
    expect(t.rec.ofType('disconnected').at(-1)).toMatchObject({ reason: 'lost' });
  });

  it('reports a GRBL error for unsupported lines and stops', async () => {
    const t = setup();
    await t.prepare();
    const job = t.sim.stream(['G0 Z5', 'G1 X1']).catch((e: unknown) => e);
    await t.clock.advanceAsync(10_000);
    const err = await job;
    expect(err).toBeInstanceOf(AdapterCommandError);
    expect(t.rec.ofType('error').at(-1)?.code).toBe(22);
  });

  it('warns about rapids through material', async () => {
    const t = setup();
    await t.prepare();
    await t.run(t.sim.stream(['G0 Z5', 'G0 X20 Y20', 'G0 Z-2', 'G0 X30']), 60_000);
    expect(t.sim.drainWarnings().some((w) => w.kind === 'rapid-through-material')).toBe(true);
  });
});
