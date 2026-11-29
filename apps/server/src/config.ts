import { DEFAULT_MACHINE_MODE, MachineModeSchema } from '@envisix/shared';
import { z } from 'zod';

const ConfigSchema = z.object({
  host: z.string().min(1).default('127.0.0.1'),
  port: z.coerce.number().int().min(0).max(65535).default(4100),
  machineMode: MachineModeSchema.default(DEFAULT_MACHINE_MODE),
  logLevel: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  dataDir: z.string().min(1).default('./data'),
});

export type ServerConfig = z.infer<typeof ConfigSchema>;

export class ConfigError extends Error {
  override name = 'ConfigError';
}

/** Reads configuration from ENVISIX_* environment variables. Fails fast on invalid input. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const result = ConfigSchema.safeParse({
    host: env.ENVISIX_HOST,
    port: env.ENVISIX_PORT,
    machineMode: env.ENVISIX_MACHINE_MODE,
    logLevel: env.ENVISIX_LOG_LEVEL,
    dataDir: env.ENVISIX_DATA_DIR,
  });
  if (!result.success) {
    throw new ConfigError(`Invalid configuration: ${z.prettifyError(result.error)}`);
  }
  const config = result.data;
  if (config.machineMode === 'hardware') {
    // No hardware adapter exists yet (Phase 13). Refuse rather than silently falling back.
    throw new ConfigError(
      'ENVISIX_MACHINE_MODE=hardware is not available yet; only simulation mode is implemented.',
    );
  }
  return config;
}
