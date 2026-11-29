import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge, Input, Label } from '@/components/ui/input';
import { api } from '@/lib/api';
import type { Workpiece } from '@/lib/types';
import { useStore } from '@/state/store';

export function WorkpiecePanel() {
  const { state, act } = useStore();
  const ws = state?.workspace;
  // Local edits; falls back to the server value until the operator changes a field.
  const [draft, setWp] = useState<Workpiece | null>(null);
  const wp = draft ?? ws?.workpiece ?? null;
  if (!ws || !wp) return null;

  const field = (key: keyof Workpiece, label: string) => (
    <div className="space-y-0.5">
      <Label htmlFor={`wp-${key}`}>{label}</Label>
      <Input
        id={`wp-${key}`}
        value={wp[key]}
        onChange={(e) =>
          setWp({ ...wp, [key]: key === 'material' ? e.target.value : Number(e.target.value) })
        }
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
        <Button
          size="sm"
          onClick={() => act(() => api.put('/api/workspace/workpiece', wp), 'Workpiece saved')}
        >
          Save workpiece
        </Button>
      </section>
      <section className="space-y-2">
        <h3 className="text-xs font-semibold tracking-wide uppercase text-muted-foreground">
          Tool library
        </h3>
        <ul className="space-y-1">
          {ws.tools.map((t) => {
            const installed = ws.installedTool?.id === t.id;
            return (
              <li key={t.id} className="flex items-center gap-2 rounded border px-2 py-1.5">
                <span className="flex-1">
                  {t.name}
                  <span className="ml-2 font-mono text-[11px] text-muted-foreground">
                    Ø{t.diameterMm} · F{t.feedRateMmPerMin ?? '—'} · P{t.plungeRateMmPerMin ?? '—'}{' '}
                    · DOC {t.depthPerPassMm ?? '—'}
                  </span>
                </span>
                {installed ? (
                  <Badge tone="ok">installed</Badge>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      act(
                        () => api.post('/api/tools/install', { toolId: t.id }),
                        `Installed ${t.name} — Z must be referenced again`,
                      )
                    }
                  >
                    Install
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
        <p className="text-[11px] text-muted-foreground">
          Changing the tool invalidates the Z reference and any approval. Tool changes inside jobs
          (M6) are not supported; guided tool changes are planned.
        </p>
      </section>
    </div>
  );
}
