import type { Axis, GrblSettings, Vec3 } from '@envisix/shared';

/** GRBL 1.1 `activeState` values from `<...>` status reports. */
export type GrblActiveState =
  'Idle' | 'Run' | 'Hold' | 'Jog' | 'Alarm' | 'Door' | 'Check' | 'Home' | 'Sleep';

/** A decoded GRBL status report, normalized to mm. */
export interface MachineStatus {
  activeState: GrblActiveState;
  /** e.g. Hold:0 / Hold:1, Door:n */
  subState?: number;
  /** Machine position. */
  mpos: Vec3;
  /** Work coordinate offset of the active WCS: wpos = mpos - wco. */
  wco: Vec3;
  feedRate: number;
  spindleSpeed: number;
  overrides: { feed: number; rapid: number; spindle: number };
  pins: { limitX: boolean; limitY: boolean; limitZ: boolean; probe: boolean };
  buffer?: { plannerBlocksFree: number; rxBytesFree: number };
}

export const workPosition = (s: Pick<MachineStatus, 'mpos' | 'wco'>): Vec3 => ({
  x: s.mpos.x - s.wco.x,
  y: s.mpos.y - s.wco.y,
  z: s.mpos.z - s.wco.z,
});

export type AdapterEvent =
  | { type: 'connected'; firmware?: string }
  | { type: 'disconnected'; reason: 'requested' | 'lost'; message?: string }
  | { type: 'status'; status: MachineStatus }
  | { type: 'alarm'; code: number; message: string }
  | { type: 'error'; code: number; message: string }
  /** GRBL feedback message, e.g. `[MSG:'$H'|'$X' to unlock]`. */
  | { type: 'message'; text: string }
  /** Controller restarted (soft reset or reboot): GRBL welcome banner seen. */
  | { type: 'reset' }
  | { type: 'streamProgress'; progress: StreamProgress };

export type AdapterListener = (event: AdapterEvent) => void;
export type Unsubscribe = () => void;

/**
 * Jog request, mm. `distance` is incremental (`$J=G91 G21 ...`); `machineTarget` is absolute in
 * machine coordinates (`$J=G53 G90 G21 ...`). Exactly one must be given.
 */
export interface JogRequest {
  distance?: Partial<Record<Axis, number>>;
  machineTarget?: Partial<Record<Axis, number>>;
  feedRateMmPerMin: number;
  /**
   * Travel calibration (operator only): one X or Y step of at most CALIBRATION_STEP_MAX_MM at most
   * CALIBRATION_FEED_MAX_MM_PER_MIN, allowed up to CALIBRATION_EXTRA_MM past the far end of the
   * profile travel. The home side stays at machine 0.
   */
  calibration?: boolean;
}

/** How far past the profile's far end a calibration jog may go (mm). */
export const CALIBRATION_EXTRA_MM = 50;
/** Longest single calibration step (mm). */
export const CALIBRATION_STEP_MAX_MM = 5;
/** Fastest calibration feed (mm/min). */
export const CALIBRATION_FEED_MAX_MM_PER_MIN = 500;

/** Single-axis probe cycle (`G38.2`, incremental), mm. */
export interface ProbeRequest {
  axis: 'X' | 'Y' | 'Z';
  /** Signed travel limit relative to the current position, e.g. -30: down at most 30 mm. */
  travelMm: number;
  feedRateMmPerMin: number;
}

export interface ProbeCycleResult {
  /** Machine position where the probe triggered. */
  position: Vec3;
}

export interface StreamProgress {
  totalLines: number;
  /** Lines fully executed (motion complete). */
  completedLines: number;
  /** 1-based program line currently executing, null when finished. */
  currentLine: number | null;
}

export type WorkCoordinateSystemId = 'G54' | 'G55' | 'G56' | 'G57' | 'G58' | 'G59';

/** Sets the work offset so the current position reads `values` (G10 L20). */
export interface WorkOffsetRequest {
  wcs: WorkCoordinateSystemId;
  values: Partial<Record<Axis, number>>;
  /**
   * `here` (default): the current position gets these work coordinates (`G10 L20`).
   * `machine`: the origin of the work coordinate system lies at these machine coordinates
   * (`G10 L2`); the machine does not move and needs a known position.
   */
  mode?: 'here' | 'machine';
}

/** GRBL feed override real-time commands (0x90–0x94). */
export type FeedOverrideStep = 'reset' | 'coarse+' | 'coarse-' | 'fine+' | 'fine-';

export type { GrblSettings };
