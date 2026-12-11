import {
  interpret,
  type ModalState,
  DEFAULT_MODAL_STATE,
  type WorkCoordinateSystem,
} from '@envisix/gcode';
import {
  AdapterCommandError,
  type AdapterEvent,
  type AdapterListener,
  type FeedOverrideStep,
  type GrblActiveState,
  type GrblSettings,
  type JogRequest,
  type MachineAdapter,
  type MachineStatus,
  type ProbeCycleResult,
  type ProbeRequest,
  type SimulationClock,
  type TimerHandle,
  type Unsubscribe,
  type WorkOffsetRequest,
} from '@envisix/machine-core';
import {
  AXES,
  axisKey,
  homedMachinePosition,
  homingAxes,
  type Axis,
  type MachineProfile,
  type Vec3,
} from '@envisix/shared';
import { StockHeightmap, type StockPlacement } from './heightmap.ts';

/**
 * Simulated probe (touch plate). Only `thicknessMm` set: the plate is always under the tool, which
 * is what an operator does with a loose Z plate. With a footprint and a fixed placement the contact
 * follows the real geometry: no contact when the tool is not over the plate (probe miss).
 */
export interface SimProbe {
  /** Height of the contact face above the surface the probe rests on. */
  thicknessMm: number;
  /**
   * Total height of the probe body (side faces reach this far down from the top). Corner plates
   * reach below the stock top with their lips. Defaults to `thicknessMm`.
   */
  heightMm?: number;
  footprint?:
    { kind: 'circle'; radiusMm: number } | { kind: 'rect'; widthMm: number; lengthMm: number };
  placement?:
    | { mode: 'under-tool' }
    | {
        mode: 'fixed';
        /** Centre in the physical frame. */
        x: number;
        y: number;
        rotationDeg: number;
        /** What the probe rests on: the stock surface under its centre, or the machine table. */
        base: 'stock' | 'table';
      };
}

/** Spoilboard (Opferplatte) on the table, with the operator's cut-through allowance. */
export interface SimSpoilboard {
  thicknessMm: number;
  cutThroughAllowanceMm: number;
}

/** Simulated tool geometry. `lengthOffsetMm` shifts the tip relative to the reference tool. */
export interface SimTool {
  diameterMm: number;
  lengthOffsetMm: number;
  /** V-bit included angle; the tool is a cone (with a flat tip) instead of a flat end mill. */
  angleDeg?: number;
  tipDiameterMm?: number;
}

export interface SimulatedMachineOptions {
  profile: MachineProfile;
  clock: SimulationClock;
  /** Physical position at power-up (homed frame). GRBL reports 0,0,0 here. */
  powerOnPosition?: Vec3;
  stock?: StockPlacement | null;
  /** Height of the bare machine table in the physical frame. */
  tableZ?: number;
  /** Spoilboard lying on the whole table; the stock rests on it. null = none. */
  spoilboard?: SimSpoilboard | null;
  /** Virtual touch plate, placed on the surface under the tool when probing. null = none. */
  touchPlate?: SimProbe | null;
  tool?: SimTool;
  connectDelayMs?: number;
  statusLatencyMs?: number;
  heightmapResolutionMm?: number;
}

export type SimWarningKind =
  | 'rapid-through-material'
  | 'cut-below-stock'
  | 'cut-into-spoilboard'
  | 'spoilboard-too-deep'
  | 'table-collision'
  | 'mechanical-limit'
  | 'cut-outside-stock';

export interface SimWarning {
  kind: SimWarningKind;
  message: string;
  line: number | null;
  at: number;
}

export type SimFailure =
  | { kind: 'connection-loss' }
  | { kind: 'stall-status'; stalled: boolean }
  | { kind: 'limit-switch'; axis: 'X' | 'Y' }
  | { kind: 'probe-miss'; enabled: boolean }
  | { kind: 'homing-failure'; enabled: boolean };

type BlockSource = 'jog' | 'program' | 'probe';

interface Block {
  kind: 'rapid' | 'feed' | 'dwell';
  /** GRBL machine coordinates. */
  from: Vec3;
  to: Vec3;
  feed: number | null;
  dwellMs?: number;
  source: BlockSource;
  line: number | null;
}

interface ActiveBlock {
  block: Block;
  durationMs: number;
  elapsedMs: number;
  startedAt: number;
  timer: TimerHandle | null;
}

interface HomingStage {
  from: Vec3;
  to: Vec3;
  durationMs: number;
  axisMmPerMs: number;
  /** Per axis, mm/ms²; 0 = no acceleration (debounce pauses). */
  accelMmPerMs2: Vec3;
  /** Ends on the switch: GRBL stops at once, without slowing down. */
  stopsOnSwitch: boolean;
}

/** Time to travel `d` mm from rest at most `v` mm/ms with `a` mm/ms²; `abrupt` = no slowing down. */
function travelMs(d: number, v: number, a: number, abrupt: boolean): number {
  if (d <= 0) return 0;
  if (a <= 0) return d / v;
  const ramp = (v * v) / (2 * a);
  if (abrupt) return d <= ramp ? Math.sqrt((2 * d) / a) : (d - ramp) / v + v / a;
  return d <= 2 * ramp ? 2 * Math.sqrt(d / a) : (d - 2 * ramp) / v + (2 * v) / a;
}

/** Distance covered after `t` ms of such a move (see travelMs). */
function travelledMm(t: number, d: number, v: number, a: number, abrupt: boolean): number {
  if (d <= 0) return 0;
  if (a <= 0) return Math.min(d, t * v);
  const total = travelMs(d, v, a, abrupt);
  if (t >= total) return d;
  // Top speed reached (trapezoid) or not (triangle).
  const top = abrupt ? Math.min(v, Math.sqrt(2 * a * d)) : Math.min(v, Math.sqrt(a * d));
  const tUp = top / a;
  if (t <= tUp) return 0.5 * a * t * t;
  const up = 0.5 * a * tUp * tUp;
  const tDown = abrupt ? 0 : tUp;
  const cruiseMs = total - tUp - tDown;
  if (t <= tUp + cruiseMs) return up + (t - tUp) * top;
  const s = t - tUp - cruiseMs;
  return up + cruiseMs * top + top * s - 0.5 * a * s * s;
}

interface StreamJob {
  lines: readonly string[];
  next: number;
  completed: number;
  resolve: () => void;
  reject: (err: Error) => void;
  waitingForCycleStart: boolean;
}

const STEP_EPS = 1e-6;
const ZERO: Vec3 = { x: 0, y: 0, z: 0 };
const WCS_LIST: WorkCoordinateSystem[] = ['G54', 'G55', 'G56', 'G57', 'G58', 'G59'];
const add = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const lerp = (a: Vec3, b: Vec3, t: number): Vec3 => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
  z: a.z + (b.z - a.z) * t,
});
const length = (v: Vec3) => Math.hypot(v.x, v.y, v.z);

/** Default stock for the target machine: 235 × 145 × 19 mm board, front-left corner near home. */
export function defaultStockPlacement(size = { x: 235, y: 145, z: 19 }): StockPlacement {
  return { origin: { x: -255, y: -290, z: -90 }, size, material: 'wood' };
}

/**
 * Digital twin of a GRBL 1.1 three-axis router. Reproduces the target machine's limitations:
 * GRBL reports 0,0,0 at power-up (position unknown), only X/Y can be homed, hard limit switches
 * exist only at the homing ends, Z has no switch and stalls (loses steps) at its mechanical end,
 * the spindle is manual (M3/M5 have no effect), and soft limits follow `$20`.
 */
export class SimulatedMachineAdapter implements MachineAdapter {
  readonly kind = 'simulation' as const;
  readonly description: string;

  private readonly profile: MachineProfile;
  private readonly clock: SimulationClock;
  private readonly listeners = new Set<AdapterListener>();
  private readonly connectDelayMs: number;
  private readonly statusLatencyMs: number;
  private readonly tableZ: number;
  private settings: Record<number, number>;

  private connected = false;
  private activeState: GrblActiveState = 'Idle';
  private grbl: Vec3 = { ...ZERO };
  /** physical = grbl + offset; changes on power-up, homing and lost steps. */
  private offset: Vec3;
  private readonly wcoTable = new Map<WorkCoordinateSystem, Vec3>();
  private modal: ModalState = { ...DEFAULT_MODAL_STATE };
  private feedOv = 100;
  private rapidOv = 100;
  private queue: Block[] = [];
  private active: ActiveBlock | null = null;
  private lastDirection: Vec3 | null = null;
  private streamJob: StreamJob | null = null;
  private pendingHome: {
    resolve: () => void;
    reject: (e: Error) => void;
    timer: TimerHandle;
    startedAt: number;
    stages: HomingStage[];
  } | null = null;
  private pendingProbe: {
    resolve: (r: ProbeCycleResult) => void;
    reject: (e: Error) => void;
  } | null = null;
  /** Where the running probe cycle touches: tip coordinate on the probed axis (physical frame). */
  private probeContact: { key: 'x' | 'y' | 'z'; value: number } | null = null;
  private lastProbe: Vec3 | null = null;
  private homedThisSession = false;

  private tool: SimTool;
  private spoilboard: SimSpoilboard | null;
  private touchPlate: SimProbe | null;
  private heightmap: StockHeightmap | null;
  private readonly heightmapResolution: number;
  private lastTip: Vec3;
  private readonly warnings: SimWarning[] = [];

  private statusStalled = false;
  private probeMiss = false;
  private homingFailure = false;

  constructor(options: SimulatedMachineOptions) {
    this.profile = options.profile;
    this.clock = options.clock;
    this.description = `Simulated ${options.profile.name}`;
    this.connectDelayMs = options.connectDelayMs ?? 300;
    this.statusLatencyMs = options.statusLatencyMs ?? 5;
    this.tableZ = options.tableZ ?? -90;
    this.settings = Object.fromEntries(
      Object.entries(options.profile.grblSettings).map(([k, v]) => [Number(k), v]),
    );
    this.offset = { ...(options.powerOnPosition ?? { x: -120, y: -150, z: -20 }) };
    this.tool = options.tool ?? { diameterMm: 3, lengthOffsetMm: 0 };
    this.spoilboard = options.spoilboard ? { ...options.spoilboard } : null;
    this.touchPlate =
      options.touchPlate === undefined
        ? this.profile.probe.available
          ? { thicknessMm: this.profile.probe.touchPlateThicknessMm ?? 10 }
          : null
        : options.touchPlate;
    this.heightmapResolution = options.heightmapResolutionMm ?? 0.5;
    const stock = options.stock === undefined ? defaultStockPlacement() : options.stock;
    this.heightmap = stock ? new StockHeightmap(stock, this.heightmapResolution) : null;
    for (const w of WCS_LIST) this.wcoTable.set(w, { ...ZERO });
    this.lastTip = this.tipPosition();
  }

  // ---- MachineAdapter: lifecycle ----------------------------------------------------------

  subscribe(listener: AdapterListener): Unsubscribe {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async connect(): Promise<void> {
    if (this.connected) throw new AdapterCommandError('Already connected', 'error');
    await this.delay(this.connectDelayMs);
    this.connected = true;
    // Opening the port resets GRBL (DTR); with homing enabled it boots locked in Alarm.
    this.offset = this.physicalPosition();
    this.grbl = { ...ZERO };
    this.homedThisSession = false;
    this.resetController(false);
    this.emit({ type: 'connected', firmware: 'Grbl 1.1h [simulated]' });
  }

  async disconnect(): Promise<void> {
    this.abortAll(new AdapterCommandError('Disconnected', 'disconnected'));
    this.connected = false;
    this.emit({ type: 'disconnected', reason: 'requested' });
  }

  // ---- real-time commands -----------------------------------------------------------------

  requestStatus(): void {
    if (!this.connected || this.statusStalled) return;
    if (this.activeState !== 'Home') this.updateMaterial();
    this.clock.setTimeout(() => {
      if (this.connected && !this.statusStalled)
        this.emit({ type: 'status', status: this.statusReport() });
    }, this.statusLatencyMs);
  }

  feedHold(): void {
    if (!this.connected) return;
    if (this.activeState === 'Run' || this.activeState === 'Jog') {
      this.pauseActive();
      this.activeState = 'Hold';
    }
  }

  cycleStart(): void {
    if (!this.connected || this.activeState !== 'Hold') return;
    const jogging = this.active?.block.source === 'jog' || this.queue[0]?.source === 'jog';
    this.activeState = jogging ? 'Jog' : this.hasWork() ? 'Run' : 'Idle';
    if (this.streamJob?.waitingForCycleStart) {
      this.streamJob.waitingForCycleStart = false;
      this.activeState = 'Run';
      this.clock.setTimeout(() => this.feedStream(), 0);
    }
    this.resumeActive();
  }

  jogCancel(): void {
    if (!this.connected) return;
    const jogActive = this.active?.block.source === 'jog';
    if (this.activeState === 'Jog' || (this.activeState === 'Hold' && jogActive)) {
      this.pauseActive();
      this.commitActivePosition();
      this.active = null;
      this.queue = this.queue.filter((b) => b.source !== 'jog');
      this.activeState = 'Idle';
      this.updateMaterial();
    }
  }

  softReset(): void {
    if (!this.connected) return;
    // GRBL loses its position only when it is reset while the axes move; after a feed hold has
    // come to rest (Hold:0) the reset keeps it.
    const held = this.activeState === 'Hold';
    const moving =
      !held && (this.active !== null || this.queue.length > 0 || this.pendingHome !== null);
    this.resetController(moving);
  }

  feedOverride(step: FeedOverrideStep): void {
    const delta = { reset: 0, 'coarse+': 10, 'coarse-': -10, 'fine+': 1, 'fine-': -1 }[step];
    const before = this.feedOv;
    this.feedOv = step === 'reset' ? 100 : Math.min(200, Math.max(10, this.feedOv + delta));
    if (before !== this.feedOv && this.active && this.active.timer !== null) {
      // Re-plan the remainder of the active block at the new speed.
      this.pauseActive();
      const fraction = this.active.elapsedMs / this.active.durationMs;
      this.active.durationMs = this.blockDuration(this.active.block, false);
      this.active.elapsedMs = fraction * this.active.durationMs;
      this.resumeActive();
    }
  }

  // ---- queued commands --------------------------------------------------------------------

  async home(): Promise<void> {
    this.requireConnected();
    if (!this.profile.homing.enabled || this.settings[22] !== 1) {
      throw new AdapterCommandError('Homing not enabled', 'error', 5);
    }
    if (this.activeState !== 'Idle' && this.activeState !== 'Alarm') {
      throw new AdapterCommandError('Not idle', 'error', 8);
    }
    this.activeState = 'Home';
    const axes = homingAxes(this.profile);
    const physical = this.physicalPosition();
    const switches = { ...physical };
    const pullOff = { ...physical };
    let missingSwitch = axes.length === 0;
    for (const axis of axes) {
      const target = this.switchPosition(axis);
      if (target === null) {
        missingSwitch = true;
        continue;
      }
      const k = axisKey(axis);
      switches[k] = target;
      pullOff[k] = homedMachinePosition(this.profile, axis);
    }
    const seek = this.profile.homing.seekRateMmPerMin;
    const locate = this.profile.homing.feedRateMmPerMin;
    const debounceMs = this.settingOr(26, 250);
    // GRBL 1.1 limits_go_home: each axis moves at the homing rate with its acceleration ($120,
    // $121) and stops at once when its switch closes; after every phase it waits $26.
    const accel = { x: 0, y: 0, z: 0 } as Vec3;
    for (const axis of axes) {
      accel[axisKey(axis)] = this.profile.axes[axis].accelerationMmPerS2 / 1_000_000;
    }
    const stage = (from: Vec3, to: Vec3, rate: number, stopsOnSwitch: boolean): HomingStage => {
      const axisMmPerMs = rate / 60_000;
      const distances = sub(to, from);
      const durationMs = Math.max(
        ...axes.map((axis) => {
          const k = axisKey(axis);
          return travelMs(Math.abs(distances[k]), axisMmPerMs, accel[k], stopsOnSwitch);
        }),
        0,
      );
      return { from, to, durationMs, axisMmPerMs, accelMmPerMs2: accel, stopsOnSwitch };
    };
    const pause = (at: Vec3): HomingStage => ({
      from: at,
      to: at,
      durationMs: debounceMs,
      axisMmPerMs: 0,
      accelMmPerMs2: { x: 0, y: 0, z: 0 },
      stopsOnSwitch: false,
    });
    const stages = [
      stage(physical, switches, seek, true),
      pause(switches),
      stage(switches, pullOff, seek, false),
      pause(pullOff),
      stage(pullOff, switches, locate, true),
      pause(switches),
      stage(switches, pullOff, seek, false),
      pause(pullOff),
    ];
    const durationMs = stages.reduce((total, phase) => total + phase.durationMs, 0);
    const startedAt = this.clock.now();

    return new Promise((resolve, reject) => {
      const timer = this.clock.setTimeout(() => {
        this.grbl = this.currentGrbl();
        this.pendingHome = null;
        if (missingSwitch || this.homingFailure) {
          this.homedThisSession = false;
          this.raiseAlarm(9, 'Homing fail. Could not find limit switch within search distance');
          reject(new AdapterCommandError('Homing failed (ALARM 9)', 'alarm', 9));
          return;
        }
        for (const axis of axes) {
          const k = axisKey(axis);
          const homed = homedMachinePosition(this.profile, axis);
          this.grbl[k] = homed;
          this.offset[k] = 0;
        }
        this.homedThisSession = true;
        this.activeState = 'Idle';
        this.lastTip = this.tipPosition();
        resolve();
      }, durationMs);
      this.pendingHome = { resolve, reject, timer, startedAt, stages };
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
    const from = this.plannedEnd();
    const to = { ...from };
    for (const axis of AXES) {
      const k = axisKey(axis);
      const target = request.machineTarget?.[axis];
      if (target !== undefined) to[k] = target;
      else to[k] += request.distance?.[axis] ?? 0;
    }
    if (this.softLimitsEnabled() && !this.withinSoftLimits(to)) {
      // GRBL rejects jogs beyond soft limits with error:15 without alarm.
      throw new AdapterCommandError('Jog target exceeds machine travel', 'error', 15);
    }
    this.enqueue({
      kind: 'feed',
      from,
      to,
      feed: request.feedRateMmPerMin,
      source: 'jog',
      line: null,
    });
    if (this.activeState === 'Idle') this.activeState = 'Jog';
  }

  async setWorkOffset(request: WorkOffsetRequest): Promise<void> {
    this.requireConnected();
    this.requireIdleish();
    const current = { ...(this.wcoTable.get(request.wcs) ?? ZERO) };
    for (const axis of AXES) {
      const value = request.values[axis];
      if (value === undefined) continue;
      // 'machine': the origin lies at that machine coordinate; otherwise the current position
      // gets that work coordinate.
      current[axisKey(axis)] =
        request.mode === 'machine' ? value : this.grbl[axisKey(axis)] - value;
    }
    this.wcoTable.set(request.wcs, current);
  }

  async readSettings(): Promise<GrblSettings> {
    this.requireConnected();
    return { ...this.settings };
  }

  async sendLine(line: string): Promise<string[]> {
    this.requireConnected();
    const text = line.trim();
    const upper = text.toUpperCase();
    if (upper === '$$') return Object.entries(this.settings).map(([k, v]) => `$${k}=${v}`);
    if (upper === '$#') {
      return [
        ...WCS_LIST.map((w) => `[${w}:${this.fmt(this.wcoTable.get(w) ?? ZERO)}]`),
        `[PRB:${this.fmt(this.lastProbe ?? ZERO)}:${this.lastProbe ? 1 : 0}]`,
      ];
    }
    if (upper === '$G') return [`[GC:${this.modalString()}]`];
    if (upper === '$I') return ['[VER:1.1h.20190825:SIM]', '[OPT:V,15,128]'];
    if (upper === '$X') {
      await this.unlock();
      return [];
    }
    if (upper === '$H') {
      await this.home();
      return [];
    }
    const setting = /^\$(\d+)=([-+]?\d*\.?\d+)$/.exec(text);
    if (setting) {
      this.requireIdleish();
      this.settings[Number(setting[1])] = Number(setting[2]);
      return [];
    }
    if (upper.startsWith('$J=')) {
      throw new AdapterCommandError('Use the jog controls for jogging', 'error', 20);
    }
    if (upper.startsWith('$'))
      throw new AdapterCommandError(`Unsupported command ${text}`, 'error', 3);
    // A single G-code line: same executor as streaming.
    this.requireIdleish();
    const blocks = this.blocksForLine(text, 1);
    for (const b of blocks) this.enqueue(b);
    if (blocks.length > 0) this.activeState = 'Run';
    return [];
  }

  /**
   * Line-level entry used by the GRBL emulator: plans one G-code line into the motion queue like
   * GRBL's planner (the `ok` comes back immediately; motion runs asynchronously).
   */
  acceptLine(line: string): void {
    this.requireConnected();
    if (this.activeState === 'Alarm')
      throw new AdapterCommandError('G-code locked out during alarm', 'error', 9);
    if (this.activeState === 'Jog' || this.activeState === 'Home') {
      throw new AdapterCommandError('G-code locked out during jog/homing', 'error', 9);
    }
    const blocks = this.blocksForLine(line, 0);
    for (const b of blocks) this.enqueue({ ...b, line: null });
    if (blocks.length > 0 && this.activeState === 'Idle') this.activeState = 'Run';
    if (this.pauseRequested) {
      this.pauseRequested = false;
      this.feedHold();
    }
  }

  get grblState(): GrblActiveState {
    return this.activeState;
  }

  async probe(request: ProbeRequest): Promise<ProbeCycleResult> {
    this.requireConnected();
    if (this.activeState !== 'Idle') throw new AdapterCommandError('Not idle', 'error', 8);
    if (!(request.feedRateMmPerMin > 0))
      throw new AdapterCommandError('Undefined feed rate', 'error', 22);
    const from = { ...this.grbl };
    const key = request.axis === 'X' ? 'x' : request.axis === 'Y' ? 'y' : 'z';
    const to = { ...from, [key]: from[key] + request.travelMm };
    const value =
      key === 'z'
        ? this.computeProbeContactZ()
        : this.computeProbeContactSide(key, request.travelMm > 0 ? 1 : -1);
    this.probeContact = value === null ? null : { key, value };
    this.activeState = 'Run';
    return new Promise((resolve, reject) => {
      this.pendingProbe = { resolve, reject };
      this.enqueue({
        kind: 'feed',
        from,
        to,
        feed: request.feedRateMmPerMin,
        source: 'probe',
        line: null,
      });
    });
  }

  stream(program: readonly string[]): Promise<void> {
    if (!this.connected)
      return Promise.reject(new AdapterCommandError('Not connected', 'not-connected'));
    if (this.activeState !== 'Idle' || this.streamJob) {
      return Promise.reject(new AdapterCommandError('Machine busy', 'error', 8));
    }
    return new Promise((resolve, reject) => {
      this.streamJob = {
        lines: program,
        next: 0,
        completed: 0,
        resolve,
        reject,
        waitingForCycleStart: false,
      };
      this.activeState = 'Run';
      this.emitProgress();
      this.feedStream();
    });
  }

  // ---- simulation-only API ----------------------------------------------------------------

  inject(failure: SimFailure): void {
    switch (failure.kind) {
      case 'connection-loss':
        this.abortAll(new AdapterCommandError('Connection lost', 'disconnected'));
        this.connected = false;
        this.emit({ type: 'disconnected', reason: 'lost', message: 'Simulated USB disconnect' });
        return;
      case 'stall-status':
        this.statusStalled = failure.stalled;
        return;
      case 'limit-switch':
        if (!this.connected) return;
        this.triggerHardLimit(failure.axis);
        return;
      case 'probe-miss':
        this.probeMiss = failure.enabled;
        return;
      case 'homing-failure':
        this.homingFailure = failure.enabled;
        return;
    }
  }

  /** Physical position in the homed frame (ground truth; GRBL may disagree). */
  physicalPosition(): Vec3 {
    return add(this.currentGrbl(), this.offset);
  }

  /**
   * physical − reported machine position. Changes at power-up, homing and when steps are lost at a
   * mechanical end; constant during normal motion.
   */
  physicalToMachineOffset(): Vec3 {
    return { ...this.offset };
  }

  tipPosition(): Vec3 {
    const p = this.physicalPosition();
    return { ...p, z: p.z - this.tool.lengthOffsetMm };
  }

  get stock(): StockHeightmap | null {
    return this.heightmap;
  }

  get tableHeight(): number {
    return this.tableZ;
  }

  /** Top of what lies on the table: the spoilboard surface, or the bare table. */
  get bedZ(): number {
    return this.tableZ + (this.spoilboard?.thicknessMm ?? 0);
  }

  get currentSpoilboard(): SimSpoilboard | null {
    return this.spoilboard ? { ...this.spoilboard } : null;
  }

  /** Lays a spoilboard on the table (or removes it). Place the stock on `bedZ` afterwards. */
  setSpoilboard(spoilboard: SimSpoilboard | null): void {
    this.spoilboard = spoilboard ? { ...spoilboard } : null;
  }

  setStock(placement: StockPlacement | null): void {
    this.heightmap = placement ? new StockHeightmap(placement, this.heightmapResolution) : null;
  }

  resetStock(): void {
    this.heightmap?.reset();
  }

  setTool(tool: SimTool): void {
    this.tool = { ...tool };
    this.lastTip = this.tipPosition();
  }

  get currentTool(): SimTool {
    return { ...this.tool };
  }

  setTouchPlate(plate: SimProbe | null): void {
    this.touchPlate = plate;
  }

  get virtualTouchPlate(): SimProbe | null {
    return this.touchPlate;
  }

  get isHomed(): boolean {
    return this.homedThisSession;
  }

  drainWarnings(): SimWarning[] {
    return this.warnings.splice(0);
  }

  /** Remaining virtual time of the active motion block, for single-step mode. */
  timeToNextBlockEnd(): number | null {
    const a = this.active;
    if (!a || a.timer === null) return null;
    return Math.max(0, a.durationMs - a.elapsedMs - (this.clock.now() - a.startedAt));
  }

  // ---- streaming --------------------------------------------------------------------------

  private feedStream(): void {
    const job = this.streamJob;
    if (!job || !this.connected || job.waitingForCycleStart) return;
    if (this.activeState === 'Hold' || this.activeState === 'Alarm') return;
    // GRBL-like look-ahead: keep a few lines' blocks queued.
    while (job.next < job.lines.length && this.queue.length < 16) {
      const lineNo = job.next + 1;
      const raw = job.lines[job.next] ?? '';
      job.next++;
      let blocks: Block[];
      try {
        blocks = this.blocksForLine(raw, lineNo);
      } catch (err) {
        const e =
          err instanceof AdapterCommandError
            ? err
            : new AdapterCommandError(String(err), 'error', 20);
        this.emit({ type: 'error', code: e.code ?? 20, message: `Line ${lineNo}: ${e.message}` });
        this.finishStream(e);
        return;
      }
      if (blocks.length === 0) {
        this.markLinesUpTo(lineNo);
        if (this.pauseRequested) {
          this.pauseRequested = false;
          this.pauseActive();
          this.activeState = 'Hold';
          job.waitingForCycleStart = true;
          return;
        }
        continue;
      }
      for (const b of blocks) this.enqueue(b);
    }
    if (job.next >= job.lines.length && !this.active && this.queue.length === 0) {
      this.markLinesUpTo(job.lines.length);
      this.finishStream(null);
    }
  }

  private pauseRequested = false;

  private markLinesUpTo(lineNo: number): void {
    const job = this.streamJob;
    if (!job || lineNo <= job.completed) return;
    job.completed = lineNo;
    this.emitProgress();
  }

  private emitProgress(): void {
    const job = this.streamJob;
    if (!job) return;
    const current =
      this.active?.block.line ?? (job.completed < job.lines.length ? job.completed + 1 : null);
    this.emit({
      type: 'streamProgress',
      progress: {
        totalLines: job.lines.length,
        completedLines: job.completed,
        currentLine: current,
      },
    });
  }

  private finishStream(error: Error | null): void {
    const job = this.streamJob;
    if (!job) return;
    this.streamJob = null;
    if (error) {
      job.reject(error);
    } else {
      if (this.activeState === 'Run') this.activeState = 'Idle';
      job.resolve();
    }
  }

  /** Converts one G-code line into motion blocks using the shared interpreter and modal state. */
  private blocksForLine(raw: string, lineNo: number): Block[] {
    const wco = this.wcoTable.get(this.modal.wcs) ?? ZERO;
    const startWork = sub(this.plannedEnd(), wco);
    const result = interpret([raw], {
      initialPosition: startWork,
      initialState: this.modal,
      arcToleranceMm: this.settingOr(12, 0.002) * 5,
    });
    const error = result.diagnostics.find((d) => d.severity === 'error');
    if (error) {
      const code = error.code === 'FEED_UNDEFINED' ? 22 : error.code === 'SYNTAX' ? 1 : 20;
      throw new AdapterCommandError(error.message, 'error', code);
    }
    if (result.toolChanges.length > 0) {
      throw new AdapterCommandError('M6 is not supported by GRBL', 'error', 20);
    }
    const parsedStop = /\bM0*([01])\b/i.test(raw.replace(/\(.*?\)|;.*/g, ''));
    this.modal = { ...result.finalState };
    const newWco = this.wcoTable.get(this.modal.wcs) ?? ZERO;
    const blocks: Block[] = result.segments.map((s) => ({
      kind: s.kind,
      from: add(s.from, newWco),
      to: add(s.to, newWco),
      feed: s.feed,
      source: 'program' as const,
      line: lineNo,
    }));
    const dwell = /\bG0*4\b/i.exec(raw) ? /P\s*([\d.]+)/i.exec(raw) : null;
    if (dwell?.[1]) {
      const end = this.plannedEnd();
      blocks.push({
        kind: 'dwell',
        from: end,
        to: end,
        feed: null,
        dwellMs: Number(dwell[1]) * 1000,
        source: 'program',
        line: lineNo,
      });
    }
    if (parsedStop && blocks.length === 0) this.pauseRequested = true;
    return blocks;
  }

  // ---- motion engine ----------------------------------------------------------------------

  private hasWork(): boolean {
    return this.active !== null || this.queue.length > 0;
  }

  /** Where GRBL's planner will be after all queued motion. */
  private plannedEnd(): Vec3 {
    const last = this.queue.at(-1) ?? this.active?.block;
    return last ? { ...last.to } : { ...this.grbl };
  }

  private enqueue(block: Block): void {
    this.queue.push(block);
    if (!this.active && this.activeState !== 'Hold') this.startNext();
  }

  private startNext(): void {
    const block = this.queue.shift();
    if (!block) {
      this.active = null;
      this.lastDirection = null;
      if (
        this.activeState === 'Jog' ||
        (this.activeState === 'Run' && !this.streamJob && !this.pendingProbe)
      ) {
        this.activeState = 'Idle';
      }
      if (this.streamJob) this.feedStream();
      return;
    }
    if (
      block.source === 'program' &&
      this.softLimitsEnabled() &&
      !this.withinSoftLimits(block.to)
    ) {
      this.raiseAlarm(2, 'Soft limit alarm');
      this.abortAll(new AdapterCommandError('Soft limit (ALARM 2)', 'alarm', 2));
      return;
    }
    const durationMs = this.blockDuration(block, true);
    this.active = { block, durationMs, elapsedMs: 0, startedAt: this.clock.now(), timer: null };
    if (block.source === 'jog') this.activeState = 'Jog';
    else if (this.activeState !== 'Hold') this.activeState = 'Run';
    this.resumeActive();
    if (this.streamJob) this.emitProgress();
  }

  private blockDuration(block: Block, newBlock: boolean): number {
    if (block.kind === 'dwell') return block.dwellMs ?? 0;
    const d = sub(block.to, block.from);
    const len = length(d);
    if (len < STEP_EPS) return 0;
    const u = { x: d.x / len, y: d.y / len, z: d.z / len };
    let maxRate = Infinity;
    let maxAccel = Infinity;
    for (const axis of AXES) {
      const c = Math.abs(u[axisKey(axis)]);
      if (c < 1e-9) continue;
      maxRate = Math.min(maxRate, this.profile.axes[axis].maxRateMmPerMin / c);
      maxAccel = Math.min(maxAccel, this.profile.axes[axis].accelerationMmPerS2 / c);
    }
    const rate =
      block.kind === 'rapid'
        ? (maxRate * this.rapidOv) / 100
        : Math.min(((block.feed ?? maxRate) * this.feedOv) / 100, maxRate);
    let ms = (len / rate) * 60_000;
    if (newBlock) {
      // Acceleration penalty only when the direction changes sharply (GRBL plans through corners).
      const prev = this.lastDirection;
      const dot = prev ? prev.x * u.x + prev.y * u.y + prev.z * u.z : -1;
      if (dot < 0.9) ms += (rate / 60 / maxAccel) * 1000;
      this.lastDirection = u;
    }
    return ms;
  }

  private currentGrbl(): Vec3 {
    if (this.pendingHome) {
      const { startedAt, stages } = this.pendingHome;
      let elapsed = this.clock.now() - startedAt;
      for (const { from, to, durationMs, axisMmPerMs, accelMmPerMs2, stopsOnSwitch } of stages) {
        if (elapsed < durationMs) {
          const position = { ...from };
          for (const axis of AXES) {
            const k = axisKey(axis);
            const delta = to[k] - from[k];
            position[k] +=
              Math.sign(delta) *
              travelledMm(elapsed, Math.abs(delta), axisMmPerMs, accelMmPerMs2[k], stopsOnSwitch);
          }
          return sub(position, this.offset);
        }
        elapsed -= durationMs;
      }
      const lastStage = stages.at(-1);
      return lastStage ? sub(lastStage.to, this.offset) : { ...this.grbl };
    }
    const a = this.active;
    if (!a) return { ...this.grbl };
    const running = a.timer !== null ? this.clock.now() - a.startedAt : 0;
    const t = a.durationMs <= 0 ? 1 : Math.min(1, (a.elapsedMs + running) / a.durationMs);
    return lerp(a.block.from, a.block.to, t);
  }

  private pauseActive(): void {
    const a = this.active;
    if (!a || a.timer === null) return;
    this.updateMaterial();
    a.elapsedMs += this.clock.now() - a.startedAt;
    this.clock.clearTimeout(a.timer);
    a.timer = null;
  }

  private resumeActive(): void {
    const a = this.active;
    if (!a || a.timer !== null) return;
    a.startedAt = this.clock.now();
    const remaining = Math.max(0, a.durationMs - a.elapsedMs);
    const event = this.firstEventDuring(a, remaining);
    a.timer = this.clock.setTimeout(
      () => {
        a.timer = null;
        a.elapsedMs = event ? event.atMs : a.durationMs;
        if (event) {
          this.grbl = lerp(
            a.block.from,
            a.block.to,
            a.durationMs <= 0 ? 1 : a.elapsedMs / a.durationMs,
          );
          this.updateMaterial();
          event.handle();
          return;
        }
        this.completeActive();
      },
      event ? event.atMs - a.elapsedMs : remaining,
    );
  }

  private commitActivePosition(): void {
    if (this.active) this.grbl = this.currentGrbl();
  }

  private completeActive(): void {
    const a = this.active;
    if (!a) return;
    this.grbl = { ...a.block.to };
    this.applyMechanicalStops(a.block.line);
    this.updateMaterial();
    this.active = null;
    if (a.block.source === 'probe') {
      // Travel exhausted without contact.
      const probe = this.pendingProbe;
      this.pendingProbe = null;
      this.queue = [];
      this.raiseAlarm(5, 'Probe fail. Probe did not contact the workpiece within travel');
      probe?.reject(new AdapterCommandError('Probe fail (ALARM 5)', 'alarm', 5));
      return;
    }
    if (a.block.line !== null && this.streamJob)
      this.markLinesUpTo(a.block.line - (this.queue[0]?.line === a.block.line ? 1 : 0));
    this.startNext();
  }

  /** Earliest limit-switch trigger or probe contact during the remaining part of a block. */
  private firstEventDuring(
    a: ActiveBlock,
    remainingMs: number,
  ): { atMs: number; handle: () => void } | null {
    if (a.block.kind === 'dwell' || a.durationMs <= 0) return null;
    const startT = a.elapsedMs / a.durationMs;
    const from = add(a.block.from, this.offset);
    const to = add(a.block.to, this.offset);
    const candidates: { t: number; handle: () => void }[] = [];

    if (this.settingOr(21, 0) === 1) {
      for (const axis of ['X', 'Y'] as const) {
        const sw = this.switchPosition(axis);
        if (sw === null) continue;
        const k = axisKey(axis);
        const t = crossing(from[k], to[k], sw, this.profile.axes[axis].homing.direction);
        if (t !== null && t > startT + 1e-9)
          candidates.push({ t, handle: () => this.triggerHardLimit(axis) });
      }
    }
    if (a.block.source === 'probe' && this.probeContact !== null) {
      const { key, value } = this.probeContact;
      const lift = key === 'z' ? this.tool.lengthOffsetMm : 0;
      const tipFrom = from[key] - lift;
      const tipTo = to[key] - lift;
      const reaches =
        tipTo < tipFrom ? tipTo <= value && tipFrom > value : tipTo >= value && tipFrom < value;
      if (reaches) {
        const t = (value - tipFrom) / (tipTo - tipFrom);
        if (t >= startT) candidates.push({ t, handle: () => this.probeTouched() });
      }
    }
    if (candidates.length === 0) return null;
    candidates.sort((p, q) => p.t - q.t);
    const first = candidates[0];
    if (!first) return null;
    const atMs = Math.min(a.durationMs, first.t * a.durationMs);
    if (atMs - a.elapsedMs > remainingMs + 1e-6) return null;
    return { atMs, handle: first.handle };
  }

  private probeTouched(): void {
    const probe = this.pendingProbe;
    this.pendingProbe = null;
    this.active = null;
    this.queue = [];
    this.lastProbe = { ...this.grbl };
    this.activeState = 'Idle';
    probe?.resolve({ position: { ...this.grbl } });
  }

  private computeProbeContactZ(): number | null {
    const plate = this.touchPlate;
    if (!plate || this.probeMiss) return null;
    const tip = this.tipPosition();
    const placement = plate.placement;
    if (!placement || placement.mode === 'under-tool' || !plate.footprint) {
      const surface =
        this.heightmap?.surfaceUnderTool(tip.x, tip.y, this.tool.diameterMm / 2) ?? null;
      return (surface ?? this.bedZ) + plate.thicknessMm;
    }
    if (!probeFootprintTouches(plate.footprint, placement, tip, this.contactRadius())) {
      return null; // not over the plate: the probe travels its full distance (alarm 5)
    }
    const base =
      placement.base === 'table'
        ? this.bedZ
        : (this.heightmap?.surfaceUnderTool(placement.x, placement.y, 0.5) ?? this.bedZ);
    return base + plate.thicknessMm;
  }

  /**
   * X/Y contact with a fixed rectangular probe (corner plates): the tool side meets the plate's
   * side face if the tool tip is between the plate's top and the bottom of its body (lips) and
   * the tool approaches from outside. Returns the tool-centre coordinate at contact.
   */
  private computeProbeContactSide(key: 'x' | 'y', direction: 1 | -1): number | null {
    const plate = this.touchPlate;
    const placement = plate?.placement;
    const footprint = plate?.footprint;
    if (!plate || this.probeMiss || placement?.mode !== 'fixed' || footprint?.kind !== 'rect') {
      return null;
    }
    if (Math.abs(placement.rotationDeg) > 1e-9) return null;
    const base =
      placement.base === 'table'
        ? this.bedZ
        : (this.heightmap?.surfaceUnderTool(placement.x, placement.y, 0.5) ?? this.bedZ);
    const top = base + plate.thicknessMm;
    const bottom = top - (plate.heightMm ?? plate.thicknessMm);
    const tip = this.tipPosition();
    if (!(tip.z < top && tip.z > bottom)) return null;
    const r = this.tool.diameterMm / 2;
    const half = { x: footprint.widthMm / 2, y: footprint.lengthMm / 2 };
    const centre = { x: placement.x, y: placement.y };
    const other = key === 'x' ? 'y' : 'x';
    if (Math.abs(tip[other] - centre[other]) > half[other] + r) return null;
    const contact = direction > 0 ? centre[key] - half[key] - r : centre[key] + half[key] + r;
    if (direction > 0 ? tip[key] > contact : tip[key] < contact) return null;
    return contact;
  }

  /** Radius of the tool's lowest face: the flat end, or the flat tip of a V-bit. */
  private contactRadius(): number {
    return this.tool.angleDeg
      ? Math.max(0.05, (this.tool.tipDiameterMm ?? 0) / 2)
      : this.tool.diameterMm / 2;
  }

  private triggerHardLimit(axis: 'X' | 'Y'): void {
    this.commitActivePosition();
    this.raiseAlarm(1, `Hard limit triggered (${axis}). Machine position is likely lost`);
    this.abortAll(new AdapterCommandError(`Hard limit ${axis} (ALARM 1)`, 'alarm', 1));
  }

  /** Clamps physical motion at mechanical ends; GRBL keeps counting steps (lost steps). */
  private applyMechanicalStops(line: number | null): void {
    const p = add(this.grbl, this.offset);
    for (const axis of AXES) {
      const k = axisKey(axis);
      const min = -this.profile.axes[axis].travelMm;
      const max = 0;
      const clamped = Math.min(max, Math.max(min, p[k]));
      if (Math.abs(clamped - p[k]) > 1e-6) {
        this.offset[k] += clamped - p[k];
        this.warn(
          'mechanical-limit',
          `${axis} hit its mechanical end; steps lost (${(p[k] - clamped).toFixed(2)} mm)`,
          line,
        );
      }
    }
  }

  // ---- material ---------------------------------------------------------------------------

  private updateMaterial(): void {
    const tip = this.tipPosition();
    const from = this.lastTip;
    this.lastTip = tip;
    const line = this.active?.block.line ?? null;
    const kind = this.active?.block.kind ?? 'feed';
    if (tip.z < this.tableZ - 1e-6) {
      this.warn(
        'table-collision',
        `Tool tip below the machine table (Z ${tip.z.toFixed(2)})`,
        line,
      );
    }
    const sb = this.spoilboard;
    if (sb && tip.z < this.bedZ - sb.cutThroughAllowanceMm - 1e-6 && tip.z >= this.tableZ - 1e-6) {
      this.warn(
        'spoilboard-too-deep',
        `Tool tip ${(this.bedZ - tip.z).toFixed(2)} mm into the spoilboard, deeper than the allowance (${sb.cutThroughAllowanceMm} mm)`,
        line,
      );
    }
    const hm = this.heightmap;
    if (!hm) return;
    if (Math.min(from.z, tip.z) >= hm.topZ) return;
    const { angleDeg, tipDiameterMm = 0 } = this.tool;
    const slope = angleDeg ? 1 / Math.tan(((angleDeg / 2) * Math.PI) / 180) : 0;
    const result = hm.carve(
      from,
      tip,
      this.tool.diameterMm / 2,
      angleDeg ? (d) => Math.max(0, d - tipDiameterMm / 2) * slope : undefined,
    );
    if (result.removedVolumeMm3 > 0 && kind === 'rapid') {
      this.warn('rapid-through-material', 'Rapid move through material', line);
    }
    if (result.belowStockBottom) {
      if (sb)
        this.warn('cut-into-spoilboard', 'Cut goes through the stock into the spoilboard', line);
      else this.warn('cut-below-stock', 'Cut goes through the stock bottom', line);
    }
  }

  private warn(kind: SimWarningKind, message: string, line: number | null): void {
    const last = this.warnings.at(-1);
    if (last && last.kind === kind && last.line === line) return;
    this.warnings.push({ kind, message, line, at: this.clock.now() });
    if (this.warnings.length > 200) this.warnings.shift();
    this.emit({
      type: 'message',
      text: `[SIM] ${message}${line !== null ? ` (line ${line})` : ''}`,
    });
  }

  // ---- controller state -------------------------------------------------------------------

  private resetController(alarmAfter: boolean): void {
    this.abortAll(new AdapterCommandError('Soft reset', 'reset'));
    this.modal = { ...DEFAULT_MODAL_STATE };
    this.feedOv = 100;
    this.rapidOv = 100;
    const homingLock = this.profile.homing.enabled && !this.homedThisSession;
    this.activeState = alarmAfter || homingLock ? 'Alarm' : 'Idle';
    this.emit({ type: 'reset' });
    if (alarmAfter) {
      this.emit({ type: 'alarm', code: 3, message: 'Reset while in motion. Position may be lost' });
      this.homedThisSession = false;
    } else if (homingLock) {
      this.emit({ type: 'message', text: "'$H'|'$X' to unlock" });
    }
  }

  private raiseAlarm(code: number, message: string): void {
    this.activeState = 'Alarm';
    if (code === 1 || code === 2 || code === 3) this.homedThisSession = false;
    this.emit({ type: 'alarm', code, message });
  }

  private abortAll(reason: Error): void {
    this.pauseActive();
    this.commitActivePosition();
    this.active = null;
    this.queue = [];
    this.pauseRequested = false;
    if (this.pendingHome) {
      this.grbl = this.currentGrbl();
      this.clock.clearTimeout(this.pendingHome.timer);
      this.pendingHome.reject(reason);
      this.pendingHome = null;
      this.lastTip = this.tipPosition();
    }
    if (this.pendingProbe) {
      this.pendingProbe.reject(reason);
      this.pendingProbe = null;
    }
    if (this.streamJob) this.finishStream(reason);
  }

  private statusReport(): MachineStatus {
    const mpos = this.currentGrbl();
    const phys = add(mpos, this.offset);
    const a = this.active;
    const feedRate =
      a && a.timer !== null && a.durationMs > 0
        ? (length(sub(a.block.to, a.block.from)) / a.durationMs) * 60_000
        : 0;
    const tip = this.tipPosition();
    const probeTouching =
      this.touchPlate !== null &&
      this.probeContact !== null &&
      Math.abs(tip[this.probeContact.key] - this.probeContact.value) < 0.01;
    return {
      activeState: this.activeState,
      ...(this.activeState === 'Hold' ? { subState: 0 } : {}),
      mpos,
      wco: { ...(this.wcoTable.get(this.modal.wcs) ?? ZERO) },
      feedRate,
      spindleSpeed: this.modal.spindle === 'M5' ? 0 : this.modal.spindleSpeed,
      overrides: { feed: this.feedOv, rapid: this.rapidOv, spindle: 100 },
      pins: {
        limitX: this.atSwitch('X', phys),
        limitY: this.atSwitch('Y', phys),
        limitZ: false,
        probe: probeTouching,
      },
      buffer: { plannerBlocksFree: Math.max(0, 15 - this.queue.length), rxBytesFree: 128 },
    };
  }

  private switchPosition(axis: Axis): number | null {
    const ax = this.profile.axes[axis];
    if (!ax.limitSwitch) return null;
    return ax.homing.direction === 'positive' ? 0 : -ax.travelMm;
  }

  private atSwitch(axis: Axis, physical: Vec3): boolean {
    const sw = this.switchPosition(axis);
    if (sw === null) return false;
    const v = physical[axisKey(axis)];
    return this.profile.axes[axis].homing.direction === 'positive'
      ? v >= sw - 1e-6
      : v <= sw + 1e-6;
  }

  private softLimitsEnabled(): boolean {
    return this.settingOr(20, 0) === 1 && this.homedThisSession;
  }

  private withinSoftLimits(p: Vec3): boolean {
    return AXES.every((axis) => {
      const v = p[axisKey(axis)];
      return v <= 1e-6 && v >= -this.profile.axes[axis].travelMm - 1e-6;
    });
  }

  private settingOr(id: number, fallback: number): number {
    return this.settings[id] ?? fallback;
  }

  private requireConnected(): void {
    if (!this.connected) throw new AdapterCommandError('Not connected', 'not-connected');
  }

  private requireIdleish(): void {
    if (this.activeState !== 'Idle' && this.activeState !== 'Alarm') {
      throw new AdapterCommandError('Not idle', 'error', 8);
    }
  }

  private modalString(): string {
    const m = this.modal;
    return [
      m.motion,
      m.wcs,
      m.plane,
      m.units,
      m.distance,
      m.feedMode,
      m.spindle,
      m.coolant,
      `T${m.tool ?? 0}`,
      `F${m.feed ?? 0}`,
      `S${m.spindleSpeed}`,
    ].join(' ');
  }

  private fmt(v: Vec3): string {
    return [v.x, v.y, v.z].map((n) => n.toFixed(3)).join(',');
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => this.clock.setTimeout(resolve, ms));
  }

  private emit(event: AdapterEvent): void {
    for (const l of this.listeners) l(event);
  }
}

/** Parameter t in (0,1] where a coordinate crosses a switch in its homing direction, else null. */
function crossing(
  from: number,
  to: number,
  sw: number,
  direction: 'positive' | 'negative',
): number | null {
  if (direction === 'positive') {
    if (from >= sw || to < sw) return null;
  } else if (from <= sw || to > sw) {
    return null;
  }
  return (sw - from) / (to - from);
}

/** Whether a tool face of radius `r` at (x, y) overlaps the probe's footprint seen from above. */
export function probeFootprintTouches(
  footprint: NonNullable<SimProbe['footprint']>,
  placement: Extract<NonNullable<SimProbe['placement']>, { mode: 'fixed' }>,
  point: { x: number; y: number },
  r: number,
): boolean {
  const a = (-placement.rotationDeg * Math.PI) / 180;
  const dx = point.x - placement.x;
  const dy = point.y - placement.y;
  const lx = dx * Math.cos(a) - dy * Math.sin(a);
  const ly = dx * Math.sin(a) + dy * Math.cos(a);
  if (footprint.kind === 'circle') return Math.hypot(lx, ly) <= footprint.radiusMm + r;
  const ox = Math.max(Math.abs(lx) - footprint.widthMm / 2, 0);
  const oy = Math.max(Math.abs(ly) - footprint.lengthMm / 2, 0);
  return ox * ox + oy * oy <= r * r;
}
