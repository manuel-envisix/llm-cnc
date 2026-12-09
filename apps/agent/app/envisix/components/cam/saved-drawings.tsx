import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { api } from '@/envisix/lib/api';
import { useStore } from '@/envisix/state/store';

interface SavedDrawing {
  artworkId: string;
  name: string;
  source: string;
  current: boolean;
  usedAt: string;
}

/**
 * The kept drawings with their objects (Estlcam: a project). The server stores every change at
 * once and keeps a drawing until it is deleted here; choosing one opens it.
 */
export function SavedDrawings({ current }: { current: string }) {
  const { act } = useStore();
  const [items, setItems] = useState<SavedDrawing[] | null>(null);
  const refresh = async () => {
    const r = await act(() => api.action<SavedDrawing[]>('list_artworks', {}));
    if (r) setItems(r);
  };
  const name = items?.find((i) => i.artworkId === current)?.name ?? 'this drawing';
  return (
    <span className="flex items-center gap-0.5">
      <select
        aria-label="Saved drawings"
        title="Saved drawings with their objects; every change is stored at once"
        className="h-7 max-w-40 rounded border bg-panel px-1 text-xs"
        value={current}
        onFocus={() => void refresh()}
        onMouseDown={() => items === null && void refresh()}
        onChange={(e) => {
          const artworkId = e.target.value;
          if (artworkId && artworkId !== current) {
            void act(() => api.action('open_artwork', { artworkId }));
          }
        }}
      >
        {(items ?? [{ artworkId: current, name: 'Saved drawings…', source: '', current: true, usedAt: '' }]).map(
          (i) => (
            <option key={i.artworkId} value={i.artworkId}>
              {i.name}
            </option>
          ),
        )}
      </select>
      <button
        type="button"
        aria-label="Delete this drawing"
        title="Delete this drawing with its objects. Jobs made from it stay."
        className="grid size-7 place-items-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
        onClick={() => {
          if (!window.confirm(`Delete ${name} with its objects? Jobs made from it stay.`)) return;
          void act(() => api.action('delete_artwork', { artworkId: current })).then(() => {
            setItems(null);
            void refresh();
          });
        }}
      >
        <Trash2 className="size-4" />
      </button>
    </span>
  );
}
