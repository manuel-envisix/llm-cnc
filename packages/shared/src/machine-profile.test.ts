import { describe, expect, it } from 'vitest';
import {
  compareProfileWithGrblSettings,
  createCyclneRouterProfile,
  CYCLNE_ROUTER_GRBL_SETTINGS_TEXT,
  homedMachinePosition,
  homingAxes,
  machineEnvelope,
  MachineProfileSchema,
  parseGrblSettings,
} from './index.ts';

describe('parseGrblSettings', () => {
  it('parses $$ output with ok lines and comments', () => {
    const { settings, invalidLines } = parseGrblSettings(
      '$100=66.880 (x, step/mm)\r\n$23=2\nok\n\n garbage \n',
    );
    expect(settings).toEqual({ 100: 66.88, 23: 2 });
    expect(invalidLines).toEqual(['garbage']);
  });

  it('parses the full target machine dump', () => {
    const { settings, invalidLines } = parseGrblSettings(CYCLNE_ROUTER_GRBL_SETTINGS_TEXT);
    expect(invalidLines).toEqual([]);
    expect(Object.keys(settings)).toHaveLength(34);
    expect(settings[102]).toBe(2540);
  });
});

describe('Cyclne router seed profile', () => {
  const profile = createCyclneRouterProfile();

  it('is a valid profile', () => {
    expect(MachineProfileSchema.safeParse(profile).success).toBe(true);
  });

  it('captures the machine limitations', () => {
    expect(profile.axes.Z.limitSwitch).toBe(false);
    expect(profile.axes.Z.homing.enabled).toBe(false);
    expect(profile.limits.softLimitsEnabled).toBe(false);
    expect(profile.limits.hardLimitsEnabled).toBe(true);
    expect(profile.spindle.control).toBe('manual');
    expect(profile.safety.zEnvelopeTrusted).toBe(false);
    expect(profile.probe.touchPlateThicknessMm).toBeNull();
    expect(homingAxes(profile)).toEqual(['X', 'Y']);
  });

  it('derives homing directions from $23=2 (Y inverted)', () => {
    expect(profile.axes.X.homing.direction).toBe('positive');
    expect(profile.axes.Y.homing.direction).toBe('negative');
  });

  it('uses the GRBL negative machine space envelope', () => {
    expect(machineEnvelope(profile)).toEqual({
      X: { min: -270, max: 0 },
      Y: { min: -300, max: 0 },
      Z: { min: -100, max: 0 },
    });
  });

  it('computes GRBL homed positions (front right)', () => {
    expect(homedMachinePosition(profile, 'X')).toBe(-5);
    expect(homedMachinePosition(profile, 'Y')).toBe(-295);
  });

  it('matches its own settings', () => {
    const { settings } = parseGrblSettings(CYCLNE_ROUTER_GRBL_SETTINGS_TEXT);
    expect(compareProfileWithGrblSettings(profile, settings)).toEqual([]);
  });

  it('reports controller settings that differ from the profile', () => {
    const { settings } = parseGrblSettings(CYCLNE_ROUTER_GRBL_SETTINGS_TEXT);
    const mismatches = compareProfileWithGrblSettings(profile, {
      ...settings,
      20: 1,
      23: 3,
      110: 3000,
    });
    expect(mismatches.map((m) => m.field).sort()).toEqual([
      'axes.X.homing.direction',
      'axes.X.maxRateMmPerMin',
      'limits.softLimitsEnabled',
    ]);
  });

  it('returns a fresh object each time', () => {
    const a = createCyclneRouterProfile();
    a.safety.envelopeMarginMm = 99;
    expect(createCyclneRouterProfile().safety.envelopeMarginMm).toBe(1);
  });
});
