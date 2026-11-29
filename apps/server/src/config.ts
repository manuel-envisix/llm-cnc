import { DEFAULT_MACHINE_MODE, MachineModeSchema } from '@envisix/shared';
import { z } from 'zod';

const SIM_SPEEDS = ['paused', 'realtime', 'x2', 'x5', 'x10', 'max'] as const;

const ConfigSchema = z.object({
  host: z.string().min(1).default('127.0.0.1'),
  port: z.coerce.number().int().min(0).max(65535).default(4100),
  machineMode: MachineModeSchema.default(DEFAULT_MACHINE_MODE),
  logLevel: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  dataDir: z.string().min(1).default('./data'),
  /** ':memory:' keeps nothing on disk (tests). */
  database: z.string().optional(),
  simSpeed: z.enum(SIM_SPEEDS).default('realtime'),
  /** Hardware mode: serial port, e.g. COM3 or /dev/ttyUSB0. Never used in simulation mode. */
  serialPort: z.string().optional(),
  baudRate: z.coerce.number().int().positive().default(115200),
  /** Directory with the built web app to serve (production / Docker). */
  webDist: z.string().optional(),
  ai: z.object({
    provider: z.enum(['offline', 'anthropic', 'openai', 'openai-compatible']).default('offline'),
    model: z.string().optional(),
    baseUrl: z.string().url().optional(),
    apiKey: z.string().optional(),
  }),
  mcpToken: z.string().min(16).optional(),
});

export type ServerConfig = z.infer<typeof ConfigSchema>;

export class ConfigError extends Error {
  override name = 'ConfigError';
}

/** Reads configuration from ENVISIX_* environment variables. Fails fast on invalid input. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const provider = env.ENVISIX_AI_PROVIDER;
  const apiKey =
    env.ENVISIX_AI_API_KEY ??
    (provider === 'anthropic' ? env.ANTHROPIC_API_KEY : undefined) ??
    (provider === 'openai' ? env.OPENAI_API_KEY : undefined);
  const result = ConfigSchema.safeParse({
    host: env.ENVISIX_HOST,
    port: env.ENVISIX_PORT,
    machineMode: env.ENVISIX_MACHINE_MODE,
    logLevel: env.ENVISIX_LOG_LEVEL,
    dataDir: env.ENVISIX_DATA_DIR,
    database: env.ENVISIX_DATABASE,
    simSpeed: env.ENVISIX_SIM_SPEED,
    serialPort: env.ENVISIX_SERIAL_PORT,
    baudRate: env.ENVISIX_BAUD_RATE,
    webDist: env.ENVISIX_WEB_DIST,
    ai: {
      provider,
      model: env.ENVISIX_AI_MODEL,
      baseUrl: env.ENVISIX_AI_BASE_URL,
      apiKey,
    },
    mcpToken: env.ENVISIX_MCP_TOKEN,
  });
  if (!result.success) {
    throw new ConfigError(`Invalid configuration: ${z.prettifyError(result.error)}`);
  }
  const config = result.data;
  if (config.machineMode === 'hardware' && !config.serialPort) {
    throw new ConfigError('ENVISIX_MACHINE_MODE=hardware requires ENVISIX_SERIAL_PORT (e.g. COM3)');
  }
  if (
    config.ai.provider !== 'offline' &&
    config.ai.provider !== 'openai-compatible' &&
    !config.ai.apiKey
  ) {
    throw new ConfigError(
      `ENVISIX_AI_PROVIDER=${config.ai.provider} requires an API key (ENVISIX_AI_API_KEY)`,
    );
  }
  return config;
}
