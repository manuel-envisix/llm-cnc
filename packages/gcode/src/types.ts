import type { Bounds3, Vec3 } from '@envisix/shared';

export type MotionMode = 'G0' | 'G1' | 'G2' | 'G3' | 'G38.2' | 'G38.3' | 'G38.4' | 'G38.5' | 'G80';
export type Plane = 'G17' | 'G18' | 'G19';
export type Units = 'G20' | 'G21';
export type DistanceMode = 'G90' | 'G91';
export type FeedMode = 'G93' | 'G94';
export type WorkCoordinateSystem = 'G54' | 'G55' | 'G56' | 'G57' | 'G58' | 'G59';
export type SpindleState = 'M3' | 'M4' | 'M5';
export type CoolantState = 'M7' | 'M8' | 'M9';

/** Modal state as tracked by GRBL 1.1 (subset relevant to Envisix). Lengths are in mm. */
export interface ModalState {
  motion: MotionMode;
  plane: Plane;
  units: Units;
  distance: DistanceMode;
  feedMode: FeedMode;
  wcs: WorkCoordinateSystem;
  spindle: SpindleState;
  coolant: CoolantState;
  toolLengthOffset: 'G49' | 'G43.1';
  /** Current feed rate in mm/min, null until an F word is seen. */
  feed: number | null;
  spindleSpeed: number;
  /** Selected tool number (T word), null if none selected. */
  tool: number | null;
}

/** GRBL power-up defaults. */
export const DEFAULT_MODAL_STATE: Readonly<ModalState> = Object.freeze({
  motion: 'G0',
  plane: 'G17',
  units: 'G21',
  distance: 'G90',
  feedMode: 'G94',
  wcs: 'G54',
  spindle: 'M5',
  coolant: 'M9',
  toolLengthOffset: 'G49',
  feed: null,
  spindleSpeed: 0,
  tool: null,
});

export type SegmentKind = 'rapid' | 'feed';

/** A straight motion segment in work coordinates (mm) of `wcs`. Arcs are linearized. */
export interface Segment {
  kind: SegmentKind;
  from: Vec3;
  to: Vec3;
  /** mm/min, null for rapids. */
  feed: number | null;
  line: number;
  wcs: WorkCoordinateSystem;
  /** True if this segment is part of a linearized arc. */
  arc: boolean;
}

export type DiagnosticSeverity = 'error' | 'warning' | 'info';

export type DiagnosticCode =
  | 'SYNTAX'
  | 'SYSTEM_COMMAND_IN_PROGRAM'
  | 'BLOCK_DELETE_UNSUPPORTED'
  | 'UNSUPPORTED_GCODE'
  | 'UNSUPPORTED_MCODE'
  | 'UNSUPPORTED_WORD'
  | 'UNSUPPORTED_AXIS'
  | 'DUPLICATE_WORD'
  | 'MODAL_GROUP_CONFLICT'
  | 'FEED_UNDEFINED'
  | 'INVERSE_TIME_UNSUPPORTED'
  | 'AXIS_WORDS_WITHOUT_MOTION'
  | 'MOTION_WITHOUT_AXIS_WORDS'
  | 'ARC_INVALID'
  | 'INCREMENTAL_FROM_UNKNOWN'
  | 'UNKNOWN_START_POSITION'
  | 'DWELL_MISSING_P'
  | 'PROBE_IN_PROGRAM'
  | 'COORDINATE_CHANGE_IN_PROGRAM'
  | 'MACHINE_COORDINATE_MOVE'
  | 'TOOL_LENGTH_OFFSET'
  | 'PROGRAM_PAUSE'
  | 'CONTENT_AFTER_PROGRAM_END'
  | 'INCHES';

export interface Diagnostic {
  severity: DiagnosticSeverity;
  code: DiagnosticCode;
  message: string;
  line: number;
}

/** An `M6` occurrence. Envisix never sends M6 to GRBL (ADR-0005). */
export interface ToolChange {
  line: number;
  tool: number | null;
  /** Index into `segments` of the first segment after the tool change. */
  segmentIndex: number;
}

export interface InterpretResult {
  segments: Segment[];
  diagnostics: Diagnostic[];
  toolChanges: ToolChange[];
  /** Bounds of all known target positions, in work coordinates. null if nothing moved. */
  bounds: Bounds3 | null;
  /** Bounds of cutting (feed) segments only. */
  cutBounds: Bounds3 | null;
  finalState: ModalState;
  /** Final position; axes never positioned are null. */
  finalPosition: { x: number | null; y: number | null; z: number | null };
  lineCount: number;
  programEnded: boolean;
  /** Total length of feed and rapid moves in mm. */
  feedLengthMm: number;
  rapidLengthMm: number;
  /** Work coordinate systems used by motion. */
  wcsUsed: WorkCoordinateSystem[];
}

export interface InterpretOptions {
  /** Start position in work coordinates. If omitted, axes are unknown until first positioned. */
  initialPosition?: Vec3;
  initialState?: Partial<ModalState>;
  /** Maximum chord deviation for arc linearization (mm). Default 0.01. */
  arcToleranceMm?: number;
}
