import { resumePoints, resumeProgram } from './resume.ts';
import {
  generateJob,
  MachiningSpecSchema,
  type CamDiagnostic,
  type MachiningSpecInput,
} from '@envisix/cam';
import { programHash, type Actor, type MachineSnapshot } from '@envisix/machine-core';
import {
  sha256,
  type ApprovalRecord,
  type ExecutionRecord,
  type JobRecord,
  type RevisionRecord,
  type Store,
} from '@envisix/persistence';
import {
  JOB_BUNDLE_FORMAT,
  JobBundleSchema,
  type JobBundle,
  type MachineProfile,
} from '@envisix/shared';
import { validateProgram, type ValidationReport } from '@envisix/validation';
import type { MachineRuntime } from '../runtime.ts';
import type { EventHub } from './events.ts';
import type { WorkspaceService } from './workspace.ts';

export class JobError extends Error {
  override name = 'JobError';
  constructor(
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

/** What a revision is made from, beyond the spec (B-09). */
export interface RevisionContextInput {
  /** The operator's words that led to the job (chat or form), when known. */
  request?: string | undefined;
  /** Source geometry, e.g. the traced artwork of an engraving job. */
  sourceGeometry?: unknown;
}

export interface RevisionSummary {
  id: string;
  revision: number;
  gcodeHash: string;
  lineCount: number;
  createdAt: string;
  createdBy: Actor;
  hasSpec: boolean;
}

export interface JobSummary {
  id: string;
  name: string;
  source: string;
  createdAt: string;
  updatedAt: string;
  currentRevision: RevisionSummary | null;
  lastValidation: { ok: boolean; errors: number; warnings: number; createdAt: string } | null;
  lastExecution: ExecutionRecord | null;
}

export interface ValidationResult {
  validationId: string;
  revisionId: string;
  ok: boolean;
  executionContextKey: string;
  report: Omit<ValidationReport, 'segments'>;
}

export interface ApprovalView {
  id: string;
  jobId: string;
  jobName: string;
  revisionId: string;
  revision: number;
  status: string;
  requestedBy: Actor;
  requestedAt: string;
  decidedBy: Actor | null;
  decidedAt: string | null;
  reason: string | null;
  expiresAt: string;
  validationOk: boolean;
  warnings: string[];
}

const APPROVAL_TTL_MS = 30 * 60_000;
const parseActor = (s: string | null): Actor | null => (s ? (JSON.parse(s) as Actor) : null);

/** Jobs, revisions, validation, approvals and execution — one path for UI, AI and MCP. */
export class JobService {
  private activeExecution: { id: string; approvalId: string; lastPersist: number } | null = null;
  private lastContextKey: string;

  constructor(
    private readonly store: Store,
    private readonly runtime: MachineRuntime,
    private readonly workspace: WorkspaceService,
    private readonly profile: MachineProfile,
    private readonly hub: EventHub,
  ) {
    this.lastContextKey = runtime.controller.executionContextKey();
    runtime.controller.subscribe((snap) => this.onSnapshot(snap));
  }

  // ---- jobs -------------------------------------------------------------------------------

  list(): JobSummary[] {
    return this.store.listJobs().map((j) => this.summarize(j));
  }

  /**
   * Removes a job from the job list. Its revisions, executions and audit entries stay; open
   * approvals are withdrawn. A running job cannot be archived.
   */
  /** Withdraws every open approval, e.g. after a machine profile change. */
  invalidateApprovals(reason: string): number {
    let n = 0;
    for (const a of this.store.listApprovals({})) {
      if (a.status === 'pending' || a.status === 'approved') {
        this.store.updateApproval(a.id, { status: 'invalidated', reason });
        n++;
      }
    }
    if (n) this.hub.publish({ type: 'approvals', reason: 'invalidated' });
    return n;
  }

  archive(jobId: string): { archived: string; name: string } {
    const job = this.requireJob(jobId);
    if (this.activeExecution && this.store.getExecution(this.activeExecution.id)?.jobId === jobId) {
      throw new JobError('JOB_RUNNING', 'Stop the job before archiving it');
    }
    for (const a of this.store.listApprovals({ jobId })) {
      if (a.status === 'pending' || a.status === 'approved') {
        this.store.updateApproval(a.id, { status: 'invalidated', reason: 'Job archived' });
      }
    }
    this.store.archiveJob(jobId);
    this.hub.publish({ type: 'jobs', reason: 'archived', jobId });
    this.hub.publish({ type: 'approvals', reason: 'invalidated' });
    return { archived: jobId, name: job.name };
  }

  get(jobId: string) {
    const job = this.requireJob(jobId);
    const revisions = this.store.listRevisions(jobId);
    const current = revisions.find((r) => r.id === job.currentRevisionId) ?? revisions.at(-1);
    return {
      ...this.summarize(job),
      revisions: revisions.map(revisionSummary),
      gcode: current?.gcode ?? '',
      spec: current?.spec ? (JSON.parse(current.spec) as unknown) : null,
      camSummary: current?.camSummary ? (JSON.parse(current.camSummary) as unknown) : null,
      executions: this.store.listExecutions(jobId),
    };
  }

  importGcode(input: { name: string; gcode: string; request?: string | undefined }, actor: Actor) {
    const name = input.name.trim().slice(0, 100) || 'Imported job';
    const gcode = normalizeGcode(input.gcode);
    if (gcode.length === 0) throw new JobError('EMPTY_PROGRAM', 'The G-code file is empty');
    if (gcode.length > 5_000_000)
      throw new JobError('PROGRAM_TOO_LARGE', 'G-code larger than 5 MB');
    const { job, revision } = this.store.createJob({
      name,
      source: 'import',
      gcode,
      context: this.revisionContext({ request: input.request }),
      createdBy: actor,
    });
    const validation = this.validate(revision.id);
    this.hub.publish({ type: 'jobs', reason: 'created', jobId: job.id });
    return { job: this.summarize(job), revisionId: revision.id, validation };
  }

  /** Where the current revision of a job can resume (starts of cuts). */
  resumePoints(jobId: string) {
    const job = this.get(jobId);
    return {
      jobId,
      name: job.name,
      lines: job.gcode.split('\n').length,
      points: resumePoints(job.gcode),
    };
  }

  /** A new job that continues `jobId` at `fromLine`; validated, approved and started as usual. */
  createResume(
    input: { jobId: string; fromLine: number; request?: string | undefined },
    actor: Actor,
  ) {
    const source = this.get(input.jobId);
    const spec = source.spec as { cutting?: { plungeRateMmPerMin?: number } } | null;
    const gcode = resumeProgram(source.gcode, input.fromLine, {
      safeZMm: this.profile.safety.defaultSafeZMm,
      plungeRateMmPerMin: spec?.cutting?.plungeRateMmPerMin,
      note: `Resumed from line ${input.fromLine} of ${source.name}`,
    });
    const { job, revision } = this.store.createJob({
      name: `${source.name} · from line ${input.fromLine}`.slice(0, 100),
      source: 'import',
      gcode,
      context: this.revisionContext({ request: input.request }),
      createdBy: actor,
    });
    const validation = this.validate(revision.id);
    this.hub.publish({ type: 'jobs', reason: 'created', jobId: job.id });
    return {
      job: this.summarize(job),
      revisionId: revision.id,
      fromLine: input.fromLine,
      validation,
    };
  }

  /** Runs deterministic CAM on a spec and stores the result as a job (or a new revision). */
  createFromSpec(
    spec: MachiningSpecInput,
    actor: Actor,
    options: { source?: 'cam' | 'assistant'; jobId?: string } & RevisionContextInput = {},
  ):
    | { ok: false; diagnostics: CamDiagnostic[] }
    | {
        ok: true;
        job: JobSummary;
        revisionId: string;
        diagnostics: CamDiagnostic[];
        camSummary: unknown;
        validation: ValidationResult;
      } {
    const cam = generateJob(spec);
    if (!cam.ok || !cam.spec) return { ok: false, diagnostics: cam.diagnostics };
    const gcode = cam.gcode.join('\n');
    const context = this.revisionContext(options);
    let job: JobRecord;
    let revision: RevisionRecord;
    if (options.jobId) {
      job = this.requireJob(options.jobId);
      revision = this.store.addRevision(job.id, {
        gcode,
        spec: cam.spec,
        camSummary: cam.summary,
        context,
        createdBy: actor,
      });
    } else {
      ({ job, revision } = this.store.createJob({
        name: cam.spec.name,
        source: options.source ?? 'cam',
        gcode,
        spec: cam.spec,
        camSummary: cam.summary,
        context,
        createdBy: actor,
      }));
    }
    const validation = this.validate(revision.id);
    this.hub.publish({ type: 'jobs', reason: 'created', jobId: job.id });
    return {
      ok: true,
      job: this.summarize(this.requireJob(job.id)),
      revisionId: revision.id,
      diagnostics: cam.diagnostics,
      camSummary: cam.summary,
      validation,
    };
  }

  // ---- reproducibility bundle (B-09) ------------------------------------------------------

  /** Everything a new revision depends on besides its spec and G-code. */
  private revisionContext(input: RevisionContextInput = {}) {
    const snap = this.runtime.controller.getSnapshot();
    const workOffsetValid = snap.flags.workOffsetValid;
    return {
      request: input.request ?? null,
      sourceGeometry: input.sourceGeometry ?? null,
      tool: this.workspace.getInstalledTool(),
      probe: this.workspace.getActiveProbe(),
      workpiece: this.workspace.getWorkpiece(),
      machineProfile: {
        id: this.profile.id,
        name: this.profile.name,
        hash: sha256(JSON.stringify(this.profile)),
      },
      workCoordinates: {
        wcs: 'G54',
        origin: 'stock front-left top corner',
        units: 'mm',
        workOffsetValid,
        zReferenced: snap.flags.zReferenced,
        workOffset: workOffsetValid && snap.status ? snap.status.wco : null,
      },
      mode: this.runtime.mode,
    };
  }

  /** One file with every revision of a job, its context, validations and executions. */
  exportBundle(jobId: string, software?: { name: string; version: string }): JobBundle {
    const job = this.requireJob(jobId);
    const revisions = this.store.listRevisions(jobId);
    const executions = this.store.listExecutions(jobId);
    const parse = (v: string | null) => (v ? (JSON.parse(v) as unknown) : null);
    const current = revisions.find((r) => r.id === job.currentRevisionId) ?? revisions.at(-1)!;
    return {
      format: JOB_BUNDLE_FORMAT,
      version: 1,
      exportedAt: new Date().toISOString(),
      ...(software ? { software } : {}),
      job: { id: job.id, name: job.name, source: job.source },
      currentRevision: current.revision,
      revisions: revisions.map((r) => ({
        revision: r.revision,
        gcode: r.gcode,
        gcodeHash: r.gcodeHash,
        spec: parse(r.spec),
        camSummary: parse(r.camSummary),
        context: parse(r.context),
        createdBy: parse(r.createdBy),
        createdAt: r.createdAt,
        validations: this.store.listValidations(r.id).map((v) => ({
          ok: v.ok,
          executionContextKey: v.executionContextKey,
          createdAt: v.createdAt,
          report: JSON.parse(v.report) as unknown,
        })),
        executions: executions
          .filter((e) => e.revisionId === r.id)
          .map((e) => ({ ...e }) as Record<string, unknown>),
      })),
    };
  }

  /**
   * Imports a bundle as a new job with the same G-code (hash-checked) and spec per revision. The
   * original history (validations, executions, authors) is kept in each revision's context as
   * read-only data; the current revision is validated again against this machine.
   */
  importBundle(input: unknown, actor: Actor) {
    const bundle = JobBundleSchema.parse(input);
    const revisions = [...bundle.revisions].sort((a, b) => a.revision - b.revision);
    for (const r of revisions) {
      if (sha256(r.gcode) !== r.gcodeHash) {
        throw new JobError(
          'BUNDLE_HASH_MISMATCH',
          `Revision ${r.revision}: the G-code does not match its hash (file changed or damaged)`,
        );
      }
      if (r.spec !== null && !MachiningSpecSchema.safeParse(r.spec).success) {
        throw new JobError(
          'BUNDLE_INVALID',
          `Revision ${r.revision}: the machining spec is invalid`,
        );
      }
    }
    const source = (['cam', 'assistant', 'import'] as const).find((s) => s === bundle.job.source);
    const contextOf = (r: (typeof revisions)[number]) => ({
      ...(r.context && typeof r.context === 'object' ? r.context : {}),
      imported: {
        fromJobId: bundle.job.id,
        revision: r.revision,
        createdBy: r.createdBy,
        createdAt: r.createdAt,
        exportedAt: bundle.exportedAt,
        software: bundle.software ?? null,
        validations: r.validations,
        executions: r.executions,
      },
    });
    const revisionInput = (r: (typeof revisions)[number]) => ({
      gcode: r.gcode,
      spec: r.spec ?? undefined,
      camSummary: r.camSummary ?? undefined,
      context: contextOf(r),
      createdBy: actor,
    });
    const [first, ...rest] = revisions;
    const { job } = this.store.createJob({
      name: bundle.job.name,
      source: source ?? 'import',
      ...revisionInput(first!),
    });
    let current = this.store.listRevisions(job.id)[0]!;
    for (const r of rest) current = this.store.addRevision(job.id, revisionInput(r));
    const validation = this.validate(current.id);
    this.hub.publish({ type: 'jobs', reason: 'created', jobId: job.id });
    return {
      job: this.summarize(this.requireJob(job.id)),
      revisionId: current.id,
      revisions: revisions.length,
      validation,
    };
  }

  // ---- validation & preview ---------------------------------------------------------------

  private runValidation(revision: RevisionRecord): ValidationReport {
    const snap = this.runtime.controller.getSnapshot();
    const wp = this.workspace.getWorkpiece();
    const tool = this.workspace.getInstalledTool();
    const spec = revision.spec
      ? (JSON.parse(revision.spec) as {
          tool?: { diameterMm: number; angleDeg?: number };
          operations?: { zeroOnDrawing?: boolean; stockCornerMm?: [number, number] }[];
          stock?: { thicknessMm?: number };
        })
      : null;
    // A zero point on the drawing (Estlcam style): where the stock lies relative to X0 Y0 is
    // unknown, so only its thickness is checked, not its outline.
    // With the workpiece placed in the drawing its corner is known in work coordinates.
    const onDrawing = (spec?.operations ?? []).find((o) => o.zeroOnDrawing === true);
    const corner = onDrawing ? (onDrawing.stockCornerMm ?? null) : [0, 0];
    const zeroOnDrawing = corner === null;
    const workOffset = snap.flags.workOffsetValid && snap.status ? snap.status.wco : null;
    return validateProgram(revision.gcode, {
      profile: this.profile,
      workOffset,
      programStockThicknessMm: spec?.stock?.thicknessMm ?? null,
      installedTool: tool
        ? { id: tool.id, diameterMm: tool.diameterMm, angleDeg: tool.angleDeg ?? null }
        : null,
      expectedTool: spec?.tool
        ? { diameterMm: spec.tool.diameterMm, angleDeg: spec.tool.angleDeg ?? null }
        : null,
      stock: {
        widthMm: zeroOnDrawing ? null : wp.widthMm,
        depthMm: zeroOnDrawing ? null : wp.depthMm,
        ...(corner ? { xMm: corner[0], yMm: corner[1] } : {}),
        thicknessMm: wp.thicknessMm,
        spoilboard: wp.spoilboard ?? null,
      },
    });
  }

  validate(revisionId: string): ValidationResult {
    const revision = this.requireRevision(revisionId);
    const report = this.runValidation(revision);
    const executionContextKey = this.runtime.controller.executionContextKey();
    const { segments: _segments, ...rest } = report;
    const saved = this.store.saveValidation({
      revisionId,
      executionContextKey,
      ok: report.ok,
      report: rest,
    });
    this.hub.publish({ type: 'jobs', reason: 'validated', jobId: revision.jobId });
    return { validationId: saved.id, revisionId, ok: report.ok, executionContextKey, report: rest };
  }

  /** Toolpath preview (work coordinates) plus a fresh validation against the current context. */
  preview(revisionId: string) {
    const revision = this.requireRevision(revisionId);
    const report = this.runValidation(revision);
    const segments: number[] = [];
    for (const s of report.segments) {
      segments.push(
        s.kind === 'rapid' ? 0 : 1,
        s.from.x,
        s.from.y,
        s.from.z,
        s.to.x,
        s.to.y,
        s.to.z,
        s.line,
      );
    }
    const { segments: _s, ...rest } = report;
    // Tabs of parts and cut-outs (work coordinates), from the CAM run that made this revision.
    let tabs: { x: number; y: number; topZ: number }[] = [];
    try {
      const summary = revision.camSummary
        ? (JSON.parse(revision.camSummary) as { tabs?: unknown })
        : null;
      if (Array.isArray(summary?.tabs)) tabs = summary.tabs as typeof tabs;
    } catch {
      tabs = [];
    }
    return { revisionId, jobId: revision.jobId, segmentStride: 8, segments, report: rest, tabs };
  }

  // ---- approvals --------------------------------------------------------------------------

  /** Anyone (operator, AI, MCP) may request execution; only the local operator can approve. */
  requestExecution(revisionId: string, actor: Actor): ApprovalView {
    const revision = this.requireRevision(revisionId);
    const job = this.requireActiveJob(revision.jobId);
    if (job.currentRevisionId !== revision.id) {
      throw new JobError(
        'NOT_CURRENT_REVISION',
        'Only the current revision of a job can be executed',
      );
    }
    const validation = this.validate(revisionId);
    const blocking = validation.report.diagnostics.filter(
      (d) => d.severity === 'error' && d.code !== 'WORK_OFFSET_UNKNOWN',
    );
    if (blocking.length > 0) {
      throw new JobError('VALIDATION_FAILED', 'The job has validation errors', blocking);
    }
    for (const a of this.store.listApprovals({ jobId: job.id })) {
      if (a.status === 'pending' || a.status === 'approved') {
        this.store.updateApproval(a.id, {
          status: 'invalidated',
          reason: 'Superseded by a new request',
        });
      }
    }
    const approval = this.store.createApproval({
      jobId: job.id,
      revisionId,
      validationId: validation.validationId,
      gcodeHash: revision.gcodeHash,
      executionContextKey: validation.executionContextKey,
      requestedBy: JSON.stringify(actor),
      expiresAt: new Date(Date.now() + APPROVAL_TTL_MS).toISOString(),
    });
    this.hub.publish({ type: 'approvals', reason: 'requested', approvalId: approval.id });
    return this.approvalView(approval);
  }

  listApprovals(): ApprovalView[] {
    this.expireApprovals();
    return this.store
      .listApprovals()
      .slice(0, 50)
      .map((a) => this.approvalView(a));
  }

  getApproval(id: string): ApprovalView {
    return this.approvalView(this.requireApproval(id));
  }

  /**
   * Local operator approval. Requires the machine to be READY so the approval binds to the final
   * execution context (offsets, Z reference, tool); re-validates against that context.
   */
  approve(approvalId: string, actor: Actor): ApprovalView {
    if (actor.kind !== 'operator')
      throw new JobError('FORBIDDEN', 'Only the local operator can approve execution');
    this.expireApprovals();
    const approval = this.requireApproval(approvalId);
    if (approval.status !== 'pending') {
      throw new JobError('APPROVAL_NOT_PENDING', `Approval is ${approval.status}`);
    }
    const reasons = this.runtime.controller.notReadyReasons();
    if (reasons.length > 0) {
      throw new JobError('MACHINE_NOT_READY', `Machine not ready: ${reasons.join('; ')}`, reasons);
    }
    if (this.runtime.mode === 'hardware' && !this.runtime.armed) {
      throw new JobError('NOT_ARMED', 'Hardware mode is not armed');
    }
    const revision = this.requireRevision(approval.revisionId);
    if (sha256(revision.gcode) !== approval.gcodeHash) {
      throw new JobError('INTEGRITY', 'Stored program does not match its hash');
    }
    const validation = this.validate(revision.id);
    if (!validation.ok) {
      this.store.updateApproval(approval.id, {
        status: 'invalidated',
        reason: 'Validation failed in the current context',
      });
      this.hub.publish({ type: 'approvals', reason: 'invalidated', approvalId });
      throw new JobError(
        'VALIDATION_FAILED',
        'The job does not validate in the current setup',
        validation.report.diagnostics.filter((d) => d.severity === 'error'),
      );
    }
    // Bind the approval to the exact context the operator approved in.
    this.store.bindApprovalContext(approval.id, {
      executionContextKey: validation.executionContextKey,
      validationId: validation.validationId,
    });
    this.store.updateApproval(approval.id, { status: 'approved', decidedBy: actor });
    this.hub.publish({ type: 'approvals', reason: 'approved', approvalId });
    return this.approvalView(this.requireApproval(approvalId));
  }

  reject(approvalId: string, actor: Actor, reason?: string): ApprovalView {
    if (actor.kind !== 'operator')
      throw new JobError('FORBIDDEN', 'Only the local operator can reject execution');
    const approval = this.requireApproval(approvalId);
    if (approval.status !== 'pending' && approval.status !== 'approved') {
      throw new JobError('APPROVAL_NOT_OPEN', `Approval is ${approval.status}`);
    }
    this.store.updateApproval(approval.id, {
      status: 'rejected',
      decidedBy: actor,
      reason: reason ?? null,
    });
    this.hub.publish({ type: 'approvals', reason: 'rejected', approvalId });
    return this.approvalView(this.requireApproval(approvalId));
  }

  // ---- execution --------------------------------------------------------------------------

  /** Starts an approved job. Resolves once streaming has begun; completion arrives as events. */
  start(approvalId: string, actor: Actor, confirm: { spindleConfirmed: boolean }): ExecutionRecord {
    if (actor.kind !== 'operator')
      throw new JobError('FORBIDDEN', 'Only the local operator can start a job');
    if (this.profile.spindle.control === 'manual' && !confirm.spindleConfirmed) {
      throw new JobError(
        'SPINDLE_NOT_CONFIRMED',
        'Confirm that the spindle has been switched on manually (M3 has no effect on this machine)',
      );
    }
    this.expireApprovals();
    const approval = this.requireApproval(approvalId);
    if (approval.status !== 'approved')
      throw new JobError('NOT_APPROVED', `Approval is ${approval.status}`);
    if (this.activeExecution) throw new JobError('BUSY', 'Another job is running');
    const controller = this.runtime.controller;
    const currentKey = controller.executionContextKey();
    if (approval.executionContextKey !== currentKey) {
      this.store.updateApproval(approval.id, {
        status: 'invalidated',
        reason: 'Execution context changed after approval',
      });
      this.hub.publish({ type: 'approvals', reason: 'invalidated', approvalId });
      throw new JobError(
        'APPROVAL_STALE',
        'The machine setup changed after approval; request a new approval',
      );
    }
    const revision = this.requireRevision(approval.revisionId);
    if (sha256(revision.gcode) !== approval.gcodeHash)
      throw new JobError('INTEGRITY', 'Program hash mismatch');
    // The workpiece (e.g. a removed spoilboard) is not part of the context key: validate again.
    const recheck = this.runValidation(revision);
    if (!recheck.ok) {
      this.store.updateApproval(approval.id, {
        status: 'invalidated',
        reason: 'Validation failed in the current setup',
      });
      this.hub.publish({ type: 'approvals', reason: 'invalidated', approvalId });
      throw new JobError(
        'VALIDATION_FAILED',
        'The job does not validate in the current setup; request a new approval',
        recheck.diagnostics.filter((d) => d.severity === 'error'),
      );
    }
    const lines = revision.gcode.split('\n');
    const execution = this.store.createExecution({
      jobId: approval.jobId,
      revisionId: revision.id,
      approvalId: approval.id,
      mode: this.runtime.mode,
      totalLines: lines.length,
    });
    this.store.updateApproval(approval.id, { status: 'consumed' });
    this.activeExecution = { id: execution.id, approvalId: approval.id, lastPersist: 0 };
    this.hub.publish({
      type: 'console',
      line: `[job] "${this.store.getJob(approval.jobId)?.name ?? approval.jobId}" started: ${lines.length} lines`,
      direction: 'info',
    });
    const run = controller.runProgram({ actor, lease: this.runtime.lease }, lines, {
      approvalId: approval.id,
      programHash: programHash(lines),
      executionContextKey: currentKey,
    });
    run.then(
      () => this.finishExecution(execution.id, 'completed', null, lines.length),
      (err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        const stopped = /reset|stop/i.test(message);
        this.finishExecution(execution.id, stopped ? 'stopped' : 'failed', message, null);
      },
    );
    this.hub.publish({ type: 'approvals', reason: 'consumed', approvalId });
    this.publishExecution(execution.id);
    return this.store.getExecution(execution.id) ?? execution;
  }

  currentExecution(): ExecutionRecord | null {
    return this.activeExecution ? this.store.getExecution(this.activeExecution.id) : null;
  }

  /** Tool and depth per pass of the running job; null without a running job or a spec. */
  runningCut(): { toolType: string; diameterMm: number; depthPerPassMm: number } | null {
    const exec = this.currentExecution();
    if (!exec || exec.status !== 'running') return null;
    const spec = this.store.getRevision(exec.revisionId)?.spec;
    if (!spec) return null;
    try {
      const s = JSON.parse(spec) as {
        tool?: { type?: string; diameterMm?: number };
        cutting?: { depthPerPassMm?: number };
      };
      const diameterMm = s.tool?.diameterMm;
      const depthPerPassMm = s.cutting?.depthPerPassMm;
      if (typeof diameterMm !== 'number' || typeof depthPerPassMm !== 'number') return null;
      return { toolType: s.tool?.type ?? 'flat-end-mill', diameterMm, depthPerPassMm };
    } catch {
      return null;
    }
  }

  listExecutions(): ExecutionRecord[] {
    return this.store.listExecutions().slice(0, 50);
  }

  // ---- internals --------------------------------------------------------------------------

  private finishExecution(
    id: string,
    status: 'completed' | 'failed' | 'stopped',
    error: string | null,
    completed: number | null,
  ): void {
    this.store.updateExecution(id, {
      status,
      error,
      finished: true,
      ...(completed !== null ? { completedLines: completed } : {}),
    });
    if (this.activeExecution?.id === id) this.activeExecution = null;
    this.publishExecution(id);
    this.hub.publish({ type: 'jobs', reason: `execution-${status}` });
    const execution = this.store.getExecution(id);
    if (execution) {
      const job = this.store.getJob(execution.jobId);
      this.hub.publish({
        type: 'console',
        line: `[job] "${job?.name ?? execution.jobId}" ${status}: ${execution.completedLines}/${execution.totalLines} lines${error ? ` (${error})` : ''}`,
        direction: 'info',
      });
    }
  }

  private publishExecution(id: string): void {
    const execution = this.store.getExecution(id);
    if (execution) this.hub.publish({ type: 'execution', execution });
  }

  private onSnapshot(snap: MachineSnapshot): void {
    const active = this.activeExecution;
    if (active && snap.program && snap.program.approvalId === active.approvalId) {
      const now = Date.now();
      if (now - active.lastPersist > 500) {
        active.lastPersist = now;
        this.store.updateExecution(active.id, { completedLines: snap.program.completedLines });
        this.publishExecution(active.id);
      }
    }
    if (snap.executionContextKey !== this.lastContextKey) {
      this.lastContextKey = snap.executionContextKey;
      for (const a of this.store.listApprovals({ status: 'approved' })) {
        if (a.executionContextKey !== snap.executionContextKey) {
          this.store.updateApproval(a.id, {
            status: 'invalidated',
            reason:
              'Machine setup changed (work offset, Z reference, tool or connection) after approval',
          });
          this.hub.publish({ type: 'approvals', reason: 'invalidated', approvalId: a.id });
        }
      }
    }
  }

  private expireApprovals(): void {
    const now = new Date().toISOString();
    for (const a of this.store.listApprovals()) {
      if ((a.status === 'pending' || a.status === 'approved') && a.expiresAt < now) {
        this.store.updateApproval(a.id, { status: 'expired' });
      }
    }
  }

  private approvalView(a: ApprovalRecord): ApprovalView {
    const job = this.store.getJob(a.jobId);
    const revision = this.store.getRevision(a.revisionId);
    const validation = this.store.getValidation(a.validationId);
    const report = validation
      ? (JSON.parse(validation.report) as { diagnostics: { severity: string; message: string }[] })
      : null;
    return {
      id: a.id,
      jobId: a.jobId,
      jobName: job?.name ?? '?',
      revisionId: a.revisionId,
      revision: revision?.revision ?? 0,
      status: a.status,
      requestedBy: parseActor(a.requestedBy) ?? { kind: 'system', id: '?' },
      requestedAt: a.requestedAt,
      decidedBy: parseActor(a.decidedBy),
      decidedAt: a.decidedAt,
      reason: a.reason,
      expiresAt: a.expiresAt,
      validationOk: validation?.ok ?? false,
      warnings:
        report?.diagnostics.filter((d) => d.severity === 'warning').map((d) => d.message) ?? [],
    };
  }

  private summarize(job: JobRecord): JobSummary {
    const revision = job.currentRevisionId ? this.store.getRevision(job.currentRevisionId) : null;
    const validation = revision ? this.store.latestValidation(revision.id) : null;
    const report = validation
      ? (JSON.parse(validation.report) as { diagnostics: { severity: string }[] })
      : null;
    return {
      id: job.id,
      name: job.name,
      source: job.source,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
      currentRevision: revision ? revisionSummary(revision) : null,
      lastValidation: validation
        ? {
            ok: validation.ok,
            errors: report?.diagnostics.filter((d) => d.severity === 'error').length ?? 0,
            warnings: report?.diagnostics.filter((d) => d.severity === 'warning').length ?? 0,
            createdAt: validation.createdAt,
          }
        : null,
      lastExecution: this.store.listExecutions(job.id)[0] ?? null,
    };
  }

  private requireJob(id: string): JobRecord {
    const job = this.store.getJob(id);
    if (!job) throw new JobError('NOT_FOUND', `Job ${id} not found`);
    return job;
  }

  private requireActiveJob(id: string): JobRecord {
    const job = this.requireJob(id);
    if (job.archivedAt) throw new JobError('JOB_ARCHIVED', `Job "${job.name}" is archived`);
    return job;
  }

  private requireRevision(id: string): RevisionRecord {
    const r = this.store.getRevision(id);
    if (!r) throw new JobError('NOT_FOUND', `Revision ${id} not found`);
    return r;
  }

  private requireApproval(id: string): ApprovalRecord {
    const a = this.store.getApproval(id);
    if (!a) throw new JobError('NOT_FOUND', `Approval ${id} not found`);
    return a;
  }
}

function revisionSummary(r: RevisionRecord): RevisionSummary {
  return {
    id: r.id,
    revision: r.revision,
    gcodeHash: r.gcodeHash,
    lineCount: r.lineCount,
    createdAt: r.createdAt,
    createdBy: JSON.parse(r.createdBy) as Actor,
    hasSpec: r.spec !== null,
  };
}

/** Normalizes line endings and trailing whitespace; keeps content otherwise unchanged. */
export function normalizeGcode(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.trimEnd())
    .join('\n')
    .replace(/\n+$/, '');
}
