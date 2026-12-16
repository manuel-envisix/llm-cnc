import { integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const tools = sqliteTable('tools', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  type: text('type').notNull(),
  diameterMm: real('diameter_mm').notNull(),
  flutes: integer('flutes'),
  feedRateMmPerMin: real('feed_rate_mm_per_min'),
  plungeRateMmPerMin: real('plunge_rate_mm_per_min'),
  depthPerPassMm: real('depth_per_pass_mm'),
  /** V-bit included angle (adjustable bits: the current setting). */
  angleDeg: real('angle_deg'),
  /** V-bit flat tip diameter (0 for a sharp tip). */
  tipDiameterMm: real('tip_diameter_mm'),
  /** Thread mill: thread pitch. */
  pitchMm: real('pitch_mm'),
  /** Thread mill: major diameter of the inside thread it cuts (M6: 6). */
  threadDiameterMm: real('thread_diameter_mm'),
  /** Pocket stepover in % of the diameter (default 40). */
  stepoverPercent: real('stepover_percent'),
  /** Recommended spindle speed, a note (manual spindle). */
  spindleRpm: real('spindle_rpm'),
  /** Cutting data per material (JSON, see `MaterialSettingSchema` in @envisix/shared). */
  materials: text('materials', { mode: 'json' }).$type<
    {
      material: string;
      feedRateMmPerMin?: number | null | undefined;
      plungeRateMmPerMin?: number | null | undefined;
      depthPerPassMm?: number | null | undefined;
      stepoverPercent?: number | null | undefined;
      spindleRpm?: number | null | undefined;
      notes?: string | null | undefined;
    }[]
  >(),
  notes: text('notes'),
  createdAt: text('created_at').notNull(),
});

/** Probe library (ADR-0010). The profile is stored as validated JSON (schema in @envisix/shared). */
export const probes = sqliteTable('probes', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  type: text('type').notNull(),
  profile: text('profile').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

/** Small key/value store for workspace state (installed tool, workpiece setup, ...). */
export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const jobs = sqliteTable('jobs', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  source: text('source').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  currentRevisionId: text('current_revision_id'),
  archivedAt: text('archived_at'),
});

/** Immutable job revisions. The G-code is stored with its SHA-256 content hash. */
export const jobRevisions = sqliteTable('job_revisions', {
  id: text('id').primaryKey(),
  jobId: text('job_id').notNull(),
  revision: integer('revision').notNull(),
  gcode: text('gcode').notNull(),
  gcodeHash: text('gcode_hash').notNull(),
  lineCount: integer('line_count').notNull(),
  spec: text('spec'),
  camSummary: text('cam_summary'),
  /** JSON: what the revision was made from and for (B-09 reproducibility bundle). */
  context: text('context'),
  createdBy: text('created_by').notNull(),
  createdAt: text('created_at').notNull(),
});

export const validations = sqliteTable('validations', {
  id: text('id').primaryKey(),
  revisionId: text('revision_id').notNull(),
  executionContextKey: text('execution_context_key').notNull(),
  ok: integer('ok', { mode: 'boolean' }).notNull(),
  report: text('report').notNull(),
  createdAt: text('created_at').notNull(),
});

export const approvals = sqliteTable('approvals', {
  id: text('id').primaryKey(),
  jobId: text('job_id').notNull(),
  revisionId: text('revision_id').notNull(),
  validationId: text('validation_id').notNull(),
  gcodeHash: text('gcode_hash').notNull(),
  executionContextKey: text('execution_context_key').notNull(),
  status: text('status').notNull(),
  requestedBy: text('requested_by').notNull(),
  requestedAt: text('requested_at').notNull(),
  decidedBy: text('decided_by'),
  decidedAt: text('decided_at'),
  reason: text('reason'),
  expiresAt: text('expires_at').notNull(),
});

export const executions = sqliteTable('executions', {
  id: text('id').primaryKey(),
  jobId: text('job_id').notNull(),
  revisionId: text('revision_id').notNull(),
  approvalId: text('approval_id').notNull(),
  mode: text('mode').notNull(),
  status: text('status').notNull(),
  startedAt: text('started_at').notNull(),
  finishedAt: text('finished_at'),
  totalLines: integer('total_lines').notNull(),
  completedLines: integer('completed_lines').notNull(),
  error: text('error'),
});

/** Append-only. No update or delete paths exist in code. */
export const auditLog = sqliteTable('audit_log', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  at: text('at').notNull(),
  actor: text('actor'),
  action: text('action').notNull(),
  outcome: text('outcome').notNull(),
  details: text('details'),
});
