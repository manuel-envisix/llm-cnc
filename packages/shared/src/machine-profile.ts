import { z } from 'zod';
import { AXES, type Axis, type Bounds3 } from './geometry.ts';
import type { GrblSettings } from './grbl-settings.ts';

const positive = z.number().positive();
const nonNegative = z.number().nonnegative();

export const AxisProfileSchema = z.object({
  travelMm: positive,
  stepsPerMm: positive,
  maxRateMmPerMin: positive,
  accelerationMmPerS2: positive,
  limitSwitch: z.boolean(),
  homing: z.object({
    enabled: z.boolean(),
    /** Direction the axis moves to find its switch. GRBL default is positive; `$23` bits invert it. */
    direction: z.enum(['positive', 'negative']),
  }),
  drive: z.enum(['belt', 'lead-screw', 'ball-screw', 'rack']).optional(),
});
export type AxisProfile = z.infer<typeof AxisProfileSchema>;

export const MachineProfileSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, 'lowercase slug'),
  name: z.string().min(1),
  description: z.string().optional(),
  controller: z.object({
    type: z.literal('grbl'),
    firmwareVersion: z.string().min(1),
    baudRate: z.number().int().positive(),
    /** Last known port, informational only. Never used to connect automatically. */
    portHint: z.string().optional(),
    usb: z.object({ vendorId: z.string(), productId: z.string() }).optional(),
  }),
  axes: z.object({ X: AxisProfileSchema, Y: AxisProfileSchema, Z: AxisProfileSchema }),
  orientation: z.object({
    xPositive: z.enum(['right', 'left']),
    yPositive: z.enum(['back', 'front']),
    zPositive: z.literal('up'),
  }),
  homing: z.object({
    enabled: z.boolean(),
    pullOffMm: nonNegative,
    seekRateMmPerMin: positive,
    feedRateMmPerMin: positive,
    /** Informational, e.g. "front-right". */
    corner: z.string().optional(),
  }),
  limits: z.object({
    softLimitsEnabled: z.boolean(),
    hardLimitsEnabled: z.boolean(),
  }),
  spindle: z.object({
    /** `manual`: M3/M4/M5 have no physical effect; the operator switches the spindle. */
    control: z.enum(['manual', 'grbl']),
    maxRpm: nonNegative,
  }),
  probe: z.object({
    available: z.boolean(),
    inputPin: z.string().optional(),
    /** null until a touch plate is installed and measured. */
    touchPlateThicknessMm: positive.nullable(),
  }),
  safety: z.object({
    /** Execution requires X/Y homing in the current session. */
    requireHoming: z.boolean(),
    /**
     * Whether the configured Z travel is a verified collision-free envelope. False for machines
     * without a Z limit switch or absolute Z reference.
     */
    zEnvelopeTrusted: z.boolean(),
    /** Extra keep-out margin applied to the envelope during validation. */
    envelopeMarginMm: nonNegative,
    /** Default safe Z height in work coordinates above the stock top. */
    defaultSafeZMm: positive,
  }),
  /** Raw `$$` settings as last known for this machine. */
  grblSettings: z.record(z.string().regex(/^\d+$/), z.number()),
});
export type MachineProfile = z.infer<typeof MachineProfileSchema>;

export type AxisRange = { min: number; max: number };
export type MachineEnvelope = Record<Axis, AxisRange>;

/**
 * Machine-coordinate envelope following the GRBL 1.1 convention: after homing, machine space is
 * negative, i.e. each axis spans [-travel, 0] (see grbl `limits.c`, `limits_go_home`).
 * Assumption to verify on the target machine: open question H3.
 */
export function machineEnvelope(profile: MachineProfile): MachineEnvelope {
  const envelope = {} as MachineEnvelope;
  for (const axis of AXES) {
    envelope[axis] = { min: -profile.axes[axis].travelMm, max: 0 };
  }
  return envelope;
}

/**
 * The envelope in which the machine may move: on the side of an axis where its limit switch sits
 * (the homing direction), it stays the pull-off distance away, as GRBL does after homing. Closer,
 * the switch can trip and GRBL stops with ALARM:1 (seen on the target machine: a rapid to work
 * X0 Y0 ended 1.2 mm before the Y switch). The other side keeps the full travel.
 */
export function workingEnvelope(profile: MachineProfile): MachineEnvelope {
  const envelope = machineEnvelope(profile);
  for (const axis of AXES) {
    const ax = profile.axes[axis];
    if (!ax.limitSwitch || !ax.homing.enabled) continue;
    const pullOff = profile.homing.pullOffMm;
    if (ax.homing.direction === 'positive') envelope[axis].max = -pullOff;
    else envelope[axis].min = -ax.travelMm + pullOff;
  }
  return envelope;
}

/** True where the envelope bound is the limit-switch side of the axis. */
export function switchSide(profile: MachineProfile, axis: Axis): 'min' | 'max' | null {
  const ax = profile.axes[axis];
  if (!ax.limitSwitch || !ax.homing.enabled) return null;
  return ax.homing.direction === 'positive' ? 'max' : 'min';
}

export function envelopeBounds(envelope: MachineEnvelope): Bounds3 {
  return {
    min: { x: envelope.X.min, y: envelope.Y.min, z: envelope.Z.min },
    max: { x: envelope.X.max, y: envelope.Y.max, z: envelope.Z.max },
  };
}

/**
 * Machine position GRBL 1.1 assigns to a homed axis (default build, no HOMING_FORCE_SET_ORIGIN):
 * positive homing direction -> -pullOff; negative -> -travel + pullOff.
 */
export function homedMachinePosition(
  profile: {
    axes: Record<Axis, Pick<AxisProfile, 'travelMm' | 'homing'>>;
    homing: Pick<MachineProfile['homing'], 'pullOffMm'>;
  },
  axis: Axis,
): number {
  const ax = profile.axes[axis];
  return ax.homing.direction === 'positive'
    ? -profile.homing.pullOffMm
    : -ax.travelMm + profile.homing.pullOffMm;
}

export const homingAxes = (profile: MachineProfile): Axis[] =>
  profile.homing.enabled ? AXES.filter((a) => profile.axes[a].homing.enabled) : [];

const AXIS_BIT: Record<Axis, number> = { X: 1, Y: 2, Z: 4 };
const AXIS_OFFSET: Record<Axis, number> = { X: 0, Y: 1, Z: 2 };

export interface SettingsMismatch {
  setting: number;
  field: string;
  profileValue: number | boolean | string;
  controllerValue: number | boolean | string;
}

const near = (a: number, b: number) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a));

/**
 * Compares a profile with settings read from a controller. Any mismatch must be resolved by the
 * operator before execution: the profile is what validation trusts.
 */
export function compareProfileWithGrblSettings(
  profile: MachineProfile,
  settings: GrblSettings,
): SettingsMismatch[] {
  const out: SettingsMismatch[] = [];
  const check = (setting: number, field: string, profileValue: number | boolean) => {
    const raw = settings[setting];
    if (raw === undefined) return;
    const controllerValue = typeof profileValue === 'boolean' ? raw !== 0 : raw;
    const same =
      typeof profileValue === 'boolean'
        ? profileValue === controllerValue
        : near(profileValue, raw);
    if (!same) out.push({ setting, field, profileValue, controllerValue });
  };

  check(20, 'limits.softLimitsEnabled', profile.limits.softLimitsEnabled);
  check(21, 'limits.hardLimitsEnabled', profile.limits.hardLimitsEnabled);
  check(22, 'homing.enabled', profile.homing.enabled);
  check(24, 'homing.feedRateMmPerMin', profile.homing.feedRateMmPerMin);
  check(25, 'homing.seekRateMmPerMin', profile.homing.seekRateMmPerMin);
  check(27, 'homing.pullOffMm', profile.homing.pullOffMm);
  for (const axis of AXES) {
    const ax = profile.axes[axis];
    const o = AXIS_OFFSET[axis];
    check(100 + o, `axes.${axis}.stepsPerMm`, ax.stepsPerMm);
    check(110 + o, `axes.${axis}.maxRateMmPerMin`, ax.maxRateMmPerMin);
    check(120 + o, `axes.${axis}.accelerationMmPerS2`, ax.accelerationMmPerS2);
    check(130 + o, `axes.${axis}.travelMm`, ax.travelMm);
    const mask = settings[23];
    if (mask !== undefined) {
      const controllerDir = (mask & AXIS_BIT[axis]) !== 0 ? 'negative' : 'positive';
      if (controllerDir !== ax.homing.direction) {
        out.push({
          setting: 23,
          field: `axes.${axis}.homing.direction`,
          profileValue: ax.homing.direction,
          controllerValue: controllerDir,
        });
      }
    }
  }
  return out;
}

/** Derives per-axis motion parameters from GRBL settings (used to seed profiles). */
export function axisFromGrblSettings(
  settings: GrblSettings,
  axis: Axis,
  facts: Pick<AxisProfile, 'limitSwitch' | 'drive'> & { homingEnabled: boolean },
): AxisProfile {
  const o = AXIS_OFFSET[axis];
  const read = (id: number): number => {
    const v = settings[id];
    if (v === undefined) throw new Error(`GRBL setting $${id} missing`);
    return v;
  };
  const mask = settings[23] ?? 0;
  return {
    travelMm: read(130 + o),
    stepsPerMm: read(100 + o),
    maxRateMmPerMin: read(110 + o),
    accelerationMmPerS2: read(120 + o),
    limitSwitch: facts.limitSwitch,
    homing: {
      enabled: facts.homingEnabled,
      direction: (mask & AXIS_BIT[axis]) !== 0 ? 'negative' : 'positive',
    },
    ...(facts.drive ? { drive: facts.drive } : {}),
  };
}
