import { HealthResponseSchema } from '@envisix/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from './app.ts';
import { ConfigError, loadConfig } from './config.ts';

describe('config', () => {
  it('defaults to simulation on localhost', () => {
    const config = loadConfig({});
    expect(config).toMatchObject({ host: '127.0.0.1', port: 4100, machineMode: 'simulation' });
  });

  it('rejects hardware mode until a hardware adapter exists', () => {
    expect(() => loadConfig({ ENVISIX_MACHINE_MODE: 'hardware' })).toThrow(ConfigError);
  });

  it('rejects invalid values', () => {
    expect(() => loadConfig({ ENVISIX_PORT: 'abc' })).toThrow(ConfigError);
    expect(() => loadConfig({ ENVISIX_MACHINE_MODE: 'auto' })).toThrow(ConfigError);
  });
});

describe('GET /api/health', () => {
  const app = buildApp(loadConfig({ ENVISIX_LOG_LEVEL: 'silent' }));
  afterEach(async () => {
    await app.close();
  });

  it('reports simulation mode and an unarmed machine', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    const body = HealthResponseSchema.parse(res.json());
    expect(body.mode).toBe('simulation');
    expect(body.hardwareArmed).toBe(false);
  });
});
