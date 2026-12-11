import { generateJob, JONAS_DEMO_SPEC } from '@envisix/cam';
import { VirtualClock, type MachineTransport, type Unsubscribe } from '@envisix/machine-core';
import { describeMachineAdapterContract, EventRecorder } from '@envisix/machine-core/testing';
import { createCyclneRouterProfile } from '@envisix/shared';
import { GrblEmulatorTransport, SimulatedMachineAdapter } from '@envisix/simulator';
import { describe, expect, it } from 'vitest';
import { GrblMachineAdapter } from './grbl-adapter.ts';
import { cleanLine, parseLine, parseStatusReport, toMachineStatus } from './protocol.ts';

function build() {
  const clock = new VirtualClock();
  const profile = createCyclneRouterProfile();
  const sim = new SimulatedMachineAdapter({ profile, clock });
  const transport = new GrblEmulatorTransport(sim);
  const adapter = new GrblMachineAdapter({ transport, clock });
  return { clock, profile, sim, transport, adapter };
}

describeMachineAdapterContract('GrblMachineAdapter over the GRBL emulator', () => {
  const { clock, profile, adapter } = build();
  return { adapter, clock, profile };
});

describe('GRBL protocol parsing', () => {
  it('parses status reports with WPos/WCO, overrides, pins and buffer', () => {
    const r = parseStatusReport(
      '<Hold:0|WPos:1.000,2.000,3.000|Bf:15,128|FS:500,0|Pn:XP|Ov:120,100,100|WCO:-10.000,-20.000,-30.000>',
    );
    expect(r).toMatchObject({
      activeState: 'Hold',
      subState: 0,
      wpos: { x: 1, y: 2, z: 3 },
      feedRate: 500,
      pins: 'XP',
    });
    expect(r?.overrides?.feed).toBe(120);
    expect(r?.buffer).toEqual({ plannerBlocksFree: 15, rxBytesFree: 128 });
  });

  it('keeps the last overrides when a report has no Ov field', () => {
    // GRBL sends Ov only every 10 to 20 reports; the others must not read as 100 %.
    const wco = { x: 0, y: 0, z: 0 };
    const withOv = parseStatusReport('<Run|MPos:1.000,2.000,3.000|FS:500,0|Ov:130,100,100>')!;
    const without = parseStatusReport('<Run|MPos:1.000,2.000,3.000|FS:500,0>')!;
    const first = toMachineStatus(withOv, wco);
    expect(first.overrides.feed).toBe(130);
    expect(toMachineStatus(without, wco, first.overrides).overrides.feed).toBe(130);
    expect(toMachineStatus(without, wco).overrides.feed).toBe(100);
  });

  it('parses responses', () => {
    expect(parseLine('ok')).toEqual({ kind: 'ok' });
    expect(parseLine('error:22')).toEqual({ kind: 'error', code: 22 });
    expect(parseLine('ALARM:1')).toEqual({ kind: 'alarm', code: 1 });
    expect(parseLine("Grbl 1.1h ['$' for help]")).toEqual({ kind: 'welcome', version: '1.1h' });
    expect(parseLine('$110=2000.000')).toEqual({ kind: 'setting', id: 110, value: 2000 });
    expect(parseLine('[PRB:-10.000,-20.000,-35.500:1]')).toMatchObject({
      kind: 'probe',
      success: true,
      position: { z: -35.5 },
    });
    expect(parseLine("[MSG:'$H'|'$X' to unlock]")).toEqual({
      kind: 'message',
      text: "'$H'|'$X' to unlock",
    });
  });

  it('strips comments before transmission', () => {
    expect(cleanLine('G1 X1 (move) Y2 ; comment')).toBe('G1 X1 Y2');
    expect(cleanLine('(only a comment)')).toBe('');
  });
});

describe('GrblMachineAdapter streaming (emulated controller)', () => {
  async function prepared() {
    const t = build();
    const rec = new EventRecorder(t.adapter);
    const run = async <T>(p: Promise<T>, ms: number) => {
      await t.clock.advanceAsync(ms);
      return p;
    };
    await run(t.adapter.connect(), 5_000);
    await run(t.adapter.home(), 60_000);
    const stock = t.sim.stock?.placement;
    if (!stock) throw new Error('no stock');
    await run(
      t.adapter.jog({
        machineTarget: { X: stock.origin.x, Y: stock.origin.y },
        feedRateMmPerMin: 2000,
      }),
      30_000,
    );
    await run(t.adapter.jog({ distance: { Z: -35 }, feedRateMmPerMin: 250 }), 30_000);
    await run(t.adapter.probe({ axis: 'Z', travelMm: -30, feedRateMmPerMin: 100 }), 60_000);
    await run(t.adapter.setWorkOffset({ wcs: 'G54', values: { X: 0, Y: 0, Z: 10 } }), 100);
    await run(t.adapter.jog({ distance: { Z: 5 }, feedRateMmPerMin: 250 }), 10_000);
    return { ...t, rec, run };
  }

  it('probes incrementally on X (G91 G38.2) against a corner plate and restores G90', async () => {
    const t = await prepared();
    const stock = t.sim.stock!.placement;
    // Corner plate (90 × 90, body 5 mm on the stock, 8 mm total) on the front-left corner.
    t.sim.setTouchPlate({
      thicknessMm: 5,
      heightMm: 8,
      footprint: { kind: 'rect', widthMm: 90, lengthMm: 90 },
      placement: {
        mode: 'fixed',
        x: stock.origin.x - 10 + 45,
        y: stock.origin.y - 10 + 45,
        rotationDeg: 0,
        base: 'stock',
      },
    });
    const sent: string[] = [];
    const write = t.transport.writeLine.bind(t.transport);
    t.transport.writeLine = (line: string) => {
      sent.push(line);
      return write(line);
    };
    // Tool (3 mm) left of the plate, tip 1 mm above the stock surface (tip is at +15 now).
    await t.run(t.adapter.jog({ distance: { X: -16.5, Y: 20 }, feedRateMmPerMin: 1000 }), 10_000);
    await t.run(t.adapter.jog({ distance: { Z: -14 }, feedRateMmPerMin: 250 }), 10_000);
    const r = await t.run(
      t.adapter.probe({ axis: 'X', travelMm: 15, feedRateMmPerMin: 100 }),
      30_000,
    );
    // Plate face at stock X − 10 (physical), tool centre one radius before it; PRB is in the
    // machine frame.
    const shift = t.sim.physicalToMachineOffset().x;
    expect(r.position.x + shift).toBeCloseTo(stock.origin.x - 10 - 1.5, 2);
    expect(sent).toContain('G91 G38.2 X15.000 F100');
    expect(sent[sent.indexOf('G91 G38.2 X15.000 F100') + 1]).toBe('G90');
  }, 60_000);

  it('streams the JONAS job with character counting and engraves it in the twin', async () => {
    const t = await prepared();
    const program = generateJob(JONAS_DEMO_SPEC).gcode;
    const job = t.adapter.stream(program);
    for (let i = 0; i < 400; i++) {
      t.adapter.requestStatus();
      await t.clock.advanceAsync(2_000);
    }
    await job;
    const progress = t.rec.ofType('streamProgress').at(-1)?.progress;
    expect(progress?.completedLines).toBe(program.length);
    const hm = t.sim.stock;
    let deepest = 0;
    for (const h of hm?.heights ?? []) deepest = Math.max(deepest, (hm?.topZ ?? 0) - h);
    expect(deepest).toBeGreaterThan(2.9);
    expect(deepest).toBeLessThan(3.1);
  }, 60_000);

  it('feed-holds and fails the job when GRBL reports an error', async () => {
    const t = await prepared();
    const job = t.adapter.stream(['G0 Z5', 'G1 X10']).catch((e: Error) => e);
    for (let i = 0; i < 20; i++) {
      t.adapter.requestStatus();
      await t.clock.advanceAsync(500);
    }
    const err = await job;
    expect(err).toBeInstanceOf(Error);
    expect(String(err)).toMatch(/error:22/);
  }, 30_000);

  it('refuses M6 and $ commands inside programs', async () => {
    const t = await prepared();
    await expect(t.adapter.stream(['G0 X1', 'T2 M6'])).rejects.toThrow(/not allowed/);
    await expect(t.adapter.stream(['$H'])).rejects.toThrow(/not allowed/);
    await expect(t.adapter.sendLine('M6 T1')).rejects.toThrow(/M6/);
  }, 30_000);

  it('reports connection loss', async () => {
    const t = await prepared();
    t.sim.inject({ kind: 'connection-loss' });
    expect(t.rec.ofType('disconnected').at(-1)).toMatchObject({ reason: 'lost' });
  }, 30_000);
});

/**
 * A serial line as seen on the target PC (measured 2026-12-08, closed without finding the cause): the board does not reset
 * when the port opens, so it sends no banner, and every reply reaches the host only when the host
 * writes the next byte.
 */
class HeldRepliesTransport implements MachineTransport {
  readonly description = 'held replies';
  readonly realtime: number[] = [];
  private readonly listeners = new Set<(line: string) => void>();
  private held: string[] = [];
  private opening = false;

  constructor(
    private readonly inner: MachineTransport,
    private readonly options: { bannerOnOpen: boolean; answers: boolean },
  ) {
    inner.onLine((line) => {
      if (!this.options.answers) return;
      if (this.opening && !this.options.bannerOnOpen) return;
      this.held.push(line);
    });
  }
  get isOpen() {
    return this.inner.isOpen;
  }
  async open() {
    this.opening = true;
    await this.inner.open();
    this.opening = false;
  }
  close() {
    return this.inner.close();
  }
  private release() {
    const lines = this.held;
    this.held = [];
    for (const line of lines) for (const l of this.listeners) l(line);
  }
  writeLine(line: string) {
    this.release();
    this.inner.writeLine(line);
  }
  writeRealtime(byte: number) {
    this.release();
    this.realtime.push(byte);
    this.inner.writeRealtime(byte);
  }
  onLine(listener: (line: string) => void): Unsubscribe {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  onClose(listener: (reason: 'requested' | 'lost', error?: Error) => void): Unsubscribe {
    return this.inner.onClose(listener);
  }
}

describe('GrblMachineAdapter connect', () => {
  function held(options: { bannerOnOpen: boolean; answers: boolean }) {
    const clock = new VirtualClock();
    const sim = new SimulatedMachineAdapter({ profile: createCyclneRouterProfile(), clock });
    const transport = new HeldRepliesTransport(new GrblEmulatorTransport(sim), options);
    const adapter = new GrblMachineAdapter({ transport, clock });
    return { clock, transport, adapter };
  }

  it('connects without a banner and without a reset when GRBL answers status queries late', async () => {
    const t = held({ bannerOnOpen: false, answers: true });
    let connected = false;
    const p = t.adapter.connect().then(() => (connected = true));
    await t.clock.advanceAsync(2_000);
    await p;
    expect(connected).toBe(true);
    // Only status queries went out: no soft reset of a machine that may hold its position.
    expect(t.transport.realtime.every((b) => b === 0x3f)).toBe(true);
  });

  it('still connects when the board resets on open and the banner arrives late', async () => {
    const t = held({ bannerOnOpen: true, answers: true });
    const p = t.adapter.connect();
    await t.clock.advanceAsync(2_000);
    await expect(p).resolves.toBeUndefined();
  });

  it('fails with a clear message when GRBL does not answer at all, after one reset', async () => {
    const t = held({ bannerOnOpen: false, answers: false });
    const p = t.adapter.connect().catch((e: Error) => e);
    await t.clock.advanceAsync(10_000);
    const err = await p;
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toMatch(/does not answer/);
    expect(t.transport.realtime.filter((b) => b === 0x18)).toHaveLength(1);
  });
});
