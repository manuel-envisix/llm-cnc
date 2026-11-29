import { HealthResponseSchema } from '@envisix/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from './app.ts';
import { ConfigError, loadConfig } from './config.ts';
import { createAppContext, type AppContext } from './context.ts';

describe('config', () => {
  it('defaults to simulation on localhost with the offline assistant', () => {
    const config = loadConfig({});
    expect(config).toMatchObject({ host: '127.0.0.1', port: 4100, machineMode: 'simulation' });
    expect(config.ai.provider).toBe('offline');
  });

  it('requires a serial port for hardware mode and keys for cloud AI providers', () => {
    expect(() => loadConfig({ ENVISIX_MACHINE_MODE: 'hardware' })).toThrow(ConfigError);
    expect(() => loadConfig({ ENVISIX_AI_PROVIDER: 'anthropic' })).toThrow(ConfigError);
  });

  it('rejects invalid values', () => {
    expect(() => loadConfig({ ENVISIX_PORT: 'abc' })).toThrow(ConfigError);
    expect(() => loadConfig({ ENVISIX_MACHINE_MODE: 'auto' })).toThrow(ConfigError);
  });
});

describe('GET /api/health', () => {
  let ctx: AppContext;
  afterEach(() => ctx.close());

  it('reports simulation mode and an unarmed machine', async () => {
    ctx = createAppContext(
      loadConfig({ ENVISIX_LOG_LEVEL: 'silent', ENVISIX_DATABASE: ':memory:' }),
      {
        manualClock: true,
      },
    );
    const app = buildApp(ctx);
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    const body = HealthResponseSchema.parse(res.json());
    expect(body.mode).toBe('simulation');
    expect(body.hardwareArmed).toBe(false);
    await app.close();
  });
});
