import { timingSafeEqual } from 'node:crypto';
import {
  ACTIONS,
  getAction,
  type ActionArgs,
  type ActionContract,
  type ActionName,
} from '@envisix/actions';
import { generateJob } from '@envisix/cam';
import {
  workPosition,
  type Actor,
  type MachineController,
  type MachineState,
} from '@envisix/machine-core';
import { compareProfileWithGrblSettings, type Axis } from '@envisix/shared';
import type { SimFailure, SimulationSpeed } from '@envisix/simulator';
import type { AppContext } from './context.ts';
import { listPorts } from './hardware.ts';
import { LOCAL_OPERATOR } from './runtime.ts';
import { JobError } from './services/jobs.ts';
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

type Handler<N extends ActionName> = (args: ActionArgs<N>, actor: Actor) => unknown;
type Handlers = { [N in ActionName]: Handler<N> };

export interface UiContext {
  tab: string | null;
  jobId: string | null;
  updatedAt: string | null;
}

/** Implements every action of the contract on top of the application services. */
export function createActionRunner(ctx: AppContext) {
  const { runtime, jobs, workspace, camera, hub, profile, store, config } = ctx;
  const controller = runtime.controller;
  const ui: UiContext = { tab: null, jobId: null, updatedAt: null };
  const cmd = (actor: Actor) => ({ actor, lease: runtime.lease });
  const requireSim = () => {
    if (!runtime.sim) throw new ActionError('SIMULATION_ONLY', 'Only available in simulation mode');
    return runtime.sim;
  };

  const machineStatus = () => {
    const s = controller.getSnapshot();
    const exec = jobs.currentExecution();
    return {
      mode: runtime.mode,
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

  const handlers: Handlers = {
    // observation
    get_machine_status: () => machineStatus(),
    get_machine_position: () => {
      const s = controller.getSnapshot();
      return {
        machine: s.status?.mpos ?? null,
        work: s.status ? workPosition(s.status) : null,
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
        'Tool changes (M6) are not supported inside jobs',
      ],
    }),
    get_workspace_state: () => ({
      mode: runtime.mode,
      armed: runtime.armed,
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
      if (runtime.mode !== 'hardware') {
        throw new ActionError('HARDWARE_ONLY', 'Serial ports are only listed in hardware mode');
      }
      return { configured: config.serialPort, ports: await listPorts() };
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
      ui.updatedAt = new Date().toISOString();
      return ui;
    },

    // workspace & tools
    get_workpiece: () => workspace.getWorkpiece(),
    set_workpiece: (args) => workspace.setWorkpiece(args),
    list_tools: () => workspace.listTools(),
    get_current_tool: () => workspace.getInstalledTool(),
    save_tool: (args) => workspace.saveTool(args),
    install_tool: ({ toolId }, actor) => ({
      installed: workspace.installTool(toolId, actor, runtime.lease),
    }),
    set_touch_plate_thickness: ({ thicknessMm }) => {
      workspace.setTouchPlateThickness(thicknessMm);
      return { thicknessMm };
    },

    // machine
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
      if (runtime.mode === 'hardware' && !runtime.armed) {
        throw new ActionError(
          'NOT_ARMED',
          'Hardware mode is not armed. Arm it explicitly before connecting to the machine.',
        );
      }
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
    cancel_jog: (_a, actor) => {
      controller.jogCancel(cmd(actor));
      return { ok: true };
    },
    set_work_zero: async ({ axes }, actor) => {
      await controller.setWorkZero(cmd(actor), axes);
      return machineStatus();
    },
    probe_z: async (args, actor) => {
      const thickness = args.touchPlateThicknessMm ?? workspace.state().touchPlateThicknessMm;
      if (!thickness)
        throw new ActionError('NO_TOUCH_PLATE', 'Set the touch plate thickness first');
      if (args.touchPlateThicknessMm) workspace.setTouchPlateThickness(args.touchPlateThicknessMm);
      return controller.probeZ(cmd(actor), {
        touchPlateThicknessMm: thickness,
        ...(args.maxTravelMm ? { maxTravelMm: args.maxTravelMm } : {}),
      });
    },
    feed_hold: (_a, actor) => {
      controller.feedHold(cmd(actor));
      return { ok: true };
    },
    resume: (_a, actor) => {
      controller.resume(cmd(actor));
      return { ok: true };
    },
    software_stop: (_a, actor) => {
      // Stopping is always allowed: use the operator lease for safety commands.
      controller.softStop({ actor, lease: runtime.lease });
      return { ok: true };
    },
    soft_reset: (_a, actor) => {
      controller.softReset(cmd(actor));
      return { ok: true };
    },
    set_feed_override: ({ percent }, actor) => {
      controller.setFeedOverride(cmd(actor), percent);
      return { percent };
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
    list_jobs: () => jobs.list(),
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
    create_job: (spec, actor) => {
      const r = jobs.createFromSpec(spec, actor, {
        source: actor.kind === 'ai' ? 'assistant' : 'cam',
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
    },
    import_gcode: (args, actor) => {
      const r = jobs.importGcode(args, actor);
      hub.publish({ type: 'ui', command: { jobId: r.job.id } });
      return r;
    },
    validate_job: ({ revisionId }) => jobs.validate(revisionId),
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
      const dz = stock.topZ + plate + 10 - tip.z;
      const idle = () => waitForState(controller, 'IDLE');
      if (dz > 0) {
        await controller.jog(cmd(actor), { distance: { Z: dz }, feedRateMmPerMin: 250 });
        await idle();
      }
      await controller.jog(cmd(actor), {
        machineTarget: { X: stock.placement.origin.x - off.x, Y: stock.placement.origin.y - off.y },
        feedRateMmPerMin: 2000,
      });
      await idle();
      if (dz < 0) {
        await controller.jog(cmd(actor), { distance: { Z: dz }, feedRateMmPerMin: 250 });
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
      if (contract.simulationOnly && !runtime.sim) {
        throw new ActionError('SIMULATION_ONLY', `'${name}' is only available in simulation mode`);
      }
      const args = contract.schema.parse(input ?? {});
      if (caller.kind === 'agent') {
        store.appendAudit({
          actor,
          action: `action.${name}`,
          outcome: 'accepted',
          details: { via: 'agent' },
        });
      }
      const handler = handlers[name as ActionName] as (a: unknown, actor: Actor) => unknown;
      return (await handler(args, actor)) ?? { ok: true };
    },
  };
}

export type ActionRunner = ReturnType<typeof createActionRunner>;
