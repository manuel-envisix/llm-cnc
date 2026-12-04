import { PositionPanel } from "@/envisix/components/position-panel";
import { SetupPanel } from "@/envisix/components/setup-panel";
import { Workspace3D } from "@/envisix/components/workspace-3d";

export function meta() {
  return [{ title: "Prepare · Envisix CNC" }];
}

/** Spike of ADR-0011: Prepare inside the Agent-Native app. */
export default function Prepare() {
  return (
    <div className="grid h-full min-h-0 grid-cols-[300px_1fr] gap-2 p-2">
      <div className="flex min-h-0 flex-col gap-2">
        <div className="flex min-h-[240px] flex-[11_1_0%] flex-col">
          <SetupPanel />
        </div>
        <div className="flex min-h-[240px] flex-[9_1_0%] flex-col">
          <PositionPanel />
        </div>
      </div>
      <section aria-label="Workspace" className="min-h-0 overflow-hidden rounded-md border bg-panel">
        <Workspace3D />
      </section>
    </div>
  );
}
