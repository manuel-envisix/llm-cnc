import { useState } from 'react';
import { api } from '@/envisix/lib/api';
import { useStore } from '@/envisix/state/store';

interface SavedDrawing {
  artworkId: string;
  name: string;
  source: string;
  current: boolean;
  keptUntil: string;
}

/**
 * The kept drawings with their objects (Estlcam: a project). Each stays 30 days after its last
 * use; choosing one opens it here.
 */
export function SavedDrawings({ current }: { current: string }) {
  const { act } = useStore();
  const [items, setItems] = useState<SavedDrawing[] | null>(null);
  const refresh = async () => {
    const r = await act(() => api.action<SavedDrawing[]>('list_artworks', {}));
    if (r) setItems(r);
  };
  return (
    <select
      aria-label="Saved drawings"
      title="Saved drawings with their objects; kept 30 days after the last use"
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
      {(items ?? [{ artworkId: current, name: 'Saved drawings…', source: '', current: true, keptUntil: '' }]).map(
        (i) => (
          <option key={i.artworkId} value={i.artworkId}>
            {i.name}
          </option>
        ),
      )}
    </select>
  );
}
