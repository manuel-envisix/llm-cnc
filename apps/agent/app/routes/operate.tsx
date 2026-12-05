import { CameraPanel } from "@/envisix/components/camera-panel";
import { OperateSummary } from "@/envisix/components/operate-summary";
import { Workspace3D } from "@/envisix/components/workspace-3d";

export function meta() {
  return [{ title: "Operate · Envisix CNC" }];
}

/** Watch a running job: the 3D view large, the live numbers and the camera beside it. */
export default function Operate() {
  return (
    <div className="grid h-full min-h-0 grid-cols-[1fr_280px] gap-2 p-2">
      <section aria-label="Workspace" className="min-h-0 overflow-hidden rounded-xl border bg-panel">
        <Workspace3D />
      </section>
      <div className="flex min-h-0 flex-col gap-2 overflow-y-auto">
        <OperateSummary />
        <div className="shrink-0 overflow-hidden rounded-xl border bg-panel">
          <CameraPanel />
        </div>
      </div>
    </div>
  );
}
