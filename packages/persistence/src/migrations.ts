/**
 * Schema migrations, applied in order and tracked with `PRAGMA user_version`.
 * Append new entries; never edit an existing one.
 */
export const MIGRATIONS: readonly string[] = [
  `
  CREATE TABLE tools (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    diameter_mm REAL NOT NULL,
    flutes INTEGER,
    feed_rate_mm_per_min REAL,
    plunge_rate_mm_per_min REAL,
    depth_per_pass_mm REAL,
    notes TEXT,
    created_at TEXT NOT NULL
  );
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);
  CREATE TABLE jobs (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    source TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    current_revision_id TEXT
  );
  CREATE TABLE job_revisions (
    id TEXT PRIMARY KEY,
    job_id TEXT NOT NULL REFERENCES jobs(id),
    revision INTEGER NOT NULL,
    gcode TEXT NOT NULL,
    gcode_hash TEXT NOT NULL,
    line_count INTEGER NOT NULL,
    spec TEXT,
    cam_summary TEXT,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (job_id, revision)
  );
  CREATE TABLE validations (
    id TEXT PRIMARY KEY,
    revision_id TEXT NOT NULL REFERENCES job_revisions(id),
    execution_context_key TEXT NOT NULL,
    ok INTEGER NOT NULL,
    report TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE approvals (
    id TEXT PRIMARY KEY,
    job_id TEXT NOT NULL REFERENCES jobs(id),
    revision_id TEXT NOT NULL REFERENCES job_revisions(id),
    validation_id TEXT NOT NULL REFERENCES validations(id),
    gcode_hash TEXT NOT NULL,
    execution_context_key TEXT NOT NULL,
    status TEXT NOT NULL,
    requested_by TEXT NOT NULL,
    requested_at TEXT NOT NULL,
    decided_by TEXT,
    decided_at TEXT,
    reason TEXT,
    expires_at TEXT NOT NULL
  );
  CREATE TABLE executions (
    id TEXT PRIMARY KEY,
    job_id TEXT NOT NULL REFERENCES jobs(id),
    revision_id TEXT NOT NULL REFERENCES job_revisions(id),
    approval_id TEXT NOT NULL REFERENCES approvals(id),
    mode TEXT NOT NULL,
    status TEXT NOT NULL,
    started_at TEXT NOT NULL,
    finished_at TEXT,
    total_lines INTEGER NOT NULL,
    completed_lines INTEGER NOT NULL,
    error TEXT
  );
  CREATE TABLE audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL,
    actor TEXT,
    action TEXT NOT NULL,
    outcome TEXT NOT NULL,
    details TEXT
  );
  CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log
    BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
  CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log
    BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
  CREATE INDEX job_revisions_job ON job_revisions(job_id);
  CREATE INDEX approvals_revision ON approvals(revision_id);
  CREATE INDEX executions_job ON executions(job_id);
  `,
  // V-bit geometry.
  `
  ALTER TABLE tools ADD COLUMN angle_deg REAL;
  ALTER TABLE tools ADD COLUMN tip_diameter_mm REAL;
  `,
  // Archived jobs leave the job list; revisions, executions and the audit log stay.
  `
  ALTER TABLE jobs ADD COLUMN archived_at TEXT;
  `,
  // Probe library (ADR-0010).
  `
  CREATE TABLE probes (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    profile TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  `,
  // Reproducibility context of each revision (B-09): request, tool, probe, workpiece, profile.
  `
  ALTER TABLE job_revisions ADD COLUMN context TEXT;
  `,
  // Cutting data per tool and material: stepover, spindle note, material rows (JSON).
  `
  ALTER TABLE tools ADD COLUMN stepover_percent REAL;
  ALTER TABLE tools ADD COLUMN spindle_rpm REAL;
  ALTER TABLE tools ADD COLUMN materials TEXT;
  `,
  // Thread mills (Estlcam Gewindefräser): thread pitch and major diameter.
  `
  ALTER TABLE tools ADD COLUMN pitch_mm REAL;
  ALTER TABLE tools ADD COLUMN thread_diameter_mm REAL;
  `,
];
