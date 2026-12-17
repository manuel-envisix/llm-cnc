import {
  Anchor,
  CircleDot,
  Cog,
  Crosshair,
  File,
  FlipHorizontal2,
  Grid2x2,
  Hand,
  Layers,
  LayoutGrid,
  LogIn,
  Magnet,
  Move,
  MousePointer2,
  PenLine,
  Plus,
  Route,
  Scaling,
  Scissors,
  Search,
  Shapes,
  Spline,
  SquareDashed,
  Stamp,
  Target,
  Triangle,
  Type,
  Waves,
  X,
  type LucideIcon,
  PanelBottom,
  ArrowLeftFromLine,
  ArrowRightFromLine,
  SeparatorVertical,
} from 'lucide-react';
import type { Mode } from '@/envisix/components/artwork/model';

/**
 * What a palette tool does when it is picked:
 * - `select`: clicks select objects;
 * - `assign`: Estlcam's Auto (gear): the contour under the pointer lights up, a click gives it the
 *   operation (its `mode`);
 * - `trace`: Estlcam's Manual (hand): the operator draws a contour along the drawing, it becomes a
 *   new object with the operation;
 * - `stamp`: each click puts a copy of the selection at the pointer;
 * - `place`: clicks put something on a contour or in the drawing (tabs, start, zero point);
 * - `panel`: opens a panel (move, rotate, copy);
 * - `toggle`: shows or hides an overlay (toolpath preview);
 * - `filter`: what a selection click picks (object, layer …);
 * - `apply`: changes the selected objects at once (pocket).
 */
export type PaletteKind =
  | 'select'
  | 'assign'
  | 'place'
  | 'panel'
  | 'toggle'
  | 'filter'
  | 'apply'
  | 'trace'
  | 'stamp'
  /** A point function of Drill (Automatic, Crossing, Circle centre). */
  | 'point'
  /** A side of Engrave: on the line, right or left of it. */
  | 'side';

export type PaletteId =
  // main column
  | 'select'
  | 'part'
  | 'cutout'
  | 'engrave'
  | 'carve'
  | 'drill'
  | 'text'
  | 'zero'
  | 'preview'
  | 'side'
  // Select flyout
  | 'select-plain'
  | 'arrange'
  | 'mirror'
  | 'scale'
  | 'tile'
  | 'stamp'
  | 'ref'
  | 'filter-object'
  | 'filter-drawing'
  | 'filter-layer'
  | 'filter-file'
  // operation flyouts
  | 'part-auto'
  | 'part-manual'
  | 'cutout-auto'
  | 'cutout-manual'
  | 'engrave-auto'
  | 'engrave-manual'
  | 'engrave-centre'
  | 'engrave-right'
  | 'engrave-left'
  | 'carve-auto'
  | 'carve-manual'
  | 'drill-plain'
  | 'drill-helix'
  | 'drill-thread'
  | 'drill-auto'
  | 'drill-intersect'
  | 'drill-circle'
  // Zero flyout
  | 'zero-auto'
  | 'zero-intersect'
  | 'zero-circle'
  | 'text-auto'
  | 'text-intersect'
  | 'text-circle'
  | 'stamp-auto'
  | 'stamp-intersect'
  | 'stamp-circle'
  | 'ref-auto'
  | 'ref-intersect'
  | 'ref-circle'
  | 'tile-auto'
  | 'tile-intersect'
  | 'tile-circle'
  // path edits (selection panel)
  | 'tabs'
  | 'start'
  | 'lead-in'
  | 'overcut'
  | 'pocket'
  | 'island';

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
  /**
   * Where the tool sits: `main` column, a flyout of a main tool (`parent`; `column` 1 or 2),
   * or the path edits of the selection panel.
   */
  place: 'main' | 'flyout' | 'path';
  parent?: PaletteId;
  column?: 1 | 2;
  kind: PaletteKind;
  /** For `assign`, `trace` and `apply` tools: the operation the contours get. */
  mode?: Mode;
  /** A point function shown next to the Select flyout only while this tool is active. */
  pointsOf?: 'stamp' | 'ref' | 'tile';
  /** `planned` tools are listed in place but disabled until they are built. */
  status: 'ready' | 'planned';
}

type Entry = Omit<PaletteTool, 'place' | 'status' | 'parent'> & { status?: PaletteTool['status'] };
const main = (t: Entry): PaletteTool => ({ place: 'main', status: 'ready', ...t });
const fly = (parent: PaletteId, t: Entry): PaletteTool => ({
  place: 'flyout',
  parent,
  column: 1,
  status: 'ready',
  ...t,
});
const path = (t: Entry): PaletteTool => ({ place: 'path', status: 'ready', ...t });

/**
 * Auto and manual for one operation (Estlcam: gear and hand). Auto recognises the contour under
 * the pointer; Manual draws a new contour along the drawing, for drawings whose lines do not
 * form the wanted contour by themselves.
 */
const autoManual = (
  parent: PaletteId,
  mode: Mode,
  name: string,
  column: 1 | 2 = 1,
): PaletteTool[] => [
  fly(parent, {
    column,
    id: `${parent}-auto` as PaletteId,
    label: 'Auto',
    estlcam: 'Automatisch',
    hint: `Point at a contour: it lights up. A click makes it ${name}, a box makes all contours inside ${name}.`,
    icon: Cog,
    kind: 'assign',
    mode,
  }),
  fly(parent, {
    column,
    id: `${parent}-manual` as PaletteId,
    label: 'Manual',
    estlcam: 'Manuell',
    hint: 'Click a start point and move along the drawing. Left click takes the suggested way, right click a straight line. Back at the start the contour closes; Enter closes it straight, Backspace takes back a step. Engrave and Carve: Shift+Enter ends it as an open line.',
    icon: Hand,
    kind: 'trace',
    mode,
  }),
];

const FILTERS = [
  ['filter-object', 'Object', 'Objekt', 'A click selects objects with an operation; plain drawing lines are left alone.', Shapes, 'ready'],
  ['filter-drawing', 'Drawing', 'Zeichnung', 'A click selects drawing elements, with or without an operation; Delete then removes them from the drawing.', SquareDashed, 'ready'],
  ['filter-layer', 'Layer', 'Ebene', 'A click selects every object on that DXF layer.', Layers, 'ready'],
  ['filter-file', 'File', 'Datei', 'A click selects everything from that drawing file.', File, 'planned'],
] as const;

/**
 * The palette of the CAM page: main column, flyouts and the path edits of the selection panel.
 * A new feature is a new entry here (or a `planned` entry switched to `ready`), plus its
 * handling in the canvas or a panel; the page layout stays.
 */
export const PALETTE: readonly PaletteTool[] = [
  main({
    id: 'select',
    label: 'Select',
    estlcam: 'Auswählen',
    hint: 'Click objects or drag a box to select them; Shift adds, a click on empty space clears. Right drag pans, the wheel zooms.',
    icon: MousePointer2,
    hotkey: 'W',
    kind: 'select',
  }),
  main({
    id: 'part',
    label: 'Part',
    estlcam: 'Teil',
    hint: 'Cut the contour out of the stock with tabs; its holes are milled out first.',
    icon: Shapes,
    hotkey: 'T',
    kind: 'assign',
    mode: 'part',
  }),
  main({
    id: 'cutout',
    label: 'Cutout',
    estlcam: 'Ausschnitt',
    hint: 'Remove the contour from the stock: the tool cuts inside the edge, with tabs.',
    icon: Scissors,
    hotkey: 'A',
    kind: 'assign',
    mode: 'cutout',
  }),
  main({
    id: 'engrave',
    label: 'Engrave',
    estlcam: 'Gravur',
    hint: 'The tool centre follows the line.',
    icon: PenLine,
    hotkey: 'G',
    kind: 'assign',
    mode: 'outline',
  }),
  main({
    id: 'carve',
    label: 'Carve',
    estlcam: 'Carve',
    hint: 'V-bit: the depth follows the width, corners stay sharp. Needs a V-bit.',
    icon: Spline,
    hotkey: 'C',
    kind: 'assign',
    mode: 'vcarve',
  }),
  main({
    id: 'drill',
    label: 'Drill',
    estlcam: 'Bohren',
    hint: 'A hole of the tool diameter at the centre of the contour, in pecks.',
    icon: CircleDot,
    hotkey: 'B',
    kind: 'assign',
    mode: 'drill',
  }),
  main({
    id: 'text',
    label: 'Text',
    estlcam: 'Text',
    hint: 'Click where the text starts, or let it follow an open line; it is engraved at the job depth.',
    icon: Type,
    kind: 'place',
    status: 'ready',
  }),
  main({
    id: 'zero',
    label: 'Zero point',
    estlcam: 'Nullpunkt',
    hint: 'X0 Y0 is the front-left corner of the workpiece: click where it goes, or use Center or Margin.',
    icon: Crosshair,
    kind: 'place',
  }),
  main({
    id: 'preview',
    label: 'Preview',
    estlcam: 'Vorschau',
    hint: 'Show the tool centre lines, cutting direction and rapids the drawing gives now.',
    icon: Search,
    kind: 'toggle',
  }),
  main({
    id: 'side',
    label: 'Side view',
    estlcam: 'Seitenansicht',
    hint: 'Show the G-code from the front or the side: depths, tabs, workpiece and spoilboard.',
    icon: PanelBottom,
    kind: 'toggle',
  }),

  // Select flyout, column 1: select and the transforms.
  fly('select', {
    id: 'select-plain',
    label: 'Select',
    estlcam: 'Auswählen',
    hint: 'Click objects to select them.',
    icon: MousePointer2,
    kind: 'select',
  }),
  fly('select', {
    id: 'arrange',
    label: 'Move',
    estlcam: 'Schieben',
    hint: 'Move, rotate or copy parts.',
    icon: Move,
    kind: 'panel',
  }),
  fly('select', {
    id: 'mirror',
    label: 'Mirror',
    estlcam: 'Spiegeln',
    hint: 'Mirror the selection left to right or top to bottom about its centre.',
    icon: FlipHorizontal2,
    kind: 'panel',
  }),
  fly('select', {
    id: 'scale',
    label: 'Scale',
    estlcam: 'Skalieren',
    hint: 'Scale the selection in percent about its centre.',
    icon: Scaling,
    kind: 'panel',
  }),
  fly('select', {
    id: 'tile',
    label: 'Tile',
    estlcam: 'Kacheln',
    hint: 'Repeat the selection in columns and rows with a gap between the copies.',
    icon: LayoutGrid,
    kind: 'panel',
  }),
  fly('select', {
    id: 'stamp',
    label: 'Stamp',
    estlcam: 'Stempeln',
    hint: 'Select objects, then click in the drawing: every click puts a copy there, its centre snapped to the nearest corner, line end or circle centre (Ctrl: free), turned by the stamp angle and mirrored when Mirror is set.',
    icon: Stamp,
    kind: 'stamp',
  }),
  fly('select', {
    id: 'ref',
    label: 'Ref',
    estlcam: 'Ref',
    hint: 'Click the point that turning, flipping and stamping go about, instead of the centre of the selection. It stays until you set another one.',
    icon: Plus,
    kind: 'place',
  }),
  // Select flyout, column 2: what a click selects.
  ...FILTERS.map(([id, label, estlcam, hint, icon, status]) =>
    fly('select', { id, label, estlcam, hint, icon, kind: 'filter', column: 2, status }),
  ),

  ...autoManual('part', 'part', 'parts'),
  ...autoManual('cutout', 'cutout', 'cutouts'),
  // Engrave: where the tool runs (column 1), how the contour is picked (column 2), as in Estlcam.
  fly('engrave', {
    id: 'engrave-centre',
    label: 'On the line',
    estlcam: 'Gravur',
    hint: 'The tool centre follows the line. Changes the selected engravings too.',
    icon: SeparatorVertical,
    kind: 'side',
  }),
  fly('engrave', {
    id: 'engrave-right',
    label: 'Right',
    estlcam: 'Gravur rechts',
    hint: 'The tool runs right of the line, its edge on the line, seen in the direction the line was drawn. Changes the selected engravings too.',
    icon: ArrowRightFromLine,
    kind: 'side',
  }),
  fly('engrave', {
    id: 'engrave-left',
    label: 'Left',
    estlcam: 'Gravur links',
    hint: 'The tool runs left of the line, its edge on the line, seen in the direction the line was drawn. Changes the selected engravings too.',
    icon: ArrowLeftFromLine,
    kind: 'side',
  }),
  ...autoManual('engrave', 'outline', 'engravings', 2),
  ...autoManual('carve', 'vcarve', 'V-carvings'),
  fly('drill', {
    id: 'drill-plain',
    label: 'Drill',
    estlcam: 'Bohren',
    hint: 'Click a circle to drill its centre; elsewhere the hole goes to the point picked with the point functions next to it.',
    icon: CircleDot,
    kind: 'assign',
    mode: 'drill',
  }),
  fly('drill', {
    id: 'drill-helix',
    label: 'Circular pocket',
    estlcam: 'Kreistasche',
    hint: 'Click round contours: the hole is milled out completely on a helix, from the centre outwards.',
    icon: Waves,
    kind: 'assign',
    mode: 'circle-pocket',
  }),
  fly('zero', {
    id: 'zero-auto',
    label: 'Automatic',
    estlcam: 'Automatisch',
    hint: 'Click to put X0 Y0 there. It snaps to corners, line ends, circle centres and the grid; hold Ctrl to place it freely.',
    icon: Magnet,
    kind: 'place',
  }),
  fly('zero', {
    id: 'zero-intersect',
    label: 'Crossing',
    estlcam: 'Schnittpunkt von 2 Linien',
    hint: 'Click two straight lines: X0 Y0 goes where they cross, both extended.',
    icon: X,
    kind: 'place',
  }),
  fly('zero', {
    id: 'zero-circle',
    label: 'Circle centre',
    estlcam: 'Kreismittelpunkt',
    hint: 'Click three points along a circle: X0 Y0 goes to its centre.',
    icon: CircleDot,
    kind: 'place',
  }),
  // Text: where it starts, picked like the zero point (Estlcam).
  fly('text', {
    id: 'text-auto',
    label: 'Automatic',
    estlcam: 'Automatisch',
    hint: 'Click where the text starts. It snaps to corners, line ends, circle centres and the grid; hold Ctrl to place it freely. An open line can carry the text instead.',
    icon: Magnet,
    kind: 'place',
  }),
  fly('text', {
    id: 'text-intersect',
    label: 'Crossing',
    estlcam: 'Schnittpunkt von 2 Linien',
    hint: 'Click two straight lines: the text starts where they cross, both extended.',
    icon: X,
    kind: 'place',
  }),
  fly('text', {
    id: 'text-circle',
    label: 'Circle centre',
    estlcam: 'Kreismittelpunkt',
    hint: 'Click three points along a circle: the text starts at its centre.',
    icon: CircleDot,
    kind: 'place',
  }),
  // Stamp: where the copy lands, picked like the zero point (Estlcam). Shown next to the Select
  // flyout in place of the selection filters while Stamp is active.
  fly('select', {
    id: 'stamp-auto',
    label: 'Automatic',
    estlcam: 'Automatisch',
    hint: 'Click where the copy goes: its centre snaps to corners, line ends, circle centres and the grid; hold Ctrl to place it freely.',
    icon: Magnet,
    kind: 'stamp',
    column: 2,
    pointsOf: 'stamp',
  }),
  fly('select', {
    id: 'stamp-intersect',
    label: 'Crossing',
    estlcam: 'Schnittpunkt von 2 Linien',
    hint: 'Click two straight lines: a copy goes where they cross, both extended.',
    icon: X,
    kind: 'stamp',
    column: 2,
    pointsOf: 'stamp',
  }),
  fly('select', {
    id: 'stamp-circle',
    label: 'Circle centre',
    estlcam: 'Kreismittelpunkt',
    hint: 'Click three points along a circle: a copy goes to its centre.',
    icon: CircleDot,
    kind: 'stamp',
    column: 2,
    pointsOf: 'stamp',
  }),
  // Tile in a circle: its centre is picked like the zero point (Estlcam).
  fly('select', {
    id: 'tile-auto',
    label: 'Automatic',
    estlcam: 'Automatisch',
    hint: 'Click the centre of the circle: it snaps to corners, line ends, circle centres and the grid; hold Ctrl to place it freely.',
    icon: Magnet,
    kind: 'place',
    column: 2,
    pointsOf: 'tile',
  }),
  fly('select', {
    id: 'tile-intersect',
    label: 'Crossing',
    estlcam: 'Schnittpunkt von 2 Linien',
    hint: 'Click two straight lines: the circle goes round the point where they cross.',
    icon: X,
    kind: 'place',
    column: 2,
    pointsOf: 'tile',
  }),
  fly('select', {
    id: 'tile-circle',
    label: 'Circle centre',
    estlcam: 'Kreismittelpunkt',
    hint: 'Click three points along a circle: the copies go round its centre.',
    icon: CircleDot,
    kind: 'place',
    column: 2,
    pointsOf: 'tile',
  }),
  // Ref: the point is picked like the zero point (Estlcam).
  fly('select', {
    id: 'ref-auto',
    label: 'Automatic',
    estlcam: 'Automatisch',
    hint: 'Click the reference point: it snaps to corners, line ends, circle centres and the grid; hold Ctrl to place it freely.',
    icon: Magnet,
    kind: 'place',
    column: 2,
    pointsOf: 'ref',
  }),
  fly('select', {
    id: 'ref-intersect',
    label: 'Crossing',
    estlcam: 'Schnittpunkt von 2 Linien',
    hint: 'Click two straight lines: the reference point goes where they cross.',
    icon: X,
    kind: 'place',
    column: 2,
    pointsOf: 'ref',
  }),
  fly('select', {
    id: 'ref-circle',
    label: 'Circle centre',
    estlcam: 'Kreismittelpunkt',
    hint: 'Click three points along a circle: the reference point goes to its centre.',
    icon: CircleDot,
    kind: 'place',
    column: 2,
    pointsOf: 'ref',
  }),
  // Drill: where a hole goes when no circle is in reach, picked like the zero point (Estlcam).
  fly('drill', {
    id: 'drill-auto',
    label: 'Automatic',
    estlcam: 'Automatisch',
    hint: 'A circle near the pointer is drilled at its centre; elsewhere the hole snaps to corners, line ends and the grid. Hold Ctrl to place it freely.',
    icon: Magnet,
    kind: 'point',
    column: 2,
  }),
  fly('drill', {
    id: 'drill-intersect',
    label: 'Crossing',
    estlcam: 'Schnittpunkt von 2 Linien',
    hint: 'Click two straight lines: a hole is drilled where they cross, both extended.',
    icon: X,
    kind: 'point',
    column: 2,
  }),
  fly('drill', {
    id: 'drill-circle',
    label: 'Circle centre',
    estlcam: 'Kreismittelpunkt',
    hint: 'Click three points along a circle: a hole is drilled at its centre.',
    icon: CircleDot,
    kind: 'point',
    column: 2,
  }),
  fly('drill', {
    id: 'drill-thread',
    label: 'Thread',
    estlcam: 'Gewinde',
    hint: 'Click tap holes or studs: a thread is milled round their centre, inside right-hand unless the Thread field says otherwise. Needs a thread mill in the tool list; pitch and size come from the tool.',
    icon: Route,
    kind: 'assign',
    mode: 'thread',
  }),

  // Path edits below the properties of the selection.
  path({
    id: 'tabs',
    label: 'Tabs',
    estlcam: 'Anbinden',
    hint: 'Click a part’s contour to add a tab; a click within twice the tab length of a tab removes it. Drag a tab to move it. Automatic tabs places them by distance.',
    icon: Anchor,
    hotkey: 'U',
    kind: 'place',
  }),
  path({
    id: 'start',
    label: 'Start point',
    estlcam: 'Startpunkt',
    hint: 'Click on a contour: it starts at the point nearest to the click. Without one it starts where the tool comes from.',
    icon: Target,
    kind: 'place',
  }),
  path({
    id: 'lead-in',
    label: 'Lead-in point',
    estlcam: 'Anfahrpunkt',
    hint: 'Two clicks: first the start on the contour, then where the tool goes down (in the waste or a drilled hole). It cuts straight from there to the start.',
    icon: LogIn,
    kind: 'place',
  }),
  path({
    id: 'overcut',
    label: 'Corner overcut',
    estlcam: 'Freifräsen',
    hint: 'Click inside corners of holes, pockets and parts: the tool runs into the corner until it is sharp, so square counterparts fit. Click a corner again to remove it.',
    icon: Triangle,
    kind: 'place',
  }),
  path({
    id: 'pocket',
    label: 'Pocket',
    estlcam: 'Tasche',
    hint: 'Clear the inside of the selected contours down to their depth.',
    icon: Grid2x2,
    hotkey: 'R',
    kind: 'apply',
    mode: 'pocket',
  }),
  path({
    id: 'island',
    label: 'Island',
    estlcam: 'Insel',
    hint: 'Select the outer object: it becomes a pocket, and the objects inside it stay standing as islands.',
    icon: Layers,
    hotkey: 'I',
    kind: 'apply',
    mode: 'island',
  }),
];

export const MAIN_TOOLS = PALETTE.filter((t) => t.place === 'main');
export const PATH_EDITS = PALETTE.filter((t) => t.place === 'path');
export const flyout = (parent: PaletteId, column: 1 | 2) =>
  PALETTE.filter((t) => t.place === 'flyout' && t.parent === parent && t.column === column);

export const toolById = (id: PaletteId) => PALETTE.find((t) => t.id === id)!;

/** The tool a main tile picks: the first ready click tool of its flyout (Auto, Automatic), else itself. */
export function defaultChild(tile: PaletteTool): PaletteTool {
  return (
    [...flyout(tile.id, 1), ...flyout(tile.id, 2)].find(
      (t) =>
        t.status === 'ready' && (t.kind === 'assign' || t.kind === 'select' || t.kind === 'place'),
    ) ?? tile
  );
}

/** The main tool whose flyout holds this tool (path edits belong to Select). */
export const mainOf = (t: PaletteTool): PaletteId =>
  t.place === 'main' ? t.id : t.place === 'flyout' ? t.parent! : 'select';

/** Tooltip text: "Part (Teil) · T. Cut the contour …" */
export function tooltip(t: PaletteTool) {
  const name = t.estlcam && t.estlcam !== t.label ? `${t.label} (${t.estlcam})` : t.label;
  return `${name}${t.hotkey ? ` · ${t.hotkey}` : ''}. ${t.hint}${t.status === 'planned' ? ' Planned.' : ''}`;
}
