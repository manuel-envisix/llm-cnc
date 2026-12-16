import { useState } from 'react';
import { Button } from '@/envisix/components/ui/button';
import { NumberField } from '@/envisix/components/cam/number-field';

export interface AutoOvercuts {
  minAngleDeg: number;
  maxAngleDeg: number;
}

/**
 * Estlcam "Automatic → Add corner overcuts": every inside corner of the selected objects whose
 * angle lies in the range gets an overcut (update_artwork autoOvercuts). Without a selection
 * Estlcam says that nothing is selected; here the button stays off and says so.
 */
export function AutoOvercutsPanel({
  selected,
  busy,
  onAdd,
}: {
  /** How many objects are selected. */
  selected: number;
  busy: boolean;
  onAdd(settings: AutoOvercuts): void;
}) {
  const [s, setS] = useState<AutoOvercuts>({ minAngleDeg: 70, maxAngleDeg: 110 });
  return (
    <section
      aria-label="Automatic corner overcuts"
      className="pointer-events-auto flex flex-wrap items-center gap-2 rounded-lg border border-line-strong bg-[oklch(0.92_0.003_250)] p-2 text-xs shadow-sm"
    >
      <h3 className="font-semibold">Automatic overcuts</h3>
      <label className="flex items-center gap-1" title="Smallest corner angle that gets an overcut">
        min
        <NumberField
          aria-label="Smallest corner angle (°)"
          className="w-14"
          min={1}
          value={s.minAngleDeg}
          onCommit={(v) =>
            v !== null &&
            setS({ minAngleDeg: v, maxAngleDeg: Math.max(v, s.maxAngleDeg) })
          }
        />
        °
      </label>
      <label className="flex items-center gap-1" title="Largest corner angle that gets an overcut">
        max
        <NumberField
          aria-label="Largest corner angle (°)"
          className="w-14"
          min={1}
          value={s.maxAngleDeg}
          onCommit={(v) =>
            v !== null &&
            setS({ maxAngleDeg: v, minAngleDeg: Math.min(v, s.minAngleDeg) })
          }
        />
        °
      </label>
      <Button size="sm" className="h-7" disabled={busy || selected === 0} onClick={() => onAdd(s)}>
        {selected === 0 ? 'Nothing is selected' : 'Add to the selection'}
      </Button>
    </section>
  );
}
