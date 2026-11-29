import type { AssistantBackend, CreateJobOutcome, ToolInfo } from '@envisix/ai';
import { generateJob } from '@envisix/cam';
import { workPosition, type Actor } from '@envisix/machine-core';
import type { ToolRecord } from '@envisix/persistence';
import type { MachineProfile } from '@envisix/shared';
import type { MachineRuntime } from '../runtime.ts';
import type { CameraService } from './camera.ts';
import { JobError, type JobService } from './jobs.ts';
import type { WorkspaceService } from './workspace.ts';

export interface BackendDeps {
  runtime: MachineRuntime;
  profile: MachineProfile;
  jobs: JobService;
  workspace: WorkspaceService;
  camera: CameraService;
}

const toolInfo = (t: ToolRecord): ToolInfo => ({
  id: t.id,
  name: t.name,
  type: t.type,
  diameterMm: t.diameterMm,
  feedRateMmPerMin: t.feedRateMmPerMin,
  plungeRateMmPerMin: t.plungeRateMmPerMin,
  depthPerPassMm: t.depthPerPassMm,
});

/**
 * The assistant/MCP backend: read access plus job creation and *requests*. Built on the same
 * services as the HTTP API; every call carries a non-operator actor, so the controller and job
 * service refuse anything that would move the machine or approve execution.
 */
export function createBackend(deps: BackendDeps, actor: Actor): AssistantBackend {
  const { runtime, profile, jobs, workspace, camera } = deps;
  const controller = runtime.controller;

  return {
    async getMachineStatus() {
      const s = controller.getSnapshot();
      const exec = jobs.currentExecution();
      return {
        mode: runtime.mode,
        state: s.state,
        ready: s.ready,
        notReadyReasons: s.notReadyReasons,
        alarm: s.alarm,
        job:
          s.program && exec
            ? {
                name: jobs.get(exec.jobId).name,
                completedLines: s.program.completedLines,
                totalLines: s.program.totalLines,
              }
            : null,
      };
    },
    async getMachinePosition() {
      const s = controller.getSnapshot();
      return {
        machine: s.status?.mpos ?? null,
        work: s.status ? workPosition(s.status) : null,
        flags: s.flags,
        note: 'Machine Z is not absolute on this machine (no Z switch); rely on the work Z reference.',
      };
    },
    async getMachineSettings() {
      return controller.readSettings({ actor });
    },
    async getMachineCapabilities() {
      return {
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
        homing: {
          axes: ['X', 'Y'].filter((a) => profile.axes[a as 'X' | 'Y'].homing.enabled),
          corner: profile.homing.corner,
        },
        spindle: profile.spindle,
        probe: profile.probe,
        safety: profile.safety,
        limitations: [
          'No Z limit switch: Z travel is not a verified envelope',
          'Spindle is manual: M3/M5 have no effect',
          'Soft limits disabled in GRBL; Envisix validates the envelope',
          'Tool changes (M6) are not supported inside jobs',
        ],
      };
    },
    async listTools() {
      return workspace.listTools().map(toolInfo);
    },
    async getCurrentTool() {
      const t = workspace.getInstalledTool();
      return t ? toolInfo(t) : null;
    },
    async getWorkpiece() {
      return workspace.getWorkpiece();
    },
    async listJobs() {
      return jobs.list().map((j) => ({
        id: j.id,
        name: j.name,
        revisionId: j.currentRevision?.id,
        revision: j.currentRevision?.revision,
        validation: j.lastValidation,
      }));
    },
    async captureCameraSnapshot() {
      const s = await camera.capture();
      return {
        id: s.id,
        mimeType: s.mimeType,
        base64: Buffer.from(s.data).toString('base64'),
        width: s.width,
        height: s.height,
        source: s.source,
        description: s.description,
      };
    },
    async createJob(spec): Promise<CreateJobOutcome> {
      const r = jobs.createFromSpec(spec, actor, { source: 'assistant' });
      if (!r.ok) return { ok: false, saved: false, camDiagnostics: r.diagnostics };
      return {
        ok: r.validation.ok,
        saved: true,
        jobId: r.job.id,
        revisionId: r.revisionId,
        name: r.job.name,
        camDiagnostics: r.diagnostics,
        validation: { ok: r.validation.ok, diagnostics: r.validation.report.diagnostics },
        summary: (r.camSummary ?? null) as NonNullable<CreateJobOutcome['summary']> | null,
      };
    },
    async generateCamJob(spec): Promise<CreateJobOutcome> {
      const cam = generateJob(spec);
      return { ok: cam.ok, saved: false, camDiagnostics: cam.diagnostics, summary: cam.summary };
    },
    async importGcode(input): Promise<CreateJobOutcome> {
      const r = jobs.importGcode(input, actor);
      return {
        ok: r.validation.ok,
        saved: true,
        jobId: r.job.id,
        revisionId: r.revisionId,
        name: r.job.name,
        camDiagnostics: [],
        validation: { ok: r.validation.ok, diagnostics: r.validation.report.diagnostics },
      };
    },
    async validateJob(revisionId) {
      const v = jobs.validate(revisionId);
      return {
        ok: v.ok,
        diagnostics: v.report.diagnostics,
        stats: v.report.stats,
        machineBounds: v.report.machineBounds,
      };
    },
    async getJobPreview(revisionId) {
      const p = jobs.preview(revisionId);
      return {
        revisionId,
        workBounds: p.report.workBounds,
        cutBounds: p.report.cutBounds,
        stats: p.report.stats,
        diagnostics: p.report.diagnostics,
        note: 'The 3D preview is shown to the operator in the workspace.',
      };
    },
    async requestJobExecution(revisionId) {
      try {
        const a = jobs.requestExecution(revisionId, actor);
        return { ok: true, approvalId: a.id, status: a.status };
      } catch (err) {
        if (err instanceof JobError) {
          return {
            ok: false,
            error: err.message,
            diagnostics: Array.isArray(err.details) ? err.details : [],
          };
        }
        throw err;
      }
    },
    async getJobProgress() {
      const exec = jobs.currentExecution() ?? jobs.listExecutions()[0] ?? null;
      return exec ?? { status: 'none' };
    },
    async getProbeStatus() {
      const s = controller.getSnapshot();
      return {
        probeInput: s.status?.pins.probe ?? null,
        touchPlateThicknessMm: workspace.state().touchPlateThicknessMm,
        zReferenced: s.flags.zReferenced,
        installedTool: workspace.getInstalledTool()?.name ?? null,
      };
    },
    async requestZProbe() {
      const s = controller.getSnapshot();
      return {
        requested: true,
        message: s.flags.zReferenced
          ? 'Z is already referenced for the installed tool. The operator can re-probe from the Setup panel if needed.'
          : 'Please run "Probe Z" in the Setup panel: place the touch plate under the tool and confirm. Probing moves the machine, so only you can start it.',
      };
    },
  };
}
