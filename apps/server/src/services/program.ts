import type { ApprovalView, JobSummary } from './jobs.ts';

/**
 * One program with tool changes (Estlcam: a CNC program with several tools that pauses for the
 * change). A job runs with one tool (ADR-0005), so the program is the drawing's jobs per tool,
 * run one after the other on the same zero, with the sender-managed tool change between them:
 * raise Z, spindle off by hand, change and record the tool, set Z again, a new approval, start.
 * Never M6. The state is derived from the jobs, their runs, the approvals, the installed tool and
 * the Z reference; only the start of a run is stored, so every step stays one of the existing
 * guarded actions.
 */
export interface ProgramTool {
  /** Tool id, or 'installed' for the installed tool. */
  toolId: string;
  /** The tool cuts parts out or through: such tools run last. */
  through: boolean;
  /** The tool mills threads (Estlcam: threads come late), before the parts are cut free. */
  thread?: boolean;
}

export type ProgramStepStatus = 'done' | 'running' | 'current' | 'waiting' | 'missing';

export interface ProgramStep {
  toolId: string;
  toolName: string;
  diameterMm: number | null;
  jobId: string | null;
  jobName: string | null;
  revisionId: string | null;
  through: boolean;
  status: ProgramStepStatus;
}

export type ProgramAction =
  | 'create_jobs'
  | 'start_program'
  | 'running'
  | 'not_ready'
  | 'change_tool'
  | 'set_z'
  | 'request_execution'
  | 'approve'
  | 'start'
  | 'done';

export interface ProgramNext {
  action: ProgramAction;
  /** Index of the step it belongs to. */
  step: number | null;
  toolId?: string;
  jobId?: string;
  revisionId?: string;
  approvalId?: string;
  message: string;
}

export interface Program {
  artworkId: string;
  name: string;
  /** When the current run began (start_program); null = not started. */
  startedAt: string | null;
  steps: ProgramStep[];
  next: ProgramNext;
}

export interface ProgramInput {
  artworkId: string;
  name: string;
  startedAt: string | null;
  /** The tools the objects use, in the order they are cut. */
  tools: ProgramTool[];
  /** Job per tool (artwork groupJobs `tool:<id>`), or the drawing's job with one tool. */
  jobFor(toolId: string): string | null;
  jobs: readonly JobSummary[];
  approvals: readonly ApprovalView[];
  installedToolId: string | null;
  toolInfo(toolId: string): { name: string; diameterMm: number } | null;
  machine: {
    state: string;
    ready: boolean;
    zReferenced: boolean;
    notReadyReasons: readonly string[];
    /** The job running now, if any. */
    runningJobId: string | null;
  };
}

/** Tools that only engrave or pocket first; cutting parts out last keeps the stock rigid. */
export function programOrder(tools: readonly ProgramTool[]): ProgramTool[] {
  return [
    ...tools.filter((t) => !t.through && !t.thread),
    ...tools.filter((t) => !t.through && t.thread),
    ...tools.filter((t) => t.through),
  ];
}

export function describeProgram(input: ProgramInput): Program {
  const { machine } = input;
  const steps: ProgramStep[] = programOrder(input.tools).map((t) => {
    const toolId = t.toolId === 'installed' ? (input.installedToolId ?? 'installed') : t.toolId;
    const info = input.toolInfo(toolId);
    const jobId = input.jobFor(t.toolId);
    const job = jobId ? (input.jobs.find((j) => j.id === jobId) ?? null) : null;
    const revisionId = job?.currentRevision?.id ?? null;
    const last = job?.lastExecution ?? null;
    const done =
      input.startedAt !== null &&
      last !== null &&
      last.status === 'completed' &&
      last.revisionId === revisionId &&
      (last.finishedAt ?? '') >= input.startedAt;
    return {
      toolId,
      toolName: info?.name ?? toolId,
      diameterMm: info?.diameterMm ?? null,
      jobId: job?.id ?? null,
      jobName: job?.name ?? null,
      revisionId,
      through: t.through,
      status: !job
        ? 'missing'
        : machine.runningJobId === job.id
          ? 'running'
          : done
            ? 'done'
            : 'waiting',
    };
  });
  const base = { artworkId: input.artworkId, name: input.name, startedAt: input.startedAt, steps };

  if (steps.some((s) => s.status === 'missing')) {
    return {
      ...base,
      next: {
        action: 'create_jobs',
        step: null,
        message:
          'Create the jobs of the program first: one job per tool (Create job on the CAM page).',
      },
    };
  }
  if (input.startedAt === null) {
    return {
      ...base,
      next: {
        action: 'start_program',
        step: null,
        message: `${steps.length} tools: start the program, then run it step by step with a guided tool change between the tools.`,
      },
    };
  }
  const i = steps.findIndex((s) => s.status !== 'done');
  if (i < 0) {
    return {
      ...base,
      next: { action: 'done', step: null, message: 'All tools of the program have run.' },
    };
  }
  const step = steps[i]!;
  if (step.status === 'waiting') step.status = 'current';
  const at = { step: i, toolId: step.toolId, jobId: step.jobId!, revisionId: step.revisionId! };
  const next = (action: ProgramAction, message: string, extra: Partial<ProgramNext> = {}) => ({
    ...base,
    next: { action, ...at, message, ...extra },
  });

  if (step.status === 'running' || machine.runningJobId !== null) {
    return next('running', `Step ${i + 1} is running with ${step.toolName}.`);
  }
  if (input.installedToolId !== step.toolId) {
    const installed = input.installedToolId
      ? (input.toolInfo(input.installedToolId)?.name ?? input.installedToolId)
      : 'none';
    return next(
      'change_tool',
      `Tool change for step ${i + 1}: raise Z by jogging so the tool comes out, switch the spindle off by hand and wait until it stands still, then change ${installed} for ${step.toolName} and confirm it here. The X and Y zero stay; Z is set again after the change.`,
    );
  }
  if (!machine.zReferenced) {
    return next(
      'set_z',
      `Set Z zero again with ${step.toolName}: probe Z with the touch plate under the tool, or touch off on paper. X and Y stay.`,
    );
  }
  if (!machine.ready || machine.state !== 'IDLE') {
    return next(
      'not_ready',
      `The machine is not ready: ${machine.notReadyReasons.join('; ') || machine.state}.`,
    );
  }
  const approvals = input.approvals.filter((a) => a.revisionId === step.revisionId);
  const approved = approvals.find((a) => a.status === 'approved');
  if (approved) {
    return next(
      'start',
      `Step ${i + 1} is approved: switch the spindle on by hand, check that the area is clear, then start it.`,
      { approvalId: approved.id },
    );
  }
  const pending = approvals.find((a) => a.status === 'pending');
  if (pending) {
    return next('approve', `Step ${i + 1} waits for the operator's approval.`, {
      approvalId: pending.id,
    });
  }
  return next(
    'request_execution',
    `Step ${i + 1} with ${step.toolName}: request its execution (it is validated against the new tool and Z), then approve it.`,
  );
}
