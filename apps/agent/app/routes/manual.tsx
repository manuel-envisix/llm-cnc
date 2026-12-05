import { CameraPanel } from '@/envisix/components/camera-panel';
import { PositionPanel } from '@/envisix/components/position-panel';
import { Workspace3D } from '@/envisix/components/workspace-3d';

export function meta() {
  return [{ title: 'Manual control · Envisix CNC' }];
}

/** Jogging, spindle, references and the camera. */
export default function Manual() {
  return (
    <div className="grid h-full min-h-0 grid-cols-[380px_1fr] gap-2 p-2">
      <div className="manual-large flex min-h-0 flex-col gap-2 overflow-y-auto">
        <PositionPanel />
      </div>
      <div className="grid min-h-0 grid-rows-[1fr_auto] gap-2">
        <section
          aria-label="Workspace"
          className="min-h-0 overflow-hidden rounded-xl border bg-panel"
        >
          <Workspace3D />
        </section>
        <div className="max-h-64 overflow-auto rounded-xl border bg-panel">
          <CameraPanel />
        </div>
      </div>
    </div>
  );
}
