import { VirtualClock } from '@envisix/machine-core';

export const SIMULATION_SPEEDS = ['paused', 'realtime', 'x2', 'x5', 'x10', 'max'] as const;
export type SimulationSpeed = (typeof SIMULATION_SPEEDS)[number];

const FACTOR: Record<Exclude<SimulationSpeed, 'max' | 'paused'>, number> = {
  realtime: 1,
  x2: 2,
  x5: 5,
  x10: 10,
};

export interface SimulationDriverOptions {
  /** Real-time tick period. Default 16 ms. */
  tickMs?: number;
  /** Virtual time advanced per tick at maximum speed. Default 20 s. */
  maxStepMs?: number;
}

/**
 * Drives a deterministic `VirtualClock` from wall time at a selectable speed. Everything in a
 * simulated runtime (controller, adapter, watchdogs) uses `driver.clock`, so speeding up the
 * simulation speeds up the whole system consistently. `paused` + `step()` gives single-stepping.
 */
export class SimulationDriver {
  readonly clock = new VirtualClock();
  private speedValue: SimulationSpeed = 'realtime';
  private handle: ReturnType<typeof setInterval> | null = null;
  private lastReal = 0;
  private readonly tickMs: number;
  private readonly maxStepMs: number;

  constructor(options: SimulationDriverOptions = {}) {
    this.tickMs = options.tickMs ?? 16;
    this.maxStepMs = options.maxStepMs ?? 20_000;
  }

  get speed(): SimulationSpeed {
    return this.speedValue;
  }

  get running(): boolean {
    return this.handle !== null;
  }

  setSpeed(speed: SimulationSpeed): void {
    this.speedValue = speed;
    this.lastReal = performance.now();
  }

  start(): void {
    if (this.handle) return;
    this.lastReal = performance.now();
    this.handle = setInterval(() => this.tick(), this.tickMs);
    this.handle.unref?.();
  }

  stop(): void {
    if (this.handle) clearInterval(this.handle);
    this.handle = null;
  }

  /** Advances virtual time by `ms` regardless of speed (single-step). */
  step(ms: number): void {
    if (ms > 0) this.clock.advance(ms);
  }

  private tick(): void {
    const now = performance.now();
    const realElapsed = now - this.lastReal;
    this.lastReal = now;
    const speed = this.speedValue;
    if (speed === 'paused') return;
    const virtual = speed === 'max' ? this.maxStepMs : realElapsed * FACTOR[speed];
    this.clock.advance(virtual);
  }
}
