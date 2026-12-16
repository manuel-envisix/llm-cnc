import { FlipHorizontal2, FlipVertical2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Artwork } from '@/envisix/components/artwork/model';
import { Button } from '@/envisix/components/ui/button';
import { NumberField } from '@/envisix/components/cam/number-field';
import {
  mirrorLayout,
  scaleLayout,
  tileCells,
  tileCopies,
  tilePitch,
  selectionSize,
  MAX_COPIES,
  type Pt,
} from '@/envisix/components/cam/transform';
import { cn } from '@/envisix/lib/utils';

export type TransformTool = 'mirror' | 'scale' | 'tile';

const TITLE: Record<TransformTool, string> = {
  mirror: 'Mirror (Spiegeln)',
  scale: 'Scale (Skalieren)',
  tile: 'Tile (Kacheln)',
};

/** Mirror, scale and tile the selected objects; every change goes through `update_artwork`. */
export function TransformPanel({
  tool,
  data,
  selection,
  busy,
  className,
  onChange,
  onSelect,
  onClose,
  groove = 0,
  onPreview,
  refAt = null,
}: {
  tool: TransformTool;
  data: Artwork;
  selection: ReadonlySet<number>;
  busy: boolean;
  className?: string;
  onChange(change: Record<string, unknown>): Promise<void>;
  onSelect(indexes: number[]): void;
  onClose(): void;
  /** Tool diameter in mm: Tile spaces copies by the width of their toolpaths (Estlcam). */
  groove?: number;
  /** Tile: the moves of the copies while the panel is open, drawn as a preview; null = none. */
  onPreview?(cells: Pt[] | null): void;
  /** The reference point set with Ref; flipping goes about it instead of the centre. */
  refAt?: Pt | null;
}) {
  const [columns, setColumns] = useState(2);
  const [rows, setRows] = useState(1);
  /** Spacing between copies in X and Y; null = the width of the toolpaths (Estlcam). */
  const [pitch, setPitch] = useState<[number | null, number | null]>([null, null]);
  // New copies have no geometry until the page fetches it again after the update.
  const shapes = data.shapes.filter((s) => selection.has(s.index) && s.bounds);
  const loading = shapes.length < [...selection].filter((i) => data.shapes[i]).length;
  const none = shapes.length === 0;
  const auto = none ? ([0, 0] as const) : tilePitch(shapes, groove);
  const stepX = pitch[0] ?? auto[0];
  const stepY = pitch[1] ?? auto[1];
  const tile = none
    ? null
    : tileCopies(shapes, data.layout, data.copies, data.shapes.length, columns, rows, stepX, stepY);
  const preview = tool === 'tile' && !none ? tileCells(columns, rows, stepX, stepY) : null;
  const previewKey = JSON.stringify(preview);
  useEffect(() => {
    onPreview?.(preview);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewKey]);
  useEffect(() => () => onPreview?.(null), []); // eslint-disable-line react-hooks/exhaustive-deps

  const wait = busy || loading;
  const size: [number, number] = none ? [0, 0] : selectionSize(shapes);
  const r2 = (v: number) => Math.round(v * 100) / 100;
  const scaleBy = (factor: number) => {
    if (wait || none || !(factor > 0)) return;
    void onChange({ layout: scaleLayout(shapes, data.layout, factor) });
  };
  return (
    <section className={cn(className, 'p-2 text-xs')} aria-label={TITLE[tool]}>
      <div className="mb-1 flex items-center">
        <h3 className="flex-1 font-semibold">{TITLE[tool]}</h3>
        <Button size="sm" variant="ghost" className="h-6 px-1" onClick={onClose} aria-label="Close">
          <X className="size-3.5" />
        </Button>
      </div>
      {none && <p className="text-muted-foreground">Select objects first (Select tool).</p>}
      {tool === 'mirror' && (
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={wait || none}
            onClick={() => void onChange({ layout: mirrorLayout(shapes, data.layout, 'h', refAt) })}
          >
            <FlipHorizontal2 /> Left to right
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={wait || none}
            onClick={() => void onChange({ layout: mirrorLayout(shapes, data.layout, 'v', refAt) })}
          >
            <FlipVertical2 /> Top to bottom
          </Button>
        </div>
      )}
      {tool === 'scale' && (
        <div className="flex flex-wrap items-center gap-2">
          {/* Estlcam: width, height or factor; the others follow, applied on Enter. */}
          <span className="text-muted-foreground">Width</span>
          <NumberField
            aria-label="Width (mm)"
            value={none ? null : r2(size[0])}
            min={0.1}
            onCommit={(v) => v && size[0] > 0 && scaleBy(v / size[0])}
            className="h-6 w-16 bg-white"
          />
          <span className="text-muted-foreground">Height</span>
          <NumberField
            aria-label="Height (mm)"
            value={none ? null : r2(size[1])}
            min={0.1}
            onCommit={(v) => v && size[1] > 0 && scaleBy(v / size[1])}
            className="h-6 w-16 bg-white"
          />
          <span className="text-muted-foreground">mm · Factor</span>
          <NumberField
            aria-label="Scale (percent)"
            title="Size of the selection in percent of its current size, about its centre."
            value={100}
            min={1}
            onCommit={(v) => v && v !== 100 && scaleBy(v / 100)}
            className="h-6 w-16 bg-white"
          />
          <span className="text-muted-foreground">%</span>
        </div>
      )}
      {tool === 'tile' && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground" title="Copies to the right">
            → X
          </span>
          <NumberField
            aria-label="Copies in X"
            value={columns}
            integer
            min={1}
            onCommit={(v) => setColumns(Math.max(1, Math.round(v ?? 1)))}
            className="h-6 w-12 bg-white"
          />
          <NumberField
            aria-label="Spacing in X (mm)"
            value={stepX}
            min={0}
            onCommit={(v) => setPitch(([, y]) => [v ?? null, y])}
            className="h-6 w-16 bg-white"
          />
          <span className="text-muted-foreground" title="Copies upwards">
            ↑ Y
          </span>
          <NumberField
            aria-label="Copies in Y"
            value={rows}
            integer
            min={1}
            onCommit={(v) => setRows(Math.max(1, Math.round(v ?? 1)))}
            className="h-6 w-12 bg-white"
          />
          <NumberField
            aria-label="Spacing in Y (mm)"
            value={stepY}
            min={0}
            onCommit={(v) => setPitch(([x]) => [x, v ?? null])}
            className="h-6 w-16 bg-white"
          />
          <span className="text-muted-foreground">mm</span>
          <Button
            size="sm"
            variant="outline"
            disabled={wait || !tile}
            title={
              !none && !tile
                ? `At most ${MAX_COPIES} added objects per drawing.`
                : 'Copies the selection into the other cells.'
            }
            onClick={async () => {
              if (!tile) return;
              await onChange({ copies: tile.copies, layout: tile.layout });
              onSelect([...selection, ...tile.added]);
            }}
          >
            Tile
          </Button>
        </div>
      )}
    </section>
  );
}
