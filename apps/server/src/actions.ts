import { ResumeError } from './services/resume.ts';
import { timingSafeEqual } from 'node:crypto';
import {
  ACTIONS,
  getAction,
  type ActionArgs,
  type ActionContract,
  type ActionName,
} from '@envisix/actions';
import { dxfToSvg, generateJob, parseDxf, traceRasterOutline } from '@envisix/cam';
import {
  cornerDirections,
  workPosition,
  type Actor,
  type JogRequest,
  type MachineController,
  type MachineState,
} from '@envisix/machine-core';
import {
  APP_NAME,
  compareProfileWithGrblSettings,
  feedOverrideWarning,
  workingEnvelope,
  type Axis,
} from '@envisix/shared';
import pkg from '../package.json' with { type: 'json' };
import type { SimFailure, SimulationSpeed } from '@envisix/simulator';
import type { AppContext } from './context.ts';
import { LOCAL_OPERATOR } from './runtime.ts';

const SERVER_VERSION = pkg.version;
import {
  ArtworkError,
  ArtworkService,
  artworkTool,
  type StagedArtwork,
} from './services/artwork.ts';
import { decodeImage } from './services/image-decode.ts';
import { JobError } from './services/jobs.ts';
import { describeProgram, programOrder } from './services/program.ts';
import { buildSideView } from './services/side-view.ts';
import { simulationState } from './services/simulation.ts';

/**
 * Who is calling an action.
 * - `ui`: the local web workspace (the single local operator).
 * - `agent`: the Agent-Native sidecar (chat, MCP, HTTP, CLI), authenticated with
 *   ENVISIX_AGENT_TOKEN. `humanApproved` is set only for a call the operator approved in the
 *   Agent-Native approval card (`needsApproval`), which the sidecar runs after approval.
 */
export type ActionCaller = { kind: 'ui' } | { kind: 'agent'; humanApproved: boolean };

export class ActionError extends Error {
  override name = 'ActionError';
  constructor(
    readonly code: string,
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

const AGENT: Actor = { kind: 'ai', id: 'agent' };
const AGENT_APPROVED: Actor = { kind: 'operator', id: 'agent-chat-approved' };
const AGENT_SAFETY: Actor = { kind: 'operator', id: 'agent-safety-action' };

/** The actor recorded for a call, after enforcing the safety class of the action. */
export function resolveActor(contract: ActionContract, caller: ActionCaller): Actor {
  if (caller.kind === 'ui') return LOCAL_OPERATOR;
  if (contract.uiOnly) {
    throw new ActionError('UI_ONLY', `'${contract.name}' is reserved for the web workspace`, 403);
  }
  if (contract.safety === 'guarded') {
    if (!caller.humanApproved) {
      throw new ActionError(
        'APPROVAL_REQUIRED',
        `'${contract.name}' moves the machine or changes its references; the operator must approve this call`,
        403,
      );
    }
    return AGENT_APPROVED;
  }
  return AGENT;
}

export function verifyAgentToken(
  expected: string | undefined,
  header: string | undefined,
): boolean {
  if (!expected || !header) return false;
  const given = Buffer.from(header.replace(/^Bearer\s+/i, ''));
  const want = Buffer.from(expected);
  return given.length === want.length && timingSafeEqual(given, want);
}

/** Resolves when the controller reports `state` after the call; rejects on alarm. */
function waitForState(controller: MachineController, state: MachineState): Promise<void> {
  return new Promise((resolve, reject) => {
    let seenOther = false;
    const unsubscribe = controller.subscribe((snap) => {
      if (snap.state === 'ALARM' || snap.state === 'CONNECTION_LOST') {
        unsubscribe();
        reject(new Error(`Machine entered ${snap.state}`));
      } else if (snap.state !== state) {
        seenOther = true;
      } else if (seenOther || snap.statusAgeMs === 0) {
        unsubscribe();
        resolve();
      }
    });
  });
}

/** A move of a multi-move sequence, with the machine position it must end at. */
interface SequenceMove {
  request: JogRequest;
  target: Partial<Record<'x' | 'y' | 'z', number>>;
}

/** Position tolerance (mm) for "the move reached its target". */
const SEQUENCE_TOLERANCE_MM = 0.02;

/**
 * Waits until a jog has ended: resolves `true` at the target, `false` when the machine stands
 * still elsewhere (jog cancelled, feed hold), rejects on alarm, connection loss or timeout.
 */
function waitForMoveEnd(
  controller: MachineController,
  target: SequenceMove['target'],
  timeoutMs: number,
): Promise<boolean> {
  return new Promise((resolve, reject) => {
    let seenOther = false;
    const at = (mpos: { x: number; y: number; z: number }) =>
      (['x', 'y', 'z'] as const).every(
        (k) => target[k] === undefined || Math.abs(mpos[k] - target[k]) <= SEQUENCE_TOLERANCE_MM,
      );
    const timer = setTimeout(() => {
      unsubscribe();
      reject(new ActionError('MOVE_TIMEOUT', 'The move did not finish in time', 409));
    }, timeoutMs);
    const unsubscribe = controller.subscribe((snap) => {
      const finish = (fn: () => void) => {
        clearTimeout(timer);
        unsubscribe();
        fn();
      };
      if (snap.state === 'ALARM' || snap.state === 'CONNECTION_LOST') {
        finish(() =>
          reject(new ActionError('MACHINE_ALARM', `Machine entered ${snap.state}`, 409)),
        );
      } else if (snap.state !== 'IDLE') {
        seenOther = true;
      } else if (snap.status && at(snap.status.mpos)) {
        finish(() => resolve(true));
      } else if (seenOther) {
        finish(() => resolve(false));
      }
    });
  });
}

type Handler<N extends ActionName> = (args: ActionArgs<N>, actor: Actor) => unknown;
type Handlers = { [N in ActionName]: Handler<N> };

/** Hold-to-jog: stop when no keep-alive arrived for this long (button released, tab frozen…). */
const HOLD_TIMEOUT_MS = 350;
/** Hold-to-jog: queued motion runs at most this far ahead of wall time (stop latency bound). */
const HOLD_LEAD_S = 0.35;
/** Hold-to-jog: smallest segment worth queueing. */
const HOLD_MIN_SEGMENT_S = 0.05;
/** Hold-to-jog: one press moves at most this long (at the effective feed)… */
const HOLD_MAX_SECONDS = 20;
/** …and Z at most this far (no Z switch: its envelope is not trusted). */
const HOLD_MAX_Z_MM = 10;
/** Hold-to-jog stays this far inside the travel envelope (after homing). */
const HOLD_ENVELOPE_MARGIN_MM = 0.5;

export interface UiContext {
  tab: string | null;
  jobId: string | null;
  /** CAM page: the selected shapes of the shown artwork and the active palette tool. */
  cam?: { artworkId: string | null; selection: number[]; tool: string } | undefined;
  updatedAt: string | null;
}

/** Implements every action of the contract on top of the application services. */
export function createActionRunner(ctx: AppContext) {
  const ui: UiContext = { tab: null, jobId: null, updatedAt: null };
  const artwork = new ArtworkService({
    load: () => ctx.store.getSetting('artwork.staged'),
    save: (state) => ctx.store.setSetting('artwork.staged', state),
  });
  let switching = false;
  let activeChanges = 0;
  let runtime = ctx.runtime;
  let handlers = createHandlers(ctx, ui, artwork);
  return {
    ui,
    catalog() {
      return Object.values(ACTIONS).map((c) => ({
        name: c.name,
        title: c.title,
        description: c.description,
        safety: c.safety,
        simulationOnly: c.simulationOnly ?? false,
        uiOnly: c.uiOnly ?? false,
      }));
    },
    async run(name: string, input: unknown, caller: ActionCaller): Promise<unknown> {
      const contract = getAction(name);
      if (!contract) throw new ActionError('UNKNOWN_ACTION', `Unknown action '${name}'`, 404);
      const actor = resolveActor(contract, caller);
      const changesState = contract.safety === 'guarded' || contract.safety === 'write';
      if (switching && changesState) {
        throw new ActionError(
          'MODE_SWITCHING',
          'Wait for the operating mode to finish switching',
          409,
        );
      }
      const changesMode = name === 'set_machine_mode';
      if (changesMode && activeChanges > 0) {
        throw new ActionError(
          'MACHINE_BUSY',
          'Wait for the current operation to finish before switching modes',
          409,
        );
      }
      if (runtime !== ctx.runtime) {
        runtime = ctx.runtime;
        handlers = createHandlers(ctx, ui, artwork);
      }
      if (contract.simulationOnly && !runtime.sim) {
        throw new ActionError('SIMULATION_ONLY', `'${name}' is only available in simulation mode`);
      }
      if (
        runtime.mode === 'hardware' &&
        !runtime.armed &&
        contract.safety === 'guarded' &&
        !['set_machine_mode', 'arm_hardware', 'disconnect_machine', 'install_tool'].includes(name)
      ) {
        throw new ActionError('NOT_ARMED', 'Arm hardware before controlling the live machine');
      }
      const args = contract.schema.parse(input ?? {});
      if (caller.kind === 'agent') {
        ctx.store.appendAudit({
          actor,
          action: `action.${name}`,
          outcome: 'accepted',
          details: { via: 'agent' },
        });
      }
      if (changesState) activeChanges++;
      if (changesMode) switching = true;
      try {
        const handler = handlers[name as ActionName] as (a: unknown, actor: Actor) => unknown;
        return (await handler(args, actor)) ?? { ok: true };
      } finally {
        if (changesMode) switching = false;
        if (changesState) activeChanges--;
      }
    },
  };
}

function createHandlers(ctx: AppContext, ui: UiContext, artwork: ArtworkService): Handlers {
  const { runtime, jobs, workspace, camera, hub, profile, store, config } = ctx;
  const controller = runtime.controller;
  const cmd = (actor: Actor) => ({ actor, lease: runtime.lease });
  // Multi-move sequences (go to work zero, outline trace). Every stop command and every new
  // sequence ends the running one before its next move.
  let sequenceEpoch = 0;
  const interruptSequences = () => {
    sequenceEpoch++;
  };
  /** The machine is READY and standing still: its position and work offset are known. */
  const requireReadyPosition = (what: string) => {
    const snap = controller.getSnapshot();
    if (!snap.ready || snap.state !== 'IDLE' || !snap.status) {
      throw new ActionError(
        'NOT_READY',
        `To ${what}, the machine must be READY: ${snap.notReadyReasons.join('; ') || snap.state}`,
        409,
      );
    }
    return snap.status;
  };
  /** Moves up to the safe height above work Z zero first, unless the tool is already higher. */
  const safeZMoves = (status: { mpos: { z: number }; wco: { z: number } }): SequenceMove[] => {
    const safeMachineZ = status.wco.z + profile.safety.defaultSafeZMm;
    if (status.mpos.z >= safeMachineZ - SEQUENCE_TOLERANCE_MM) return [];
    return [
      {
        request: {
          distance: { Z: safeMachineZ - status.mpos.z },
          feedRateMmPerMin: profile.axes.Z.maxRateMmPerMin,
        },
        target: { z: safeMachineZ },
      },
    ];
  };
  const xyMove = (machineX: number, machineY: number, feed: number): SequenceMove => ({
    request: { machineTarget: { X: machineX, Y: machineY }, feedRateMmPerMin: feed },
    target: { x: machineX, y: machineY },
  });
  const runSequence = async (actor: Actor, label: string, moves: SequenceMove[]) => {
    const epoch = ++sequenceEpoch;
    for (const move of moves) {
      if (epoch !== sequenceEpoch) {
        throw new ActionError('INTERRUPTED', `${label} was stopped`, 409);
      }
      const start = controller.getSnapshot().status?.mpos;
      const remaining = (['x', 'y', 'z'] as const).some(
        (k) =>
          move.target[k] !== undefined &&
          (!start || Math.abs(move.target[k] - start[k]) > SEQUENCE_TOLERANCE_MM),
      );
      if (!remaining) continue;
      const length = start
        ? Math.hypot(
            ...(['x', 'y', 'z'] as const).map((k) =>
              move.target[k] === undefined ? 0 : move.target[k] - start[k],
            ),
          )
        : 0;
      const minutes = length / Math.max(1, move.request.feedRateMmPerMin);
      // The simulator's clock may run slower than real time; allow for it generously.
      const timeoutMs = 30_000 + minutes * 60_000 * 20;
      const ended = waitForMoveEnd(controller, move.target, timeoutMs);
      try {
        await controller.jog(cmd(actor), move.request);
      } catch (err) {
        ended.catch(() => undefined);
        throw err;
      }
      if (!(await ended) || epoch !== sequenceEpoch) {
        throw new ActionError('INTERRUPTED', `${label} was stopped`, 409);
      }
    }
  };
  const requireSim = () => {
    if (!runtime.sim) throw new ActionError('SIMULATION_ONLY', 'Only available in simulation mode');
    return runtime.sim;
  };
  /** The tool an artwork is planned for: its own CAM tool, else the installed one. */
  const artworkSetup = (item?: StagedArtwork) => {
    const tool =
      (item?.toolId ? workspace.getTool(item.toolId) : null) ?? workspace.getInstalledTool();
    if (!tool) {
      throw new ActionError(
        'TOOL_REQUIRED',
        'Choose the tool for this drawing (toolId) or record the installed tool first',
      );
    }
    return { tool, stock: workspace.getWorkpiece() };
  };
  const diameterOf = (toolId: string) => workspace.getTool(toolId)?.diameterMm ?? null;
  /** The drawing's jobs per tool as one program with guided tool changes (services/program.ts). */
  const programView = (artworkId?: string) => {
    const item = artwork.get(artworkId);
    const { tool, stock } = artworkSetup(item);
    const snap = controller.getSnapshot();
    const running = jobs.currentExecution();
    const tools = artwork.programTools(item, stock, artworkTool(tool));
    return describeProgram({
      artworkId: item.id,
      name: item.name,
      startedAt: item.programStartedAt ?? null,
      tools,
      jobFor: (toolId) =>
        tools.length > 1 ? (item.groupJobs?.[`tool:${toolId}`] ?? null) : item.jobId,
      jobs: jobs.list(),
      approvals: jobs.listApprovals(),
      installedToolId: workspace.getInstalledTool()?.id ?? null,
      toolInfo: (id) => {
        const t = workspace.getTool(id);
        return t ? { name: t.name, diameterMm: t.diameterMm } : null;
      },
      machine: {
        state: snap.state,
        ready: snap.ready,
        zReferenced: snap.flags.zReferenced,
        notReadyReasons: snap.notReadyReasons,
        runningJobId: running?.status === 'running' ? running.jobId : null,
      },
    });
  };
  const artworkCall = <T>(fn: () => T): T => {
    try {
      return fn();
    } catch (err) {
      if (err instanceof ArtworkError) throw new ActionError(err.code, err.message, err.status);
      throw err;
    }
  };

  /**
   * The machining spec of an artwork job (create_engraving_job, create_tile_jobs): the drawing's
   * tool or one tool of a drawing with a tool per object, with the cutting data of that tool.
   */
  const engravingSpec = ({
    artworkId,
    widthMm,
    depthMm,
    name,
    group,
    toolId: forTool,
    apply = true,
  }: {
    artworkId?: string | undefined;
    widthMm?: number | undefined;
    depthMm?: number | undefined;
    name?: string | undefined;
    group?: 'vcarve' | 'through' | undefined;
    toolId?: string | undefined;
    /** Store depth, width and name on the drawing; false for a read-only view. */
    apply?: boolean;
  }) => {
    const item = artwork.get(artworkId);
    const setup = artworkSetup(item);
    const { stock } = setup;
    // A tool per object (Estlcam): one job per tool, each with only that tool's objects.
    const analyzed = artwork.analyze(item, stock, artworkTool(setup.tool));
    const used = artwork.toolsUsed(item, analyzed.geometry, analyzed.modes);
    if (!forTool && !group && used.length > 1) {
      throw new ActionError(
        'ONE_JOB_PER_TOOL',
        `The objects use ${used.length} tools (${used.join(', ')}). Create one job per tool with toolId; run them one after the other with a tool change between.`,
      );
    }
    const jobToolId = forTool ?? null;
    const jobTool =
      jobToolId === null
        ? setup.tool
        : jobToolId === 'installed'
          ? workspace.getInstalledTool()
          : workspace.getTool(jobToolId);
    if (!jobTool) {
      throw new ActionError('UNKNOWN_TOOL', `Unknown tool '${String(jobToolId)}' (see list_tools)`);
    }
    const tool = jobTool;
    const ownJob = jobToolId === null || jobToolId === (item.toolId ?? 'installed');
    // Tool default → workpiece material → this job's overrides (for the drawing's tool).
    const cut = workspace.cuttingData({
      toolId: tool.id,
      job: ownJob
        ? {
            feedRateMmPerMin: item.feedRateMmPerMin,
            plungeRateMmPerMin: item.plungeRateMmPerMin,
            depthPerPassMm: item.depthPerPassMm,
            stepoverPercent: item.stepoverPercent,
          }
        : {},
    })!;
    if (!cut.feedRateMmPerMin || !cut.plungeRateMmPerMin || !cut.depthPerPassMm) {
      throw new ActionError(
        'TOOL_SETTINGS_REQUIRED',
        `Set the feed, plunge feed and depth per pass of the tool "${tool.name}" (Workpiece & tools)`,
      );
    }
    if (apply) artwork.update(item, stock, artworkTool(setup.tool), { depthMm, widthMm, name });
    const spec = artwork.spec(
      item,
      stock,
      tool,
      {
        feedRateMmPerMin: cut.feedRateMmPerMin,
        plungeRateMmPerMin: cut.plungeRateMmPerMin,
        // A job's own depth per pass may exceed the diameter (the CAM warns); defaults may not.
        depthPerPassMm:
          cut.source.depthPerPassMm === 'job'
            ? cut.depthPerPassMm
            : Math.min(cut.depthPerPassMm, tool.diameterMm),
        // The job's own travel height (Estlcam Sicherheitshöhe), else the profile's.
        safeZMm: item.safeZMm ?? profile.safety.defaultSafeZMm,
        // Spindle on the relay (B-40): M3 at the start, M5 at the end. A relay only switches,
        // so the speed is the maximum ($30).
        ...(profile.spindle.control === 'grbl' && profile.spindle.maxRpm > 0
          ? { spindleRpm: profile.spindle.maxRpm }
          : {}),
      },
      cut.stepoverPercent,
      group,
      jobToolId ?? undefined,
      // Set on purpose for this job or this tool; material presets do not count.
      cut.source.stepoverPercent === 'job' || cut.source.stepoverPercent === 'tool',
      diameterOf,
    );
    return { item, setup, stock, spec, jobToolId, tool };
  };

  /** Side view of the drawing's G-code per tool, made now without a job (services/side-view.ts). */
  const sideView = (artworkId: string | undefined, includeSegments: boolean) => {
    const item = artwork.get(artworkId);
    const { tool: drawingTool, stock } = artworkSetup(item);
    const used = programOrder(artwork.programTools(item, stock, artworkTool(drawingTool)));
    const described = artwork.describe(item, stock, artworkTool(drawingTool), false, diameterOf);
    let corner: [number, number] = [0, 0];
    let safeZMm = item.safeZMm ?? profile.safety.defaultSafeZMm;
    const tools = (used.length ? used : [{ toolId: drawingTool.id, through: false }]).map(
      ({ toolId }) => {
        const info =
          toolId === 'installed' ? workspace.getInstalledTool() : workspace.getTool(toolId);
        const base = {
          toolId,
          name: info?.name ?? toolId,
          type: info?.type ?? 'unknown',
          diameterMm: info?.diameterMm ?? 0,
          angleDeg: info?.angleDeg,
          tipDiameterMm: info?.tipDiameterMm,
        };
        try {
          const { spec } = engravingSpec({
            artworkId: item.id,
            ...(used.length > 1 ? { toolId } : {}),
            apply: false,
          });
          const op = spec.operations.find((o) => o.type === 'engrave-artwork');
          if (op?.type === 'engrave-artwork' && op.zeroOnDrawing && op.stockCornerMm) {
            corner = [op.stockCornerMm[0], op.stockCornerMm[1]];
          }
          safeZMm = spec.cutting.safeZMm;
          return { ...base, result: generateJob(spec) };
        } catch (err) {
          return { ...base, result: null, error: err instanceof Error ? err.message : String(err) };
        }
      },
    );
    const lineLabel = (i: number) => {
      const line = described.openLines[i] as { fromText?: number; fromHand?: number } | undefined;
      if (line?.fromText !== undefined) return `Text ${line.fromText + 1}, line ${i + 1}`;
      if (line?.fromHand !== undefined) return `Drawn line ${line.fromHand + 1}`;
      return `Line ${i + 1}`;
    };
    return buildSideView({
      stock: {
        widthMm: stock.widthMm,
        depthMm: stock.depthMm,
        thicknessMm: stock.thicknessMm,
        xMm: corner[0],
        yMm: corner[1],
      },
      spoilboard: stock.spoilboard ?? null,
      safeZMm,
      tools,
      label: (key) =>
        key.startsWith('s')
          ? (described.shapes.find((x) => x.index === Number(key.slice(1)))?.label ??
            `Shape ${key.slice(1)}`)
          : key.startsWith('l')
            ? lineLabel(Number(key.slice(1)))
            : key,
      includeSegments,
    });
  };

  const resumeCall = <T>(fn: () => T): T => {
    try {
      return fn();
    } catch (err) {
      if (err instanceof ResumeError) throw new ActionError(err.code, err.message, 409);
      throw err;
    }
  };
  // Hold-to-jog: short jog segments are queued while keep-alives arrive. The queued motion never
  // runs more than HOLD_LEAD_S of wall time ahead, so silence (button released, frozen browser,
  // network or server gone) stops the axis within that time; the dead-man also cancels at once.
  const clock = runtime.operatorClock;
  const hold = (() => {
    let state: {
      /** Direction per moving axis; several axes move together along their diagonal. */
      directions: Partial<Record<Axis, 1 | -1>>;
      feed: number;
      started: number;
      last: number;
      planned: number;
      limit: number;
      actor: Actor;
    } | null = null;
    let timer: ReturnType<typeof clock.setInterval> | null = null;
    const stop = (cancelJog: boolean, reason?: string) => {
      if (!state) return;
      state = null;
      if (timer !== null) clock.clearInterval(timer);
      timer = null;
      if (cancelJog) {
        try {
          controller.jogCancel(cmd(LOCAL_OPERATOR));
        } catch {
          // Already standing.
        }
      }
      if (reason) {
        store.appendAudit({
          actor: LOCAL_OPERATOR,
          action: 'jog.hold.stop',
          outcome: 'completed',
          details: { reason },
        });
      }
    };
    /** Queues the next segment so the planned motion reaches HOLD_LEAD_S past now. */
    const extend = async () => {
      const h = state;
      if (!h) return;
      const elapsed = (clock.now() - h.started) / 1000;
      const target = Math.min(h.limit, (h.feed / 60) * (elapsed + HOLD_LEAD_S));
      const segment = target - h.planned;
      if (segment < (h.feed / 60) * HOLD_MIN_SEGMENT_S && target < h.limit) return;
      if (segment < 0.001) return;
      h.planned = target;
      // Path length along the diagonal: each axis gets its share (unit vector).
      const moving = Object.entries(h.directions) as [Axis, 1 | -1][];
      const share = segment / Math.sqrt(moving.length);
      try {
        await controller.jog(cmd(h.actor), {
          distance: Object.fromEntries(moving.map(([a, d]) => [a, d * share])),
          feedRateMmPerMin: h.feed,
        });
      } catch (err) {
        stop(true);
        throw err;
      }
    };
    return {
      async start(
        directions: Partial<Record<Axis, 1 | -1>>,
        feed: number,
        limit: number,
        actor: Actor,
      ) {
        stop(true);
        const now = clock.now();
        state = { directions, feed, started: now, last: now, planned: 0, limit, actor };
        timer = clock.setInterval(() => {
          if (state && clock.now() - state.last > HOLD_TIMEOUT_MS) {
            stop(true, 'dead-man: no keep-alive from the button');
          }
        }, 50);
        await extend();
      },
      stop,
      async keepAlive() {
        if (!state) return false;
        state.last = clock.now();
        await extend();
        return state !== null;
      },
    };
  })();

  const createJob: Handlers['create_job'] = ({ request, ...spec }, actor) => {
    const r = jobs.createFromSpec(spec, actor, {
      source: actor.kind === 'ai' ? 'assistant' : 'cam',
      request,
    });
    if (!r.ok) throw new JobError('CAM_FAILED', 'CAM could not generate the job', r.diagnostics);
    hub.publish({ type: 'ui', command: { jobId: r.job.id } });
    return {
      jobId: r.job.id,
      name: r.job.name,
      revisionId: r.revisionId,
      camDiagnostics: r.diagnostics,
      summary: r.camSummary,
      validation: { ok: r.validation.ok, diagnostics: r.validation.report.diagnostics },
    };
  };

  const machineStatus = () => {
    const s = controller.getSnapshot();
    const exec = jobs.currentExecution();
    return {
      mode: runtime.mode,
      feedWarning: feedOverrideWarning(s.feedOverridePercent, jobs.runningCut()),
      armed: runtime.armed,
      state: s.state,
      ready: s.ready,
      notReadyReasons: s.notReadyReasons,
      alarm: s.alarm,
      flags: s.flags,
      installedToolId: s.installedToolId,
      job:
        s.program && exec
          ? {
              jobId: exec.jobId,
              completedLines: s.program.completedLines,
              totalLines: s.program.totalLines,
            }
          : null,
    };
  };

  return {
    // observation
    get_machine_status: () => machineStatus(),
    get_machine_position: () => {
      const s = controller.getSnapshot();
      return {
        mode: runtime.mode,
        machine: s.status?.mpos ?? null,
        work: s.status ? workPosition(s.status) : null,
        simulatedToolTip: runtime.sim?.adapter.tipPosition() ?? null,
        flags: s.flags,
        note: 'Machine Z is not absolute on this machine (no Z switch); rely on the work Z reference.',
      };
    },
    get_machine_settings: (_a, actor) => controller.readSettings({ actor }),
    compare_machine_settings: async (_a, actor) => ({
      mismatches: compareProfileWithGrblSettings(profile, await controller.readSettings({ actor })),
    }),
    get_machine_capabilities: () => ({
      name: profile.name,
      travelMm: {
        x: profile.axes.X.travelMm,
        y: profile.axes.Y.travelMm,
        z: profile.axes.Z.travelMm,
      },
      maxRateMmPerMin: {
        x: profile.axes.X.maxRateMmPerMin,
        y: profile.axes.Y.maxRateMmPerMin,
        z: profile.axes.Z.maxRateMmPerMin,
      },
      homing: profile.homing,
      spindle: profile.spindle,
      probe: profile.probe,
      safety: profile.safety,
      limitations: [
        'No Z limit switch: Z travel is not a verified envelope',
        'Spindle is manual: M3/M5 have no effect; the operator switches it',
        'Soft limits disabled in GRBL; Envisix validates the envelope',
        'Tool changes (M6) are not supported inside jobs; a drawing with several tools runs as a program of one job per tool with a guided tool change between (get_program)',
      ],
    }),
    get_workspace_state: () => ({
      mode: runtime.mode,
      armed: runtime.armed,
      live: { available: ctx.liveAvailable, serialPort: ctx.serialPort ?? null },
      machine: controller.getSnapshot(),
      workspace: workspace.state(),
      simulation: simulationState(runtime),
      execution: jobs.currentExecution(),
      ui,
      agent: { url: config.agentUrl ?? null },
      profile: {
        id: profile.id,
        name: profile.name,
        axes: profile.axes,
        homing: profile.homing,
        spindle: profile.spindle,
        probe: profile.probe,
        safety: profile.safety,
        orientation: profile.orientation,
      },
    }),
    view_screen: () => {
      const job = ui.jobId ? (jobs.list().find((j) => j.id === ui.jobId) ?? null) : null;
      return {
        tab: ui.tab,
        cam: ui.cam ?? null,
        selectedJob: job
          ? {
              id: job.id,
              name: job.name,
              revisionId: job.currentRevision?.id ?? null,
              validation: job.lastValidation,
              lastExecution: job.lastExecution?.status ?? null,
            }
          : null,
        pendingApprovals: jobs
          .listApprovals()
          .filter((a) => a.status === 'pending' || a.status === 'approved')
          .map((a) => ({ id: a.id, job: a.jobName, status: a.status })),
        machine: machineStatus(),
        workpiece: workspace.getWorkpiece(),
        installedTool: workspace.getInstalledTool()?.name ?? null,
      };
    },
    get_audit_log: ({ limit }) => store.recentAudit(limit),
    list_serial_ports: async () => {
      if (!ctx.liveAvailable || !ctx.discoverSerialPorts) {
        throw new ActionError(
          'LIVE_UNAVAILABLE',
          'Serial discovery requires a local CNC server',
          409,
        );
      }
      const { usb, portHint } = profile.controller;
      const normalize = (id: string | undefined) =>
        id?.toLowerCase().replace(/^0x/, '').padStart(4, '0');
      const ports = (await ctx.discoverSerialPorts()).map((port) => ({
        ...port,
        matchesProfile: Boolean(
          usb &&
          normalize(port.vendorId) === normalize(usb.vendorId) &&
          normalize(port.productId) === normalize(usb.productId),
        ),
      }));
      const matches = ports.filter((port) => port.matchesProfile);
      const hinted = ports.find(
        (port) => port.path === portHint && (!port.vendorId || !port.productId),
      );
      const suggested =
        matches.length === 1 ? matches[0]?.path : matches.length === 0 ? hinted?.path : undefined;
      return { configured: ctx.serialPort ?? null, ports, suggested: suggested ?? null };
    },

    // UI sync
    navigate_ui: (args) => {
      if (args.jobId && !jobs.list().some((j) => j.id === args.jobId)) {
        throw new ActionError('NOT_FOUND', `Job ${args.jobId} not found`, 404);
      }
      hub.publish({ type: 'ui', command: args });
      return { ok: true, shown: args };
    },
    set_ui_context: (args) => {
      if (args.tab !== undefined) ui.tab = args.tab;
      if (args.jobId !== undefined) ui.jobId = args.jobId;
      if (args.cam !== undefined) ui.cam = args.cam;
      ui.updatedAt = new Date().toISOString();
      return ui;
    },
    select_cam_objects: ({ shapes }) => {
      const selection = [...new Set(shapes)].sort((a, b) => a - b);
      hub.publish({ type: 'ui', command: { tab: 'cam', camSelection: selection } });
      return { ok: true, selected: selection };
    },

    // workspace & tools
    get_workpiece: () => workspace.getWorkpiece(),
    set_workpiece: (args) => workspace.setWorkpiece(args),
    list_tools: () => workspace.listTools(),
    get_current_tool: () => {
      const tool = workspace.getInstalledTool();
      // With the values that apply for the workpiece material.
      return tool ? { ...tool, cutting: workspace.cuttingData({ toolId: tool.id }) } : null;
    },
    save_tool: (args) => workspace.saveTool(args),
    list_materials: () => workspace.listMaterials(),
    save_material: (args) => workspace.saveMaterial(args),
    delete_material: ({ name }) => workspace.deleteMaterial(name),
    delete_tool: ({ id }) => {
      workspace.deleteTool(id);
      return { deleted: id };
    },
    get_cutting_data: ({ toolId, material }) => {
      const data = workspace.cuttingData({ toolId, material });
      if (!data)
        throw new ActionError(
          'NO_TOOL',
          toolId ? `Unknown tool '${toolId}'` : 'No tool installed',
          404,
        );
      return data;
    },
    install_tool: ({ toolId }, actor) => ({
      installed: workspace.installTool(toolId, actor, runtime.lease),
    }),
    list_probes: () => ({
      probes: workspace.listProbes(),
      activeProbeId: workspace.getActiveProbe()?.id ?? null,
    }),
    save_probe: (probe) => workspace.saveProbe(probe),
    duplicate_probe: ({ id, newId, name }) => workspace.duplicateProbe(id, { id: newId, name }),
    delete_probe: ({ id }) => {
      workspace.deleteProbe(id);
      return { ok: true };
    },
    select_probe: ({ id }) => ({ active: workspace.selectProbe(id) }),
    set_touch_plate_thickness: ({ thicknessMm }) => {
      workspace.setTouchPlateThickness(thicknessMm);
      return { thicknessMm };
    },

    // machine
    set_machine_mode: async (args, actor) => {
      if (
        args.mode === runtime.mode &&
        (args.mode === 'simulation' || !args.serialPort || args.serialPort === ctx.serialPort)
      ) {
        return { mode: runtime.mode, armed: runtime.armed };
      }
      const state = controller.getSnapshot().state;
      if ((state !== 'DISCONNECTED' && state !== 'CONNECTION_LOST') || jobs.currentExecution()) {
        throw new ActionError(
          'MACHINE_BUSY',
          'Disconnect the controller and finish the current job before switching modes',
          409,
        );
      }
      if (args.mode === 'hardware' && !ctx.liveAvailable) {
        throw new ActionError(
          'LIVE_UNAVAILABLE',
          'Interactive live mode requires a local CNC server',
          409,
        );
      }
      if (args.mode === 'hardware' && !(args.serialPort ?? ctx.serialPort)) {
        throw new ActionError(
          'LIVE_UNAVAILABLE',
          'Choose a serial port to enable live mode on this server',
          409,
        );
      }
      await ctx.switchMode(
        args.mode,
        args.mode === 'hardware' ? args.serialPort : undefined,
        actor,
      );
      return { mode: ctx.runtime.mode, armed: ctx.runtime.armed };
    },
    arm_hardware: ({ armed }, actor) => {
      if (runtime.mode !== 'hardware') {
        throw new ActionError('HARDWARE_ONLY', 'Arming only applies to hardware mode');
      }
      runtime.armed = armed;
      store.appendAudit({
        actor,
        action: armed ? 'hardware.arm' : 'hardware.disarm',
        outcome: 'completed',
      });
      hub.publish({ type: 'machine', snapshot: { ...controller.getSnapshot(), armed } });
      return { armed };
    },
    connect_machine: async (_a, actor) => {
      await controller.connect(cmd(actor));
      return machineStatus();
    },
    disconnect_machine: async (_a, actor) => {
      await controller.disconnect(cmd(actor));
      return machineStatus();
    },
    home_machine: async (_a, actor) => {
      await controller.home(cmd(actor));
      return machineStatus();
    },
    unlock_machine: async (_a, actor) => {
      await controller.unlock(cmd(actor));
      return machineStatus();
    },
    jog_machine: async (args, actor) => {
      const axes = (v: Partial<Record<Axis, number | undefined>> | undefined) => {
        const out: Partial<Record<Axis, number>> = {};
        for (const k of ['X', 'Y', 'Z'] as const) {
          const n = v?.[k];
          if (n !== undefined) out[k] = n;
        }
        return out;
      };
      await controller.jog(
        cmd(actor),
        args.machineTarget
          ? { machineTarget: axes(args.machineTarget), feedRateMmPerMin: args.feedRateMmPerMin }
          : { distance: axes(args.distance), feedRateMmPerMin: args.feedRateMmPerMin },
      );
      return { accepted: true };
    },
    get_machine_travel: () => ctx.machineTravel.describe(),
    set_spindle_control: ({ control }, actor) => {
      if (actor.kind !== 'operator')
        throw new ActionError(
          'FORBIDDEN_ACTOR',
          'Only the operator can change the spindle control',
          403,
        );
      const state = controller.getSnapshot().state;
      if (!['IDLE', 'DISCONNECTED', 'CONNECTED_UNKNOWN', 'ALARM'].includes(state))
        throw new ActionError(
          'ILLEGAL_STATE',
          `Change the spindle control while the machine is idle (now ${state})`,
          409,
        );
      const r = ctx.machineSpindle.set(control);
      const invalidatedApprovals = jobs.invalidateApprovals('Spindle control changed');
      return { ...r, invalidatedApprovals };
    },
    calibration_jog: async ({ axis, distanceMm, feedRateMmPerMin }, actor) => {
      await controller.jog(cmd(actor), {
        distance: { [axis]: distanceMm },
        feedRateMmPerMin,
        calibration: true,
      });
      return { accepted: true };
    },
    set_machine_travel: ({ axis, travelMm }, actor) => {
      if (actor.kind !== 'operator')
        throw new ActionError('FORBIDDEN_ACTOR', 'Only the operator can change the travel', 403);
      const state = controller.getSnapshot().state;
      if (!['IDLE', 'DISCONNECTED', 'CONNECTED_UNKNOWN', 'ALARM'].includes(state))
        throw new ActionError(
          'ILLEGAL_STATE',
          `Change the travel while the machine is idle (now ${state})`,
          409,
        );
      try {
        return ctx.machineTravel.set(axis, travelMm);
      } catch (error) {
        if (error instanceof RangeError)
          throw new ActionError('INVALID_REQUEST', error.message, 400);
        throw error;
      }
    },
    cancel_jog: (_a, actor) => {
      interruptSequences();
      hold.stop(false);
      // Releasing a hold-to-jog button after the axis already stopped is not an error.
      const state = controller.getSnapshot().state;
      if (state === 'JOGGING' || state === 'HOLD') controller.jogCancel(cmd(actor));
      return { ok: true };
    },
    jog_hold_start: async ({ axis, direction, directions, feedRateMmPerMin }, actor) => {
      const dirs: Partial<Record<Axis, 1 | -1>> =
        axis !== undefined && direction !== undefined ? { [axis]: direction } : {};
      for (const a of ['X', 'Y', 'Z'] as const) {
        const d = directions?.[a];
        if (d !== undefined) dirs[a] = d;
      }
      const moving = Object.entries(dirs) as [Axis, 1 | -1][];
      const snap = controller.getSnapshot();
      const feed = controller.effectiveJogFeed(
        moving.map(([a]) => a),
        feedRateMmPerMin,
      );
      // `limit` is the path length; each axis moves limit / sqrt(n) of it.
      const perAxis = Math.sqrt(moving.length);
      // Per press at most HOLD_MAX_SECONDS of motion; Z (no switch) at most HOLD_MAX_Z_MM.
      let limit = (feed * HOLD_MAX_SECONDS) / 60;
      if (dirs.Z !== undefined) limit = Math.min(limit, HOLD_MAX_Z_MM * perAxis);
      const status = snap.status;
      for (const [a, d] of moving) {
        if (!(snap.flags.xyHomed && status && (a !== 'Z' || profile.safety.zEnvelopeTrusted))) {
          continue;
        }
        const range = workingEnvelope(profile)[a];
        const pos = status.mpos[a.toLowerCase() as 'x' | 'y' | 'z'];
        const room = d > 0 ? range.max - pos : pos - range.min;
        if (room - HOLD_ENVELOPE_MARGIN_MM < 0.05) {
          throw new ActionError('AT_TRAVEL_END', `${a} is at the end of its travel`);
        }
        limit = Math.min(limit, (room - HOLD_ENVELOPE_MARGIN_MM) * perAxis);
      }
      if (limit < 0.05) {
        throw new ActionError('AT_TRAVEL_END', 'No room to jog in that direction');
      }
      await hold.start(dirs, feed, limit, actor);
      return {
        maxDistanceMm: Math.round(limit * 1000) / 1000,
        feedRateMmPerMin: feed,
        deadManMs: HOLD_TIMEOUT_MS,
      };
    },
    jog_hold_keepalive: async () => ({ active: await hold.keepAlive() }),
    go_to_work_zero: async ({ feedRateMmPerMin, confirmToolClear }, actor) => {
      const snap = controller.getSnapshot();
      if (!snap.ready && !snap.flags.zReferenced) {
        // Right after homing and restoring the zero: no Z reference, so no safe height to lift to.
        if (
          snap.state !== 'IDLE' ||
          !snap.status ||
          !snap.flags.xyHomed ||
          !snap.flags.workOffsetValid ||
          !snap.flags.statusFresh
        ) {
          requireReadyPosition('go to work zero');
        }
        if (confirmToolClear !== true) {
          throw new ActionError(
            'TOOL_CLEARANCE_UNCONFIRMED',
            'Z is not referenced, so there is no safe height. Raise the tool clear of the workpiece and clamps, then confirm it (confirmToolClear).',
            409,
          );
        }
        const status = snap.status!;
        const feed = controller.effectiveJogFeed(['X', 'Y'], feedRateMmPerMin ?? 2000);
        await runSequence(actor, 'Go to work zero (Z not referenced)', [
          xyMove(status.wco.x, status.wco.y, feed),
        ]);
        return machineStatus();
      }
      const status = requireReadyPosition('go to work zero');
      const feed = controller.effectiveJogFeed(['X', 'Y'], feedRateMmPerMin ?? 2000);
      await runSequence(actor, 'Go to work zero', [
        ...safeZMoves(status),
        xyMove(status.wco.x, status.wco.y, feed),
      ]);
      return machineStatus();
    },
    trace_job_outline: async ({ revisionId, feedRateMmPerMin }, actor) => {
      const status = requireReadyPosition('trace the job outline');
      const validation = jobs.validate(revisionId);
      const errors = validation.report.diagnostics.filter((d) => d.severity === 'error');
      if (errors.length > 0) {
        throw new ActionError(
          'VALIDATION_FAILED',
          `Fix the job's validation errors first: ${errors.map((e) => e.message).join('; ')}`,
          409,
        );
      }
      const bounds = validation.report.cutBounds;
      if (!bounds) throw new ActionError('NO_CUTS', 'The job has no cutting moves to trace');
      // The rectangle the tool edge reaches, not only its centre line.
      const r = (workspace.getInstalledTool()?.diameterMm ?? 0) / 2;
      const x0 = bounds.min.x - r + status.wco.x;
      const x1 = bounds.max.x + r + status.wco.x;
      const y0 = bounds.min.y - r + status.wco.y;
      const y1 = bounds.max.y + r + status.wco.y;
      const feed = controller.effectiveJogFeed(['X', 'Y'], feedRateMmPerMin ?? 1500);
      store.appendAudit({
        actor,
        action: 'job.outline',
        outcome: 'accepted',
        details: {
          revisionId,
          work: {
            x: [x0 - status.wco.x, x1 - status.wco.x],
            y: [y0 - status.wco.y, y1 - status.wco.y],
          },
        },
      });
      await runSequence(actor, 'Outline trace', [
        ...safeZMoves(status),
        xyMove(x0, y0, feed),
        xyMove(x1, y0, feed),
        xyMove(x1, y1, feed),
        xyMove(x0, y1, feed),
        xyMove(x0, y0, feed),
      ]);
      return {
        traced: {
          xMm: [x0 - status.wco.x, x1 - status.wco.x],
          yMm: [y0 - status.wco.y, y1 - status.wco.y],
          toolRadiusMm: r,
        },
        position: machineStatus(),
      };
    },
    save_work_zero: ({ clear }) => {
      if (clear) {
        workspace.clearSavedZero();
        return { savedZero: null };
      }
      const snapshot = controller.getSnapshot();
      const wco = snapshot.status?.wco;
      if (!snapshot.flags.workOffsetValid || !snapshot.flags.xyHomed || !wco) {
        throw new ActionError(
          'WORK_ZERO_NOT_SET',
          'Home X/Y and set the X/Y work zero first; then it can be saved as the default',
          409,
        );
      }
      // The G54 origin in machine coordinates equals the work offset.
      return { savedZero: workspace.saveZero({ x: wco.x, y: wco.y }) };
    },
    restore_work_zero: async (_args, actor) => {
      const saved = workspace.getSavedZero();
      if (!saved) {
        throw new ActionError('NO_SAVED_ZERO', 'No work zero is saved yet', 409);
      }
      await controller.restoreWorkZero(cmd(actor), { x: saved.x, y: saved.y });
      return { restored: saved };
    },
    set_work_zero: async ({ axes, edges, paperMm }, actor) => {
      // Touching off by hand: the tool centre is a radius (plus the paper) away from the edge.
      const at: Partial<Record<'X' | 'Y' | 'Z', number>> = {};
      const paper = paperMm ?? 0;
      if (edges?.X || edges?.Y) {
        const tool = workspace.getInstalledTool();
        if (!tool) {
          throw new ActionError('TOOL_REQUIRED', 'Record the installed tool to touch off an edge');
        }
        const reach = tool.diameterMm / 2 + paper;
        if (edges.X && axes.includes('X')) at.X = edges.X === 'left' ? -reach : reach;
        if (edges.Y && axes.includes('Y')) at.Y = edges.Y === 'front' ? -reach : reach;
      }
      if (paper > 0 && axes.includes('Z')) at.Z = paper;
      if (axes.includes('Z')) {
        const snapshot = controller.getSnapshot();
        if (!snapshot.flags.statusFresh || !snapshot.installedToolId) {
          throw new ActionError(
            'Z_REFERENCE_UNAVAILABLE',
            'Manual Z zero requires a fresh controller position and an installed tool',
            409,
          );
        }
      }
      await controller.setWorkZero(cmd(actor), axes, at);
      return machineStatus();
    },
    probe_z: async (args, actor) => {
      // A thickness given here is the measured Z offset of the active probe (or a new measured plate).
      if (args.touchPlateThicknessMm) workspace.setTouchPlateThickness(args.touchPlateThicknessMm);
      const probe = workspace.getActiveProbe();
      if (!probe) {
        throw new ActionError(
          'NO_PROBE',
          'Select the probe on the machine (Setup or Probe library)',
        );
      }
      if (!probe.axes.includes('Z')) {
        throw new ActionError('PROBE_AXIS_UNSUPPORTED', `${probe.name} cannot probe Z`);
      }
      // One engine for every probe type: the profile's effective Z offset and probing parameters.
      return controller.probeZ(cmd(actor), {
        touchPlateThicknessMm: probe.offsets.zMm,
        maxTravelMm: args.maxTravelMm ?? probe.probing.maxDistanceMm,
        feedRateMmPerMin: probe.probing.feedRateMmPerMin,
        retractMm: probe.probing.retractMm,
      });
    },
    measure_tool_length: async ({ probeId }, actor) => {
      const setters = workspace
        .listProbes()
        .filter((p) => p.placement.mode === 'bed-fixed' && p.axes.includes('Z'));
      const setter = probeId ? setters.find((p) => p.id === probeId) : setters[0];
      if (!setter || (!probeId && setters.length > 1)) {
        throw new ActionError(
          'NO_TOOL_SETTER',
          probeId
            ? `'${probeId}' is not a probe fixed on the bed`
            : setters.length > 1
              ? `Several tool setters: choose one of ${setters.map((p) => p.id).join(', ')}`
              : 'Add the tool setter to the probe library with placement "Fixed on the bed"',
        );
      }
      if (!workspace.getInstalledTool()) {
        throw new ActionError('TOOL_REQUIRED', 'Record the installed tool first');
      }
      const r = await controller.measureToolLength(cmd(actor), {
        probeId: setter.id,
        position: { x: setter.placement.xMm, y: setter.placement.yMm },
        feedRateMmPerMin: setter.probing.feedRateMmPerMin,
        maxDistanceMm: setter.probing.maxDistanceMm,
        retractMm: setter.probing.retractMm,
      });
      return { ...r, probe: setter.id, status: machineStatus() };
    },
    probe_corner: async ({ operation }, actor) => {
      const probe = workspace.getActiveProbe();
      if (!probe) {
        throw new ActionError(
          'NO_PROBE',
          'Select the probe on the machine (Setup or Probe library)',
        );
      }
      // The engine refuses what the probe cannot do, not only the UI.
      if (!probe.axes.includes('X') || !probe.axes.includes('Y')) {
        throw new ActionError(
          'PROBE_AXIS_UNSUPPORTED',
          `${probe.name} can only probe ${probe.axes.join(', ')}`,
        );
      }
      if (operation === 'xyz' && !probe.axes.includes('Z')) {
        throw new ActionError('PROBE_AXIS_UNSUPPORTED', `${probe.name} cannot probe Z`);
      }
      if (
        probe.placement.mode !== 'stock-corner' ||
        !probe.geometry.widthMm ||
        !probe.geometry.lengthMm
      ) {
        throw new ActionError(
          'PROBE_PLACEMENT',
          'Corner probing needs the plate on a stock corner (probe placement: at a stock corner)',
        );
      }
      const tool = workspace.getInstalledTool();
      if (!tool) throw new ActionError('TOOL_REQUIRED', 'Record the installed tool first');
      if (tool.type === 'v-bit') {
        throw new ActionError(
          'TOOL_UNSUITABLE',
          'X/Y probing needs a cylindrical tool (end mill); a V-bit cannot touch a side face reliably',
        );
      }
      const wp = workspace.getWorkpiece();
      const r = await controller.probeCorner(cmd(actor), {
        operation,
        direction: cornerDirections(probe.placement.corner),
        toolRadiusMm: tool.diameterMm / 2,
        offsets: probe.offsets,
        stock: { widthMm: wp.widthMm, depthMm: wp.depthMm },
        plate: {
          widthMm: probe.geometry.widthMm,
          lengthMm: probe.geometry.lengthMm,
          heightMm: probe.geometry.heightMm,
        },
        feedRateMmPerMin: probe.probing.feedRateMmPerMin,
        maxDistanceMm: probe.probing.maxDistanceMm,
        retractMm: probe.probing.retractMm,
      });
      return {
        operation,
        probe: probe.id,
        corner: probe.placement.corner,
        angleDeg: r.angleDeg ?? null,
        contacts: r.contacts,
        status: machineStatus(),
      };
    },
    feed_hold: (_a, actor) => {
      interruptSequences();
      controller.feedHold(cmd(actor));
      return { ok: true };
    },
    resume: (_a, actor) => {
      controller.resume(cmd(actor));
      return { ok: true };
    },
    software_stop: (_a, actor) => {
      interruptSequences();
      // Stopping is always allowed: use the operator lease for safety commands.
      controller.softStop({ actor, lease: runtime.lease });
      return { ok: true };
    },
    soft_reset: (_a, actor) => {
      interruptSequences();
      controller.softReset(cmd(actor));
      return { ok: true };
    },
    set_feed_override: ({ percent, deltaPercent }, actor) => {
      if (percent !== undefined) controller.setFeedOverride(cmd(actor), percent);
      else controller.adjustFeedOverride(cmd(actor), deltaPercent!);
      const now = controller.getSnapshot().feedOverridePercent;
      return { percent: now, warning: feedOverrideWarning(now, jobs.runningCut()) };
    },
    console_command: async ({ line }, actor) => {
      hub.publish({ type: 'console', line, direction: 'out' });
      try {
        const response = await controller.console(cmd(actor), line);
        for (const l of response) hub.publish({ type: 'console', line: l, direction: 'in' });
        hub.publish({ type: 'console', line: 'ok', direction: 'in' });
        return { response };
      } catch (err) {
        hub.publish({
          type: 'console',
          line: err instanceof Error ? err.message : String(err),
          direction: 'info',
        });
        throw err;
      }
    },

    // jobs
    list_artworks: () => artwork.list(),
    delete_artwork: ({ artworkId }) =>
      artworkCall(() => {
        artwork.remove(artworkId);
        const current = artwork.current;
        if (current) hub.publish({ type: 'artwork', artworkId: current });
        return { deleted: artworkId, current };
      }),
    open_artwork: ({ artworkId }) =>
      artworkCall(() => {
        const item = artwork.get(artworkId);
        artwork.save();
        hub.publish({ type: 'artwork', artworkId: item.id });
        hub.publish({ type: 'ui', command: { tab: 'cam' } });
        const { tool, stock } = artworkSetup(item);
        return artwork.describe(item, stock, artworkTool(tool), false, diameterOf);
      }),
    stage_engraving_artwork: ({ name, image, width, height, rgba, dxf, replaceArtworkId }) => {
      const put = (
        outline: { svg: string; width: number; height: number },
        options: { source?: 'image' | 'dxf'; nativeWidthMm?: number } = {},
      ) => {
        if (!replaceArtworkId)
          return { item: artwork.stage(name, outline, options), replaced: null };
        const r = artworkCall(() =>
          artwork.replace(replaceArtworkId, outline, { ...options, name }),
        );
        return { item: r.item, replaced: r.report };
      };
      if (dxf) {
        let drawing: ReturnType<typeof parseDxf>;
        try {
          drawing = parseDxf(dxf);
        } catch (err) {
          throw new ActionError('ARTWORK_UNREADABLE', (err as Error).message);
        }
        const outline = dxfToSvg(drawing);
        const { item, replaced } = put(outline, {
          source: 'dxf',
          nativeWidthMm: outline.width,
        });
        hub.publish({ type: 'artwork', artworkId: item.id });
        return {
          artworkId: item.id,
          name,
          ...(replaced ? { replaced } : {}),
          source: 'dxf',
          sizeMm: [Math.round(outline.width * 100) / 100, Math.round(outline.height * 100) / 100],
          contours: drawing.loops.length,
          openLines: drawing.lines.length,
          skipped: drawing.skipped,
          notes: drawing.notes,
        };
      }
      let outline: ReturnType<typeof traceRasterOutline>;
      try {
        const pixels = image
          ? decodeImage(Buffer.from(image, 'base64'))
          : { width: width!, height: height!, rgba: Buffer.from(rgba!, 'base64') };
        outline = traceRasterOutline(pixels.width, pixels.height, pixels.rgba);
      } catch (err) {
        throw new ActionError('ARTWORK_UNREADABLE', (err as Error).message);
      }
      const { item, replaced } = put(outline);
      hub.publish({ type: 'artwork', artworkId: item.id });
      return { artworkId: item.id, name, ...(replaced ? { replaced } : {}) };
    },
    get_artwork: ({ artworkId, includeGeometry }) =>
      artworkCall(() => {
        const item = artwork.get(artworkId);
        const { tool, stock } = artworkSetup(item);
        return artwork.describe(item, stock, artworkTool(tool), includeGeometry, diameterOf);
      }),
    update_artwork: ({ artworkId, toolId, ...change }) =>
      artworkCall(() => {
        const item = artwork.get(artworkId);
        if (toolId !== undefined) {
          if (toolId !== null && !workspace.getTool(toolId)) {
            throw new ActionError('UNKNOWN_TOOL', `Unknown tool '${toolId}' (see list_tools)`);
          }
          item.toolId = toolId;
        }
        for (const set of Object.values(change.shapeSettings ?? {})) {
          if (set.toolId && !workspace.getTool(set.toolId)) {
            throw new ActionError('UNKNOWN_TOOL', `Unknown tool '${set.toolId}' (see list_tools)`);
          }
        }
        const { tool, stock } = artworkSetup(item);
        artwork.update(item, stock, artworkTool(tool), change, diameterOf);
        hub.publish({ type: 'artwork', artworkId: item.id });
        return artwork.describe(item, stock, artworkTool(tool), false, diameterOf);
      }),
    create_engraving_job: ({ artworkId, widthMm, depthMm, name, group, toolId, request }, actor) =>
      artworkCall(() => {
        const { item, setup, stock, spec, jobToolId } = engravingSpec({
          artworkId,
          widthMm,
          depthMm,
          name,
          group,
          toolId,
        });
        const key = jobToolId ? (`tool:${jobToolId}` as const) : group;
        const linked = key ? item.groupJobs?.[key] : item.jobId;
        const existing = linked && jobs.list().some((j) => j.id === linked);
        const r = jobs.createFromSpec(spec, actor, {
          source: actor.kind === 'ai' ? 'assistant' : 'cam',
          ...(existing ? { jobId: linked! } : {}),
          request,
          sourceGeometry: {
            kind: 'artwork',
            name: item.name,
            svg: item.svg,
            aspect: item.aspect,
            modes: item.modes,
            depthMm: item.depthMm,
            widthMm: item.widthMm,
          },
        });
        if (!r.ok && r.diagnostics.some((d) => d.code === 'NOTHING_TO_CUT')) {
          // A DXF loads without operations (Estlcam): say what is missing.
          throw new JobError(
            'NOTHING_TO_CUT',
            'No contour has an operation yet. Give contours Part, Cutout, Engrave, Pocket or Drill, or use the suggested operations (update_artwork useSuggestions).',
            r.diagnostics,
          );
        }
        if (!r.ok)
          throw new JobError('CAM_FAILED', 'CAM could not generate the job', r.diagnostics);
        if (key) item.groupJobs = { ...(item.groupJobs ?? {}), [key]: r.job.id };
        else item.jobId = r.job.id;
        artwork.save();
        hub.publish({ type: 'ui', command: { jobId: r.job.id } });
        hub.publish({ type: 'artwork', artworkId: item.id });
        const shapes = artwork.describe(item, stock, artworkTool(setup.tool), false, diameterOf);
        return {
          jobId: r.job.id,
          name: r.job.name,
          revisionId: r.revisionId,
          camDiagnostics: r.diagnostics,
          summary: r.camSummary,
          validation: { ok: r.validation.ok, diagnostics: r.validation.report.diagnostics },
          artwork: shapes,
        };
      }),
    create_tile_jobs: ({ artworkId, pitchMm, group, toolId, request }, actor) =>
      artworkCall(() => {
        const { item, spec, jobToolId } = engravingSpec({ artworkId, group, toolId });
        const full = generateJob(spec);
        const bounds = full.summary.bounds;
        if (!full.ok || !bounds) {
          throw new JobError('CAM_FAILED', 'CAM could not generate the job', full.diagnostics);
        }
        // The tool reaches X travel; 5 mm stay free at each end for the zero and the tool.
        const pitch = pitchMm ?? Math.floor(profile.axes.X.travelMm - 10);
        const width = bounds.maxX - bounds.minX;
        if (width <= pitch) {
          throw new ActionError(
            'ONE_TILE',
            `The cut is ${Math.round(width)} mm wide and fits in one tile of ${pitch} mm: use create_engraving_job.`,
          );
        }
        const count = Math.ceil(width / pitch);
        const tiles = Array.from({ length: count }, (_, k) => {
          const tile = {
            index: k,
            count,
            fromMm: bounds.minX + k * pitch,
            toMm: k === count - 1 ? bounds.maxX + 1 : bounds.minX + (k + 1) * pitch,
            shiftMm: k * pitch,
          };
          const tileSpec = { ...spec, name: `${spec.name} · tile ${k + 1} of ${count}`, tile };
          return { tile, spec: tileSpec, check: generateJob(tileSpec) };
        });
        const split = tiles.flatMap((t) =>
          t.check.diagnostics.filter((d) => d.code === 'TILE_SPLITS_OBJECT'),
        );
        if (split.length) {
          throw new JobError(
            'TILE_SPLITS_OBJECT',
            `${split.length} object(s) run across a tile edge. Move them, or choose another pitchMm.`,
            split,
          );
        }
        const made = [];
        for (const t of tiles) {
          if (!t.check.ok && t.check.diagnostics.every((d) => d.code === 'NOTHING_TO_CUT'))
            continue;
          const key = `tile:${jobToolId ?? group ?? 'all'}:${t.tile.index}` as const;
          const linked = item.groupJobs?.[key];
          const existing = linked && jobs.list().some((j) => j.id === linked);
          const r = jobs.createFromSpec(t.spec, actor, {
            source: actor.kind === 'ai' ? 'assistant' : 'cam',
            ...(existing ? { jobId: linked! } : {}),
            request,
            sourceGeometry: {
              kind: 'artwork',
              name: item.name,
              svg: item.svg,
              aspect: item.aspect,
              modes: item.modes,
              depthMm: item.depthMm,
              widthMm: item.widthMm,
            },
          });
          if (!r.ok) {
            throw new JobError('CAM_FAILED', 'CAM could not generate the job', r.diagnostics);
          }
          item.groupJobs = { ...(item.groupJobs ?? {}), [key]: r.job.id };
          const shift = Math.round(t.tile.shiftMm * 100) / 100;
          made.push({
            tile: t.tile.index + 1,
            jobId: r.job.id,
            name: r.job.name,
            boardFromMm: Math.round(t.tile.fromMm * 100) / 100,
            boardToMm: Math.round(t.tile.toMm * 100) / 100,
            moveBoardMm: shift,
            step:
              shift === 0
                ? 'Set the zero as usual and run this job first.'
                : `Before this job: move the board ${shift} mm in -X (to the left) and keep Y. Set X0 Y0 again at the board point that was X ${shift} Y0 (mark it before moving the board).`,
            validation: { ok: r.validation.ok, diagnostics: r.validation.report.diagnostics },
          });
        }
        artwork.save();
        const first = made[0];
        if (first) hub.publish({ type: 'ui', command: { jobId: first.jobId } });
        hub.publish({ type: 'artwork', artworkId: item.id });
        return { pitchMm: pitch, count, jobs: made };
      }),
    list_jobs: () => jobs.list(),
    get_program: ({ artworkId }) => artworkCall(() => programView(artworkId)),
    get_side_view: ({ artworkId, includeSegments }) =>
      artworkCall(() => sideView(artworkId, includeSegments)),
    start_program: ({ artworkId }, actor) =>
      artworkCall(() => {
        const item = artwork.get(artworkId);
        item.programStartedAt = new Date().toISOString();
        artwork.save();
        store.appendAudit({
          actor,
          action: 'program.start',
          outcome: 'completed',
          details: { artworkId: item.id },
        });
        hub.publish({ type: 'artwork', artworkId: item.id });
        return programView(item.id);
      }),
    list_resume_points: ({ jobId }) => resumeCall(() => jobs.resumePoints(jobId)),
    create_resume_job: (args, actor) =>
      resumeCall(() => {
        const r = jobs.createResume(args, actor);
        hub.publish({ type: 'ui', command: { jobId: r.job.id } });
        return r;
      }),
    get_job: ({ jobId }) => jobs.get(jobId),
    generate_cam_job: (spec) => {
      const cam = generateJob(spec);
      return {
        ok: cam.ok,
        diagnostics: cam.diagnostics,
        summary: cam.summary,
        lines: cam.gcode.length,
      };
    },
    create_job: createJob,
    import_gcode: (args, actor) => {
      const r = jobs.importGcode(args, actor);
      hub.publish({ type: 'ui', command: { jobId: r.job.id } });
      return r;
    },
    validate_job: ({ revisionId }) => jobs.validate(revisionId),
    export_job_bundle: ({ jobId }) =>
      jobs.exportBundle(jobId, { name: APP_NAME, version: SERVER_VERSION }),
    import_job_bundle: ({ bundle }, actor) => {
      const r = jobs.importBundle(bundle, actor);
      hub.publish({ type: 'ui', command: { jobId: r.job.id } });
      return r;
    },
    archive_job: ({ jobId }, actor) => {
      const result = jobs.archive(jobId);
      store.appendAudit({ actor, action: 'job.archive', outcome: 'completed', details: result });
      return result;
    },
    get_job_preview: ({ revisionId, includeSegments }) => {
      const p = jobs.preview(revisionId);
      return includeSegments
        ? p
        : { ...p, segments: undefined, segmentCount: p.segments.length / p.segmentStride };
    },
    request_job_execution: ({ revisionId }, actor) => jobs.requestExecution(revisionId, actor),
    list_approvals: () => jobs.listApprovals(),
    approve_job: ({ approvalId }, actor) => jobs.approve(approvalId, actor),
    // Rejecting only removes a permission, so agents may do it without approval.
    reject_job: ({ approvalId, reason }, actor) =>
      jobs.reject(approvalId, actor.kind === 'ai' ? AGENT_SAFETY : actor, reason ?? 'Rejected'),
    start_job: ({ approvalId, spindleConfirmed, areaClear }, actor) => {
      if (!areaClear) {
        throw new ActionError(
          'AREA_NOT_CONFIRMED',
          'Confirm that the work area is clear and the workpiece clamped',
        );
      }
      return jobs.start(approvalId, actor, { spindleConfirmed });
    },
    list_executions: () => jobs.listExecutions(),
    get_job_progress: () =>
      jobs.currentExecution() ?? jobs.listExecutions()[0] ?? { status: 'none' },

    // probe & camera
    get_probe_status: () => {
      const s = controller.getSnapshot();
      return {
        probeInput: s.status?.pins.probe ?? null,
        touchPlateThicknessMm: workspace.state().touchPlateThicknessMm,
        zReferenced: s.flags.zReferenced,
        installedTool: workspace.getInstalledTool()?.name ?? null,
      };
    },
    capture_camera_snapshot: async ({ source }) => {
      const { data: _d, ...meta } = await camera.capture(
        source === 'simulated' ? 'simulated' : undefined,
      );
      return { ...meta, url: `/api/camera/snapshots/${meta.id}` };
    },
    upload_camera_image: (args) => {
      const m = /^data:(image\/(?:png|jpeg|webp));base64,(.+)$/.exec(args.dataUrl);
      if (!m?.[1] || !m[2]) throw new ActionError('INVALID_IMAGE', 'Expected an image data URL');
      const { data: _d, ...meta } = camera.addUploaded({
        source: args.source,
        mimeType: m[1],
        data: Buffer.from(m[2], 'base64'),
        ...(args.width !== undefined ? { width: args.width } : {}),
        ...(args.height !== undefined ? { height: args.height } : {}),
      });
      return meta;
    },

    // simulation
    get_simulation_state: () => simulationState(runtime) ?? { available: false },
    set_sim_speed: ({ speed }) => {
      requireSim().driver.setSpeed(speed as SimulationSpeed);
      return simulationState(runtime);
    },
    sim_step: ({ ms }) => {
      const sim = requireSim();
      sim.driver.step(ms ?? (sim.adapter.timeToNextBlockEnd() ?? 100) + 1);
      return simulationState(runtime);
    },
    reset_sim_stock: () => {
      requireSim().adapter.resetStock();
      return simulationState(runtime);
    },
    sim_goto_stock_corner: async (_a, actor) => {
      const sim = requireSim();
      const stock = sim.adapter.stock;
      if (!stock || !controller.getSnapshot().status) {
        throw new ActionError('NO_STOCK', 'No stock or no machine status');
      }
      const tip = sim.adapter.tipPosition();
      const off = sim.adapter.physicalToMachineOffset();
      const plate = sim.adapter.virtualTouchPlate?.thicknessMm ?? 0;
      const dz = stock.topZ + plate + profile.safety.defaultSafeZMm * 2 - tip.z;
      const zFeed = profile.axes.Z.maxRateMmPerMin;
      const idle = () => waitForState(controller, 'IDLE');
      if (dz > 0) {
        await controller.jog(cmd(actor), { distance: { Z: dz }, feedRateMmPerMin: zFeed });
        await idle();
      }
      await controller.jog(cmd(actor), {
        machineTarget: { X: stock.placement.origin.x - off.x, Y: stock.placement.origin.y - off.y },
        feedRateMmPerMin: Math.min(profile.axes.X.maxRateMmPerMin, profile.axes.Y.maxRateMmPerMin),
      });
      await idle();
      if (dz < 0) {
        await controller.jog(cmd(actor), { distance: { Z: dz }, feedRateMmPerMin: zFeed });
        await idle();
      }
      return machineStatus();
    },
    inject_sim_failure: (failure, actor) => {
      requireSim().adapter.inject(failure as SimFailure);
      store.appendAudit({ actor, action: 'sim.failure', outcome: 'completed', details: failure });
      return { injected: failure.kind };
    },
  };
}

export type ActionRunner = ReturnType<typeof createActionRunner>;
