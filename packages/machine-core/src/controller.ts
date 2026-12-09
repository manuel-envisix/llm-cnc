import { createHash } from 'node:crypto';
import {
  AXES,
  axisKey,
  homingAxes,
  workingEnvelope,
  type Axis,
  type GrblSettings,
  type MachineProfile,
  type Vec3,
} from '@envisix/shared';
import { AdapterCommandError, type MachineAdapter } from './adapter.ts';
import type { Actor, AuditSink } from './audit.ts';
import type { SimulationClock, TimerHandle } from './clock.ts';
import { CommandRejectedError, type RejectionCode } from './errors.ts';
import {
  edgeAngleDeg,
  workCoordinateAtSideContact,
  workZAtContact,
  type ProbeDirection,
} from './probing.ts';
import {
  CLEARED_FLAGS,
  isCommandAllowed,
  NON_OPERATOR_COMMANDS,
  SAFETY_COMMANDS,
  stateFromStatus,
  type Activity,
  type MachineCommandName,
  type MachineState,
  type ReferenceFlags,
} from './state.ts';
import type {
  AdapterEvent,
  JogRequest,
  MachineStatus,
  StreamProgress,
  Unsubscribe,
  WorkCoordinateSystemId,
} from './types.ts';
import {
  CALIBRATION_EXTRA_MM,
  CALIBRATION_FEED_MAX_MM_PER_MIN,
  CALIBRATION_STEP_MAX_MM,
} from './types.ts';

export interface CommandContext {
  actor: Actor;
  /** Control lease token from `acquireControl`. Required for commands that can move the machine. */
  lease?: string;
}

export interface MachineSnapshot {
  /**
   * Feed override in percent as Envisix knows it: what it commanded last, or what GRBL reports once
   * it has settled. GRBL reports its override only now and then, so the reported value lags.
   */
  feedOverridePercent: number;
  state: MachineState;
  flags: ReferenceFlags;
  /** Derived READY predicate (docs/machine-state-model.md §2). */
  ready: boolean;
  notReadyReasons: string[];
  status: MachineStatus | null;
  /** Milliseconds since the last status report, null if none. */
  statusAgeMs: number | null;
  alarm: { code: number; message: string } | null;
  lastError: { code: number; message: string } | null;
  controlOwner: Actor | null;
  adapter: { kind: MachineAdapter['kind']; description: string };
  profileId: string;
  /** Identifiers of the current references; a new id is issued each time one is (re)established. */
  references: { workOffsetId: number | null; zReferenceId: number | null };
  installedToolId: string | null;
  /** Program currently streaming. */
  program: (StreamProgress & { programHash: string; approvalId: string }) | null;
  /** Hash of everything an execution approval is bound to (docs/safety.md §3). */
  executionContextKey: string;
}

/**
 * Proof of a valid local approval, issued by the approval service. The controller re-verifies the
 * program hash and execution context before streaming anything.
 */
export interface ExecutionGrant {
  approvalId: string;
  programHash: string;
  executionContextKey: string;
}

/** Tool length measurement on a fixed tool setter (B-05). */
export interface ToolLengthRequest {
  probeId: string;
  /** Centre of the tool setter, machine X/Y. */
  position: { x: number; y: number };
  feedRateMmPerMin: number;
  maxDistanceMm: number;
  retractMm: number;
}

export interface ToolLengthResult {
  /** reference: setter height recorded for the referenced tool; compensated: work Z restored. */
  mode: 'reference' | 'compensated';
  contactMachineZ: number;
  /** Work Z of the setter's contact face. */
  setterWorkZ: number;
  zReferenceId: number;
  /** compensated: the new tool's tip is this much lower (+) or higher (−) than the previous one. */
  lengthDeltaMm?: number;
  previousToolId?: string | null;
}

/** XYZ corner probing with a corner touch plate. */
export interface CornerProbeRequest {
  /** xyz: set X, Y and Z; xy: touch Z only for height, set X and Y; rotation: measure only. */
  operation: 'xyz' | 'xy' | 'rotation';
  /** Probing direction per axis (towards the plate's lip), see `cornerDirections`. */
  direction: { X: ProbeDirection; Y: ProbeDirection };
  toolRadiusMm: number;
  /** Effective (calibrated) offsets of the probe. */
  offsets: { xMm: number; yMm: number; zMm: number };
  /** Stock size, to keep the work origin at the front-left corner when probing other corners. */
  stock: { widthMm: number; depthMm: number };
  /** Physical plate size, only used to plan the moves around it. */
  plate: { widthMm: number; lengthMm: number; heightMm: number };
  feedRateMmPerMin: number;
  maxDistanceMm: number;
  retractMm: number;
}

export interface CornerProbeResult {
  /** Machine positions at each contact. */
  contacts: Partial<Record<Axis, Vec3>>;
  zReferenceId?: number | undefined;
  workOffsetId?: number | undefined;
  /** rotation: angle of the stock's Y edge from the machine X axis, degrees. */
  angleDeg?: number;
}

export interface ProbeZRequest {
  touchPlateThicknessMm: number;
  /** Maximum downward travel, mm. Default 30. */
  maxTravelMm?: number;
  /** Probe feed, mm/min. Default 50. */
  feedRateMmPerMin?: number;
  /** Retract after touching, mm. Default 5. */
  retractMm?: number;
}

/** SHA-256 over the program lines exactly as they will be streamed. */
export function programHash(program: readonly string[]): string {
  return createHash('sha256').update(program.join('\n')).digest('hex');
}

export interface MachineControllerOptions {
  adapter: MachineAdapter;
  profile: MachineProfile;
  clock: SimulationClock;
  audit?: AuditSink;
  /** Status poll period while connected. Default 200 ms. */
  statusIntervalMs?: number;
  /** Status older than this blocks execution. Default 1500 ms. */
  watchdogTimeoutMs?: number;
  /** Jog feed cap while X/Y are not homed (position unknown). Default 25 % of the slowest axis max rate. */
  unhomedJogFeedLimitMmPerMin?: number;
  /** Time between feed hold and soft reset during a software stop. Default 500 ms. */
  softStopSettleMs?: number;
}

type Listener = (snapshot: MachineSnapshot) => void;

/** After a feed override command, GRBL's report is ignored for this long (it lags the command). */
const FEED_OVERRIDE_SETTLE_MS = 3000;

/** Software stop resets after this long at the latest, also if the hold never reports complete. */
const SOFT_STOP_MAX_WAIT_MS = 5000;
const SOFT_STOP_POLL_MS = 100;

/** Console lines that only read state; anything else invalidates work references. */
const READ_ONLY_CONSOLE = /^\s*(\$\$|\$#|\$G|\$I|\$N|\$C|\?)\s*$/i;

/**
 * Deterministic machine control layer: owns the adapter, tracks state and reference flags,
 * enforces command legality, exclusive control and actor permissions, and serializes commands.
 */
/** Z probing touches twice: back off this far between the touches (mm). */
const PROBE_CHECK_BACKOFF_MM = 1;
/** The second touch may go this far below the first contact before it counts as a miss (mm). */
const PROBE_CHECK_EXTRA_MM = 1;
/** Both contacts must lie within this distance of each other (mm). */
const PROBE_AGREE_MM = 0.1;

export class MachineController {
  private readonly adapter: MachineAdapter;
  private readonly profile: MachineProfile;
  private readonly clock: SimulationClock;
  private readonly audit: AuditSink | undefined;
  private readonly statusIntervalMs: number;
  private readonly watchdogTimeoutMs: number;
  private readonly unhomedJogFeedLimit: number;
  private readonly softStopSettleMs: number;

  private state: MachineState = 'DISCONNECTED';
  private flags: ReferenceFlags = { ...CLEARED_FLAGS };
  private activity: Activity = 'none';
  private status: MachineStatus | null = null;
  private statusAt: number | null = null;
  private alarm: MachineSnapshot['alarm'] = null;
  private lastError: MachineSnapshot['lastError'] = null;
  /** Set by a soft reset issued at rest: GRBL keeps its position, so the references stay valid. */
  private keepReferencesAtReset = false;
  /** Feed override as commanded last, until GRBL's report has caught up (see the status event). */
  private feedOverrideTracked: number | null = null;
  private feedOverrideCommandAt = -Infinity;
  private xZeroed = false;
  private yZeroed = false;
  private activeWcs: WorkCoordinateSystemId = 'G54';
  private referenceSeq = 0;
  private workOffsetId: number | null = null;
  private zReferenceId: number | null = null;
  /** The last Z reference established on the workpiece (kept across tool changes). */
  private lastZReferenceId: number | null = null;
  /**
   * Tool setter reference (B-05): work Z of the setter's contact face, measured with a tool whose Z
   * was referenced on the workpiece. Valid while that reference lineage holds and position is kept.
   */
  private toolSetter: {
    probeId: string;
    workZ: number;
    zReferenceId: number;
    toolId: string | null;
  } | null = null;
  private installedToolId: string | null = null;
  private program: MachineSnapshot['program'] = null;

  private owner: { actor: Actor; token: string } | null = null;
  private leaseCounter = 0;
  private queue: Promise<unknown> = Promise.resolve();
  private poller: TimerHandle | null = null;
  private readonly listeners = new Set<Listener>();
  private readonly unsubscribeAdapter: Unsubscribe;

  constructor(options: MachineControllerOptions) {
    this.adapter = options.adapter;
    this.profile = options.profile;
    this.clock = options.clock;
    this.audit = options.audit;
    this.statusIntervalMs = options.statusIntervalMs ?? 200;
    this.watchdogTimeoutMs = options.watchdogTimeoutMs ?? 1500;
    this.softStopSettleMs = options.softStopSettleMs ?? 500;
    const slowest = Math.min(...AXES.map((a) => this.profile.axes[a].maxRateMmPerMin));
    this.unhomedJogFeedLimit = options.unhomedJogFeedLimitMmPerMin ?? slowest * 0.25;
    this.unsubscribeAdapter = this.adapter.subscribe((e) => this.onAdapterEvent(e));
  }

  // ---- observation ------------------------------------------------------------------------

  getSnapshot(): MachineSnapshot {
    const statusAgeMs = this.statusAt === null ? null : this.clock.now() - this.statusAt;
    return {
      state: this.state,
      flags: { ...this.flags },
      ready: this.isReady(),
      notReadyReasons: this.notReadyReasons(),
      status: this.status,
      statusAgeMs,
      alarm: this.alarm,
      lastError: this.lastError,
      controlOwner: this.owner?.actor ?? null,
      adapter: { kind: this.adapter.kind, description: this.adapter.description },
      profileId: this.profile.id,
      references: { workOffsetId: this.workOffsetId, zReferenceId: this.zReferenceId },
      installedToolId: this.installedToolId,
      program: this.program,
      executionContextKey: this.executionContextKey(),
      feedOverridePercent: this.currentFeedOverride(),
    };
  }

  /**
   * Key of the execution context an approval binds to: profile, adapter kind, active WCS and its
   * offset, reference ids and installed tool. Any change produces a different key.
   */
  executionContextKey(): string {
    const wco = this.status?.wco;
    const round = (v: number) => Math.round(v * 1000) / 1000;
    const payload = JSON.stringify({
      profile: this.profile.id,
      adapter: this.adapter.kind,
      wcs: this.activeWcs,
      wco: wco ? [round(wco.x), round(wco.y), round(wco.z)] : null,
      workOffsetId: this.workOffsetId,
      zReferenceId: this.zReferenceId,
      tool: this.installedToolId,
      // A changed travel (calibration) invalidates approvals.
      travel: AXES.map((a) => this.profile.axes[a].travelMm),
    });
    return createHash('sha256').update(payload).digest('hex').slice(0, 32);
  }

  subscribe(listener: Listener): Unsubscribe {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  isReady(): boolean {
    const f = this.flags;
    const homed = f.xyHomed || !this.profile.safety.requireHoming;
    return (
      this.state === 'IDLE' &&
      f.statusFresh &&
      homed &&
      f.zReferenced &&
      f.workOffsetValid &&
      this.alarm === null
    );
  }

  // ---- exclusive control ------------------------------------------------------------------

  acquireControl(actor: Actor): string {
    if (actor.kind !== 'operator' && actor.kind !== 'system') {
      this.reject(
        'connect',
        'FORBIDDEN_ACTOR',
        `${actor.kind} actors cannot take machine control`,
        actor,
      );
    }
    if (this.owner && this.owner.actor.id !== actor.id) {
      this.reject(
        'connect',
        'CONTROL_HELD',
        `Machine control is held by ${this.owner.actor.id}`,
        actor,
      );
    }
    const token = `lease-${++this.leaseCounter}`;
    this.owner = { actor, token };
    this.record(actor, 'control.acquire', 'accepted');
    this.emit();
    return token;
  }

  releaseControl(token: string): void {
    if (this.owner?.token !== token) return;
    this.record(this.owner.actor, 'control.release', 'accepted');
    this.owner = null;
    this.emit();
  }

  // ---- commands ---------------------------------------------------------------------------

  async connect(ctx: CommandContext): Promise<void> {
    this.authorize('connect', ctx);
    return this.serialize('connect', ctx, async () => {
      this.resetReferences();
      this.alarm = null;
      this.setState('CONNECTING');
      this.activity = 'connecting';
      try {
        await this.adapter.connect();
      } catch (err) {
        this.activity = 'none';
        this.setState('DISCONNECTED');
        throw err;
      }
      this.activity = 'none';
      if (this.state === 'CONNECTING') this.setState('CONNECTED_UNKNOWN');
      this.startPolling();
      this.adapter.requestStatus();
    });
  }

  async disconnect(ctx: CommandContext): Promise<void> {
    this.authorize('disconnect', ctx);
    return this.serialize('disconnect', ctx, async () => {
      this.stopPolling();
      await this.adapter.disconnect();
      this.resetReferences();
      this.setState('DISCONNECTED');
    });
  }

  async readSettings(ctx: CommandContext): Promise<GrblSettings> {
    this.authorize('readSettings', ctx);
    return this.serialize('readSettings', ctx, () => this.adapter.readSettings());
  }

  async home(ctx: CommandContext): Promise<void> {
    this.authorize('home', ctx);
    if (!this.profile.homing.enabled) {
      this.reject(
        'home',
        'INVALID_REQUEST',
        'Homing is disabled in the machine profile',
        ctx.actor,
      );
    }
    return this.serialize('home', ctx, async () => {
      this.activity = 'homing';
      this.resetReferences({ keepFresh: true });
      this.setState('HOMING');
      try {
        await this.adapter.home();
        this.flags.xyHomed =
          homingAxes(this.profile).includes('X') && homingAxes(this.profile).includes('Y');
        this.alarm = null;
      } finally {
        this.activity = 'none';
        this.adapter.requestStatus();
        this.emit();
      }
    });
  }

  async unlock(ctx: CommandContext): Promise<void> {
    this.authorize('unlock', ctx);
    return this.serialize('unlock', ctx, async () => {
      await this.adapter.unlock();
      this.alarm = null;
      this.resetReferences({ keepFresh: true });
      this.adapter.requestStatus();
      this.emit();
    });
  }

  async jog(ctx: CommandContext, request: JogRequest): Promise<void> {
    this.authorize('jog', ctx);
    if ((request.distance === undefined) === (request.machineTarget === undefined)) {
      this.reject('jog', 'INVALID_REQUEST', 'Give either distance or machineTarget', ctx.actor);
    }
    if (request.machineTarget && !this.flags.xyHomed) {
      this.reject(
        'jog',
        'INVALID_REQUEST',
        'Absolute machine jogs require X/Y homing (position unknown)',
        ctx.actor,
      );
    }
    const distance = this.jogDistance(request);
    const moving = AXES.filter((a) => Math.abs(distance[a] ?? 0) > 1e-9);
    if (moving.length === 0) {
      this.reject('jog', 'INVALID_REQUEST', 'Jog without distance', ctx.actor);
    }
    if (!(request.feedRateMmPerMin > 0)) {
      this.reject('jog', 'INVALID_REQUEST', 'Jog feed rate must be positive', ctx.actor);
    }
    if (request.calibration) this.checkCalibrationJog(request, distance, moving, ctx.actor);
    const feed = request.calibration
      ? Math.min(
          this.effectiveJogFeed(moving, request.feedRateMmPerMin),
          CALIBRATION_FEED_MAX_MM_PER_MIN,
        )
      : this.effectiveJogFeed(moving, request.feedRateMmPerMin);
    if (this.flags.xyHomed && this.status)
      this.checkJogEnvelope(distance, moving, ctx.actor, request.calibration === true);

    return this.serialize('jog', ctx, async () => {
      this.activity = 'jogging';
      try {
        await this.adapter.jog(
          request.machineTarget
            ? { machineTarget: request.machineTarget, feedRateMmPerMin: feed }
            : { distance, feedRateMmPerMin: feed },
        );
      } finally {
        this.activity = 'none';
      }
      // A jog moves the tool: the Z reference stays valid (same tool), work offsets stay valid.
      this.adapter.requestStatus();
    });
  }

  /** Feed a jog of these axes actually runs at (axis limits; slow before X/Y homing). */
  effectiveJogFeed(axes: readonly Axis[], requestedMmPerMin: number): number {
    let feed = Math.min(
      requestedMmPerMin,
      ...axes.map((a) => this.profile.axes[a].maxRateMmPerMin),
    );
    if (!this.flags.xyHomed) feed = Math.min(feed, this.unhomedJogFeedLimit);
    return feed;
  }

  jogCancel(ctx: CommandContext): void {
    this.authorize('jogCancel', ctx);
    this.adapter.jogCancel();
    this.record(ctx.actor, 'jogCancel', 'accepted');
  }

  /**
   * Sets the work zero of `axes` so that the current position reads `at` (default 0): touching an
   * edge with the tool, the tool centre is a tool radius away from the zero (Estlcam "Antasten").
   */
  async setWorkZero(
    ctx: CommandContext,
    axes: readonly Axis[],
    at: Partial<Record<Axis, number>> = {},
  ): Promise<void> {
    this.authorize('setWorkZero', ctx);
    if (axes.length === 0)
      this.reject('setWorkZero', 'INVALID_REQUEST', 'No axes given', ctx.actor);
    const values: Partial<Record<Axis, number>> = {};
    for (const a of axes) {
      const v = at[a] ?? 0;
      if (!Number.isFinite(v) || Math.abs(v) > 50) {
        this.reject('setWorkZero', 'INVALID_REQUEST', `Offset for ${a} out of range`, ctx.actor);
      }
      values[a] = v;
    }
    return this.serialize('setWorkZero', ctx, async () => {
      await this.adapter.setWorkOffset({ wcs: this.activeWcs, values });
      if (axes.includes('X'))
        this.xZeroed = this.flags.xyHomed || !this.profile.safety.requireHoming;
      if (axes.includes('Y'))
        this.yZeroed = this.flags.xyHomed || !this.profile.safety.requireHoming;
      this.flags.workOffsetValid = this.xZeroed && this.yZeroed;
      if (axes.includes('X') || axes.includes('Y')) {
        this.workOffsetId = this.flags.workOffsetValid ? ++this.referenceSeq : null;
      }
      if (axes.includes('Z')) {
        this.flags.zReferenced = true;
        this.zReferenceId = this.lastZReferenceId = ++this.referenceSeq;
      }
      this.adapter.requestStatus();
      this.emit();
    });
  }

  /**
   * Sets the X/Y work zero at saved machine coordinates, without moving: the operator's usual
   * zero after homing. Needs X/Y homed (the machine coordinates are only meaningful then) and an
   * idle machine. Z is not touched: it follows the tool, so it is referenced by touching off.
   */
  async restoreWorkZero(ctx: CommandContext, machine: { x: number; y: number }): Promise<void> {
    this.authorize('setWorkZero', ctx);
    if (!this.flags.xyHomed) {
      this.reject(
        'setWorkZero',
        'NOT_READY',
        'Home X/Y first: a saved zero is a machine position and means nothing before homing',
        ctx.actor,
      );
    }
    if (!Number.isFinite(machine.x) || !Number.isFinite(machine.y)) {
      this.reject('setWorkZero', 'INVALID_REQUEST', 'Invalid saved zero', ctx.actor);
    }
    const env = workingEnvelope(this.profile);
    if (
      machine.x < env.X.min ||
      machine.x > env.X.max ||
      machine.y < env.Y.min ||
      machine.y > env.Y.max
    ) {
      this.reject(
        'setWorkZero',
        'OUT_OF_ENVELOPE',
        `The saved zero (X ${machine.x}, Y ${machine.y}) lies outside the machine travel`,
        ctx.actor,
      );
    }
    return this.serialize(
      'setWorkZero',
      ctx,
      async () => {
        await this.adapter.setWorkOffset({
          wcs: this.activeWcs,
          values: { X: machine.x, Y: machine.y },
          mode: 'machine',
        });
        this.xZeroed = this.yZeroed = true;
        this.flags.workOffsetValid = true;
        this.workOffsetId = ++this.referenceSeq;
        this.adapter.requestStatus();
        this.emit();
      },
      { restoredMachineX: machine.x, restoredMachineY: machine.y },
    );
  }

  feedHold(ctx: CommandContext): void {
    this.authorize('feedHold', ctx);
    this.adapter.feedHold();
    this.record(ctx.actor, 'feedHold', 'accepted');
    // Ask for the new state now instead of waiting for the next poll (operator feedback).
    this.adapter.requestStatus();
  }

  resume(ctx: CommandContext): void {
    this.authorize('resume', ctx);
    this.adapter.cycleStart();
    this.record(ctx.actor, 'resume', 'accepted');
    this.adapter.requestStatus();
  }

  /**
   * Software stop: feed hold, then soft reset once the machine has come to rest (GRBL reports
   * the hold as complete; at least the settle time, at most SOFT_STOP_MAX_WAIT_MS). Reset at rest
   * keeps GRBL's position, so homing, work zero and the Z reference stay valid; a reset in motion
   * loses it (GRBL raises ALARM:3) and they are dropped. This is NOT an emergency stop.
   */
  softStop(ctx: CommandContext): void {
    this.authorize('softStop', ctx);
    this.adapter.feedHold();
    this.record(ctx.actor, 'softStop', 'accepted');
    this.adapter.requestStatus();
    const started = this.clock.now();
    const step = () => {
      if (this.state === 'DISCONNECTED' || this.state === 'CONNECTION_LOST') return;
      const waited = this.clock.now() - started;
      const settled = waited >= this.softStopSettleMs;
      if ((settled && this.atRest()) || waited >= SOFT_STOP_MAX_WAIT_MS) {
        this.resetNow();
        return;
      }
      this.adapter.requestStatus();
      this.clock.setTimeout(step, SOFT_STOP_POLL_MS);
    };
    this.clock.setTimeout(step, this.softStopSettleMs);
  }

  softReset(ctx: CommandContext): void {
    this.authorize('softReset', ctx);
    this.resetNow();
    this.record(ctx.actor, 'softReset', 'accepted');
  }

  /** The machine is standing still: idle, or a feed hold that has finished decelerating. */
  private atRest(): boolean {
    const status = this.status;
    if (!status || !this.flags.statusFresh) return false;
    return (
      status.activeState === 'Idle' ||
      (status.activeState === 'Hold' && (status.subState ?? 0) === 0)
    );
  }

  /** Soft reset; remembers whether the position survives it (see the 'reset' event). */
  private resetNow(): void {
    this.keepReferencesAtReset = this.atRest();
    this.adapter.softReset();
  }

  /** The feed override as Envisix knows it (see MachineSnapshot.feedOverridePercent). */
  private currentFeedOverride(): number {
    return this.feedOverrideTracked ?? this.status?.overrides?.feed ?? 100;
  }

  /**
   * Steps GRBL's feed override to `percent` (10–200 %, GRBL limits) from the value Envisix knows,
   * with the real-time steps of 10 % (coarse) and 1 % (fine) and no detour: the feed never dips to
   * 100 % on the way, which matters while a job runs. 100 % is an exact reset.
   */
  setFeedOverride(ctx: CommandContext, percent: number): void {
    this.authorize('feedOverride', ctx);
    if (!Number.isFinite(percent) || percent < 10 || percent > 200) {
      this.reject('feedOverride', 'INVALID_REQUEST', 'Feed override must be 10–200 %', ctx.actor);
    }
    const target = Math.round(percent);
    const from = this.currentFeedOverride();
    if (target === 100) {
      this.adapter.feedOverride('reset');
    } else {
      let delta = target - from;
      while (Math.abs(delta) >= 10) {
        this.adapter.feedOverride(delta > 0 ? 'coarse+' : 'coarse-');
        delta += delta > 0 ? -10 : 10;
      }
      while (delta !== 0) {
        this.adapter.feedOverride(delta > 0 ? 'fine+' : 'fine-');
        delta += delta > 0 ? -1 : 1;
      }
    }
    this.feedOverrideTracked = target;
    this.feedOverrideCommandAt = this.clock.now();
    this.record(ctx.actor, 'feedOverride', 'accepted', { percent: target, from });
    this.emit();
  }

  /** Raises or lowers the feed override by `deltaPercent` from the value Envisix knows. */
  adjustFeedOverride(ctx: CommandContext, deltaPercent: number): void {
    if (!Number.isFinite(deltaPercent) || deltaPercent === 0) {
      this.authorize('feedOverride', ctx);
      this.reject('feedOverride', 'INVALID_REQUEST', 'Give a change in percent', ctx.actor);
    }
    const target = Math.min(
      200,
      Math.max(10, this.currentFeedOverride() + Math.round(deltaPercent)),
    );
    this.setFeedOverride(ctx, target);
  }

  /** Local operator console. Non-query lines invalidate work references conservatively. */
  async console(ctx: CommandContext, line: string): Promise<string[]> {
    this.authorize('console', ctx);
    const trimmed = line.trim();
    if (trimmed === '') this.reject('console', 'INVALID_REQUEST', 'Empty console line', ctx.actor);
    return this.serialize(
      'console',
      ctx,
      async () => {
        const response = await this.adapter.sendLine(trimmed);
        if (!READ_ONLY_CONSOLE.test(trimmed)) {
          this.flags.zReferenced = false;
          this.flags.workOffsetValid = false;
          this.zReferenceId = this.workOffsetId = null;
          this.toolSetter = null;
          this.xZeroed = this.yZeroed = false;
          if (/^\s*\$H/i.test(trimmed)) this.flags.xyHomed = false;
          this.emit();
        }
        this.adapter.requestStatus();
        return response;
      },
      { line: trimmed },
    );
  }

  /** Marks the Z reference invalid, e.g. after the installed tool changed. */
  invalidateZReference(actor: Actor, reason: string): void {
    this.flags.zReferenced = false;
    this.zReferenceId = null;
    this.record(actor, 'zReference.invalidate', 'accepted', { reason });
    this.emit();
  }

  /** Records the installed tool. A different tool invalidates the Z reference. */
  setInstalledTool(ctx: CommandContext, toolId: string | null): void {
    this.authorize('setTool', ctx);
    if (toolId === this.installedToolId) return;
    const previous = this.installedToolId;
    this.installedToolId = toolId;
    this.flags.zReferenced = false;
    this.zReferenceId = null;
    this.record(ctx.actor, 'setTool', 'completed', { from: previous, to: toolId });
    this.emit();
  }

  /** Human-readable reasons why the machine is not READY (empty when ready). */
  notReadyReasons(): string[] {
    const reasons: string[] = [];
    const f = this.flags;
    if (this.state !== 'IDLE') reasons.push(`Machine state is ${this.state}, not IDLE`);
    if (!f.statusFresh) reasons.push('No fresh status report from the controller');
    if (this.profile.safety.requireHoming && !f.xyHomed) reasons.push('X/Y not homed');
    if (!f.workOffsetValid) reasons.push('X/Y work zero not set since homing');
    if (!f.zReferenced) reasons.push('Z not referenced for the installed tool');
    if (this.alarm) reasons.push(`Alarm ${this.alarm.code} active`);
    return reasons;
  }

  /**
   * Guided Z probe with a touch plate: probe down, set Z work zero to the plate thickness at the
   * contact point, then retract. Establishes a new Z reference for the installed tool.
   */
  async probeZ(ctx: CommandContext, request: ProbeZRequest): Promise<{ zReferenceId: number }> {
    this.authorize('probe', ctx);
    const plate = request.touchPlateThicknessMm;
    if (!(plate > 0 && plate <= 50)) {
      this.reject('probe', 'INVALID_REQUEST', 'Touch plate thickness must be 0–50 mm', ctx.actor);
    }
    const travel = request.maxTravelMm ?? 30;
    const feed = Math.min(request.feedRateMmPerMin ?? 50, this.profile.axes.Z.maxRateMmPerMin);
    const retract = request.retractMm ?? 5;
    if (!(travel > 0 && travel <= 100) || !(feed > 0) || !(retract >= 0)) {
      this.reject('probe', 'INVALID_REQUEST', 'Invalid probe parameters', ctx.actor);
    }
    return this.serialize(
      'probe',
      ctx,
      async () => {
        this.activity = 'probing';
        this.flags.zReferenced = false;
        this.zReferenceId = null;
        this.setState('PROBING');
        try {
          // Two touches: a noise spike on the probe input triggers GRBL in mid-air (seen on the
          // target machine), but almost never twice at the same height. Z is set only when both
          // contacts agree.
          const first = await this.adapter.probe({
            axis: 'Z',
            travelMm: -travel,
            feedRateMmPerMin: feed,
          });
          // GRBL takes the back-off jog only once the probe move has come to rest.
          await this.waitForIdle();
          await this.adapter.jog({
            distance: { Z: PROBE_CHECK_BACKOFF_MM },
            feedRateMmPerMin: Math.min(feed * 4, this.profile.axes.Z.maxRateMmPerMin),
          });
          await this.waitForIdle();
          const second = await this.adapter.probe({
            axis: 'Z',
            travelMm: -(PROBE_CHECK_BACKOFF_MM + PROBE_CHECK_EXTRA_MM),
            feedRateMmPerMin: Math.max(5, feed / 2),
          });
          const apart = Math.abs(first.position.z - second.position.z);
          if (apart > PROBE_AGREE_MM) {
            this.reject(
              'probe',
              'PROBE_INCONSISTENT',
              `The two probe contacts are ${apart.toFixed(2)} mm apart (at most ${PROBE_AGREE_MM} mm allowed). The probe input is probably picking up noise: check the cable and the clip, keep the spindle off. Z was not set.`,
              ctx.actor,
            );
          }
          await this.adapter.setWorkOffset({ wcs: this.activeWcs, values: { Z: plate } });
          this.flags.zReferenced = true;
          this.zReferenceId = this.lastZReferenceId = ++this.referenceSeq;
          if (retract > 0) {
            this.activity = 'jogging';
            await this.adapter.jog({
              distance: { Z: retract },
              feedRateMmPerMin: this.profile.axes.Z.maxRateMmPerMin,
            });
          }
          return { zReferenceId: this.zReferenceId };
        } finally {
          this.activity = 'none';
          this.adapter.requestStatus();
          this.emit();
        }
      },
      { touchPlateThicknessMm: plate, maxTravelMm: travel },
    );
  }

  /**
   * Tool length measurement on a fixed tool setter (B-05, ADR-0010). With Z referenced on the
   * workpiece it records the setter's work Z; after a tool change it measures the new tool and sets
   * work Z so the setter reads the same again: the workpiece surface stays Z0. Never writes X/Y.
   * The tool travels to the setter at its current height (it never lowers before arriving).
   */
  async measureToolLength(
    ctx: CommandContext,
    request: ToolLengthRequest,
  ): Promise<ToolLengthResult> {
    this.authorize('probe', ctx);
    const { maxDistanceMm, retractMm, feedRateMmPerMin, position } = request;
    if (
      !(maxDistanceMm > 0 && maxDistanceMm <= 100) ||
      !(retractMm > 0 && retractMm <= 50) ||
      !(feedRateMmPerMin > 0)
    ) {
      this.reject('probe', 'INVALID_REQUEST', 'Invalid tool setter parameters', ctx.actor);
    }
    if (!this.flags.xyHomed) {
      this.reject(
        'probe',
        'NOT_READY',
        'Home X/Y first: the tool setter position is in machine coordinates',
        ctx.actor,
      );
    }
    const start = this.status?.mpos;
    const wco = this.status?.wco;
    if (!start || !wco) this.reject('probe', 'NOT_READY', 'No machine position', ctx.actor);
    const env = workingEnvelope(this.profile);
    if (
      position.x < env.X.min ||
      position.x > env.X.max ||
      position.y < env.Y.min ||
      position.y > env.Y.max
    ) {
      this.reject(
        'probe',
        'OUT_OF_ENVELOPE',
        `Tool setter position ${position.x}/${position.y} is outside the machine travel`,
        ctx.actor,
      );
    }
    const referencing = this.flags.zReferenced;
    const ref = this.toolSetter;
    if (
      !referencing &&
      (!ref || ref.probeId !== request.probeId || ref.zReferenceId !== this.lastZReferenceId)
    ) {
      this.reject(
        'probe',
        'NOT_READY',
        'Reference Z on the workpiece first, then measure that tool on the tool setter. After a tool change, measuring the new tool here restores Z.',
        ctx.actor,
      );
    }
    return this.serialize(
      'probe',
      ctx,
      async () => {
        this.activity = 'probing';
        this.setState('PROBING');
        const feed = Math.min(feedRateMmPerMin, this.profile.axes.Z.maxRateMmPerMin);
        const zFeed = this.profile.axes.Z.maxRateMmPerMin;
        const xyFeed = Math.min(
          this.profile.axes.X.maxRateMmPerMin,
          this.profile.axes.Y.maxRateMmPerMin,
          1500,
        );
        const move = async (target: Partial<Record<Axis, number>>, f: number) => {
          await this.adapter.jog({ machineTarget: target, feedRateMmPerMin: f });
          await this.waitForIdle();
        };
        try {
          await move({ X: position.x, Y: position.y }, xyFeed);
          if (!referencing) {
            // The new tool has no Z reference until it touches the setter.
            this.flags.zReferenced = false;
            this.zReferenceId = null;
          }
          const contact = (
            await this.adapter.probe({
              axis: 'Z',
              travelMm: -maxDistanceMm,
              feedRateMmPerMin: feed,
            })
          ).position;
          let result: ToolLengthResult;
          if (referencing) {
            const workZ = contact.z - wco!.z;
            this.toolSetter = {
              probeId: request.probeId,
              workZ,
              zReferenceId: this.zReferenceId!,
              toolId: this.installedToolId,
            };
            result = {
              mode: 'reference',
              contactMachineZ: contact.z,
              setterWorkZ: workZ,
              zReferenceId: this.zReferenceId!,
            };
          } else {
            await this.adapter.setWorkOffset({ wcs: this.activeWcs, values: { Z: ref!.workZ } });
            this.flags.zReferenced = true;
            this.zReferenceId = this.lastZReferenceId = ++this.referenceSeq;
            const previousToolId = ref!.toolId;
            this.toolSetter = {
              ...ref!,
              zReferenceId: this.zReferenceId,
              toolId: this.installedToolId,
            };
            result = {
              mode: 'compensated',
              contactMachineZ: contact.z,
              setterWorkZ: ref!.workZ,
              zReferenceId: this.zReferenceId,
              // Tip-height difference to the tool the setter was last measured with (+ = longer).
              lengthDeltaMm: contact.z - wco!.z - ref!.workZ,
              previousToolId,
            };
          }
          await move({ Z: Math.max(start!.z, contact.z + retractMm) }, zFeed);
          await move({ X: start!.x, Y: start!.y }, xyFeed);
          return result;
        } finally {
          this.activity = 'none';
          this.adapter.requestStatus();
          this.emit();
        }
      },
      { probeId: request.probeId, referencing },
    );
  }

  /**
   * XYZ corner probing (ADR-0010): Z on the plate top, then X and Y against the plate's lips, with
   * retracts in between, as one sequence. The tool starts roughly above the middle of the plate
   * (±5 mm). Work offsets are set at each contact with the shared probing engine; `rotation`
   * only measures the angle of the Y edge and sets nothing.
   */
  async probeCorner(ctx: CommandContext, request: CornerProbeRequest): Promise<CornerProbeResult> {
    this.authorize('probe', ctx);
    const { maxDistanceMm, retractMm, feedRateMmPerMin, plate } = request;
    if (
      !(maxDistanceMm > 0 && maxDistanceMm <= 100) ||
      !(retractMm > 0 && retractMm <= 50) ||
      !(feedRateMmPerMin > 0) ||
      !(plate.widthMm > 0 && plate.lengthMm > 0 && plate.heightMm > 0) ||
      !(request.toolRadiusMm >= 0)
    ) {
      this.reject('probe', 'INVALID_REQUEST', 'Invalid corner probe parameters', ctx.actor);
    }
    const start = this.status?.mpos;
    if (!start) this.reject('probe', 'NOT_READY', 'No machine position', ctx.actor);
    // The tool goes beside the plate to touch its lips: refuse up front if that is beyond travel.
    if (this.flags.xyHomed && request.operation !== 'rotation') {
      const env = workingEnvelope(this.profile);
      const reach = (axis: 'X' | 'Y') => {
        const half = (axis === 'X' ? plate.widthMm : plate.lengthMm) / 2;
        const extra = half + request.toolRadiusMm + 5; // the planned position beside the plate
        return start![axis === 'X' ? 'x' : 'y'] - request.direction[axis] * extra;
      };
      for (const axis of ['X', 'Y'] as const) {
        const target = reach(axis);
        if (target < env[axis].min || target > env[axis].max) {
          this.reject(
            'probe',
            'OUT_OF_ENVELOPE',
            `Not enough room beside the plate in ${axis} (needs ${target.toFixed(1)} mm, travel ${env[axis].min}…${env[axis].max}): move the stock away from the machine end`,
            ctx.actor,
          );
        }
      }
    }
    return this.serialize(
      'probe',
      ctx,
      async () => {
        this.activity = 'probing';
        this.setState('PROBING');
        const feed = Math.min(feedRateMmPerMin, this.profile.axes.Z.maxRateMmPerMin);
        const zFeed = this.profile.axes.Z.maxRateMmPerMin;
        const xyFeed = Math.min(
          this.profile.axes.X.maxRateMmPerMin,
          this.profile.axes.Y.maxRateMmPerMin,
          1500,
        );
        const clearance = 5;
        const move = async (target: Partial<Record<Axis, number>>, f: number) => {
          await this.adapter.jog({ machineTarget: target, feedRateMmPerMin: f });
          await this.waitForIdle();
        };
        const probe = async (axis: Axis, direction: ProbeDirection) =>
          (
            await this.adapter.probe({
              axis,
              travelMm: direction * maxDistanceMm,
              feedRateMmPerMin: feed,
            })
          ).position;
        const result: CornerProbeResult = { contacts: {} };
        try {
          // Z: the plate top. Its height also tells where the side faces are.
          if (request.operation === 'xyz') {
            this.flags.zReferenced = false;
            this.zReferenceId = null;
          }
          const zContact = await probe('Z', -1);
          result.contacts.Z = zContact;
          if (request.operation === 'xyz') {
            await this.adapter.setWorkOffset({
              wcs: this.activeWcs,
              values: { Z: workZAtContact(request.offsets.zMm) },
            });
            this.flags.zReferenced = true;
            this.zReferenceId = this.lastZReferenceId = ++this.referenceSeq;
            result.zReferenceId = this.zReferenceId;
          }
          const safeZ = zContact.z + retractMm + clearance;
          const sideZ = zContact.z - plate.heightMm / 2;
          await move({ Z: safeZ }, zFeed);

          /** Go beside the plate, touch its side face, back off and up again. */
          const side = async (
            axis: 'X' | 'Y',
            direction: ProbeDirection,
            other: Partial<Record<Axis, number>>,
            onContact?: (position: Vec3) => Promise<void>,
          ) => {
            const key = axis === 'X' ? 'x' : 'y';
            const half = (axis === 'X' ? plate.widthMm : plate.lengthMm) / 2;
            const outside = start![key] - direction * (half + request.toolRadiusMm + clearance);
            await move({ [axis]: outside, ...other }, xyFeed);
            await move({ Z: sideZ }, zFeed);
            const contact = await probe(axis, direction);
            if (onContact) await onContact(contact);
            await move({ [axis]: contact[key] - direction * retractMm }, xyFeed);
            await move({ Z: safeZ }, zFeed);
            return contact;
          };

          if (request.operation === 'xyz' || request.operation === 'xy') {
            for (const axis of ['X', 'Y'] as const) {
              const key = axis === 'X' ? 'x' : 'y';
              const direction = request.direction[axis];
              const at = axis === 'Y' ? { X: start!.x } : {};
              result.contacts[axis] = await side(axis, direction, at, async () => {
                await this.adapter.setWorkOffset({
                  wcs: this.activeWcs,
                  values: {
                    [axis]: workCoordinateAtSideContact(
                      direction,
                      request.toolRadiusMm,
                      axis === 'X' ? request.offsets.xMm : request.offsets.yMm,
                      axis === 'X' ? request.stock.widthMm : request.stock.depthMm,
                    ),
                  },
                });
                if (key === 'x')
                  this.xZeroed = this.flags.xyHomed || !this.profile.safety.requireHoming;
                else this.yZeroed = this.flags.xyHomed || !this.profile.safety.requireHoming;
              });
            }
            this.flags.workOffsetValid = this.xZeroed && this.yZeroed;
            this.workOffsetId = this.flags.workOffsetValid ? ++this.referenceSeq : null;
            result.workOffsetId = this.workOffsetId ?? undefined;
          }

          if (request.operation === 'rotation') {
            const d = request.direction.Y;
            const quarter = plate.widthMm / 4;
            const a = await side('Y', d, { X: start!.x - quarter });
            const b = await side('Y', d, { X: start!.x + quarter });
            result.angleDeg = edgeAngleDeg(
              { along: a.x, across: a.y },
              { along: b.x, across: b.y },
            );
          }
          await move({ X: start!.x, Y: start!.y }, xyFeed);
          return result;
        } finally {
          this.activity = 'none';
          this.adapter.requestStatus();
          this.emit();
        }
      },
      { operation: request.operation },
    );
  }

  /** Waits until the controller reports Idle after a queued motion (or rejects on alarm). */
  private async waitForIdle(timeoutMs = 180_000): Promise<void> {
    const started = this.clock.now();
    let moving = false;
    for (;;) {
      this.adapter.requestStatus();
      await new Promise<void>((resolve) => this.clock.setTimeout(resolve, 50));
      const state = this.status?.activeState;
      if (state === 'Alarm') throw new AdapterCommandError('Alarm during probing', 'alarm');
      if (state && state !== 'Idle') moving = true;
      if (state === 'Idle' && (moving || this.clock.now() - started > 300)) return;
      if (this.clock.now() - started > timeoutMs) {
        throw new AdapterCommandError('Motion did not finish', 'timeout');
      }
    }
  }

  /**
   * Streams an approved, validated program. Only a local operator may start execution, only when
   * READY, and only if the grant matches this exact program and the current execution context.
   */
  async runProgram(
    ctx: CommandContext,
    program: readonly string[],
    grant: ExecutionGrant,
  ): Promise<void> {
    this.authorize('runProgram', ctx);
    if (ctx.actor.kind !== 'operator') {
      this.reject(
        'runProgram',
        'FORBIDDEN_ACTOR',
        'Only a local operator can start a job',
        ctx.actor,
      );
    }
    const hash = programHash(program);
    const check = () => {
      const reasons = this.notReadyReasons();
      if (reasons.length > 0) {
        this.reject(
          'runProgram',
          'NOT_READY',
          `Machine not ready: ${reasons.join('; ')}`,
          ctx.actor,
        );
      }
      if (grant.programHash !== hash) {
        this.reject(
          'runProgram',
          'APPROVAL_INVALID',
          'Program differs from the approved revision',
          ctx.actor,
        );
      }
      if (grant.executionContextKey !== this.executionContextKey()) {
        this.reject(
          'runProgram',
          'APPROVAL_INVALID',
          'Execution context changed since approval (offsets, references, tool or machine)',
          ctx.actor,
        );
      }
    };
    check();
    return this.serialize(
      'runProgram',
      ctx,
      async () => {
        check();
        this.activity = 'streaming';
        this.program = {
          programHash: hash,
          approvalId: grant.approvalId,
          totalLines: program.length,
          completedLines: 0,
          currentLine: program.length > 0 ? 1 : null,
        };
        this.setState('RUNNING');
        try {
          await this.adapter.stream(program);
        } finally {
          this.activity = 'none';
          this.program = null;
          this.adapter.requestStatus();
          this.emit();
        }
      },
      { approvalId: grant.approvalId, programHash: hash, lines: program.length },
    );
  }

  dispose(): void {
    this.stopPolling();
    this.unsubscribeAdapter();
    this.listeners.clear();
  }

  // ---- internals --------------------------------------------------------------------------

  private authorize(command: MachineCommandName, ctx: CommandContext): void {
    const { actor } = ctx;
    if (actor.kind === 'ai' || actor.kind === 'mcp') {
      if (!NON_OPERATOR_COMMANDS.has(command)) {
        this.reject(
          command,
          'FORBIDDEN_ACTOR',
          `${actor.kind} actors may not issue '${command}'; request an approval instead`,
          actor,
        );
      }
    }
    if (!SAFETY_COMMANDS.has(command) && actor.kind !== 'system') {
      if (!this.owner || this.owner.token !== ctx.lease) {
        this.reject(command, 'NOT_CONTROL_OWNER', 'Machine control lease required', actor);
      }
    }
    if (!isCommandAllowed(command, this.state)) {
      this.reject(
        command,
        'ILLEGAL_STATE',
        `'${command}' is not allowed in state ${this.state}`,
        actor,
      );
    }
  }

  private reject(
    command: MachineCommandName,
    code: RejectionCode,
    message: string,
    actor: Actor | null,
  ): never {
    this.record(actor, command, 'rejected', { code, message });
    throw new CommandRejectedError(code, message, command, this.state);
  }

  private serialize<T>(
    command: MachineCommandName,
    ctx: CommandContext,
    run: () => Promise<T>,
    details?: Record<string, unknown>,
  ): Promise<T> {
    this.record(ctx.actor, command, 'accepted', details);
    const task = this.queue.then(async () => {
      // State may have changed while this command waited in the queue.
      if (!isCommandAllowed(command, this.state)) {
        this.record(ctx.actor, command, 'rejected', { code: 'ILLEGAL_STATE', state: this.state });
        throw new CommandRejectedError(
          'ILLEGAL_STATE',
          `'${command}' is no longer allowed in state ${this.state}`,
          command,
          this.state,
        );
      }
      try {
        const result = await run();
        this.record(ctx.actor, command, 'completed', details);
        return result;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.record(ctx.actor, command, 'failed', { ...details, message });
        if (err instanceof AdapterCommandError) {
          throw new CommandRejectedError('ADAPTER_ERROR', message, command, this.state);
        }
        throw err;
      }
    });
    this.queue = task.catch(() => undefined);
    return task;
  }

  /** Incremental distance for a jog request, resolving machine targets against the last status. */
  private jogDistance(request: JogRequest): Partial<Record<Axis, number>> {
    if (request.distance) return request.distance;
    const target = request.machineTarget ?? {};
    const status = this.status;
    if (!status) return {};
    const out: Partial<Record<Axis, number>> = {};
    for (const axis of AXES) {
      const t = target[axis];
      if (t !== undefined) out[axis] = t - status.mpos[axisKey(axis)];
    }
    return out;
  }

  /** A calibration jog: the operator, homed X/Y, one X or Y step, short and slow. */
  private checkCalibrationJog(
    request: JogRequest,
    distance: Partial<Record<Axis, number>>,
    moving: readonly Axis[],
    actor: Actor,
  ): void {
    if (actor.kind !== 'operator') {
      this.reject('jog', 'FORBIDDEN_ACTOR', 'Only the operator can jog for calibration', actor);
    }
    if (!this.flags.xyHomed || !this.status) {
      this.reject('jog', 'NOT_READY', 'Home X/Y before calibrating the travel', actor);
    }
    if (request.machineTarget || moving.length !== 1 || moving[0] === 'Z') {
      this.reject('jog', 'INVALID_REQUEST', 'Calibration jogs move X or Y by a distance', actor);
    }
    if (this.profile.axes[moving[0]!].homing.direction !== 'positive') {
      // GRBL puts a negative-homing axis at -travel + pull-off: a new travel shifts its coordinates.
      this.reject(
        'jog',
        'INVALID_REQUEST',
        `${moving[0]} homes in the negative direction; its travel cannot be calibrated here yet`,
        actor,
      );
    }
    const step = Math.abs(distance[moving[0]!] ?? 0);
    if (step > CALIBRATION_STEP_MAX_MM) {
      this.reject(
        'jog',
        'INVALID_REQUEST',
        `Calibration steps are at most ${CALIBRATION_STEP_MAX_MM} mm`,
        actor,
      );
    }
  }

  private checkJogEnvelope(
    distance: Partial<Record<Axis, number>>,
    moving: readonly Axis[],
    actor: Actor,
    calibration = false,
  ): void {
    const env = workingEnvelope(this.profile);
    // Calibration may go past the far end of the profile travel to find the real one.
    if (calibration)
      for (const a of moving) env[a] = { ...env[a], min: env[a].min - CALIBRATION_EXTRA_MM };
    const status = this.status;
    if (!status) return;
    for (const axis of moving) {
      // Z has no switch and no absolute reference; its envelope is not trusted.
      if (axis === 'Z' && !this.profile.safety.zEnvelopeTrusted) continue;
      const target = status.mpos[axisKey(axis)] + (distance[axis] ?? 0);
      const range = env[axis];
      if (target < range.min || target > range.max) {
        this.reject(
          'jog',
          'OUT_OF_ENVELOPE',
          `Jog would move ${axis} to ${target.toFixed(3)} mm, outside [${range.min}, ${range.max}]`,
          actor,
        );
      }
    }
  }

  private onAdapterEvent(event: AdapterEvent): void {
    switch (event.type) {
      case 'status': {
        this.status = event.status;
        this.statusAt = this.clock.now();
        // GRBL's report lags a command; trust it again once the last command has settled.
        const reported = event.status.overrides?.feed;
        if (
          typeof reported === 'number' &&
          this.clock.now() - this.feedOverrideCommandAt > FEED_OVERRIDE_SETTLE_MS
        ) {
          this.feedOverrideTracked = reported;
        }
        this.flags.statusFresh = true;
        if (this.state === 'DISCONNECTED' || this.state === 'CONNECTION_LOST') return;
        if (this.state === 'CONNECTING') return void this.emit();
        const next = stateFromStatus(event.status, this.activity, this.state);
        if (next === 'ALARM' && this.state !== 'ALARM') this.enterAlarm(null);
        // GRBL only leaves Alarm via unlock, homing or reset; a non-alarm report clears it.
        if (next !== 'ALARM') this.alarm = null;
        this.setState(next);
        return;
      }
      case 'alarm':
        this.alarm = { code: event.code, message: event.message };
        this.enterAlarm(event);
        this.setState('ALARM');
        return;
      case 'error':
        this.lastError = { code: event.code, message: event.message };
        this.record(null, 'controller.error', 'event', {
          code: event.code,
          message: event.message,
        });
        this.emit();
        return;
      case 'reset': {
        // GRBL puts the overrides back to 100 % on a soft reset.
        this.feedOverrideTracked = 100;
        this.feedOverrideCommandAt = this.clock.now();
        const keep = this.keepReferencesAtReset;
        this.keepReferencesAtReset = false;
        this.record(null, 'controller.reset', 'event', { referencesKept: keep });
        // A reset at rest keeps GRBL's position; if GRBL disagrees it raises ALARM:3 next and the
        // references go then.
        if (!keep) this.resetReferences({ keepFresh: true });
        if (this.state !== 'CONNECTING') this.setState('CONNECTED_UNKNOWN');
        return;
      }
      case 'disconnected':
        this.stopPolling();
        this.feedOverrideTracked = null;
        this.resetReferences();
        if (event.reason === 'lost') {
          this.record(
            null,
            'connection.lost',
            'event',
            event.message ? { message: event.message } : undefined,
          );
          this.setState('CONNECTION_LOST');
        } else {
          this.setState('DISCONNECTED');
        }
        return;
      case 'streamProgress':
        if (this.program) this.program = { ...this.program, ...event.progress };
        this.emit();
        return;
      case 'connected':
      case 'message':
        this.emit();
        return;
    }
  }

  private enterAlarm(event: { code: number; message: string } | null): void {
    this.resetReferences({ keepFresh: true });
    this.record(
      null,
      'controller.alarm',
      'event',
      event ? { code: event.code, message: event.message } : undefined,
    );
  }

  private resetReferences(opts: { keepFresh?: boolean } = {}): void {
    const fresh = opts.keepFresh ? this.flags.statusFresh : false;
    this.flags = { ...CLEARED_FLAGS, statusFresh: fresh };
    this.xZeroed = this.yZeroed = false;
    this.workOffsetId = this.zReferenceId = null;
    this.toolSetter = null;
  }

  private startPolling(): void {
    this.stopPolling();
    this.poller = this.clock.setInterval(() => this.poll(), this.statusIntervalMs);
  }

  private stopPolling(): void {
    if (this.poller) this.clock.clearInterval(this.poller);
    this.poller = null;
  }

  private poll(): void {
    this.adapter.requestStatus();
    const age = this.statusAt === null ? Infinity : this.clock.now() - this.statusAt;
    if (age > this.watchdogTimeoutMs && this.flags.statusFresh) {
      this.flags.statusFresh = false;
      this.record(null, 'watchdog.stale', 'event', { ageMs: age });
      this.setState('BLOCKED');
    }
  }

  private setState(next: MachineState): void {
    if (next === this.state) return void this.emit();
    const previous = this.state;
    this.state = next;
    this.record(null, 'state', 'event', { from: previous, to: next });
    this.emit();
  }

  private emit(): void {
    if (this.listeners.size === 0) return;
    const snap = this.getSnapshot();
    for (const l of this.listeners) l(snap);
  }

  private record(
    actor: Actor | null,
    action: string,
    outcome: 'accepted' | 'rejected' | 'completed' | 'failed' | 'event',
    details?: Record<string, unknown>,
  ): void {
    this.audit?.record({
      at: this.clock.now(),
      actor,
      action,
      outcome,
      ...(details ? { details } : {}),
    });
  }
}
