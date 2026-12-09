import { CALIBRATION_EXTRA_MM } from '@envisix/machine-core';
import type { Store } from '@envisix/persistence';
import type { MachineProfile } from '@envisix/shared';

const KEY = 'machine.travel';
type CalibratedAxis = 'X' | 'Y';
const GRBL_SETTING: Record<'X' | 'Y' | 'Z', number> = { X: 130, Y: 131, Z: 132 };

/**
 * Measured X/Y travel (travel calibration). The values replace the profile's travel in place, so
 * validation, jogs and the controller check the same numbers. Saved values load at start-up.
 */
export class MachineTravel {
  private readonly seed: Record<'X' | 'Y' | 'Z', number>;

  constructor(
    private readonly store: Store,
    private readonly profile: MachineProfile,
  ) {
    this.seed = {
      X: profile.axes.X.travelMm,
      Y: profile.axes.Y.travelMm,
      Z: profile.axes.Z.travelMm,
    };
    const saved = store.getSetting<Partial<Record<CalibratedAxis, number>>>(KEY) ?? {};
    for (const axis of ['X', 'Y'] as const) {
      const v = saved[axis];
      if (typeof v === 'number' && this.allowed(axis, v)) profile.axes[axis].travelMm = v;
    }
  }

  private allowed(axis: CalibratedAxis, mm: number): boolean {
    return this.calibratable(axis) && mm >= 10 && mm <= this.seed[axis] + CALIBRATION_EXTRA_MM;
  }

  /**
   * Only axes that home in the positive direction: their far end is at -travel and the homed
   * position stays at -pull-off. GRBL puts a negative-homing axis at -travel + pull-off, so a new
   * travel would shift its machine coordinates. Y needs no calibration on the target machine.
   */
  private calibratable(axis: 'X' | 'Y' | 'Z'): boolean {
    return axis !== 'Z' && this.profile.axes[axis].homing.direction === 'positive';
  }

  describe() {
    return {
      axes: (['X', 'Y', 'Z'] as const).map((axis) => ({
        axis,
        travelMm: this.profile.axes[axis].travelMm,
        seedTravelMm: this.seed[axis],
        grblSetting: `$${GRBL_SETTING[axis]}`,
        calibratable: this.calibratable(axis),
        calibrated: this.profile.axes[axis].travelMm !== this.seed[axis],
        homingDirection: this.profile.axes[axis].homing.direction,
      })),
      calibrationExtraMm: CALIBRATION_EXTRA_MM,
      envelopeMarginMm: this.profile.safety.envelopeMarginMm,
    };
  }

  /** Saves and applies a measured travel; returns the GRBL line to set on the controller. */
  set(axis: CalibratedAxis, travelMm: number) {
    const mm = Math.round(travelMm * 100) / 100;
    if (!this.calibratable(axis)) {
      throw new RangeError(
        `${axis} homes in the negative direction; its travel cannot be calibrated here yet`,
      );
    }
    if (!this.allowed(axis, mm)) {
      throw new RangeError(
        `${axis} travel must be between 10 and ${this.seed[axis] + CALIBRATION_EXTRA_MM} mm`,
      );
    }
    const saved = this.store.getSetting<Partial<Record<CalibratedAxis, number>>>(KEY) ?? {};
    this.store.setSetting(KEY, { ...saved, [axis]: mm });
    this.profile.axes[axis].travelMm = mm;
    return { ...this.describe(), controllerSetting: `$${GRBL_SETTING[axis]}=${mm}` };
  }
}
