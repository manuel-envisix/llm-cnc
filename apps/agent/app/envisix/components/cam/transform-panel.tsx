import { FlipHorizontal2, FlipVertical2, X } from 'lucide-react';
import { useState } from 'react';
import type { Artwork } from '@/envisix/components/artwork/model';
import { Button } from '@/envisix/components/ui/button';
import { NumberField } from '@/envisix/components/cam/number-field';
import { mirrorLayout, scaleLayout, tileCopies, MAX_COPIES } from '@/envisix/components/cam/transform';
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
}: {
  tool: TransformTool;
  data: Artwork;
  selection: ReadonlySet<number>;
  busy: boolean;
  className?: string;
  onChange(change: Record<string, unknown>): Promise<void>;
  onSelect(indexes: number[]): void;
  onClose(): void;
}) {
  const [percent, setPercent] = useState(100);
  const [columns, setColumns] = useState(2);
  const [rows, setRows] = useState(1);
  const [gap, setGap] = useState(5);
  // New copies have no geometry until the page fetches it again after the update.
  const shapes = data.shapes.filter((s) => selection.has(s.index) && s.bounds);
  const loading = shapes.length < [...selection].filter((i) => data.shapes[i]).length;
  const none = shapes.length === 0;
  const tile = none
    ? null
    : tileCopies(shapes, data.layout, data.copies, data.shapes.length, columns, rows, gap);

  const wait = busy || loading;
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
            onClick={() => void onChange({ layout: mirrorLayout(shapes, data.layout, 'h') })}
          >
            <FlipHorizontal2 /> Left to right
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={wait || none}
            onClick={() => void onChange({ layout: mirrorLayout(shapes, data.layout, 'v') })}
          >
            <FlipVertical2 /> Top to bottom
          </Button>
        </div>
      )}
      {tool === 'scale' && (
        <div className="flex items-center gap-2">
          <span className="text-muted-foreground">Size</span>
          <NumberField
            aria-label="Scale (percent)"
            title="Size of the selection in percent of its current size, about its centre."
            value={percent}
            min={1}
            onCommit={(v) => setPercent(v ?? 100)}
            className="h-6 w-16 bg-white"
          />
          <span className="text-muted-foreground">%</span>
          <Button
            size="sm"
            variant="outline"
            disabled={wait || none || percent === 100}
            onClick={() =>
              void onChange({ layout: scaleLayout(shapes, data.layout, percent / 100) })
            }
          >
            Scale
          </Button>
        </div>
      )}
      {tool === 'tile' && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground">Columns</span>
          <NumberField
            aria-label="Columns"
            value={columns}
            integer
            min={1}
            onCommit={(v) => setColumns(Math.max(1, Math.round(v ?? 1)))}
            className="h-6 w-12 bg-white"
          />
          <span className="text-muted-foreground">Rows</span>
          <NumberField
            aria-label="Rows"
            value={rows}
            integer
            min={1}
            onCommit={(v) => setRows(Math.max(1, Math.round(v ?? 1)))}
            className="h-6 w-12 bg-white"
          />
          <span className="text-muted-foreground">Gap</span>
          <NumberField
            aria-label="Gap (mm)"
            value={gap}
            min={0}
            onCommit={(v) => setGap(v ?? 0)}
            className="h-6 w-14 bg-white"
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
