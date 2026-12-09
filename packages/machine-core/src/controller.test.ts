import { createCyclneRouterProfile } from '@envisix/shared';
import { describe, expect, it, vi } from 'vitest';
import { MemoryAuditSink, type Actor } from './audit.ts';
import { VirtualClock } from './clock.ts';
import { MachineController, type CommandContext } from './controller.ts';
import { CommandRejectedError } from './errors.ts';
import { isCommandAllowed, stateFromStatus } from './state.ts';
import { FakeMachineAdapter } from './testing/fake-adapter.ts';

const operator: Actor = { kind: 'operator', id: 'local-ui' };
const ai: Actor = { kind: 'ai', id: 'assistant' };

function setup() {
  const clock = new VirtualClock();
  const profile = createCyclneRouterProfile();
  const adapter = new FakeMachineAdapter({ profile, clock });
  const audit = new MemoryAuditSink();
  const controller = new MachineController({ adapter, profile, clock, audit });
  const lease = controller.acquireControl(operator);
  const ctx: CommandContext = { actor: operator, lease };
  /** Runs a controller promise to completion on the virtual clock. */
  const run = async <T>(p: Promise<T>, ms = 5_000): Promise<T> => {
    await clock.advanceAsync(ms);
    return p;
  };
  const settle = (ms = 500) => clock.advanceAsync(ms);
  return { clock, profile, adapter, audit, controller, ctx, run, settle };
}

async function rejection(p: Promise<unknown> | (() => unknown)): Promise<CommandRejectedError> {
  try {
    await (typeof p === 'function' ? p() : p);
  } catch (err) {
    if (err instanceof CommandRejectedError) return err;
    throw err;
  }
  throw new Error('expected rejection');
}

async function makeReady(t: ReturnType<typeof setup>) {
  await t.run(t.controller.connect(t.ctx));
  await t.settle();
  await t.run(t.controller.home(t.ctx), 10_000);
  await t.settle();
  await t.run(t.controller.setWorkZero(t.ctx, ['X', 'Y', 'Z']));
  await t.settle();
}

describe('MachineController: connection and state', () => {
  it('starts disconnected and reaches ALARM after boot (homing lock)', async () => {
    const t = setup();
    expect(t.controller.getSnapshot().state).toBe('DISCONNECTED');
    await t.run(t.controller.connect(t.ctx));
    await t.settle();
    const snap = t.controller.getSnapshot();
    expect(snap.state).toBe('ALARM');
    expect(snap.ready).toBe(false);
    expect(snap.flags.statusFresh).toBe(true);
  });

  it('becomes READY only after homing, X/Y work zero and Z reference', async () => {
    const t = setup();
    await t.run(t.controller.connect(t.ctx));
    await t.settle();
    await t.run(t.controller.home(t.ctx), 10_000);
    await t.settle();
    expect(t.controller.getSnapshot()).toMatchObject({ state: 'IDLE', ready: false });
    expect(t.controller.getSnapshot().flags.xyHomed).toBe(true);

    await t.run(t.controller.setWorkZero(t.ctx, ['X', 'Y']));
    expect(t.controller.getSnapshot().flags).toMatchObject({
      workOffsetValid: true,
      zReferenced: false,
    });
    expect(t.controller.isReady()).toBe(false);

    await t.run(t.controller.setWorkZero(t.ctx, ['Z']));
    await t.settle();
    expect(t.controller.isReady()).toBe(true);
  });

  it('puts the zero a tool radius past the touched edge (touching off by hand)', async () => {
    const t = setup();
    await t.run(t.controller.connect(t.ctx));
    await t.settle();
    await t.run(t.controller.home(t.ctx), 10_000);
    await t.settle();
    await t.run(t.controller.setWorkZero(t.ctx, ['X', 'Z'], { X: -1.6875, Z: 0.1 }));
    await t.settle();
    const s = t.controller.getSnapshot().status!;
    expect(s.mpos.x - s.wco.x).toBeCloseTo(-1.6875, 4);
    expect(s.mpos.z - s.wco.z).toBeCloseTo(0.1, 4);
    expect(t.controller.getSnapshot().flags.zReferenced).toBe(true);
  });

  it('does not accept X/Y work zero as valid before homing', async () => {
    const t = setup();
    await t.run(t.controller.connect(t.ctx));
    await t.settle();
    await t.run(t.controller.unlock(t.ctx));
    await t.settle();
    await t.run(t.controller.setWorkZero(t.ctx, ['X', 'Y', 'Z']));
    expect(t.controller.getSnapshot().flags).toMatchObject({
      xyHomed: false,
      workOffsetValid: false,
    });
  });

  it('clears references and blocks on connection loss', async () => {
    const t = setup();
    await makeReady(t);
    t.adapter.injectConnectionLoss();
    const snap = t.controller.getSnapshot();
    expect(snap.state).toBe('CONNECTION_LOST');
    expect(snap.flags).toEqual({
      xyHomed: false,
      zReferenced: false,
      workOffsetValid: false,
      statusFresh: false,
    });
    // Reconnect is allowed and starts from an unknown position.
    await t.run(t.controller.connect(t.ctx));
    await t.settle();
    expect(t.controller.getSnapshot().flags.xyHomed).toBe(false);
  });

  it('clears references on alarm', async () => {
    const t = setup();
    await makeReady(t);
    t.adapter.injectAlarm(1, 'Hard limit triggered');
    const snap = t.controller.getSnapshot();
    expect(snap.state).toBe('ALARM');
    expect(snap.alarm).toEqual({ code: 1, message: 'Hard limit triggered' });
    expect(snap.ready).toBe(false);
    expect(snap.flags.xyHomed).toBe(false);
  });

  it('goes BLOCKED when status reports stop and recovers when they resume', async () => {
    const t = setup();
    await makeReady(t);
    t.adapter.stallStatusReports(true);
    await t.settle(2_000);
    expect(t.controller.getSnapshot()).toMatchObject({ state: 'BLOCKED', ready: false });
    expect(t.controller.getSnapshot().flags.statusFresh).toBe(false);
    t.adapter.stallStatusReports(false);
    await t.settle(500);
    expect(t.controller.getSnapshot().state).toBe('IDLE');
  });
});

describe('MachineController: authorization', () => {
  it('forbids AI and MCP actors from motion and control', async () => {
    const t = setup();
    await t.run(t.controller.connect(t.ctx));
    await t.settle();
    for (const actor of [ai, { kind: 'mcp', id: 'client' } as Actor]) {
      expect((await rejection(t.controller.home({ actor }))).code).toBe('FORBIDDEN_ACTOR');
      expect((await rejection(t.controller.console({ actor }, 'G0 X0'))).code).toBe(
        'FORBIDDEN_ACTOR',
      );
      expect((await rejection(() => t.controller.acquireControl(actor))).code).toBe(
        'FORBIDDEN_ACTOR',
      );
    }
    // Read-only access is fine.
    const settings = await t.run(t.controller.readSettings({ actor: ai }));
    expect(settings[130]).toBe(270);
  });

  it('requires the control lease for state-changing commands', async () => {
    const t = setup();
    const other: Actor = { kind: 'operator', id: 'tablet' };
    expect((await rejection(() => t.controller.acquireControl(other))).code).toBe('CONTROL_HELD');
    expect((await rejection(t.controller.connect({ actor: operator }))).code).toBe(
      'NOT_CONTROL_OWNER',
    );
    expect((await rejection(t.controller.connect({ actor: operator, lease: 'forged' }))).code).toBe(
      'NOT_CONTROL_OWNER',
    );
  });

  it('allows anyone to feed hold without the lease', async () => {
    const t = setup();
    await makeReady(t);
    await t.run(t.controller.jog(t.ctx, { distance: { X: -50 }, feedRateMmPerMin: 600 }), 100);
    await t.settle(200);
    expect(t.controller.getSnapshot().state).toBe('JOGGING');
    t.controller.feedHold({ actor: ai });
    await t.settle(300);
    expect(t.controller.getSnapshot().state).toBe('HOLD');
  });

  it('enforces state legality', async () => {
    const t = setup();
    expect((await rejection(t.controller.home(t.ctx))).code).toBe('ILLEGAL_STATE');
    await t.run(t.controller.connect(t.ctx));
    await t.settle();
    expect((await rejection(t.controller.connect(t.ctx))).code).toBe('ILLEGAL_STATE');
    expect((await rejection(t.controller.setWorkZero(t.ctx, ['X']))).code).toBe('ILLEGAL_STATE');
  });

  it('re-checks legality for commands that waited in the queue', async () => {
    const t = setup();
    await t.run(t.controller.connect(t.ctx));
    await t.settle();
    const first = t.controller.home(t.ctx);
    const second = rejection(t.controller.home(t.ctx));
    await t.clock.advanceAsync(10_000);
    await first;
    expect((await second).code).toBe('ILLEGAL_STATE');
  });

  it('audits accepted and rejected commands', async () => {
    const t = setup();
    await rejection(t.controller.home({ actor: ai }));
    expect(
      t.audit.entries.some(
        (e) => e.action === 'home' && e.outcome === 'rejected' && e.actor?.kind === 'ai',
      ),
    ).toBe(true);
    await t.run(t.controller.connect(t.ctx));
    expect(t.audit.entries.some((e) => e.action === 'connect' && e.outcome === 'completed')).toBe(
      true,
    );
  });
});

describe('MachineController: motion safety', () => {
  it('caps jog feed while X/Y are not homed', async () => {
    const t = setup();
    await t.run(t.controller.connect(t.ctx));
    await t.settle();
    await t.run(t.controller.unlock(t.ctx));
    await t.settle();
    const jog = vi.spyOn(t.adapter, 'jog');
    await t.run(t.controller.jog(t.ctx, { distance: { X: 1 }, feedRateMmPerMin: 2000 }));
    expect(jog).toHaveBeenCalledWith({ distance: { X: 1 }, feedRateMmPerMin: 62.5 });
  });

  it('caps jog feed at the axis max rate', async () => {
    const t = setup();
    await makeReady(t);
    const jog = vi.spyOn(t.adapter, 'jog');
    await t.run(t.controller.jog(t.ctx, { distance: { Z: -1 }, feedRateMmPerMin: 2000 }));
    expect(jog).toHaveBeenCalledWith({ distance: { Z: -1 }, feedRateMmPerMin: 250 });
  });

  it('rejects X/Y jogs outside the envelope once homed, but not Z (untrusted)', async () => {
    const t = setup();
    await makeReady(t);
    // Homed at X = -5 (front right): +10 would leave [-270, 0].
    expect(
      (await rejection(t.controller.jog(t.ctx, { distance: { X: 10 }, feedRateMmPerMin: 500 })))
        .code,
    ).toBe('OUT_OF_ENVELOPE');
    expect(
      (await rejection(t.controller.jog(t.ctx, { distance: { Y: -10 }, feedRateMmPerMin: 500 })))
        .code,
    ).toBe('OUT_OF_ENVELOPE');
    await t.run(t.controller.jog(t.ctx, { distance: { Z: 50 }, feedRateMmPerMin: 200 }), 30_000);
  });

  it('stays RUNNING while a program streams, also when GRBL reports Idle between lines', () => {
    // Seen on the target machine: GRBL reports Idle while a program is still being streamed.
    expect(stateFromStatus({ activeState: 'Idle' }, 'streaming', 'RUNNING')).toBe('RUNNING');
    expect(stateFromStatus({ activeState: 'Idle' }, 'streaming', 'TOOL_CHANGE')).toBe(
      'TOOL_CHANGE',
    );
    expect(stateFromStatus({ activeState: 'Idle' }, 'none', 'RUNNING')).toBe('IDLE');
  });

  it('accepts feed hold and software stop in every connected state, IDLE included', async () => {
    const t = setup();
    await makeReady(t);
    expect(t.controller.getSnapshot().state).toBe('IDLE');
    const hold = vi.spyOn(t.adapter, 'feedHold');
    t.controller.feedHold({ actor: ai });
    t.controller.softStop(t.ctx);
    expect(hold).toHaveBeenCalledTimes(2);
    for (const s of ['IDLE', 'CONNECTED_UNKNOWN', 'ALARM', 'BLOCKED', 'RUNNING'] as const) {
      expect(isCommandAllowed('feedHold', s)).toBe(true);
      expect(isCommandAllowed('softStop', s)).toBe(true);
    }
  });

  it('probes Z twice and sets Z only when both contacts agree', async () => {
    const t = setup();
    await makeReady(t);
    const at = (z: number) => ({ position: { x: -100, y: -100, z } });
    const probe = vi
      .spyOn(t.adapter, 'probe')
      .mockResolvedValueOnce(at(-40))
      .mockResolvedValueOnce(at(-40.03));
    const setOffset = vi.spyOn(t.adapter, 'setWorkOffset');
    await t.run(t.controller.probeZ(t.ctx, { touchPlateThicknessMm: 13.8 }), 10_000);
    expect(probe).toHaveBeenCalledTimes(2);
    // The second touch is slower and starts 1 mm above the first contact.
    expect(probe.mock.calls[1]![0]).toMatchObject({ axis: 'Z', travelMm: -2 });
    expect(setOffset).toHaveBeenCalledWith(expect.objectContaining({ values: { Z: 13.8 } }));
    expect(t.controller.getSnapshot().flags.zReferenced).toBe(true);
  });

  it('refuses a Z reference when a noise spike triggered the probe in mid-air', async () => {
    const t = setup();
    await makeReady(t);
    const at = (z: number) => ({ position: { x: -100, y: -100, z } });
    // Seen on the target machine: the first "contact" came about 1 mm after starting, in the air.
    vi.spyOn(t.adapter, 'probe').mockResolvedValueOnce(at(-30.8)).mockResolvedValueOnce(at(-31.8));
    const setOffset = vi.spyOn(t.adapter, 'setWorkOffset');
    // Catch first: the cycle fails while the virtual clock is still advancing.
    const caught = rejection(t.controller.probeZ(t.ctx, { touchPlateThicknessMm: 13.8 }));
    await t.clock.advanceAsync(10_000);
    const err = await caught;
    expect(err.code).toBe('PROBE_INCONSISTENT');
    expect(err.message).toContain('1.00 mm apart');
    expect(setOffset).not.toHaveBeenCalled();
    expect(t.controller.getSnapshot().flags.zReferenced).toBe(false);
  });

  it('software stop holds, waits for rest, then resets and keeps the references', async () => {
    const t = setup();
    await makeReady(t);
    await t.run(t.controller.jog(t.ctx, { distance: { X: -100 }, feedRateMmPerMin: 600 }), 100);
    const hold = vi.spyOn(t.adapter, 'feedHold');
    const reset = vi.spyOn(t.adapter, 'softReset');
    t.controller.softStop(t.ctx);
    expect(hold).toHaveBeenCalledOnce();
    expect(reset).not.toHaveBeenCalled();
    await t.settle(1_000);
    expect(reset).toHaveBeenCalledOnce();
    // GRBL keeps its position after a reset at rest: homing, work zero and Z reference stay.
    const snap = t.controller.getSnapshot();
    expect(snap.state).toBe('IDLE');
    expect(snap.flags).toMatchObject({ xyHomed: true, workOffsetValid: true, zReferenced: true });
    expect(snap.ready).toBe(true);
  });

  it('a reset while the axes move loses the position and the references', async () => {
    const t = setup();
    await makeReady(t);
    await t.run(t.controller.jog(t.ctx, { distance: { X: -100 }, feedRateMmPerMin: 600 }), 100);
    expect(t.controller.getSnapshot().status?.activeState).toBe('Jog');
    t.controller.softReset(t.ctx);
    await t.settle(1_000);
    const snap = t.controller.getSnapshot();
    expect(snap.state).toBe('ALARM');
    expect(snap.flags.xyHomed).toBe(false);
    expect(snap.flags.zReferenced).toBe(false);
  });

  it('a stop whose hold never completes resets after five seconds and drops the references', async () => {
    const t = setup();
    await makeReady(t);
    await t.run(t.controller.jog(t.ctx, { distance: { X: -100 }, feedRateMmPerMin: 600 }), 100);
    // The controller ignores the hold (as if it could not decelerate): still moving.
    vi.spyOn(t.adapter, 'feedHold').mockImplementation(() => undefined);
    const reset = vi.spyOn(t.adapter, 'softReset');
    t.controller.softStop(t.ctx);
    await t.settle(4_800);
    expect(reset).not.toHaveBeenCalled();
    await t.settle(500);
    expect(reset).toHaveBeenCalledOnce();
    expect(t.controller.getSnapshot().flags.xyHomed).toBe(false);
  });

  it('steps the feed override straight to the target, without a detour through 100 %', async () => {
    const t = setup();
    await t.run(t.controller.connect(t.ctx));
    const steps = vi.spyOn(t.adapter, 'feedOverride');
    const sent = () => steps.mock.calls.map((c) => c[0]);
    t.controller.setFeedOverride(t.ctx, 125);
    // From 100 %: two coarse and five fine steps, no reset first.
    expect(sent()).toEqual(['coarse+', 'coarse+', 'fine+', 'fine+', 'fine+', 'fine+', 'fine+']);
    expect(t.controller.getSnapshot().feedOverridePercent).toBe(125);
    steps.mockClear();
    t.controller.setFeedOverride(t.ctx, 100);
    expect(sent()).toEqual(['reset']);
    steps.mockClear();
    expect(() => t.controller.setFeedOverride(t.ctx, 250)).toThrow(CommandRejectedError);
    expect(sent()).toEqual([]);
  });

  it('changes the feed override by a delta from the value it knows, not from a lagging report', async () => {
    const t = setup();
    await t.run(t.controller.connect(t.ctx));
    const steps = vi.spyOn(t.adapter, 'feedOverride');
    // Three quick clicks on +: 110, 120, 130, even though GRBL still reports 100 in between.
    for (let i = 0; i < 3; i++) {
      t.controller.adjustFeedOverride(t.ctx, 10);
      await t.settle(200);
    }
    expect(steps.mock.calls.map((c) => c[0])).toEqual(['coarse+', 'coarse+', 'coarse+']);
    expect(t.controller.getSnapshot().feedOverridePercent).toBe(130);
    // Lowering steps down directly: 120, 110, then the exact reset at 100.
    steps.mockClear();
    for (let i = 0; i < 3; i++) t.controller.adjustFeedOverride(t.ctx, -10);
    expect(steps.mock.calls.map((c) => c[0])).toEqual(['coarse-', 'coarse-', 'reset']);
    // At the limits it stays inside GRBL's range.
    t.controller.setFeedOverride(t.ctx, 200);
    steps.mockClear();
    t.controller.adjustFeedOverride(t.ctx, 10);
    expect(t.controller.getSnapshot().feedOverridePercent).toBe(200);
    expect(steps.mock.calls.length).toBe(0);
  });

  it('trusts the machine again once a feed override command has settled', async () => {
    const t = setup();
    await t.run(t.controller.connect(t.ctx));
    t.controller.setFeedOverride(t.ctx, 150);
    // The operator changes it on the controller itself (or a reset happened): after the settle
    // time the reported value replaces the remembered one.
    t.adapter.feedOverride('reset');
    await t.settle(4_000);
    expect(t.controller.getSnapshot().feedOverridePercent).toBe(100);
  });

  it('invalidates work references after non-query console commands', async () => {
    const t = setup();
    await makeReady(t);
    await t.run(t.controller.console(t.ctx, '$$'));
    expect(t.controller.isReady()).toBe(true);
    await t.run(t.controller.console(t.ctx, 'G10 L20 P1 Z5'));
    expect(t.controller.getSnapshot().flags).toMatchObject({
      zReferenced: false,
      workOffsetValid: false,
    });
  });

  it('invalidates the Z reference on request (e.g. tool change)', async () => {
    const t = setup();
    await makeReady(t);
    t.controller.invalidateZReference(operator, 'tool changed');
    expect(t.controller.isReady()).toBe(false);
  });
});
