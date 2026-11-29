import {
  MachineController,
  SystemClock,
  VirtualClock,
  type Actor,
  type AuditSink,
  type MachineAdapter,
  type SimulationClock,
} from '@envisix/machine-core';
import type { Store } from '@envisix/persistence';
import type { MachineMode, MachineProfile } from '@envisix/shared';
import {
  defaultStockPlacement,
  SimulatedMachineAdapter,
  SimulationDriver,
  type SimulationSpeed,
  type StockPlacement,
} from '@envisix/simulator';
import type { ServerConfig } from './config.ts';

/** The single local operator for the MVP: commands from the web UI act as this actor. */
export const LOCAL_OPERATOR: Actor = { kind: 'operator', id: 'local-ui' };
export const SYSTEM_ACTOR: Actor = { kind: 'system', id: 'server' };

export interface SimulationHandle {
  driver: SimulationDriver;
  adapter: SimulatedMachineAdapter;
}

export interface MachineRuntime {
  readonly mode: MachineMode;
  readonly clock: SimulationClock;
  readonly adapter: MachineAdapter;
  readonly controller: MachineController;
  readonly sim: SimulationHandle | null;
  /** Control lease held on behalf of the local operator. */
  readonly lease: string;
  /** Hardware mode: physical motion requires explicit arming in the UI each server session. */
  armed: boolean;
  dispose(): void;
}

export interface RuntimeOptions {
  config: ServerConfig;
  profile: MachineProfile;
  store: Store;
  /** Factory for the physical adapter (hardware mode). Injected so simulation never loads serial code. */
  createHardwareAdapter?: (clock: SimulationClock) => MachineAdapter;
  /** Tests: drive the clock manually instead of from wall time. */
  manualClock?: boolean;
}

class StoreAuditSink implements AuditSink {
  constructor(
    private readonly store: Store,
    private readonly mode: MachineMode,
  ) {}
  record(entry: Parameters<AuditSink['record']>[0]): void {
    this.store.appendAudit({
      actor: entry.actor,
      action: entry.action,
      outcome: entry.outcome,
      details: { ...entry.details, clockMs: Math.round(entry.at), mode: this.mode },
    });
  }
}

/** Places the virtual stock on the simulated bed for a given workpiece size. */
export function stockPlacementFor(size: { x: number; y: number; z: number }): StockPlacement {
  const base = defaultStockPlacement(size);
  // Keep the board on the 270 × 300 bed with a little clearance from the homing corner.
  const x = Math.max(-268, Math.min(base.origin.x, -10 - size.x));
  const y = Math.max(-298, base.origin.y);
  return { ...base, origin: { ...base.origin, x, y } };
}

export function createRuntime(options: RuntimeOptions): MachineRuntime {
  const { config, profile, store } = options;
  const audit = new StoreAuditSink(store, config.machineMode);

  if (config.machineMode === 'simulation') {
    const driver = new SimulationDriver();
    driver.setSpeed(config.simSpeed as SimulationSpeed);
    const adapter = new SimulatedMachineAdapter({ profile, clock: driver.clock });
    const controller = new MachineController({ adapter, profile, clock: driver.clock, audit });
    const lease = controller.acquireControl(LOCAL_OPERATOR);
    if (!options.manualClock) driver.start();
    return {
      mode: 'simulation',
      clock: driver.clock,
      adapter,
      controller,
      sim: { driver, adapter },
      lease,
      armed: true,
      dispose() {
        driver.stop();
        controller.dispose();
      },
    };
  }

  if (!options.createHardwareAdapter) {
    throw new Error('Hardware mode requested but no hardware adapter factory is available');
  }
  // Tests drive hardware mode (against the emulator) on a virtual clock.
  const clock: SimulationClock = options.manualClock ? new VirtualClock() : new SystemClock();
  const adapter = options.createHardwareAdapter(clock);
  const controller = new MachineController({ adapter, profile, clock, audit });
  const lease = controller.acquireControl(LOCAL_OPERATOR);
  return {
    mode: 'hardware',
    clock,
    adapter,
    controller,
    sim: null,
    lease,
    armed: false,
    dispose() {
      controller.dispose();
    },
  };
}
