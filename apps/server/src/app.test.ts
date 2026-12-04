import { HealthResponseSchema } from '@envisix/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from './app.ts';
import { ConfigError, loadConfig } from './config.ts';
import { createAppContext, type AppContext } from './context.ts';

describe('config', () => {
  it('defaults to simulation on localhost without agent access', () => {
    const config = loadConfig({});
    expect(config).toMatchObject({ host: '127.0.0.1', port: 4100, machineMode: 'simulation' });
    expect(config.agentToken).toBeUndefined();
  });

  it('requires a serial port for hardware mode and a long agent token', () => {
    expect(() => loadConfig({ ENVISIX_MACHINE_MODE: 'hardware' })).toThrow(ConfigError);
    expect(() => loadConfig({ ENVISIX_AGENT_TOKEN: 'short' })).toThrow(ConfigError);
  });

  it('rejects invalid values', () => {
    expect(() => loadConfig({ ENVISIX_PORT: 'abc' })).toThrow(ConfigError);
    expect(() => loadConfig({ ENVISIX_MACHINE_MODE: 'auto' })).toThrow(ConfigError);
  });
});

describe('HTTP surface', () => {
  let ctx: AppContext;
  afterEach(() => ctx.close());

  it('reports health and publishes the shared action catalog', async () => {
    ctx = createAppContext(
      loadConfig({ ENVISIX_LOG_LEVEL: 'silent', ENVISIX_DATABASE: ':memory:' }),
      { manualClock: true },
    );
    const app = buildApp(ctx);
    const health = HealthResponseSchema.parse((await app.inject({ url: '/api/health' })).json());
    expect(health).toMatchObject({ mode: 'simulation', hardwareArmed: false });
    const catalog = (await app.inject({ url: '/api/actions' })).json() as {
      name: string;
      safety: string;
    }[];
    expect(catalog.find((a) => a.name === 'home_machine')?.safety).toBe('guarded');
    expect(catalog.find((a) => a.name === 'feed_hold')?.safety).toBe('safety');
    await app.close();
  });
});

describe('emergency page', () => {
  let ctx: AppContext;
  afterEach(() => ctx.close());

  it('serves Feed hold, Software stop and Reset without the workspace', async () => {
    ctx = createAppContext(
      loadConfig({ ENVISIX_LOG_LEVEL: 'silent', ENVISIX_DATABASE: ':memory:' }),
      { manualClock: true },
    );
    const app = buildApp(ctx);
    const res = await app.inject({ url: '/emergency' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    for (const action of ['feed_hold', 'software_stop', 'soft_reset']) {
      expect(res.body).toContain(`id="${action}"`);
    }
    expect(res.body).toContain('not an emergency stop');
  });
});
