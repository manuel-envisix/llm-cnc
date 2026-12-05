import { useState } from 'react';
import { ProbeLibrary } from '@/envisix/components/probe-library';
import { ToolLibrary } from '@/envisix/components/tool-library';
import { MaterialLibrary } from '@/envisix/components/material-library';
import { Button } from '@/envisix/components/ui/button';
import { Input, Label } from '@/envisix/components/ui/input';
import { api } from '@/envisix/lib/api';
import type { Spoilboard, Workpiece } from '@/envisix/lib/types';
import { useStore } from '@/envisix/state/store';

export function WorkpiecePanel() {
  const { state, act } = useStore();
  const ws = state?.workspace;
  // Local edits; falls back to the server value until the operator changes a field.
  const [draft, setWp] = useState<Workpiece | null>(null);
  const wp = draft ?? ws?.workpiece ?? null;
  if (!ws || !wp) return null;

  const field = (key: Exclude<keyof Workpiece, 'spoilboard'>, label: string) => (
    <div className="space-y-0.5">
      <Label htmlFor={`wp-${key}`}>{label}</Label>
      <Input
        id={`wp-${key}`}
        {...(key === 'material' ? { list: 'material-suggestions' } : {})}
        value={wp[key]}
        onChange={(e) =>
          setWp({ ...wp, [key]: key === 'material' ? e.target.value : Number(e.target.value) })
        }
        className="font-mono"
      />
    </div>
  );

  const sb = wp.spoilboard ?? null;
  const setSpoilboard = (next: Spoilboard | null) => setWp({ ...wp, spoilboard: next });
  const sbField = (key: keyof Spoilboard, label: string, title: string) => (
    <div className="space-y-0.5">
      <Label htmlFor={`wp-sb-${key}`} title={title}>
        {label}
      </Label>
      <Input
        id={`wp-sb-${key}`}
        title={title}
        inputMode="decimal"
        value={sb?.[key] ?? ''}
        onChange={(e) => sb && setSpoilboard({ ...sb, [key]: Number(e.target.value) })}
        className="font-mono"
      />
    </div>
  );

  return (
    <div className="space-y-4 p-3 text-sm">
      <section className="space-y-2">
        <h3 className="text-xs font-semibold tracking-wide uppercase text-muted-foreground">
          Workpiece
        </h3>
        <div className="grid grid-cols-2 gap-2">
          {field('widthMm', 'Width X (mm)')}
          {field('depthMm', 'Depth Y (mm)')}
          {field('thicknessMm', 'Thickness (mm)')}
          {field('material', 'Material')}
        </div>
        <p className="text-[11px] text-muted-foreground">
          Work origin: front-left corner, Z0 on the top surface.
        </p>
        <label
          className="flex items-center gap-2 text-xs"
          title="The workpiece lies on a spoilboard (Opferplatte). Needed to cut through the stock."
        >
          <input
            type="checkbox"
            data-testid="wp-spoilboard"
            checked={Boolean(sb)}
            onChange={(e) =>
              setSpoilboard(
                e.target.checked ? { thicknessMm: 12, cutThroughAllowanceMm: 0.5 } : null,
              )
            }
          />
          Spoilboard under the workpiece
        </label>
        {sb && (
          <>
            <div className="grid grid-cols-2 gap-2">
              {sbField(
                'thicknessMm',
                'Spoilboard thickness (mm)',
                'Measured thickness of the spoilboard the workpiece lies on.',
              )}
              {sbField(
                'cutThroughAllowanceMm',
                'Cut-through allowance (mm)',
                'How far a job may cut below the workpiece bottom into the spoilboard. Above 0, at most 3 mm, and at least 1 mm of spoilboard must remain.',
              )}
            </div>
            <p className="text-[11px] text-muted-foreground">
              Jobs may cut down to Z −
              {Math.round((wp.thicknessMm + (sb.cutThroughAllowanceMm || 0)) * 100) / 100} mm. Check
              the real clearance: no screws, clamps or table under the cut.
            </p>
          </>
        )}
        <Button
          size="sm"
          onClick={() => act(() => api.action('set_workpiece', wp), 'Workpiece saved')}
        >
          Save workpiece
        </Button>
      </section>
      <MaterialLibrary />
      <ToolLibrary />
      <ProbeLibrary />
    </div>
  );
}
