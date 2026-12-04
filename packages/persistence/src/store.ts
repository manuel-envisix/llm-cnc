import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { MIGRATIONS } from './migrations.ts';
import * as schema from './schema.ts';

export type ToolRecord = typeof schema.tools.$inferSelect;
export type ProbeRecord = typeof schema.probes.$inferSelect;
export type NewTool = Omit<typeof schema.tools.$inferInsert, 'createdAt'>;
export type JobRecord = typeof schema.jobs.$inferSelect;
export type RevisionRecord = typeof schema.jobRevisions.$inferSelect;
export type ValidationRecord = typeof schema.validations.$inferSelect;
export type ApprovalRecord = typeof schema.approvals.$inferSelect;
export type ExecutionRecord = typeof schema.executions.$inferSelect;
export type AuditRecord = typeof schema.auditLog.$inferSelect;

export type ApprovalStatus =
  'pending' | 'approved' | 'rejected' | 'invalidated' | 'consumed' | 'expired';
export type ExecutionStatus = 'running' | 'completed' | 'failed' | 'stopped';

export const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const now = () => new Date().toISOString();
const json = (v: unknown) => (v === undefined || v === null ? null : JSON.stringify(v));

/**
 * Local persistence (SQLite + Drizzle, ADR-0006). One file under the data directory, or
 * `:memory:` for tests. Revisions are immutable; the audit log is append-only (enforced by
 * triggers).
 */
export class Store {
  readonly db: BetterSQLite3Database<typeof schema>;
  private readonly sqlite: Database.Database;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.sqlite = new Database(path);
    this.sqlite.pragma('journal_mode = WAL');
    this.sqlite.pragma('foreign_keys = ON');
    this.migrate();
    this.db = drizzle(this.sqlite, { schema });
  }

  close(): void {
    this.sqlite.close();
  }

  private migrate(): void {
    const version = Number(this.sqlite.pragma('user_version', { simple: true }));
    MIGRATIONS.forEach((sql, index) => {
      if (index < version) return;
      this.sqlite.transaction(() => {
        this.sqlite.exec(sql);
        this.sqlite.pragma(`user_version = ${index + 1}`);
      })();
    });
  }

  // ---- settings ---------------------------------------------------------------------------

  getSetting<T>(key: string): T | null {
    const row = this.db.select().from(schema.settings).where(eq(schema.settings.key, key)).get();
    return row ? (JSON.parse(row.value) as T) : null;
  }

  setSetting(key: string, value: unknown): void {
    const v = JSON.stringify(value);
    this.db
      .insert(schema.settings)
      .values({ key, value: v, updatedAt: now() })
      .onConflictDoUpdate({ target: schema.settings.key, set: { value: v, updatedAt: now() } })
      .run();
  }

  // ---- probes -----------------------------------------------------------------------------

  listProbes(): ProbeRecord[] {
    return this.db.select().from(schema.probes).orderBy(schema.probes.createdAt).all();
  }

  getProbe(id: string): ProbeRecord | null {
    return this.db.select().from(schema.probes).where(eq(schema.probes.id, id)).get() ?? null;
  }

  /** Stores a probe profile (JSON validated by the caller). */
  upsertProbe(probe: { id: string; name: string; type: string; profile: unknown }): ProbeRecord {
    const values = {
      id: probe.id,
      name: probe.name,
      type: probe.type,
      profile: JSON.stringify(probe.profile),
      updatedAt: now(),
    };
    if (this.getProbe(probe.id)) {
      this.db.update(schema.probes).set(values).where(eq(schema.probes.id, probe.id)).run();
    } else {
      this.db
        .insert(schema.probes)
        .values({ ...values, createdAt: now() })
        .run();
    }
    return this.getProbe(probe.id)!;
  }

  deleteProbe(id: string): boolean {
    return this.db.delete(schema.probes).where(eq(schema.probes.id, id)).run().changes > 0;
  }

  // ---- tools ------------------------------------------------------------------------------

  listTools(): ToolRecord[] {
    return this.db.select().from(schema.tools).orderBy(schema.tools.diameterMm).all();
  }

  getTool(id: string): ToolRecord | null {
    return this.db.select().from(schema.tools).where(eq(schema.tools.id, id)).get() ?? null;
  }

  deleteTool(id: string): boolean {
    return this.db.delete(schema.tools).where(eq(schema.tools.id, id)).run().changes > 0;
  }

  upsertTool(tool: NewTool): ToolRecord {
    const existing = this.getTool(tool.id);
    if (existing) {
      this.db.update(schema.tools).set(tool).where(eq(schema.tools.id, tool.id)).run();
    } else {
      this.db
        .insert(schema.tools)
        .values({ ...tool, createdAt: now() })
        .run();
    }
    const saved = this.getTool(tool.id);
    if (!saved) throw new Error('tool not saved');
    return saved;
  }

  // ---- jobs & revisions -------------------------------------------------------------------

  createJob(input: {
    name: string;
    source: 'import' | 'cam' | 'assistant';
    gcode: string;
    spec?: unknown;
    camSummary?: unknown;
    context?: unknown;
    createdBy: unknown;
  }): { job: JobRecord; revision: RevisionRecord } {
    const id = randomUUID();
    const t = now();
    return this.sqlite.transaction(() => {
      this.db
        .insert(schema.jobs)
        .values({ id, name: input.name, source: input.source, createdAt: t, updatedAt: t })
        .run();
      const revision = this.insertRevision(id, 1, input);
      this.db
        .update(schema.jobs)
        .set({ currentRevisionId: revision.id })
        .where(eq(schema.jobs.id, id))
        .run();
      const job = this.getJob(id);
      if (!job) throw new Error('job not saved');
      return { job, revision };
    })();
  }

  addRevision(
    jobId: string,
    input: {
      gcode: string;
      spec?: unknown;
      camSummary?: unknown;
      context?: unknown;
      createdBy: unknown;
    },
  ): RevisionRecord {
    return this.sqlite.transaction(() => {
      const last = this.db
        .select()
        .from(schema.jobRevisions)
        .where(eq(schema.jobRevisions.jobId, jobId))
        .orderBy(desc(schema.jobRevisions.revision))
        .get();
      if (!last) throw new Error(`job ${jobId} not found`);
      const revision = this.insertRevision(jobId, last.revision + 1, input);
      this.db
        .update(schema.jobs)
        .set({ currentRevisionId: revision.id, updatedAt: now() })
        .where(eq(schema.jobs.id, jobId))
        .run();
      return revision;
    })();
  }

  private insertRevision(
    jobId: string,
    revision: number,
    input: {
      gcode: string;
      spec?: unknown;
      camSummary?: unknown;
      context?: unknown;
      createdBy: unknown;
    },
  ): RevisionRecord {
    const row = {
      id: randomUUID(),
      jobId,
      revision,
      gcode: input.gcode,
      gcodeHash: sha256(input.gcode),
      lineCount: input.gcode.split('\n').length,
      spec: json(input.spec),
      camSummary: json(input.camSummary),
      context: json(input.context),
      createdBy: JSON.stringify(input.createdBy),
      createdAt: now(),
    };
    this.db.insert(schema.jobRevisions).values(row).run();
    return row;
  }

  /** Jobs that are not archived, most recently changed first. */
  listJobs(): JobRecord[] {
    return this.db
      .select()
      .from(schema.jobs)
      .where(isNull(schema.jobs.archivedAt))
      .orderBy(desc(schema.jobs.updatedAt))
      .all();
  }

  archiveJob(id: string): void {
    this.db.update(schema.jobs).set({ archivedAt: now() }).where(eq(schema.jobs.id, id)).run();
  }

  getJob(id: string): JobRecord | null {
    return this.db.select().from(schema.jobs).where(eq(schema.jobs.id, id)).get() ?? null;
  }

  getRevision(id: string): RevisionRecord | null {
    return (
      this.db.select().from(schema.jobRevisions).where(eq(schema.jobRevisions.id, id)).get() ?? null
    );
  }

  listRevisions(jobId: string): RevisionRecord[] {
    return this.db
      .select()
      .from(schema.jobRevisions)
      .where(eq(schema.jobRevisions.jobId, jobId))
      .orderBy(schema.jobRevisions.revision)
      .all();
  }

  // ---- validations ------------------------------------------------------------------------

  saveValidation(input: {
    revisionId: string;
    executionContextKey: string;
    ok: boolean;
    report: unknown;
  }): ValidationRecord {
    const row = {
      id: randomUUID(),
      revisionId: input.revisionId,
      executionContextKey: input.executionContextKey,
      ok: input.ok,
      report: JSON.stringify(input.report),
      createdAt: now(),
    };
    this.db.insert(schema.validations).values(row).run();
    return row;
  }

  getValidation(id: string): ValidationRecord | null {
    return (
      this.db.select().from(schema.validations).where(eq(schema.validations.id, id)).get() ?? null
    );
  }

  listValidations(revisionId: string): ValidationRecord[] {
    return this.db
      .select()
      .from(schema.validations)
      .where(eq(schema.validations.revisionId, revisionId))
      .orderBy(schema.validations.createdAt)
      .all();
  }

  latestValidation(revisionId: string): ValidationRecord | null {
    return (
      this.db
        .select()
        .from(schema.validations)
        .where(eq(schema.validations.revisionId, revisionId))
        .orderBy(desc(schema.validations.createdAt))
        .get() ?? null
    );
  }

  // ---- approvals --------------------------------------------------------------------------

  createApproval(
    input: Omit<
      ApprovalRecord,
      'id' | 'status' | 'requestedAt' | 'decidedBy' | 'decidedAt' | 'reason'
    >,
  ): ApprovalRecord {
    const row: ApprovalRecord = {
      ...input,
      id: randomUUID(),
      status: 'pending',
      requestedAt: now(),
      decidedBy: null,
      decidedAt: null,
      reason: null,
    };
    this.db.insert(schema.approvals).values(row).run();
    return row;
  }

  getApproval(id: string): ApprovalRecord | null {
    return this.db.select().from(schema.approvals).where(eq(schema.approvals.id, id)).get() ?? null;
  }

  listApprovals(filter: { status?: ApprovalStatus; jobId?: string } = {}): ApprovalRecord[] {
    const conditions = [
      filter.status ? eq(schema.approvals.status, filter.status) : undefined,
      filter.jobId ? eq(schema.approvals.jobId, filter.jobId) : undefined,
    ].filter((c) => c !== undefined);
    const q = this.db.select().from(schema.approvals);
    return (conditions.length > 0 ? q.where(and(...conditions)) : q)
      .orderBy(desc(schema.approvals.requestedAt))
      .all();
  }

  updateApproval(
    id: string,
    patch: { status: ApprovalStatus; decidedBy?: unknown; reason?: string | null },
  ): ApprovalRecord {
    this.db
      .update(schema.approvals)
      .set({
        status: patch.status,
        ...(patch.decidedBy !== undefined
          ? { decidedBy: JSON.stringify(patch.decidedBy), decidedAt: now() }
          : {}),
        ...(patch.reason !== undefined ? { reason: patch.reason } : {}),
      })
      .where(eq(schema.approvals.id, id))
      .run();
    const saved = this.getApproval(id);
    if (!saved) throw new Error('approval not found');
    return saved;
  }

  /** Binds a pending approval to the context it is being approved in (only while pending). */
  bindApprovalContext(
    id: string,
    binding: { executionContextKey: string; validationId: string },
  ): void {
    this.db
      .update(schema.approvals)
      .set(binding)
      .where(and(eq(schema.approvals.id, id), eq(schema.approvals.status, 'pending')))
      .run();
  }

  // ---- executions -------------------------------------------------------------------------

  createExecution(
    input: Omit<
      ExecutionRecord,
      'id' | 'status' | 'startedAt' | 'finishedAt' | 'completedLines' | 'error'
    >,
  ): ExecutionRecord {
    const row: ExecutionRecord = {
      ...input,
      id: randomUUID(),
      status: 'running',
      startedAt: now(),
      finishedAt: null,
      completedLines: 0,
      error: null,
    };
    this.db.insert(schema.executions).values(row).run();
    return row;
  }

  updateExecution(
    id: string,
    patch: {
      status?: ExecutionStatus;
      completedLines?: number;
      error?: string | null;
      finished?: boolean;
    },
  ): void {
    this.db
      .update(schema.executions)
      .set({
        ...(patch.status ? { status: patch.status } : {}),
        ...(patch.completedLines !== undefined ? { completedLines: patch.completedLines } : {}),
        ...(patch.error !== undefined ? { error: patch.error } : {}),
        ...(patch.finished ? { finishedAt: now() } : {}),
      })
      .where(eq(schema.executions.id, id))
      .run();
  }

  getExecution(id: string): ExecutionRecord | null {
    return (
      this.db.select().from(schema.executions).where(eq(schema.executions.id, id)).get() ?? null
    );
  }

  listExecutions(jobId?: string): ExecutionRecord[] {
    const q = this.db.select().from(schema.executions);
    return (jobId ? q.where(eq(schema.executions.jobId, jobId)) : q)
      .orderBy(desc(schema.executions.startedAt))
      .all();
  }

  // ---- audit ------------------------------------------------------------------------------

  appendAudit(entry: {
    at?: string;
    actor: unknown;
    action: string;
    outcome: string;
    details?: unknown;
  }): void {
    this.db
      .insert(schema.auditLog)
      .values({
        at: entry.at ?? now(),
        actor: json(entry.actor),
        action: entry.action,
        outcome: entry.outcome,
        details: json(entry.details),
      })
      .run();
  }

  recentAudit(limit = 100): AuditRecord[] {
    return this.db
      .select()
      .from(schema.auditLog)
      .orderBy(desc(schema.auditLog.id))
      .limit(limit)
      .all();
  }
}
