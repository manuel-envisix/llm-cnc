import { APP_NAME, type HealthResponse } from '@envisix/shared';
import Fastify, { type FastifyInstance } from 'fastify';
import pkg from '../package.json' with { type: 'json' };
import type { ServerConfig } from './config.ts';

export function buildApp(config: ServerConfig): FastifyInstance {
  const app = Fastify({
    logger: config.logLevel === 'silent' ? false : { level: config.logLevel },
  });
  const startedAt = performance.now();

  app.get('/api/health', async (): Promise<HealthResponse> => ({
    status: 'ok',
    name: APP_NAME,
    version: pkg.version,
    mode: config.machineMode,
    hardwareArmed: false,
    uptimeSeconds: (performance.now() - startedAt) / 1000,
  }));

  return app;
}
