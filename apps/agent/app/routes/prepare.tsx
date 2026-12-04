import { PositionPanel } from '@/envisix/components/position-panel';
import { SetupPanel } from '@/envisix/components/setup-panel';
import { Workspace3D } from '@/envisix/components/workspace-3d';

export function meta() {
  return [{ title: 'Prepare · Envisix CNC' }];
}

/** Prepare: reference the machine, set the work zero, jog, and check the setup in 3D. */
export default function Prepare() {
  return (
    <div className="grid h-full min-h-0 grid-cols-[320px_1fr] gap-2 p-2">
      {/* The column scrolls as a whole, so both panels keep their natural height on a laptop. */}
      <div className="flex min-h-0 flex-col gap-2 overflow-y-auto [&>div>section]:flex-none [&>div>section>div]:overflow-visible">
        <div className="flex flex-col">
          <SetupPanel />
        </div>
        <div className="flex flex-col">
          <PositionPanel />
        </div>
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
