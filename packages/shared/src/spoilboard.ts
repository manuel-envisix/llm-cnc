import { z } from 'zod';

/**
 * Spoilboard (Opferplatte) under the workpiece. Jobs may cut through the stock only with a
 * configured spoilboard, and only as far as the operator's explicit `cutThroughAllowanceMm`
 * below the stock bottom. The allowance is never inferred from a program.
 */
export const SPOILBOARD_LIMITS = {
  maxThicknessMm: 100,
  /** Largest allowed cut-through allowance below the stock bottom. */
  maxAllowanceMm: 3,
  /** Spoilboard material that must remain under the deepest allowed cut. */
  minRemainingMm: 1,
} as const;

export const SpoilboardSchema = z
  .object({
    thicknessMm: z
      .number()
      .positive()
      .max(SPOILBOARD_LIMITS.maxThicknessMm)
      .describe('Spoilboard thickness in mm (the board the workpiece lies on)'),
    cutThroughAllowanceMm: z
      .number()
      .positive()
      .max(SPOILBOARD_LIMITS.maxAllowanceMm)
      .describe(
        `How far cuts may go below the stock bottom into the spoilboard, mm (> 0, ≤ ${SPOILBOARD_LIMITS.maxAllowanceMm}, at least ${SPOILBOARD_LIMITS.minRemainingMm} mm of spoilboard must remain). Set by the operator.`,
      ),
  })
  .refine(
    (s) => s.cutThroughAllowanceMm <= s.thicknessMm - SPOILBOARD_LIMITS.minRemainingMm + 1e-9,
    {
      message: `The cut-through allowance must leave at least ${SPOILBOARD_LIMITS.minRemainingMm} mm of the spoilboard`,
      path: ['cutThroughAllowanceMm'],
    },
  );
export type Spoilboard = z.infer<typeof SpoilboardSchema>;

/** Workpiece (stock) with an optional spoilboard under it. Work origin: front-left top corner. */
export const WorkpieceSchema = z.object({
  widthMm: z.number().positive().max(1000),
  depthMm: z.number().positive().max(1000),
  thicknessMm: z.number().positive().max(200),
  material: z.string().trim().min(1).max(50),
  spoilboard: SpoilboardSchema.nullable()
    .optional()
    .describe(
      'Spoilboard under the workpiece; null or omitted = none (cuts must stay inside the stock). Needed to cut through the stock.',
    ),
});
export type Workpiece = z.infer<typeof WorkpieceSchema>;
