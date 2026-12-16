import { THROUGH, type Mode, type Shape } from '@/envisix/components/artwork/model';

export type FieldId =
  | 'nr'
  | 'depth'
  | 'startDepth'
  | 'tabCount'
  | 'carveWidth'
  | 'tabWidth'
  | 'tabHeight'
  | 'allowance'
  | 'tool'
  | 'chamfer'
  | 'chamferTool'
  | 'clearing'
  | 'thread'
  | 'finishTool'
  | 'pocketTool';

export interface PropertyField {
  id: FieldId;
  label: string;
  /** The Estlcam term, shown in the tooltip. */
  estlcam: string;
  hint: string;
  unit?: 'mm';
  /** Focus key (Estlcam: Z depth, S start depth, L tab length, H tab height). */
  hotkey?: string;
  /** Operations the field applies to; for the others the panel shows N/A. */
  appliesTo: readonly Mode[];
  /** Field colour as in Estlcam: depth fields green, tab fields salmon, tools by pass. */
  tone: 'depth' | 'tab' | 'finish' | 'plain';
  status: 'ready' | 'planned';
}

const CUT: readonly Mode[] = [
  'outline',
  'pocket',
  'vcarve',
  'drill',
  'circle-pocket',
  'thread',
  ...THROUGH,
];
/** What can be chamfered (Estlcam Fase): parts, holes and pockets. */
const CHAMFER: readonly Mode[] = [...THROUGH, 'pocket', 'circle-pocket'];
const ENGRAVE: readonly Mode[] = ['outline', 'pocket', 'vcarve', 'drill', 'circle-pocket', 'thread'];

/**
 * The fields of the selection panel, in reading order of its two columns (as Estlcam lays them
 * out). A planned field is listed so it appears in its place, disabled, until it is built.
 */
export const FIELDS: readonly PropertyField[] = [
  {
    id: 'depth',
    label: 'Depth',
    estlcam: 'Frästiefe',
    hint: 'How deep this object is cut. Empty uses the job depth ("Ask" while there is none); through cuts follow the stock.',
    unit: 'mm',
    hotkey: 'Z',
    appliesTo: ENGRAVE,
    tone: 'depth',
    status: 'ready',
  },
  {
    id: 'startDepth',
    label: 'Start',
    estlcam: 'Start',
    hint: 'Depth where cutting begins, for objects in the floor of an already cleared pocket: start 5 and depth 10 cut from 5 to 15 mm.',
    unit: 'mm',
    hotkey: 'S',
    appliesTo: ['outline', 'pocket', 'drill', 'circle-pocket'],
    tone: 'depth',
    status: 'ready',
  },
  {
    id: 'tabCount',
    label: 'Tabs',
    estlcam: 'Haltestege',
    hint: 'Evenly spaced tabs on this part. 0 = none. Placed tabs (Tabs tool) replace them.',
    appliesTo: THROUGH,
    tone: 'tab',
    status: 'ready',
  },
  {
    id: 'carveWidth',
    label: 'Width',
    estlcam: 'Breite',
    hint: 'Maximum width of the carve: the V-bit goes no deeper than it cuts this wide, and the floor below is cleared. The same limit as the depth, given as a width; Estlcam starts with the tool diameter.',
    unit: 'mm',
    appliesTo: ['vcarve'],
    tone: 'depth',
    status: 'ready',
  },
  {
    id: 'tabWidth',
    label: 'Tab length',
    estlcam: 'Anbindung',
    hint: 'Length of each tab along the contour.',
    unit: 'mm',
    hotkey: 'L',
    appliesTo: THROUGH,
    tone: 'tab',
    status: 'ready',
  },
  {
    id: 'tabHeight',
    label: 'Height',
    estlcam: 'Höhe',
    hint: 'How much material a tab leaves standing above the bottom of the cut. A height at or above the cut depth keeps the tab as high as the material, like Estlcam\'s Full.',
    unit: 'mm',
    hotkey: 'H',
    appliesTo: THROUGH,
    tone: 'tab',
    status: 'ready',
  },
  {
    id: 'allowance',
    label: 'Finishing',
    estlcam: 'Schlichten',
    hint: 'Finishing allowance: the wall is roughed this far from the line, then cut to size in one pass at full depth. Negative takes that much more off: a pocket gets bigger, a part smaller (-0.3 for a pocket a part must fit into). Empty uses the job value.',
    unit: 'mm',
    appliesTo: ['pocket', 'circle-pocket', ...THROUGH],
    tone: 'finish',
    status: 'ready',
  },
  {
    id: 'tool',
    label: 'Tool',
    estlcam: 'Wkz.',
    hint: 'Tool of this object (empty: the tool chosen in the tool table). A drawing with several tools becomes one job per tool; run them one after the other with a tool change between.',
    appliesTo: CUT,
    tone: 'finish',
    status: 'ready',
  },
  {
    id: 'chamfer',
    label: 'Chamfer',
    estlcam: 'Fase',
    hint: 'Width of the chamfer on the top edge, cut in the waste with the V-bit chosen next to it: outside a part, inside a hole or pocket. Empty: none.',
    unit: 'mm',
    appliesTo: CHAMFER,
    tone: 'plain',
    status: 'ready',
  },
  {
    id: 'chamferTool',
    label: 'Tool',
    estlcam: 'Wkz.',
    hint: 'The V-bit that cuts the chamfer. The chamfer becomes a job of its own in the program, before the parts are cut free.',
    appliesTo: CHAMFER,
    tone: 'plain',
    status: 'ready',
  },
  {
    id: 'clearing',
    label: 'Pocketing',
    estlcam: 'Ausräumen',
    hint: 'How the pocket is cleared. Linear: lines across it, then once along the wall; fast, the tool cuts at full width in places. Parallel: rings from the inside out, at most 45 % stepover.',
    appliesTo: ['pocket'],
    tone: 'finish',
    status: 'ready',
  },
  {
    id: 'pocketTool',
    label: 'Tool',
    estlcam: 'Räumwerkzeug',
    hint: 'A bigger tool that clears the pocket first, in a job at the start of the program. The object tool then cuts only what it could not reach: corners and narrow places. Empty: the object tool clears all.',
    appliesTo: ['pocket'],
    tone: 'finish',
    status: 'ready',
  },
  {
    id: 'thread',
    label: 'Thread',
    estlcam: 'Gewinde',
    hint: 'Inside (a tapped hole) or outside (a stud: the circle is its outside), right- or left-hand. Pitch and size come from the thread mill.',
    appliesTo: ['thread'],
    tone: 'finish',
    status: 'ready',
  },
  {
    id: 'finishTool',
    label: 'Tool',
    estlcam: 'Wkz.',
    hint: 'Tool of the finishing pass, e.g. a thin end mill for the wall after a thick one roughed. Needs a finishing allowance. It becomes a job of its own in the program, after the roughing. Empty: the object tool finishes.',
    appliesTo: ['pocket', 'circle-pocket', ...THROUGH],
    tone: 'finish',
    status: 'ready',
  },
];

/** Whether a field applies to every one of the selected objects. */
export const appliesToAll = (field: PropertyField, shapes: readonly Shape[]) =>
  shapes.length > 0 && shapes.every((s) => field.appliesTo.includes(s.mode));

/** The common value of the selection, or 'mixed'; undefined when nothing is selected. */
export function common<T>(shapes: readonly Shape[], pick: (s: Shape) => T): T | 'mixed' | undefined {
  if (shapes.length === 0) return undefined;
  const first = pick(shapes[0]!);
  return shapes.every((s) => pick(s) === first) ? first : 'mixed';
}

export const fieldTooltip = (f: PropertyField) =>
  `${f.label} (${f.estlcam})${f.hotkey ? ` · ${f.hotkey}` : ''}. ${f.hint}${
    f.status === 'planned' ? ' Planned.' : ''
  }`;
