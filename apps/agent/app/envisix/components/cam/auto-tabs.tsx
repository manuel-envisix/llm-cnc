import { useState } from 'react';
import { Button } from '@/envisix/components/ui/button';
import { NumberField } from '@/envisix/components/cam/number-field';

export interface AutoTabs {
  distanceMm: number;
  minCount: number;
  maxCount: number;
}

/**
 * Estlcam "Automatic → Create tabs": target distance and the allowed count per contour. The
 * server places the tabs (update_artwork autoTabs); they replace the tabs placed so far.
 */
export function AutoTabsPanel({
  scope,
  busy,
  onCreate,
}: {
  /** Which parts get tabs, for the button text. */
  scope: string;
  busy: boolean;
  onCreate(settings: AutoTabs): void;
}) {
  const [s, setS] = useState<AutoTabs>({ distanceMm: 50, minCount: 3, maxCount: 10 });
  return (
    <section
      aria-label="Automatic tabs"
      className="pointer-events-auto flex flex-wrap items-center gap-2 rounded-lg border border-line-strong bg-[oklch(0.92_0.003_250)] p-2 text-xs shadow-sm"
    >
      <h3 className="font-semibold">Automatic tabs</h3>
      <label className="flex items-center gap-1" title="Target distance between tabs along the contour. Estlcam uses at least five tool diameters.">
        distance
        <NumberField
          aria-label="Tab distance (mm)"
          className="w-16"
          value={s.distanceMm}
          onCommit={(v) => v !== null && setS({ ...s, distanceMm: v })}
        />
        mm
      </label>
      <label className="flex items-center gap-1" title="Fewest tabs per contour">
        min
        <NumberField
          aria-label="Fewest tabs"
          className="w-12"
          integer
          min={1}
          value={s.minCount}
          onCommit={(v) =>
            v !== null && setS({ ...s, minCount: v, maxCount: Math.max(v, s.maxCount) })
          }
        />
      </label>
      <label className="flex items-center gap-1" title="Most tabs per contour">
        max
        <NumberField
          aria-label="Most tabs"
          className="w-12"
          integer
          min={1}
          value={s.maxCount}
          onCommit={(v) =>
            v !== null && setS({ ...s, maxCount: v, minCount: Math.min(v, s.minCount) })
          }
        />
      </label>
      <Button size="sm" className="h-7" disabled={busy} onClick={() => onCreate(s)}>
        Create tabs on {scope}
      </Button>
    </section>
  );
}
