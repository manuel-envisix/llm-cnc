import { homedMachinePosition, homingAxes, type MachineProfile } from '@envisix/shared';
import { describe, expect, it } from 'vitest';
import type { MachineAdapter } from '../adapter.ts';
import type { VirtualClock } from '../clock.ts';
import type { AdapterEvent, MachineStatus } from '../types.ts';
import { workPosition } from '../types.ts';

export interface ContractFixture {
  adapter: MachineAdapter;
  clock: VirtualClock;
  profile: MachineProfile;
  /** Optional teardown. */
  dispose?: () => void | Promise<void>;
}

/** Records adapter events and provides a status helper. */
export class EventRecorder {
  readonly events: AdapterEvent[] = [];
  constructor(adapter: MachineAdapter) {
    adapter.subscribe((e) => this.events.push(e));
  }
  ofType<T extends AdapterEvent['type']>(type: T): Extract<AdapterEvent, { type: T }>[] {
    return this.events.filter((e): e is Extract<AdapterEvent, { type: T }> => e.type === type);
  }
  get lastStatus(): MachineStatus | undefined {
    return this.ofType('status').at(-1)?.status;
  }
}

async function status(f: ContractFixture, rec: EventRecorder): Promise<MachineStatus> {
  f.adapter.requestStatus();
  await f.clock.advanceAsync(50);
  const s = rec.lastStatus;
  if (!s) throw new Error('adapter produced no status report');
  return s;
}

async function connectAndUnlock(f: ContractFixture, rec: EventRecorder): Promise<void> {
  const connecting = f.adapter.connect();
  await f.clock.advanceAsync(5_000);
  await connecting;
  if ((await status(f, rec)).activeState === 'Alarm') {
    const unlocking = f.adapter.unlock();
    await f.clock.advanceAsync(100);
    await unlocking;
  }
}

async function home(f: ContractFixture): Promise<void> {
  const homing = f.adapter.home();
  await f.clock.advanceAsync(120_000);
  await homing;
}

/**
 * Behaviour every `MachineAdapter` must share, run against each implementation with a virtual
 * clock. Hardware adapters run it against a simulator-backed transport, never a real machine.
 */
export function describeMachineAdapterContract(
  name: string,
  setup: () => ContractFixture | Promise<ContractFixture>,
): void {
  describe(`MachineAdapter contract: ${name}`, () => {
    const withFixture =
      (fn: (f: ContractFixture, rec: EventRecorder) => Promise<void>) => async () => {
        const f = await setup();
        const rec = new EventRecorder(f.adapter);
        try {
          await fn(f, rec);
        } finally {
          await f.dispose?.();
        }
      };

    it(
      'rejects queued commands before connecting',
      withFixture(async (f) => {
        await expect(f.adapter.home()).rejects.toThrow();
        await expect(
          f.adapter.jog({ distance: { X: 1 }, feedRateMmPerMin: 100 }),
        ).rejects.toThrow();
        await expect(f.adapter.readSettings()).rejects.toThrow();
      }),
    );

    it(
      'connects, reports status and boots into Alarm when homing is enabled',
      withFixture(async (f, rec) => {
        await connectAndUnlockFree(f);
        expect(rec.ofType('connected')).toHaveLength(1);
        const s = await status(f, rec);
        expect(s.activeState).toBe(f.profile.homing.enabled ? 'Alarm' : 'Idle');
      }),
    );

    it(
      'unlocks from Alarm',
      withFixture(async (f, rec) => {
        await connectAndUnlock(f, rec);
        expect((await status(f, rec)).activeState).toBe('Idle');
      }),
    );

    it(
      'homes the configured axes to the GRBL homed position',
      withFixture(async (f, rec) => {
        await connectAndUnlock(f, rec);
        await home(f);
        const s = await status(f, rec);
        expect(s.activeState).toBe('Idle');
        for (const axis of homingAxes(f.profile)) {
          const key = axis.toLowerCase() as 'x' | 'y' | 'z';
          expect(s.mpos[key]).toBeCloseTo(homedMachinePosition(f.profile, axis), 3);
        }
      }),
    );

    it(
      'jogs incrementally and returns to Idle',
      withFixture(async (f, rec) => {
        await connectAndUnlock(f, rec);
        await home(f);
        const before = await status(f, rec);
        await f.adapter.jog({ distance: { X: -10, Y: 5 }, feedRateMmPerMin: 600 });
        expect((await status(f, rec)).activeState).toBe('Jog');
        await f.clock.advanceAsync(5_000);
        const after = await status(f, rec);
        expect(after.activeState).toBe('Idle');
        expect(after.mpos.x).toBeCloseTo(before.mpos.x - 10, 3);
        expect(after.mpos.y).toBeCloseTo(before.mpos.y + 5, 3);
      }),
    );

    it(
      'holds and resumes a jog',
      withFixture(async (f, rec) => {
        await connectAndUnlock(f, rec);
        await home(f);
        await f.adapter.jog({ distance: { X: -60 }, feedRateMmPerMin: 600 });
        await f.clock.advanceAsync(1_000);
        f.adapter.feedHold();
        const held = await status(f, rec);
        expect(held.activeState).toBe('Hold');
        await f.clock.advanceAsync(5_000);
        expect((await status(f, rec)).mpos.x).toBeCloseTo(held.mpos.x, 1);
        f.adapter.cycleStart();
        await f.clock.advanceAsync(10_000);
        expect((await status(f, rec)).activeState).toBe('Idle');
      }),
    );

    it(
      'cancels a jog',
      withFixture(async (f, rec) => {
        await connectAndUnlock(f, rec);
        await home(f);
        await f.adapter.jog({ distance: { X: -100 }, feedRateMmPerMin: 600 });
        await f.clock.advanceAsync(1_000);
        f.adapter.jogCancel();
        await f.clock.advanceAsync(1_000);
        const s = await status(f, rec);
        expect(s.activeState).toBe('Idle');
        expect(s.mpos.x).toBeGreaterThan(homedMachinePosition(f.profile, 'X') - 100);
      }),
    );

    it(
      'sets work offsets so the work position reads the requested values',
      withFixture(async (f, rec) => {
        await connectAndUnlock(f, rec);
        await f.adapter.setWorkOffset({ wcs: 'G54', values: { X: 0, Y: 0, Z: 0 } });
        const wpos = workPosition(await status(f, rec));
        expect(wpos.x).toBeCloseTo(0, 6);
        expect(wpos.y).toBeCloseTo(0, 6);
        expect(wpos.z).toBeCloseTo(0, 6);
      }),
    );

    it(
      'reads GRBL settings matching the profile',
      withFixture(async (f, rec) => {
        await connectAndUnlock(f, rec);
        const settings = await f.adapter.readSettings();
        for (const [id, value] of Object.entries(f.profile.grblSettings)) {
          expect(settings[Number(id)]).toBeCloseTo(value, 6);
        }
      }),
    );

    it(
      'emits reset on soft reset',
      withFixture(async (f, rec) => {
        await connectAndUnlock(f, rec);
        f.adapter.softReset();
        await f.clock.advanceAsync(100);
        expect(rec.ofType('reset').length).toBeGreaterThanOrEqual(1);
      }),
    );

    it(
      'emits a requested disconnect',
      withFixture(async (f, rec) => {
        await connectAndUnlock(f, rec);
        await f.adapter.disconnect();
        expect(rec.ofType('disconnected').at(-1)).toMatchObject({ reason: 'requested' });
      }),
    );
  });
}

async function connectAndUnlockFree(f: ContractFixture): Promise<void> {
  const connecting = f.adapter.connect();
  await f.clock.advanceAsync(5_000);
  await connecting;
}
