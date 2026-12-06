import {
  AXES,
  axisKey,
  homedMachinePosition,
  homingAxes,
  type GrblSettings,
  type MachineProfile,
  type Vec3,
} from '@envisix/shared';
import { AdapterCommandError, type MachineAdapter } from '../adapter.ts';
import type { SimulationClock, TimerHandle } from '../clock.ts';
import type {
  AdapterEvent,
  AdapterListener,
  FeedOverrideStep,
  GrblActiveState,
  JogRequest,
  MachineStatus,
  ProbeCycleResult,
  ProbeRequest,
  Unsubscribe,
  WorkOffsetRequest,
} from '../types.ts';

export interface FakeAdapterOptions {
  profile: MachineProfile;
  clock: SimulationClock;
  /** GRBL boots into Alarm when homing is enabled (homing lock). Default: profile.homing.enabled. */
  bootInAlarm?: boolean;
  connectDelayMs?: number;
  homingDurationMs?: number;
  /** Initial machine position after power-up (unknown to the controller). */
  powerOnPosition?: Vec3;
}

interface Motion {
  from: Vec3;
  to: Vec3;
  durationMs: number;
  elapsedMs: number;
  startedAt: number;
  timer: TimerHandle | null;
}

/**
 * Minimal GRBL-like adapter for machine-core unit tests and as the reference implementation for
 * the adapter contract. The real digital twin is `SimulatedMachineAdapter` (Phase 4).
 */
export class FakeMachineAdapter implements MachineAdapter {
  readonly kind = 'simulation' as const;
  readonly description = 'Fake GRBL adapter (tests)';

  private readonly profile: MachineProfile;
  private readonly clock: SimulationClock;
  private readonly bootInAlarm: boolean;
  private readonly connectDelayMs: number;
  private readonly homingDurationMs: number;
  private readonly listeners = new Set<AdapterListener>();

  private connected = false;
  private activeState: GrblActiveState = 'Idle';
  private mpos: Vec3;
  private wco: Vec3 = { x: 0, y: 0, z: 0 };
  private feedOverridePercent = 100;
  private motion: Motion | null = null;
  private pendingHome: {
    resolve: () => void;
    reject: (e: Error) => void;
    timer: TimerHandle;
  } | null = null;
  private statusStalled = false;

  constructor(options: FakeAdapterOptions) {
    this.profile = options.profile;
    this.clock = options.clock;
    this.bootInAlarm = options.bootInAlarm ?? options.profile.homing.enabled;
    this.connectDelayMs = options.connectDelayMs ?? 50;
    this.homingDurationMs = options.homingDurationMs ?? 2000;
    this.mpos = { ...(options.powerOnPosition ?? { x: -100, y: -100, z: -20 }) };
  }

  // ---- MachineAdapter ---------------------------------------------------------------------

  subscribe(listener: AdapterListener): Unsubscribe {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async connect(): Promise<void> {
    if (this.connected) throw new AdapterCommandError('Already connected', 'error');
    await this.delay(this.connectDelayMs);
    this.connected = true;
    this.activeState = this.bootInAlarm ? 'Alarm' : 'Idle';
    this.emit({ type: 'connected', firmware: 'Grbl 1.1h (fake)' });
    if (this.bootInAlarm) this.emit({ type: 'message', text: "'$H'|'$X' to unlock" });
  }

  async disconnect(): Promise<void> {
    this.stopEverything(new AdapterCommandError('Disconnected', 'disconnected'));
    this.connected = false;
    this.emit({ type: 'disconnected', reason: 'requested' });
  }

  requestStatus(): void {
    if (!this.connected || this.statusStalled) return;
    this.clock.setTimeout(() => {
      if (this.connected && !this.statusStalled)
        this.emit({ type: 'status', status: this.snapshot() });
    }, 1);
  }

  feedHold(): void {
    if (!this.connected) return;
    if (this.activeState === 'Jog' || this.activeState === 'Run') {
      this.pauseMotion();
      this.activeState = 'Hold';
    }
  }

  cycleStart(): void {
    if (!this.connected || this.activeState !== 'Hold') return;
    if (this.motion) {
      this.activeState = 'Jog';
      this.resumeMotion();
    } else {
      this.activeState = 'Idle';
    }
  }

  jogCancel(): void {
    if (!this.connected) return;
    if (this.activeState === 'Jog' || (this.activeState === 'Hold' && this.motion)) {
      this.pauseMotion();
      this.motion = null;
      this.activeState = 'Idle';
    }
  }

  softReset(): void {
    if (!this.connected) return;
    // Like GRBL: a reset after a feed hold came to rest keeps the position.
    const wasMoving =
      this.activeState !== 'Hold' && (this.motion !== null || this.pendingHome !== null);
    this.stopEverything(new AdapterCommandError('Soft reset', 'reset'));
    // GRBL: reset during motion loses position -> ALARM 3.
    this.activeState = wasMoving ? 'Alarm' : 'Idle';
    this.emit({ type: 'reset' });
    if (wasMoving) this.emit({ type: 'alarm', code: 3, message: 'Reset while in motion' });
  }

  feedOverride(step: FeedOverrideStep): void {
    const delta = { reset: 0, 'coarse+': 10, 'coarse-': -10, 'fine+': 1, 'fine-': -1 }[step];
    this.feedOverridePercent =
      step === 'reset' ? 100 : Math.min(200, Math.max(10, this.feedOverridePercent + delta));
  }

  async home(): Promise<void> {
    this.requireConnected();
    if (!this.profile.homing.enabled) {
      throw new AdapterCommandError('Homing not enabled', 'error', 5);
    }
    if (this.activeState !== 'Idle' && this.activeState !== 'Alarm') {
      throw new AdapterCommandError('Not idle', 'error', 8);
    }
    this.activeState = 'Home';
    return new Promise((resolve, reject) => {
      const timer = this.clock.setTimeout(() => {
        for (const axis of homingAxes(this.profile)) {
          this.mpos[axisKey(axis)] = homedMachinePosition(this.profile, axis);
        }
        this.activeState = 'Idle';
        this.pendingHome = null;
        resolve();
      }, this.homingDurationMs);
      this.pendingHome = { resolve, reject, timer };
    });
  }

  async unlock(): Promise<void> {
    this.requireConnected();
    if (this.activeState === 'Alarm') this.activeState = 'Idle';
    this.emit({ type: 'message', text: 'Caution: Unlocked' });
  }

  async jog(request: JogRequest): Promise<void> {
    this.requireConnected();
    if (this.activeState !== 'Idle' && this.activeState !== 'Jog') {
      throw new AdapterCommandError('Jog not allowed in current state', 'error', 8);
    }
    const from = this.currentPosition();
    const to = { ...from };
    for (const axis of AXES) {
      const target = request.machineTarget?.[axis];
      if (target !== undefined) to[axisKey(axis)] = target;
      else to[axisKey(axis)] += request.distance?.[axis] ?? 0;
    }
    const length = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
    this.pauseMotion();
    this.motion = {
      from,
      to,
      durationMs: (length / request.feedRateMmPerMin) * 60_000,
      elapsedMs: 0,
      startedAt: this.clock.now(),
      timer: null,
    };
    this.activeState = 'Jog';
    this.resumeMotion();
  }

  async setWorkOffset(request: WorkOffsetRequest): Promise<void> {
    this.requireConnected();
    if (request.wcs !== 'G54')
      throw new AdapterCommandError('Fake adapter supports G54 only', 'error');
    for (const axis of AXES) {
      const value = request.values[axis];
      if (value === undefined) continue;
      this.wco[axisKey(axis)] =
        request.mode === 'machine' ? value : this.mpos[axisKey(axis)] - value;
    }
  }

  async readSettings(): Promise<GrblSettings> {
    this.requireConnected();
    return Object.fromEntries(
      Object.entries(this.profile.grblSettings).map(([k, v]) => [Number(k), v]),
    );
  }

  async sendLine(line: string): Promise<string[]> {
    this.requireConnected();
    if (line === '$$') {
      return Object.entries(this.profile.grblSettings).map(([k, v]) => `$${k}=${v}`);
    }
    return [];
  }

  /** The fake has no touch plate: probing always "touches" 5 mm below the current position. */
  async probe(request: ProbeRequest): Promise<ProbeCycleResult> {
    this.requireConnected();
    const position = { ...this.mpos, z: this.mpos.z + Math.max(request.travelMm, -5) };
    this.mpos = { ...position };
    return { position };
  }

  /** Not modelled by the fake; use SimulatedMachineAdapter for program execution. */
  async stream(_program: readonly string[]): Promise<void> {
    throw new AdapterCommandError('Streaming is not supported by the fake adapter', 'error', 20);
  }

  // ---- failure injection ------------------------------------------------------------------

  injectConnectionLoss(message = 'USB cable unplugged'): void {
    this.stopEverything(new AdapterCommandError('Connection lost', 'disconnected'));
    this.connected = false;
    this.emit({ type: 'disconnected', reason: 'lost', message });
  }

  injectAlarm(code: number, message: string): void {
    this.stopEverything(new AdapterCommandError(message, 'alarm', code));
    this.activeState = 'Alarm';
    this.emit({ type: 'alarm', code, message });
  }

  stallStatusReports(stalled: boolean): void {
    this.statusStalled = stalled;
  }

  get machinePosition(): Vec3 {
    return this.currentPosition();
  }

  // ---- internals --------------------------------------------------------------------------

  private snapshot(): MachineStatus {
    return {
      activeState: this.activeState,
      ...(this.activeState === 'Hold' ? { subState: 0 } : {}),
      mpos: this.currentPosition(),
      wco: { ...this.wco },
      feedRate: 0,
      spindleSpeed: 0,
      overrides: { feed: this.feedOverridePercent, rapid: 100, spindle: 100 },
      pins: { limitX: false, limitY: false, limitZ: false, probe: false },
    };
  }

  private currentPosition(): Vec3 {
    const m = this.motion;
    if (!m) return { ...this.mpos };
    const running = m.timer !== null ? this.clock.now() - m.startedAt : 0;
    const t = m.durationMs === 0 ? 1 : Math.min(1, (m.elapsedMs + running) / m.durationMs);
    return {
      x: m.from.x + (m.to.x - m.from.x) * t,
      y: m.from.y + (m.to.y - m.from.y) * t,
      z: m.from.z + (m.to.z - m.from.z) * t,
    };
  }

  private pauseMotion(): void {
    const m = this.motion;
    if (!m || m.timer === null) return;
    this.mpos = this.currentPosition();
    m.elapsedMs += this.clock.now() - m.startedAt;
    this.clock.clearTimeout(m.timer);
    m.timer = null;
  }

  private resumeMotion(): void {
    const m = this.motion;
    if (!m) return;
    m.startedAt = this.clock.now();
    m.timer = this.clock.setTimeout(
      () => {
        this.mpos = { ...m.to };
        this.motion = null;
        if (this.activeState === 'Jog') this.activeState = 'Idle';
      },
      Math.max(0, m.durationMs - m.elapsedMs),
    );
  }

  private stopEverything(reason: Error): void {
    this.pauseMotion();
    this.motion = null;
    if (this.pendingHome) {
      this.clock.clearTimeout(this.pendingHome.timer);
      this.pendingHome.reject(reason);
      this.pendingHome = null;
    }
  }

  private requireConnected(): void {
    if (!this.connected) throw new AdapterCommandError('Not connected', 'not-connected');
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => this.clock.setTimeout(resolve, ms));
  }

  private emit(event: AdapterEvent): void {
    for (const l of this.listeners) l(event);
  }
}
