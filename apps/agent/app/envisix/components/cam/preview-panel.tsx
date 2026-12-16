import { MODE_LABEL, type Artwork } from '@/envisix/components/artwork/model';
import type { SideView } from '@/envisix/lib/types';
import { cn } from '@/envisix/lib/utils';

/** Seconds as h:mm:ss, the way Estlcam shows the machining time. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const two = (v: number) => String(v).padStart(2, '0');
  return `${two(Math.floor(s / 3600))}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}`;
}

/**
 * Preview panel as in Estlcam: the machining time, then per tool change the objects in the
 * order they are cut. A click on an object selects it; "Show rapid moves" hides or shows the
 * rapids on the drawing.
 */
export function PreviewPanel({
  className,
  view,
  data,
  loading,
  error,
  selected,
  showRapids,
  onShowRapids,
  onSelect,
  playing,
  speed,
  onPlay,
  onStep,
}: {
  className?: string;
  view: SideView | null;
  data: Artwork;
  loading: boolean;
  error: string | null;
  selected: ReadonlySet<number>;
  showRapids: boolean;
  onShowRapids(on: boolean): void;
  onSelect(key: string, add: boolean): void;
  playing: boolean;
  /** Playback speed, 1 = machining time. */
  speed: number;
  onPlay(): void;
  /** −1 or +1: slower or faster while playing, one move back or forward while paused. */
  onStep(direction: 1 | -1): void;
}) {
  const kind = (key: string) => {
    if (!key.startsWith('s')) return 'Engraving';
    const mode = data.shapes[Number(key.slice(1))]?.mode;
    return mode ? MODE_LABEL[mode] : 'Object';
  };
  return (
    <section className={cn(className, 'p-2 text-xs')} aria-label="Preview">
      <h3 className="mb-1 font-semibold">Preview (Vorschau)</h3>
      {error ? (
        <p className="text-destructive">{error}</p>
      ) : !view ? (
        <p className="text-muted-foreground">{loading ? 'Making the toolpaths…' : 'Nothing to cut yet.'}</p>
      ) : (
        <>
          <p data-testid="cam-preview-time">
            Machining time about {clock(view.estimatedSeconds ?? 0)}
          </p>
          <ol className="mt-1 max-h-60 space-y-1 overflow-auto" data-testid="cam-preview-order">
            {view.tools.map((t) => (
              <li key={t.toolId}>
                <p className="text-sky-700 dark:text-sky-400">Tool change: {t.name}</p>
                {t.ok ? (
                  <ol className="pl-3">
                    {t.objects.map((o) => {
                      const on = o.key.startsWith('s') && selected.has(Number(o.key.slice(1)));
                      return (
                        <li key={o.key}>
                          <button
                            type="button"
                            data-testid="cam-preview-object"
                            data-key={o.key}
                            className={cn('w-full text-left hover:underline', on && 'font-semibold')}
                            onClick={(e) => onSelect(o.key, e.shiftKey)}
                          >
                            {kind(o.key)}: {o.label}
                          </button>
                        </li>
                      );
                    })}
                  </ol>
                ) : (
                  <p className="pl-3 text-destructive">{t.error}</p>
                )}
              </li>
            ))}
          </ol>
        </>
      )}
      {view && (
        <div className="mt-2 flex items-center gap-1" role="group" aria-label="Playback">
          <button
            type="button"
            className="rounded border px-2 py-0.5 hover:bg-muted"
            aria-label={playing ? 'Slower' : 'One move back'}
            title={playing ? 'Slower' : 'One move back'}
            onClick={() => onStep(-1)}
          >
            ◀◀
          </button>
          <button
            type="button"
            data-testid="cam-play"
            className={cn('rounded border px-2 py-0.5 hover:bg-muted', playing && 'bg-red-100 text-red-700')}
            aria-label={playing ? 'Pause' : 'Play'}
            aria-pressed={playing}
            title="Plays the toolpath as the machine will cut it; a second click pauses"
            onClick={onPlay}
          >
            ▶
          </button>
          <button
            type="button"
            className="rounded border px-2 py-0.5 hover:bg-muted"
            aria-label={playing ? 'Faster' : 'One move forward'}
            title={playing ? 'Faster' : 'One move forward'}
            onClick={() => onStep(1)}
          >
            ▶▶
          </button>
          <span className="ml-1 text-muted-foreground" data-testid="cam-play-speed">
            {speed}×
          </span>
        </div>
      )}
      <label className="mt-2 flex items-center gap-1">
        <input
          type="checkbox"
          checked={showRapids}
          onChange={(e) => onShowRapids(e.target.checked)}
        />
        Show rapid moves
      </label>
    </section>
  );
}
