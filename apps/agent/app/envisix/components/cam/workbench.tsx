import { ImageIcon, ImagePlus, RefreshCw, RotateCcw, Undo2, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Button } from '@/envisix/components/ui/button';
import { cn } from '@/envisix/lib/utils';
import { MODE_LABEL, THROUGH, type Mode, type Shape } from '@/envisix/components/artwork/model';
import { PlaceShapes } from '@/envisix/components/artwork/cutting-controls';
import { useToolpath } from '@/envisix/components/artwork/toolpath-view';
import { useImageOpen } from '@/envisix/components/artwork/use-image-open';
import { CamCanvas } from '@/envisix/components/cam/canvas';
import { useCamHotkeys } from '@/envisix/components/cam/hotkeys';
import { JobPanel } from '@/envisix/components/cam/job-panel';
import { ObjectList } from '@/envisix/components/cam/object-list';
import { PALETTE, toolById, type PaletteId, type PaletteTool } from '@/envisix/components/cam/operations';
import { Palette } from '@/envisix/components/cam/palette';
import { PropertyPanel } from '@/envisix/components/cam/property-panel';
import { ToolRow } from '@/envisix/components/cam/tool-row';
import { useArtwork } from '@/envisix/components/cam/use-artwork';

/**
 * The CAM page, laid out like Estlcam: tool row on top, palette on the left, the drawing in the
 * middle, object properties and job settings on the right, the object list below.
 */
export function CamWorkbench() {
  const model = useArtwork();
  const { data, missing, busy, edit, update, undo, canUndo, load, vbit, groove, tool, workpiece } = model;
  const image = useImageOpen();
  const [activeId, setActiveId] = useState<PaletteId>('select');
  const [selection, setSelection] = useState<ReadonlySet<number>>(new Set());
  const [hover, setHover] = useState<number | null>(null);
  const [showPath, setShowPath] = useState(false);
  const [arrange, setArrange] = useState(false);
  const toolpath = useToolpath(model.revisionId, showPath, data);
  const active = toolById(activeId);

  // A new drawing starts with nothing selected and the Select tool.
  const artworkId = data?.artworkId;
  useEffect(() => {
    setSelection(new Set());
    setActiveId('select');
  }, [artworkId]);

  const selected = useMemo(
    () => (data ? data.shapes.filter((s) => selection.has(s.index)) : []),
    [data, selection],
  );

  /** Ready tools that cannot be used now, with the reason. */
  const disabled = useMemo(() => {
    const d: Partial<Record<PaletteId, string>> = {};
    if (!data) return d;
    const dxf = data.source === 'dxf';
    for (const t of PALETTE) {
      if (t.mode === 'vcarve' && !vbit) d[t.id] = 'Install a V-bit (Tools) to carve.';
      if (t.mode && THROUGH.includes(t.mode)) {
        if (!dxf) d[t.id] = 'Cutting through needs a DXF drawing.';
        else if (vbit) d[t.id] = 'Cutting through needs a flat end mill.';
      }
    }
    if (!data.shapes.some((s) => THROUGH.includes(s.mode))) d.tabs = 'Make a part or cutout first.';
    if (!model.revisionId) d.preview = 'Create the job first.';
    return d;
  }, [data, vbit, model.revisionId]);

  const pick = (t: PaletteTool) => {
    if (t.status !== 'ready' || disabled[t.id]) return;
    if (t.kind === 'toggle') return setShowPath((v) => !v);
    if (t.kind === 'panel') return setArrange((v) => !v);
    if (t.kind === 'action') return edit({ useSuggestions: true });
    setActiveId((cur) => (cur === t.id && t.kind === 'place' ? 'select' : t.id));
  };

  const setModes = (indexes: number[], mode: Mode) => {
    if (!data) return;
    const change = indexes.filter((i) => data.shapes[i]?.mode !== mode);
    if (change.length) edit({ modes: Object.fromEntries(change.map((i) => [String(i), mode])) });
  };

  const selectOne = (index: number, additive: boolean) =>
    setSelection((cur) => {
      if (!additive) return new Set([index]);
      const next = new Set(cur);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });

  const clickObject = (shape: Shape, additive: boolean) => {
    if (active.kind === 'assign' && active.mode) {
      setModes([shape.index], active.mode);
      selectOne(shape.index, additive);
      return;
    }
    selectOne(shape.index, additive);
  };

  /** A click with Tabs, Start point or Zero point. */
  const placeAt = (x: number, y: number) => {
    if (!data) return;
    if (activeId === 'zero') {
      setActiveId('select');
      void update({ originPoint: [x, y] });
      return;
    }
    const starting = activeId === 'start';
    const hit = data.shapes
      .filter(
        (s) =>
          (starting ? s.mode !== 'skip' && s.mode !== 'vcarve' : THROUGH.includes(s.mode)) &&
          x >= s.bounds[0] &&
          x <= s.bounds[2] &&
          y >= s.bounds[1] &&
          y <= s.bounds[3],
      )
      .sort(
        (a, b) =>
          (a.bounds[2] - a.bounds[0]) * (a.bounds[3] - a.bounds[1]) -
          (b.bounds[2] - b.bounds[0]) * (b.bounds[3] - b.bounds[1]),
      )[0];
    if (!hit) return;
    if (starting) void update({ startPoints: { [hit.index]: [[x, y]] } });
    else void update({ tabPoints: { [hit.index]: [...(data.tabPoints[hit.index] ?? []), [x, y]] } });
  };

  useCamHotkeys({
    onTool: pick,
    onEscape: () => {
      if (activeId !== 'select') setActiveId('select');
      else setSelection(new Set());
    },
    onSelectAll: () =>
      data && setSelection(new Set(data.shapes.filter((s) => s.mode !== 'skip').map((s) => s.index))),
    onRemove: () => setModes([...selection], 'skip'),
    onUndo: () => void undo(),
  });

  if (missing || !data) {
    return (
      <div
        className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground"
        {...image.dropProps}
      >
        {image.element}
        <ImageIcon className="size-8" />
        <p className="max-w-lg">
          Open or drop a logo (PNG/JPEG) or a DXF drawing, or paste an image in the chat and ask to
          engrave it. Its contours appear here: pick Part, Cutout, Engrave, Pocket or Carve and click
          them to make CAM objects.
        </p>
        <Button size="sm" disabled={image.loading} onClick={image.choose}>
          <ImagePlus /> Open image or DXF…
        </Button>
      </div>
    );
  }

  const placedTabs = Object.values(data.tabPoints).some((p) => p.length > 0);
  const hovered = hover === null ? null : (data.shapes[hover] ?? null);

  return (
    <div className="flex h-full min-h-0 flex-col text-sm" aria-label="CAM" {...image.dropProps}>
      <header className="flex h-10 shrink-0 items-center gap-2 border-b px-3">
        <h3 className="truncate font-semibold" title={data.name}>
          {data.name}
        </h3>
        <span className="flex-1 truncate font-mono text-xs text-muted-foreground">
          {data.widthMm} × {data.heightMm} mm · {data.shapes.length} contours
        </span>
        <Button size="sm" variant="ghost" disabled={busy || !canUndo} onClick={() => void undo()} title="Undo (Backspace or Ctrl+Z)">
          <Undo2 className="size-3.5" /> Undo
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() => edit({ allModes: 'skip' })}
          title="Remove every operation: all contours without operation"
        >
          <RotateCcw className="size-3.5" /> Clear objects
        </Button>
        {image.element}
        <Button
          size="sm"
          variant="ghost"
          disabled={image.loading}
          onClick={image.choose}
          aria-label="Open another image or DXF"
          title="Open another image or DXF (or drop one here)"
        >
          <ImagePlus className="size-3.5" />
        </Button>
        <Button size="sm" variant="ghost" onClick={() => load()} aria-label="Reload">
          <RefreshCw className={cn('size-3.5', busy && 'animate-spin')} />
        </Button>
      </header>
      <ToolRow artwork={data} tool={tool} material={workpiece?.material ?? null} />

      <div className="flex min-h-0 flex-1">
        <Palette
          active={activeId}
          toggled={new Set<PaletteId>([...(showPath ? ['preview' as const] : []), ...(arrange ? ['arrange' as const] : [])])}
          disabled={disabled}
          onPick={pick}
        />

        <div className="flex min-w-0 flex-1 flex-col">
          <p
            className="flex min-h-8 items-center gap-2 border-b bg-panel px-3 py-1 text-[11px]"
            aria-live="polite"
            data-testid="cam-status"
          >
            <span className="font-semibold">{active.label}:</span>
            <span className="flex-1 truncate text-muted-foreground">
              {hovered
                ? `${hovered.label}, ${hovered.mode === 'skip' ? 'no operation' : MODE_LABEL[hovered.mode]}${
                    active.kind === 'assign' && active.mode && active.mode !== hovered.mode
                      ? `. Click: ${MODE_LABEL[active.mode]}`
                      : ''
                  }`
                : active.hint}
            </span>
            {activeId === 'tabs' && placedTabs && (
              <Button
                size="sm"
                variant="ghost"
                className="h-6"
                onClick={() =>
                  void update({
                    tabPoints: Object.fromEntries(Object.keys(data.tabPoints).map((k) => [k, []])),
                  })
                }
                title="Back to evenly spaced tabs"
              >
                Clear placed tabs
              </Button>
            )}
            {activeId !== 'select' && (
              <Button size="sm" variant="ghost" className="h-6" onClick={() => setActiveId('select')}>
                Done (Esc)
              </Button>
            )}
          </p>
          <CamCanvas
            data={data}
            groove={groove}
            tool={active}
            selected={selection}
            hover={hover}
            toolpath={showPath ? toolpath : null}
            onHover={setHover}
            onObjectClick={clickObject}
            onBackgroundClick={() => active.kind === 'select' && setSelection(new Set())}
            onPoint={placeAt}
          />
          <ObjectList data={data} selected={selection} hover={hover} onHover={setHover} onSelect={selectOne} />
        </div>

        <aside className="flex w-80 shrink-0 flex-col border-l bg-panel" aria-label="Properties and job">
          <JobPanel
            model={model}
            placingZero={activeId === 'zero'}
            onPlaceZero={(on) => setActiveId(on ? 'zero' : 'select')}
          >
            {arrange && (
              <section className="border-b p-3" aria-label="Move, turn, copy">
                <div className="mb-1 flex items-center">
                  <h3 className="flex-1 text-sm font-semibold">Move, turn, copy</h3>
                  <Button size="sm" variant="ghost" className="h-6 px-1" onClick={() => setArrange(false)} aria-label="Close">
                    <X className="size-3.5" />
                  </Button>
                </div>
                <PlaceShapes artwork={data} busy={busy} onChange={(c) => void update(c)} />
              </section>
            )}
            <div className="border-b">
              <PropertyPanel
                data={data}
                selected={selected}
                vbit={vbit}
                busy={busy}
                onModes={(mode) => setModes([...selection], mode)}
                onSettings={(change) =>
                  edit({
                    shapeSettings: Object.fromEntries([...selection].map((i) => [String(i), change])),
                  })
                }
              />
            </div>
          </JobPanel>
        </aside>
      </div>
    </div>
  );
}
