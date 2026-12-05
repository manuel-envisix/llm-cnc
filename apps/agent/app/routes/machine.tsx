import { MachineSetup } from '@/envisix/components/machine-setup';
import { PositionPanel } from '@/envisix/components/position-panel';
import { Workspace3D } from '@/envisix/components/workspace-3d';

export function meta() {
  return [{ title: 'Machine setup · Envisix CNC' }];
}

/** Machine setup: travel per axis and its calibration. */
export default function Machine() {
  return (
    <div className="grid h-full min-h-0 grid-cols-[minmax(420px,560px)_1fr] gap-2 p-2">
      <div className="flex min-h-0 flex-col gap-2 overflow-y-auto">
        <MachineSetup />
        <PositionPanel />
      </div>
      <section aria-label="Workspace" className="min-h-0 overflow-hidden rounded-xl border bg-panel">
        <Workspace3D />
      </section>
    </div>
  );
}
