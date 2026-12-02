import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateJob, JONAS_DEMO_SPEC } from '@envisix/cam';
import { VirtualClock } from '@envisix/machine-core';
import { EventRecorder } from '@envisix/machine-core/testing';
import { createCyclneRouterProfile } from '@envisix/shared';
import { GrblEmulatorTransport, SimulatedMachineAdapter } from '@envisix/simulator';
import { describe, expect, it } from 'vitest';
import { GrblMachineAdapter } from './grbl-adapter.ts';
import {
  driveReplay,
  MemorySessionSink,
  parseSession,
  RecordingTransport,
  ReplayTransport,
  type GrblSession,
} from './session.ts';

const fixtures = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');

/** The operator's session: connect, home, go to the stock, probe Z, zero, engrave a few lines. */
async function session(
  adapter: GrblMachineAdapter,
  clock: VirtualClock,
  stock: { x: number; y: number },
) {
  const run = async <T>(p: Promise<T>, ms: number) => {
    await clock.advanceAsync(ms);
    return p;
  };
  await run(adapter.connect(), 5_000);
  await run(adapter.home(), 60_000);
  await run(
    adapter.jog({ machineTarget: { X: stock.x, Y: stock.y }, feedRateMmPerMin: 2000 }),
    30_000,
  );
  await run(adapter.jog({ distance: { Z: -35 }, feedRateMmPerMin: 250 }), 30_000);
  const probe = await run(
    adapter.probe({ axis: 'Z', travelMm: -30, feedRateMmPerMin: 100 }),
    60_000,
  );
  await run(adapter.setWorkOffset({ wcs: 'G54', values: { X: 0, Y: 0, Z: 10 } }), 100);
  await run(adapter.jog({ distance: { Z: 5 }, feedRateMmPerMin: 250 }), 10_000);
  const program = generateJob(JONAS_DEMO_SPEC).gcode.slice(0, 40);
  const job = adapter.stream(program);
  for (
    let i = 0;
    i < 120 && !(await Promise.race([job.then(() => true), Promise.resolve(false)]));
    i++
  ) {
    adapter.requestStatus();
    await clock.advanceAsync(1_000);
  }
  await job;
  await run(adapter.disconnect(), 100);
  return { probe: probe.position, lines: program.length };
}

function record() {
  const clock = new VirtualClock();
  const sim = new SimulatedMachineAdapter({ profile: createCyclneRouterProfile(), clock });
  const sink = new MemorySessionSink();
  const transport = new RecordingTransport(new GrblEmulatorTransport(sim), sink, clock);
  const adapter = new GrblMachineAdapter({ transport, clock });
  const stock = sim.stock!.placement.origin;
  return { clock, sim, sink, adapter, stock };
}

function replay(s: GrblSession) {
  const clock = new VirtualClock();
  const transport = new ReplayTransport(s, clock);
  const adapter = new GrblMachineAdapter({ transport, clock });
  return { clock, transport, adapter, rec: new EventRecorder(adapter) };
}

describe('GRBL session recording and replay (B-10)', () => {
  it('records and replays a full session through GrblMachineAdapter', async () => {
    const r = record();
    const original = await session(r.adapter, r.clock, r.stock);
    // Through a file: the JSON Lines text is what gets stored.
    const text = r.sink.toJsonl();
    const recorded = parseSession(text);
    const kinds = new Set(recorded.events.map((e) => e.k));
    expect([...kinds].sort()).toEqual(['close', 'open', 'rx', 'tx']);
    expect(recorded.events.some((e) => e.k === 'rx' && e.d.startsWith('<'))).toBe(true);
    expect(recorded.events.some((e) => e.k === 'tx' && /^G91 G38\.2 Z/.test(e.d))).toBe(true);

    const p = replay(recorded);
    const again = await session(p.adapter, p.clock, r.stock);
    expect(p.transport.divergences).toEqual([]);
    expect(p.transport.remaining).toBe(0);
    expect(again.probe).toEqual(original.probe);
    expect(p.rec.ofType('streamProgress').at(-1)?.progress.completedLines).toBe(again.lines);
  }, 120_000);

  it('replays a connection loss', async () => {
    const r = record();
    await r.clock.advanceAsync(0);
    const run = async <T>(p: Promise<T>, ms: number) => {
      await r.clock.advanceAsync(ms);
      return p;
    };
    await run(r.adapter.connect(), 5_000);
    await run(r.adapter.sendLine('$G'), 1_000);
    r.sim.inject({ kind: 'connection-loss' });
    const p = replay(parseSession(r.sink.toJsonl()));
    const { errors } = await driveReplay(p.adapter, p.transport, (ms) => p.clock.advanceAsync(ms));
    expect(errors).toEqual([]);
    expect(p.rec.ofType('disconnected').at(-1)).toMatchObject({ reason: 'lost' });
  }, 60_000);

  it('reports where the host deviates from the recording', async () => {
    const r = record();
    const run = async <T>(p: Promise<T>, ms: number) => {
      await r.clock.advanceAsync(ms);
      return p;
    };
    await run(r.adapter.connect(), 5_000);
    await run(r.adapter.sendLine('$G'), 1_000);
    const p = replay(parseSession(r.sink.toJsonl()));
    await p.clock.advanceAsync(0);
    const connected = p.adapter.connect();
    await p.clock.advanceAsync(5_000);
    await connected;
    void p.adapter.sendLine('$#').catch(() => undefined);
    expect(p.transport.divergences).toEqual([
      expect.objectContaining({ expected: 'line "$G"', actual: 'line "$#"' }),
    ]);
  }, 60_000);

  // Recordings in fixtures/ (e.g. from the real machine) replay with the generic driver.
  const files = (() => {
    try {
      return readdirSync(fixtures).filter((f) => f.endsWith('.jsonl'));
    } catch {
      return [];
    }
  })();
  it.each(files)(
    'replays fixtures/%s without deviations',
    async (file) => {
      const p = replay(parseSession(readFileSync(join(fixtures, file), 'utf8')));
      const { errors } = await driveReplay(p.adapter, p.transport, (ms) =>
        p.clock.advanceAsync(ms),
      );
      expect(p.transport.divergences).toEqual([]);
      expect(p.transport.remaining).toBe(0);
      expect(errors.filter((e) => !/error:|ALARM|alarm/i.test(e))).toEqual([]);
    },
    300_000,
  );
});
