import { AlertTriangle } from 'lucide-react';
import { cn } from '@/envisix/lib/utils';
import { MODE_LABEL, type Artwork } from '@/envisix/components/artwork/model';
import { fmt } from '@/envisix/components/artwork/cutting-controls';
import { STATE_COLOUR, objectState } from '@/envisix/components/cam/canvas';

/** Bottom list of every contour and its operation, in step with the selection on the canvas. */
export function ObjectList({
  data,
  selected,
  hover,
  onHover,
  onSelect,
}: {
  data: Artwork;
  selected: ReadonlySet<number>;
  hover: number | null;
  onHover(index: number | null): void;
  onSelect(index: number, additive: boolean): void;
}) {
  const objects = data.shapes.filter((s) => s.mode !== 'skip').length;
  return (
    <details className="border-t bg-panel" data-testid="shape-table">
      <summary className="cursor-pointer select-none px-3 py-1 text-xs font-semibold">
        Objects {objects} of {data.shapes.length} contours
        {selected.size > 0 && (
          <span className="font-normal text-muted-foreground"> · {selected.size} selected</span>
        )}
      </summary>
      <div className="max-h-48 overflow-auto px-2 pb-2">
        <table className="w-full text-xs">
          <thead className="sticky top-0 bg-panel text-left text-muted-foreground">
            <tr>
              <th className="w-4" />
              <th className="font-medium">Contour</th>
              <th className="font-medium">Operation</th>
              <th className="font-medium">Depth</th>
              <th className="font-medium">Tabs</th>
              <th className="font-medium">Notes</th>
            </tr>
          </thead>
          <tbody>
            {data.shapes.map((s) => {
              const state = objectState(s);
              return (
                <tr
                  key={s.index}
                  aria-selected={selected.has(s.index)}
                  className={cn(
                    'cursor-pointer border-t align-top',
                    selected.has(s.index) ? 'bg-mint' : hover === s.index && 'bg-muted',
                  )}
                  onMouseEnter={() => onHover(s.index)}
                  onMouseLeave={() => onHover(null)}
                  onClick={(e) => onSelect(s.index, e.shiftKey || e.ctrlKey || e.metaKey)}
                >
                  <td className="py-1">
                    <span
                      className="block size-2.5 rounded-full"
                      style={{ background: STATE_COLOUR[state] }}
                      aria-hidden
                    />
                  </td>
                  <td className="py-1 pr-2">{s.label}</td>
                  <td className="py-1 pr-2">{s.mode === 'skip' ? '—' : MODE_LABEL[s.mode]}</td>
                  <td className="py-1 pr-2 font-mono">
                    {state === 'none'
                      ? ''
                      : state === 'missing'
                        ? 'ask'
                        : `${fmt(s.depthMm ?? 0)}${s.depthSource === 'shape' ? ' own' : ''}`}
                  </td>
                  <td className="py-1 pr-2 font-mono">{s.tabs ? s.tabs.count : ''}</td>
                  <td className="py-1">
                    {s.notes.map((n) => (
                      <div key={n} className="flex gap-1 text-warn-ink">
                        <AlertTriangle className="mt-0.5 size-3 shrink-0" />
                        {n}
                      </div>
                    ))}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </details>
  );
}
