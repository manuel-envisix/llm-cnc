import { describe, expect, it } from 'vitest';
import { DEFAULT_MACHINE_MODE, HealthResponseSchema, MachineModeSchema } from './index.ts';

describe('shared schemas', () => {
  it('defaults to simulation mode', () => {
    expect(DEFAULT_MACHINE_MODE).toBe('simulation');
  });

  it('rejects unknown machine modes', () => {
    expect(MachineModeSchema.safeParse('auto').success).toBe(false);
  });

  it('validates a health response', () => {
    const parsed = HealthResponseSchema.parse({
      status: 'ok',
      name: 'Envisix CNC',
      version: '0.0.0',
      mode: 'simulation',
      hardwareArmed: false,
      uptimeSeconds: 1.5,
    });
    expect(parsed.mode).toBe('simulation');
  });
});
