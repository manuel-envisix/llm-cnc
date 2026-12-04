import { ArtworkPanel } from '@/envisix/components/artwork-panel';
import { Workspace3D } from '@/envisix/components/workspace-3d';

export function meta() {
  return [{ title: 'CAM · Envisix CNC' }];
}

/** Artwork, DXF import and toolpath planning. */
export default function Cam() {
  return (
    <div className="grid h-full min-h-0 grid-cols-[minmax(380px,520px)_1fr] gap-2 p-2">
      <div className="flex min-h-0 flex-col overflow-hidden rounded-xl border bg-panel">
        <ArtworkPanel />
      </div>
      <section
        aria-label="Workspace"
        className="min-h-0 overflow-hidden rounded-xl border bg-panel"
      >
        <Workspace3D />
      </section>
    </div>
  );
}
