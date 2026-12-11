import type { Store } from '@envisix/persistence';
import type { MachineProfile } from '@envisix/shared';

const KEY = 'machine.spindle';
type SpindleControl = MachineProfile['spindle']['control'];

/**
 * How the spindle is switched (B-40). `manual`: by hand, M3/M5 do nothing. `grbl`: the spindle
 * relay is wired to GRBL's spindle enable output, so M3 switches it on and M5 off. The value
 * replaces the profile's in place and loads at start-up; approvals bound to the old profile
 * become invalid.
 */
export class MachineSpindle {
  constructor(
    private readonly store: Store,
    private readonly profile: MachineProfile,
  ) {
    const saved = store.getSetting<{ control?: unknown }>(KEY);
    if (saved?.control === 'manual' || saved?.control === 'grbl') {
      profile.spindle.control = saved.control;
    }
  }

  describe() {
    return { control: this.profile.spindle.control, maxRpm: this.profile.spindle.maxRpm };
  }

  set(control: SpindleControl) {
    this.store.setSetting(KEY, { control });
    this.profile.spindle.control = control;
    return this.describe();
  }
}
