import { WorkpiecePanel } from "@/envisix/components/workpiece-panel";
import { Workspace3D } from "@/envisix/components/workspace-3d";

export function meta() {
  return [{ title: "Tools · Envisix CNC" }];
}

/** Workpiece, tool library and probes, with the 3D view that shows their dimensions. */
export default function Tools() {
  return (
    <div className="grid h-full min-h-0 grid-cols-[minmax(380px,560px)_1fr] gap-2 p-2">
      {/* The workpiece, tool library and probes are taller than the window: this card scrolls. */}
      <div className="min-h-0 overflow-y-auto rounded-xl border bg-panel">
        <WorkpiecePanel />
      </div>
      <section aria-label="Workspace" className="min-h-0 overflow-hidden rounded-xl border bg-panel">
        <Workspace3D />
      </section>
    </div>
  );
}
