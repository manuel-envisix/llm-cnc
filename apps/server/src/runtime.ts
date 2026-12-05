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
import { workingEnvelope, type MachineMode, type MachineProfile } from '@envisix/shared';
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
  /**
   * Wall time for operator-facing timeouts (hold-to-jog dead-man). Independent of the simulation
   * speed; tests drive it with the virtual clock.
   */
  readonly operatorClock: SimulationClock;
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

/**
 * Places the virtual stock on the simulated bed for a given workpiece size. With a spoilboard
 * (thickness > 0) the stock rests on the spoilboard, which rests on the table.
 */
export function stockPlacementFor(
  size: { x: number; y: number; z: number },
  profile: MachineProfile,
  tableZ: number,
  spoilboardThicknessMm = 0,
): StockPlacement {
  const base = defaultStockPlacement(size);
  const { X, Y } = workingEnvelope(profile);
  // Virtual fixture clearances inside the travel the machine may use (pull-off from the switches).
  // 25 mm from the machine ends leaves room to probe a corner plate's lips from outside.
  const x = Math.max(X.min + 2, Math.min(X.min + 25, X.max - 10 - size.x));
  const y = Math.max(Y.min + 2, Math.min(Y.min + 25, Y.max - 2 - size.y));
  return { ...base, origin: { x, y, z: tableZ + spoilboardThicknessMm } };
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
      operatorClock: options.manualClock ? driver.clock : new SystemClock(),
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
    operatorClock: clock,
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
