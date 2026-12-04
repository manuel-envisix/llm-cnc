import {
  derivedProbeOffsets,
  PROBE_CORNERS,
  ProbeProfileSchema,
  type ProbeAxis,
  type ProbeProfile,
  type ProbeType,
} from '@envisix/shared';
import { Copy, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/envisix/components/ui/button';
import { Badge, Input } from '@/envisix/components/ui/input';
import { api } from '@/envisix/lib/api';
import { cn } from '@/envisix/lib/utils';
import { useStore } from '@/envisix/state/store';

const TYPE_LABEL: Record<ProbeType, string> = {
  'z-round': 'Round Z plate',
  'z-rect': 'Rectangular Z plate',
  'xyz-corner': 'XYZ corner plate',
};

const BLANK: Record<ProbeType, Omit<ProbeProfile, 'id' | 'name'>> = {
  'z-round': {
    type: 'z-round',
    geometry: { diameterMm: 30, heightMm: 10, recessDepthMm: 0, overhangMm: { x: 0, y: 0, z: 0 } },
    offsets: { xMm: 0, yMm: 0, zMm: 10 },
    probing: { feedRateMmPerMin: 50, maxDistanceMm: 20, retractMm: 2 },
    axes: ['Z'],
    contact: 'normally-open',
    placement: { mode: 'under-tool', corner: 'front-left', xMm: 0, yMm: 0, rotationDeg: 0 },
  },
  'z-rect': {
    type: 'z-rect',
    geometry: {
      widthMm: 50,
      lengthMm: 50,
      heightMm: 10,
      recessDepthMm: 0,
      overhangMm: { x: 0, y: 0, z: 0 },
    },
    offsets: { xMm: 0, yMm: 0, zMm: 10 },
    probing: { feedRateMmPerMin: 50, maxDistanceMm: 20, retractMm: 2 },
    axes: ['Z'],
    contact: 'normally-open',
    placement: { mode: 'under-tool', corner: 'front-left', xMm: 0, yMm: 0, rotationDeg: 0 },
  },
  'xyz-corner': {
    type: 'xyz-corner',
    geometry: {
      widthMm: 90,
      lengthMm: 90,
      heightMm: 8,
      recessDepthMm: 3,
      overhangMm: { x: 10, y: 10, z: 3 },
    },
    offsets: { xMm: 10, yMm: 10, zMm: 5 },
    probing: { feedRateMmPerMin: 50, maxDistanceMm: 15, retractMm: 2 },
    axes: ['X', 'Y', 'Z'],
    contact: 'normally-open',
    placement: { mode: 'stock-corner', corner: 'front-left', xMm: 0, yMm: 0, rotationDeg: 0 },
  },
};

/** Probe library (ADR-0010): select the probe on the machine, edit, duplicate, delete. */
export function ProbeLibrary() {
  const { state, act } = useStore();
  const ws = state?.workspace;
  const [editing, setEditing] = useState<ProbeProfile | null>(null);
  const [isNew, setIsNew] = useState(false);
  if (!ws) return null;
  const probes = ws.probes ?? [];

  return (
    <section className="space-y-2" aria-label="Probe library">
      <div className="flex items-center gap-2">
        <h3 className="flex-1 text-xs font-semibold tracking-wide uppercase text-muted-foreground">
          Probe library
        </h3>
        <NewProbe
          onCreate={(type) => {
            setIsNew(true);
            setEditing({ ...BLANK[type], id: uniqueId(probes, type), name: TYPE_LABEL[type] });
          }}
        />
      </div>
      <ul className="space-y-1">
        {probes.map((p) => {
          const active = ws.activeProbeId === p.id;
          return (
            <li
              key={p.id}
              className={cn(
                'flex items-center gap-2 rounded border px-2 py-1.5',
                active && 'border-primary/60',
              )}
            >
              <input
                type="radio"
                name="active-probe"
                aria-label={`Use ${p.name}`}
                checked={active}
                onChange={() =>
                  void act(() => api.action('select_probe', { id: p.id }), `${p.name} selected`)
                }
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate">{p.name}</span>
                <span className="font-mono text-[11px] text-muted-foreground">
                  {TYPE_LABEL[p.type]} · {p.axes.join('')} · offset{' '}
                  {p.type === 'xyz-corner'
                    ? `X${fmt(p.offsets.xMm)} Y${fmt(p.offsets.yMm)} Z${fmt(p.offsets.zMm)}`
                    : `Z${fmt(p.offsets.zMm)}`}{' '}
                  mm
                </span>
              </span>
              {active && <Badge tone="ok">on machine</Badge>}
              <IconButton
                label={`Edit ${p.name}`}
                onClick={() => {
                  setIsNew(false);
                  setEditing(p);
                }}
              >
                <Pencil className="size-3.5" />
              </IconButton>
              <IconButton
                label={`Duplicate ${p.name}`}
                onClick={() =>
                  void act(() => api.action('duplicate_probe', { id: p.id }), 'Probe duplicated')
                }
              >
                <Copy className="size-3.5" />
              </IconButton>
              <IconButton
                label={`Delete ${p.name}`}
                onClick={() => {
                  if (window.confirm(`Delete the probe "${p.name}"?`)) {
                    void act(() => api.action('delete_probe', { id: p.id }), 'Probe deleted');
                  }
                }}
              >
                <Trash2 className="size-3.5" />
              </IconButton>
            </li>
          );
        })}
      </ul>
      {probes.length > 0 && !ws.activeProbeId && (
        <p className="text-[11px] text-warn">No probe selected: Probe Z is unavailable.</p>
      )}
      {editing && (
        <ProbeEditor
          key={editing.id}
          initial={editing}
          isNew={isNew}
          onClose={() => setEditing(null)}
        />
      )}
    </section>
  );
}

function NewProbe({ onCreate }: { onCreate: (type: ProbeType) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="relative">
      <Button size="sm" variant="outline" onClick={() => setOpen((o) => !o)}>
        <Plus className="size-3.5" /> New probe
      </Button>
      {open && (
        <span className="absolute right-0 z-10 mt-1 flex w-48 flex-col rounded border bg-panel p-1 shadow-lg">
          {(Object.keys(TYPE_LABEL) as ProbeType[]).map((t) => (
            <button
              key={t}
              type="button"
              className="rounded px-2 py-1 text-left text-xs hover:bg-muted"
              onClick={() => {
                setOpen(false);
                onCreate(t);
              }}
            >
              {TYPE_LABEL[t]}
            </button>
          ))}
        </span>
      )}
    </span>
  );
}

/** Edits one profile; the server validates it with the same schema. */
function ProbeEditor({
  initial,
  isNew,
  onClose,
}: {
  initial: ProbeProfile;
  isNew: boolean;
  onClose: () => void;
}) {
  const { act } = useStore();
  const [p, setP] = useState<ProbeProfile>(initial);
  const check = ProbeProfileSchema.safeParse(p);
  const corner = p.type === 'xyz-corner';
  const num = (v: string) => (v.trim() === '' ? Number.NaN : Number(v));
  const field = (
    label: string,
    value: number | undefined,
    set: (v: number) => void,
    title?: string,
  ) => (
    <label className="flex flex-col gap-0.5" title={title}>
      <span className="text-xs text-muted-foreground">{label}</span>
      <Input
        className="font-mono"
        inputMode="decimal"
        value={Number.isFinite(value) ? String(value) : ''}
        onChange={(e) => set(num(e.target.value))}
      />
    </label>
  );
  const geo = (patch: Partial<ProbeProfile['geometry']>) =>
    setP({ ...p, geometry: { ...p.geometry, ...patch } });
  const off = (patch: Partial<ProbeProfile['offsets']>) =>
    setP({ ...p, offsets: { ...p.offsets, ...patch } });
  const prb = (patch: Partial<ProbeProfile['probing']>) =>
    setP({ ...p, probing: { ...p.probing, ...patch } });
  const plc = (patch: Partial<ProbeProfile['placement']>) =>
    setP({ ...p, placement: { ...p.placement, ...patch } });
  const toggleAxis = (a: ProbeAxis) =>
    setP({ ...p, axes: p.axes.includes(a) ? p.axes.filter((x) => x !== a) : [...p.axes, a] });

  return (
    <div className="space-y-3 rounded border border-primary/40 p-3" aria-label="Probe editor">
      <div className="grid grid-cols-2 gap-2">
        <label className="col-span-2 space-y-0.5">
          <span className="text-xs text-muted-foreground">Name</span>
          <Input value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} />
        </label>
        {isNew && (
          <label className="col-span-2 space-y-0.5">
            <span className="text-xs text-muted-foreground">Id</span>
            <Input
              className="font-mono"
              value={p.id}
              onChange={(e) => setP({ ...p, id: e.target.value.toLowerCase() })}
            />
          </label>
        )}
      </div>

      <fieldset className="space-y-1">
        <legend className="text-[11px] font-semibold text-muted-foreground">
          Physical dimensions (mm) — for the 3D view and simulated contact
        </legend>
        <div className="grid grid-cols-3 gap-2">
          {p.type === 'z-round' ? (
            field('Diameter', p.geometry.diameterMm, (v) => geo({ diameterMm: v }))
          ) : (
            <>
              {field('Width X', p.geometry.widthMm, (v) => geo({ widthMm: v }))}
              {field('Length Y', p.geometry.lengthMm, (v) => geo({ lengthMm: v }))}
            </>
          )}
          {field('Height', p.geometry.heightMm, (v) => geo({ heightMm: v }))}
          {corner &&
            field(
              'Recess depth',
              p.geometry.recessDepthMm,
              (v) => geo({ recessDepthMm: v }),
              'Depth of the milled step: the plate body on the stock is height − recess.',
            )}
          {corner &&
            field(
              'X overhang',
              p.geometry.overhangMm.x,
              (v) => geo({ overhangMm: { ...p.geometry.overhangMm, x: v } }),
              'Lip width at the X side of the stock.',
            )}
          {corner &&
            field(
              'Y overhang',
              p.geometry.overhangMm.y,
              (v) => geo({ overhangMm: { ...p.geometry.overhangMm, y: v } }),
              'Lip width at the Y side of the stock.',
            )}
          {corner &&
            field(
              'Z overhang',
              p.geometry.overhangMm.z,
              (v) => geo({ overhangMm: { ...p.geometry.overhangMm, z: v } }),
              'How far the lips reach below the stock top.',
            )}
        </div>
      </fieldset>

      <fieldset className="space-y-1">
        <legend className="text-[11px] font-semibold text-muted-foreground">
          Effective offsets (mm) — calibrated, used to set the work zero
        </legend>
        <div className="grid grid-cols-3 gap-2">
          {corner &&
            field(
              'X',
              p.offsets.xMm,
              (v) => off({ xMm: v }),
              'Contact face to the stock edge along X. The tool radius is added automatically.',
            )}
          {corner &&
            field(
              'Y',
              p.offsets.yMm,
              (v) => off({ yMm: v }),
              'Contact face to the stock edge along Y. The tool radius is added automatically.',
            )}
          {field(
            'Z',
            p.offsets.zMm,
            (v) => off({ zMm: v }),
            'Contact face (plate top) above the work Z0 (stock surface).',
          )}
        </div>
        <button
          type="button"
          className="text-[11px] text-primary hover:underline"
          onClick={() => {
            const d = derivedProbeOffsets(p);
            off({ xMm: d.xMm, yMm: d.yMm, zMm: d.zMm });
          }}
        >
          Derive from dimensions
        </button>
      </fieldset>

      <fieldset className="grid grid-cols-3 gap-2">
        <legend className="col-span-3 text-[11px] font-semibold text-muted-foreground">
          Probing
        </legend>
        {field('Feed mm/min', p.probing.feedRateMmPerMin, (v) => prb({ feedRateMmPerMin: v }))}
        {field('Max distance', p.probing.maxDistanceMm, (v) => prb({ maxDistanceMm: v }))}
        {field('Retract', p.probing.retractMm, (v) => prb({ retractMm: v }))}
        <div className="col-span-3 flex flex-wrap items-center gap-3 text-xs">
          {(['X', 'Y', 'Z'] as const).map((a) => (
            <label key={a} className="flex items-center gap-1">
              <input
                type="checkbox"
                checked={p.axes.includes(a)}
                disabled={!corner && a !== 'Z'}
                onChange={() => toggleAxis(a)}
              />
              {a}
            </label>
          ))}
          <select
            aria-label="Contact"
            className="rounded border bg-background px-1 py-0.5"
            value={p.contact}
            onChange={(e) => setP({ ...p, contact: e.target.value as ProbeProfile['contact'] })}
            title="GRBL $6 inverts the probe input for normally-closed probes."
          >
            <option value="normally-open">Normally open</option>
            <option value="normally-closed">Normally closed</option>
          </select>
        </div>
      </fieldset>

      <fieldset className="grid grid-cols-3 gap-2">
        <legend className="col-span-3 text-[11px] font-semibold text-muted-foreground">
          Placement
        </legend>
        <label className="flex flex-col gap-0.5">
          <span className="text-xs text-muted-foreground">Where</span>
          <select
            className="w-full rounded border bg-background px-1 py-1 text-xs"
            value={p.placement.mode}
            onChange={(e) => plc({ mode: e.target.value as ProbeProfile['placement']['mode'] })}
          >
            <option value="under-tool">Under the tool (loose plate)</option>
            <option value="stock-top">On the stock</option>
            <option value="stock-corner">At a stock corner</option>
            <option value="bed-fixed">Fixed on the bed</option>
          </select>
        </label>
        {p.placement.mode === 'under-tool' ? null : p.placement.mode === 'stock-corner' ? (
          <label className="flex flex-col gap-0.5">
            <span className="text-xs text-muted-foreground">Corner</span>
            <select
              className="w-full rounded border bg-background px-1 py-1 text-xs"
              value={p.placement.corner}
              onChange={(e) =>
                plc({ corner: e.target.value as ProbeProfile['placement']['corner'] })
              }
            >
              {PROBE_CORNERS.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <>
            {field('Centre X', p.placement.xMm, (v) => plc({ xMm: v }))}
            {field('Centre Y', p.placement.yMm, (v) => plc({ yMm: v }))}
          </>
        )}
        {field('Rotation °', p.placement.rotationDeg, (v) => plc({ rotationDeg: v }))}
      </fieldset>

      {!check.success && (
        <p className="text-[11px] text-danger">{check.error.issues[0]?.message}</p>
      )}
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button
          size="sm"
          disabled={!check.success}
          onClick={() =>
            void act(() => api.action('save_probe', p), 'Probe saved').then((r) => {
              if (r) onClose();
            })
          }
        >
          Save probe
        </Button>
      </div>
    </div>
  );
}

function IconButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className="flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function uniqueId(probes: ProbeProfile[], type: ProbeType): string {
  const base = type === 'xyz-corner' ? 'xyz-plate' : 'z-plate';
  let id = base;
  for (let n = 2; probes.some((p) => p.id === id); n++) id = `${base}-${n}`;
  return id;
}

const fmt = (v: number) => String(Math.round(v * 100) / 100);
