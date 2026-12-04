import { JobsPanel } from '@/envisix/components/jobs-panel';
import { Workspace3D } from '@/envisix/components/workspace-3d';

export function meta() {
  return [{ title: 'Jobs · Envisix CNC' }];
}

/** Jobs, validation, approvals and start. */
export default function Jobs() {
  return (
    <div className="grid h-full min-h-0 grid-cols-[minmax(340px,480px)_1fr] gap-2 p-2">
      <div className="flex min-h-0 flex-col overflow-hidden rounded-xl border bg-panel">
        <JobsPanel />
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
