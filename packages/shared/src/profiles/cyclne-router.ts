import { parseGrblSettings } from '../grbl-settings.ts';
import {
  axisFromGrblSettings,
  MachineProfileSchema,
  type MachineProfile,
} from '../machine-profile.ts';

/**
 * `$$` dump of the target machine as provided on 2026-11-29 (docs/hardware/target-machine.md).
 * Seed data only — the persisted profile is the source of truth once Phase 5 lands.
 */
export const CYCLNE_ROUTER_GRBL_SETTINGS_TEXT = `
$0=10
$1=255
$2=0
$3=0
$4=0
$5=0
$6=0
$10=19
$11=0.010
$12=0.002
$13=0
$20=0
$21=1
$22=1
$23=2
$24=50
$25=1000
$26=250
$27=5
$30=1000
$31=0
$32=0
$100=66.880
$101=66.880
$102=2540
$110=2000
$111=2000
$112=250
$120=500
$121=500
$122=500
$130=270
$131=300
$132=100
`;

/** Builds the seed profile for the custom Cyclne GRBL three-axis router. */
export function createCyclneRouterProfile(): MachineProfile {
  const { settings } = parseGrblSettings(CYCLNE_ROUTER_GRBL_SETTINGS_TEXT);
  return MachineProfileSchema.parse({
    id: 'cyclne-router-270x300',
    name: 'Cyclne GRBL router 270×300×100',
    description:
      'Custom three-axis router, Cyclne GRBL Controller v1.1, belt X/Y, lead-screw Z, no Z limit switch, manual spindle.',
    controller: {
      type: 'grbl',
      firmwareVersion: '1.1h',
      baudRate: 115200,
      portHint: 'COM3',
      usb: { vendorId: '0403', productId: '6015' },
    },
    axes: {
      X: axisFromGrblSettings(settings, 'X', {
        limitSwitch: true,
        homingEnabled: true,
        drive: 'belt',
      }),
      Y: axisFromGrblSettings(settings, 'Y', {
        limitSwitch: true,
        homingEnabled: true,
        drive: 'belt',
      }),
      Z: axisFromGrblSettings(settings, 'Z', {
        limitSwitch: false,
        homingEnabled: false,
        drive: 'lead-screw',
      }),
    },
    orientation: { xPositive: 'right', yPositive: 'back', zPositive: 'up' },
    homing: {
      enabled: settings[22] === 1,
      pullOffMm: settings[27],
      seekRateMmPerMin: settings[25],
      feedRateMmPerMin: settings[24],
      corner: 'front-right',
    },
    limits: { softLimitsEnabled: settings[20] === 1, hardLimitsEnabled: settings[21] === 1 },
    spindle: { control: 'manual', maxRpm: settings[30] },
    probe: { available: true, inputPin: 'A5', touchPlateThicknessMm: null },
    safety: {
      requireHoming: true,
      zEnvelopeTrusted: false,
      envelopeMarginMm: 1,
      defaultSafeZMm: 5,
    },
    grblSettings: Object.fromEntries(Object.entries(settings).map(([k, v]) => [k, v])),
  });
}
