import { z } from 'zod';

/**
 * Job reproducibility bundle (B-09): one JSON file with everything a job's revisions were made
 * from and for — G-code with its SHA-256 hash, the machining spec, CAM summary, the revision
 * context (request, source geometry, tool, probe, workpiece, machine profile, work-coordinate
 * assumptions), validations and execution history. Importing creates a new job with the same
 * G-code and spec; the history stays as read-only context, never as live records.
 */
export const JOB_BUNDLE_FORMAT = 'envisix-job-bundle';

export const JobBundleRevisionSchema = z.object({
  revision: z.number().int().positive(),
  gcode: z.string().min(1).max(5_000_000),
  /** SHA-256 of `gcode`; checked on import. */
  gcodeHash: z.string().regex(/^[0-9a-f]{64}$/),
  spec: z.unknown().nullable(),
  camSummary: z.unknown().nullable(),
  context: z.unknown().nullable(),
  createdBy: z.unknown(),
  createdAt: z.string(),
  validations: z
    .array(
      z.object({
        ok: z.boolean(),
        executionContextKey: z.string(),
        createdAt: z.string(),
        report: z.unknown(),
      }),
    )
    .max(1000),
  executions: z.array(z.record(z.string(), z.unknown())).max(1000),
});

export const JobBundleSchema = z.object({
  format: z.literal(JOB_BUNDLE_FORMAT),
  version: z.literal(1),
  exportedAt: z.string(),
  software: z.object({ name: z.string(), version: z.string() }).optional(),
  job: z.object({
    id: z.string(),
    name: z.string().trim().min(1).max(100),
    source: z.string(),
  }),
  /** Revision number that was current when exported. */
  currentRevision: z.number().int().positive(),
  revisions: z.array(JobBundleRevisionSchema).min(1).max(200),
});

export type JobBundle = z.infer<typeof JobBundleSchema>;
export type JobBundleRevision = z.infer<typeof JobBundleRevisionSchema>;
