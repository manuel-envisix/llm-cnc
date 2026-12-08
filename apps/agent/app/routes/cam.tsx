import { CamWorkbench } from "@/envisix/components/cam/workbench";

export function meta() {
  return [{ title: "CAM · Envisix CNC" }];
}

/**
 * Drawing import and toolpath planning, laid out like Estlcam: tool row, palette, drawing,
 * object properties and job settings. The 3D view of the planned cut is on the Jobs page.
 */
export default function Cam() {
  return (
    <div className="h-full min-h-0 p-2">
      <div className="h-full overflow-hidden rounded-xl border bg-panel">
        <CamWorkbench />
      </div>
    </div>
  );
}
