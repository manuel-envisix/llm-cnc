import { ArtworkPanel } from "@/envisix/components/artwork-panel";

export function meta() {
  return [{ title: "CAM · Envisix CNC" }];
}

/**
 * Artwork, DXF import and toolpath planning. Canvas and shape table on the left, the properties
 * of the job on the right (320 px). The 3D view of the planned cut is on the Jobs page.
 */
export default function Cam() {
  return (
    <div className="h-full min-h-0 p-2">
      <div className="h-full overflow-auto rounded-xl border bg-panel">
        <ArtworkPanel />
      </div>
    </div>
  );
}
