import { THROUGH, type Mode, type Shape } from '@/envisix/components/artwork/model';

export type FieldId =
  | 'depth'
  | 'startDepth'
  | 'tabCount'
  | 'tabWidth'
  | 'tabHeight'
  | 'allowance'
  | 'chamfer'
  | 'clearing'
  | 'tool';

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
  status: 'ready' | 'planned';
}

const CUT: readonly Mode[] = ['outline', 'pocket', 'vcarve', 'drill', ...THROUGH];
const ENGRAVE: readonly Mode[] = ['outline', 'pocket', 'vcarve', 'drill'];

/**
 * The property panel's fields for the selected objects. A planned field is listed here so it
 * appears in its place (disabled) until it is built.
 */
export const FIELDS: readonly PropertyField[] = [
  {
    id: 'depth',
    label: 'Depth',
    estlcam: 'Frästiefe',
    hint: 'How deep this object is cut. Empty uses the job depth; through cuts follow the stock.',
    unit: 'mm',
    hotkey: 'Z',
    appliesTo: ENGRAVE,
    status: 'ready',
  },
  {
    id: 'startDepth',
    label: 'Start depth',
    estlcam: 'Start',
    hint: 'Depth where cutting begins, for objects inside an already cleared pocket.',
    unit: 'mm',
    hotkey: 'S',
    appliesTo: CUT,
    status: 'planned',
  },
  {
    id: 'tabCount',
    label: 'Tabs',
    estlcam: 'Haltestege',
    hint: 'Evenly spaced tabs on this part. 0 = none.',
    appliesTo: THROUGH,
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
    status: 'ready',
  },
  {
    id: 'tabHeight',
    label: 'Tab height',
    estlcam: 'Höhe',
    hint: 'How much material a tab leaves standing above the bottom of the cut.',
    unit: 'mm',
    hotkey: 'H',
    appliesTo: THROUGH,
    status: 'ready',
  },
  {
    id: 'allowance',
    label: 'Finishing allowance',
    estlcam: 'Schlichten',
    hint: 'Material left for a finishing pass.',
    unit: 'mm',
    appliesTo: CUT,
    status: 'planned',
  },
  {
    id: 'chamfer',
    label: 'Chamfer',
    estlcam: 'Fase',
    hint: 'Chamfer the edge with a V-bit.',
    unit: 'mm',
    appliesTo: [...THROUGH, 'outline'],
    status: 'planned',
  },
  {
    id: 'clearing',
    label: 'Clearing',
    estlcam: 'Räumen',
    hint: 'Pocket strategy: parallel or along the contour.',
    appliesTo: ['pocket', 'part'],
    status: 'planned',
  },
  {
    id: 'tool',
    label: 'Tool',
    estlcam: 'Wkz',
    hint: 'Tool per object. Today one job uses the installed tool.',
    appliesTo: CUT,
    status: 'planned',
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
