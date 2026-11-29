import { z } from 'zod';
import { MachineModeSchema } from './app.ts';

export const HealthResponseSchema = z.object({
  status: z.literal('ok'),
  name: z.string(),
  version: z.string(),
  mode: MachineModeSchema,
  /** Hardware mode additionally requires an in-app arming step; always false in Phase 2. */
  hardwareArmed: z.boolean(),
  uptimeSeconds: z.number().nonnegative(),
});

export type HealthResponse = z.infer<typeof HealthResponseSchema>;
