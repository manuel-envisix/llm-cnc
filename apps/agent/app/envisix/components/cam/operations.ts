import {
  Anchor,
  Circle,
  CircleDot,
  Crosshair,
  Eraser,
  FlipHorizontal,
  Grid2x2,
  Layers,
  LogIn,
  Move,
  MousePointer2,
  PenLine,
  Route,
  Scaling,
  Scissors,
  Shapes,
  SquareDashed,
  Stamp,
  Target,
  Triangle,
  Type,
  Waypoints,
  type LucideIcon,
} from 'lucide-react';
import type { Mode } from '@/envisix/components/artwork/model';

/**
 * What a palette tool does when it is active:
 * - `select`: clicks select objects;
 * - `assign`: clicks give the contour an operation (its `mode`);
 * - `place`: clicks put something on a contour or in the drawing (tabs, start, zero point);
 * - `panel`: opens a panel (move, rotate, copy);
 * - `toggle`: shows or hides an overlay (toolpath preview);
 * - `action`: runs once on click (auto objects).
 */
export type PaletteKind = 'select' | 'assign' | 'place' | 'panel' | 'toggle' | 'action';

export type PaletteId =
  | 'select'
  | 'part'
  | 'part-open'
  | 'cutout'
  | 'engrave'
  | 'pocket'
  | 'carve'
  | 'drill'
  | 'remove'
  | 'circular-pocket'
  | 'text'
  | 'tabs'
  | 'start'
  | 'lead-in'
  | 'overcut'
  | 'island'
  | 'zero'
  | 'arrange'
  | 'mirror'
  | 'scale'
  | 'tile'
  | 'stamp'
  | 'ref'
  | 'auto'
  | 'preview';

export interface PaletteTool {
  id: PaletteId;
  /** English label on the tile. */
  label: string;
  /** The Estlcam term, shown in the tooltip for operators who know it. */
  estlcam: string;
  /** What it does, one sentence. */
  hint: string;
  icon: LucideIcon;
  /** Single key that activates the tool (Estlcam's default where it has one). */
  hotkey?: string;
  group: 'select' | 'create' | 'modify' | 'transform' | 'view';
  kind: PaletteKind;
  /** For `assign` tools: the operation the clicked contour gets. */
  mode?: Mode;
  /** `planned` tools are listed in place but disabled until they are built. */
  status: 'ready' | 'planned';
}

/**
 * The palette of the CAM page. A new feature is a new entry here (or a `planned` entry switched
 * to `ready`), plus its handling in the canvas or a panel; the page layout stays.
 */
export const PALETTE: readonly PaletteTool[] = [
  {
    id: 'select',
    label: 'Select',
    estlcam: 'Selektieren',
    hint: 'Click objects to select them; Shift adds, a click on empty space clears.',
    icon: MousePointer2,
    hotkey: 'W',
    group: 'select',
    kind: 'select',
    status: 'ready',
  },
  {
    id: 'part',
    label: 'Part',
    estlcam: 'Teil',
    hint: 'Cut the contour out of the stock with tabs; its holes are milled out first.',
    icon: Shapes,
    hotkey: 'T',
    group: 'create',
    kind: 'assign',
    mode: 'part',
    status: 'ready',
  },
  {
    id: 'part-open',
    label: 'Part, open holes',
    estlcam: 'Teil',
    hint: 'Cut out with tabs; holes only along their edge, the waste falls out.',
    icon: SquareDashed,
    group: 'create',
    kind: 'assign',
    mode: 'part-open',
    status: 'ready',
  },
  {
    id: 'cutout',
    label: 'Cutout',
    estlcam: 'Ausschnitt',
    hint: 'Remove the contour from the stock: the tool cuts inside the edge, with tabs.',
    icon: Scissors,
    hotkey: 'A',
    group: 'create',
    kind: 'assign',
    mode: 'cutout',
    status: 'ready',
  },
  {
    id: 'engrave',
    label: 'Engrave',
    estlcam: 'Gravur',
    hint: 'The tool centre follows the line.',
    icon: PenLine,
    hotkey: 'G',
    group: 'create',
    kind: 'assign',
    mode: 'outline',
    status: 'ready',
  },
  {
    id: 'pocket',
    label: 'Pocket',
    estlcam: 'Tasche',
    hint: 'Clear the inside of the contour down to its depth.',
    icon: Grid2x2,
    hotkey: 'R',
    group: 'create',
    kind: 'assign',
    mode: 'pocket',
    status: 'ready',
  },
  {
    id: 'carve',
    label: 'Carve',
    estlcam: 'Carve',
    hint: 'V-bit: the depth follows the width, corners stay sharp. Needs a V-bit.',
    icon: Triangle,
    hotkey: 'C',
    group: 'create',
    kind: 'assign',
    mode: 'vcarve',
    status: 'ready',
  },
  {
    id: 'drill',
    label: 'Drill',
    estlcam: 'Bohren',
    hint: 'A hole of the tool diameter at the centre of the contour, in pecks.',
    icon: CircleDot,
    hotkey: 'B',
    group: 'create',
    kind: 'assign',
    mode: 'drill',
    status: 'ready',
  },
  {
    id: 'remove',
    label: 'No operation',
    estlcam: 'Löschen',
    hint: 'The contour stays in the drawing but is not cut.',
    icon: Eraser,
    group: 'create',
    kind: 'assign',
    mode: 'skip',
    status: 'ready',
  },
  {
    id: 'circular-pocket',
    label: 'Circular pocket',
    estlcam: 'Kreistasche',
    hint: 'A round pocket by centre and diameter.',
    icon: Circle,
    hotkey: 'K',
    group: 'create',
    kind: 'assign',
    status: 'planned',
  },
  {
    id: 'text',
    label: 'Text',
    estlcam: 'Text',
    hint: 'Type text and engrave or carve it.',
    icon: Type,
    group: 'create',
    kind: 'place',
    status: 'planned',
  },
  {
    id: 'tabs',
    label: 'Tabs',
    estlcam: 'Haltestege',
    hint: 'Click on a part to put a tab there. Without placed tabs they sit evenly spaced.',
    icon: Anchor,
    hotkey: 'U',
    group: 'modify',
    kind: 'place',
    status: 'ready',
  },
  {
    id: 'start',
    label: 'Start point',
    estlcam: 'Startpunkt',
    hint: 'Click on a contour: it starts at the corner nearest to the click.',
    icon: Target,
    group: 'modify',
    kind: 'place',
    status: 'ready',
  },
  {
    id: 'lead-in',
    label: 'Lead-in point',
    estlcam: 'Anfahrpunkt',
    hint: 'Where the tool enters the contour from outside.',
    icon: LogIn,
    group: 'modify',
    kind: 'place',
    status: 'planned',
  },
  {
    id: 'overcut',
    label: 'Corner overcut',
    estlcam: 'Freifräsen',
    hint: 'Mill inside corners free so square parts fit.',
    icon: Route,
    group: 'modify',
    kind: 'place',
    status: 'planned',
  },
  {
    id: 'island',
    label: 'Island',
    estlcam: 'Insel',
    hint: 'Leave a contour standing inside a pocket.',
    icon: Layers,
    hotkey: 'I',
    group: 'modify',
    kind: 'assign',
    status: 'planned',
  },
  {
    id: 'zero',
    label: 'Zero point',
    estlcam: 'Nullpunkt',
    hint: 'Click in the drawing to put X0 Y0 there, or pick a corner.',
    icon: Crosshair,
    group: 'transform',
    kind: 'place',
    status: 'ready',
  },
  {
    id: 'arrange',
    label: 'Move, turn, copy',
    estlcam: 'Schieben',
    hint: 'Move, rotate or copy parts.',
    icon: Move,
    group: 'transform',
    kind: 'panel',
    status: 'ready',
  },
  {
    id: 'mirror',
    label: 'Mirror',
    estlcam: 'Spiegeln',
    hint: 'Mirror the drawing.',
    icon: FlipHorizontal,
    group: 'transform',
    kind: 'panel',
    status: 'planned',
  },
  {
    id: 'scale',
    label: 'Scale',
    estlcam: 'Skalieren',
    hint: 'Scale the drawing by a factor.',
    icon: Scaling,
    group: 'transform',
    kind: 'panel',
    status: 'planned',
  },
  {
    id: 'tile',
    label: 'Tile',
    estlcam: 'Kacheln',
    hint: 'Split a large job into tiles.',
    icon: Grid2x2,
    group: 'transform',
    kind: 'panel',
    status: 'planned',
  },
  {
    id: 'stamp',
    label: 'Stamp',
    estlcam: 'Stempeln',
    hint: 'Repeat objects at clicked points.',
    icon: Stamp,
    group: 'transform',
    kind: 'place',
    status: 'planned',
  },
  {
    id: 'ref',
    label: 'Reference',
    estlcam: 'Ref',
    hint: 'Align the drawing to reference points on the workpiece.',
    icon: Waypoints,
    group: 'transform',
    kind: 'place',
    status: 'planned',
  },
  {
    id: 'auto',
    label: 'Auto objects',
    estlcam: 'Automatisch',
    hint: 'Give every contour the suggested operation.',
    icon: Shapes,
    group: 'transform',
    kind: 'action',
    status: 'ready',
  },
  {
    id: 'preview',
    label: 'Toolpath',
    estlcam: 'Vorschau',
    hint: 'Show the tool centre lines, cutting direction and rapids of the job.',
    icon: Route,
    group: 'view',
    kind: 'toggle',
    status: 'ready',
  },
];

export const PALETTE_GROUPS: { id: PaletteTool['group']; label: string }[] = [
  { id: 'select', label: 'Select' },
  { id: 'create', label: 'Objects' },
  { id: 'modify', label: 'Modify' },
  { id: 'transform', label: 'Drawing' },
  { id: 'view', label: 'View' },
];

export const toolById = (id: PaletteId) => PALETTE.find((t) => t.id === id)!;

/** The palette tool that assigns this operation. */
export const toolForMode = (mode: Mode) => PALETTE.find((t) => t.kind === 'assign' && t.mode === mode);

/** Tooltip text: "Part (Teil) · T. Cut the contour …" */
export function tooltip(t: PaletteTool) {
  const name = t.estlcam && t.estlcam !== t.label ? `${t.label} (${t.estlcam})` : t.label;
  return `${name}${t.hotkey ? ` · ${t.hotkey}` : ''}. ${t.hint}${t.status === 'planned' ? ' Planned.' : ''}`;
}
