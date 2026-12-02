import { useState } from 'react';
import { ProbeLibrary } from '@/components/probe-library';
import { Button } from '@/components/ui/button';
import { Badge, Input, Label } from '@/components/ui/input';
import { api } from '@/lib/api';
import type { Tool, Workpiece } from '@/lib/types';
import { useStore } from '@/state/store';

/** Angle and tip of a V-bit; for adjustable bits set it to the current setting. */
function VBitAngle({ tool }: { tool: Tool }) {
  const { act } = useStore();
  const [angle, setAngle] = useState<string | null>(null);
  const [tip, setTip] = useState<string | null>(null);
  const save = () =>
    act(
      () =>
        api.action('save_tool', {
          id: tool.id,
          name: tool.name,
          type: 'v-bit',
          diameterMm: tool.diameterMm,
          flutes: tool.flutes ?? null,
          feedRateMmPerMin: tool.feedRateMmPerMin,
          plungeRateMmPerMin: tool.plungeRateMmPerMin,
          depthPerPassMm: tool.depthPerPassMm,
          angleDeg: Number(angle ?? tool.angleDeg ?? 60),
          tipDiameterMm: Number(tip ?? tool.tipDiameterMm ?? 0),
          notes: tool.notes ?? null,
        }),
      `${tool.name}: angle saved`,
    ).then(() => {
      setAngle(null);
      setTip(null);
    });
  return (
    <span className="mt-1 flex items-center gap-1.5 text-[11px]">
      <Label htmlFor={`angle-${tool.id}`}>Angle °</Label>
      <Input
        id={`angle-${tool.id}`}
        className="h-6 w-14 font-mono"
        inputMode="decimal"
        value={angle ?? tool.angleDeg ?? ''}
        onChange={(e) => setAngle(e.target.value)}
      />
      <Label htmlFor={`tip-${tool.id}`}>Tip mm</Label>
      <Input
        id={`tip-${tool.id}`}
        className="h-6 w-14 font-mono"
        inputMode="decimal"
        value={tip ?? tool.tipDiameterMm ?? 0}
        onChange={(e) => setTip(e.target.value)}
      />
      {(angle !== null || tip !== null) && (
        <Button size="sm" className="h-6" onClick={() => void save()}>
          Save
        </Button>
      )}
    </span>
  );
}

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
          onClick={() => act(() => api.action('set_workpiece', wp), 'Workpiece saved')}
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
                  {t.type === 'v-bit' && <VBitAngle tool={t} />}
                </span>
                {installed ? (
                  <Badge tone="ok">installed</Badge>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      act(
                        () => api.action('install_tool', { toolId: t.id }),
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
      <ProbeLibrary />
    </div>
  );
}
