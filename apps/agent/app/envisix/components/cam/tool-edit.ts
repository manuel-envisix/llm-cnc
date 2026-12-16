import type { Tool } from '@/envisix/lib/types';

/** A value the tool table edits in place (Estlcam: every cell of the tool list). */
export type ToolCell =
  | 'diameterMm'
  | 'angleDeg'
  | 'depthPerPassMm'
  | 'feedRateMmPerMin'
  | 'plungeRateMmPerMin'
  | 'spindleRpm';

const CUTTING: readonly ToolCell[] = [
  'depthPerPassMm',
  'feedRateMmPerMin',
  'plungeRateMmPerMin',
  'spindleRpm',
];

const same = (a: string, b: string) =>
  a.trim().toLowerCase().replace(/\s+/g, ' ') === b.trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * The tool with one cell changed. Size and angle belong to the tool; the cutting data go to the
 * row of the current parameter set (the workpiece material), as Estlcam's parameter set picks
 * the values the table shows. Without a material they are the tool's defaults.
 */
export function withCell(
  tool: Tool,
  material: string | null,
  cell: ToolCell,
  value: number | null,
): Tool {
  if (!CUTTING.includes(cell) || !material) return { ...tool, [cell]: value };
  const rows = [...(tool.materials ?? [])];
  const at = rows.findIndex((m) => same(m.material, material));
  const row = at >= 0 ? { ...rows[at]! } : { material };
  (row as Record<string, unknown>)[cell] = value;
  if (at >= 0) rows[at] = row;
  else rows.push(row);
  return { ...tool, materials: rows };
}

/** The part of a shape that says which tools cut it. */
export interface ToolUser {
  index: number;
  mode: string;
  toolId?: string | null;
  chamferToolId?: string | null;
  finishToolId?: string | null;
  pocketToolId?: string | null;
}

/**
 * The objects that use a tool (Estlcam's magnifier in the tool list): as their own tool, or for
 * their chamfer, finishing or pocketing. A shape without a tool uses the installed one.
 */
export function usersOf(shapes: readonly ToolUser[], toolId: string, installedId: string | null): number[] {
  return shapes
    .filter(
      (s) =>
        s.mode !== 'skip' &&
        ((s.toolId ?? installedId) === toolId ||
          s.chamferToolId === toolId ||
          s.finishToolId === toolId ||
          s.pocketToolId === toolId),
    )
    .map((s) => s.index);
}
