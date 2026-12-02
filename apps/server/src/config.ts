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
  /**
   * Shared secret of the Agent-Native sidecar (apps/agent). Agent calls without it are refused.
   * Unset = no agent access at all.
   */
  agentToken: z.string().min(16).optional(),
  /** Browser-reachable URL of the agent chat, embedded in the workspace. */
  agentUrl: z.string().url().optional(),
  /**
   * Hardware mode: record every GRBL session (lines, responses, status, alarms, connection events)
   * as JSON Lines into this directory (B-10). Opt-in; nothing is recorded when unset.
   */
  grblRecordDir: z.string().min(1).optional(),
  /** `pnpm demo`: seed the demo jobs into an empty database (B-07). */
  demoSeed: z.boolean().default(false),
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
    database: env.ENVISIX_DATABASE,
    simSpeed: env.ENVISIX_SIM_SPEED,
    serialPort: env.ENVISIX_SERIAL_PORT,
    baudRate: env.ENVISIX_BAUD_RATE,
    webDist: env.ENVISIX_WEB_DIST,
    agentToken: env.ENVISIX_AGENT_TOKEN || undefined,
    agentUrl: env.ENVISIX_AGENT_URL || undefined,
    demoSeed: env.ENVISIX_DEMO_SEED === '1',
    grblRecordDir: env.ENVISIX_GRBL_RECORD_DIR || undefined,
  });
  if (!result.success) {
    throw new ConfigError(`Invalid configuration: ${z.prettifyError(result.error)}`);
  }
  const config = result.data;
  if (config.machineMode === 'hardware' && !config.serialPort) {
    throw new ConfigError('ENVISIX_MACHINE_MODE=hardware requires ENVISIX_SERIAL_PORT (e.g. COM3)');
  }
  return config;
}
