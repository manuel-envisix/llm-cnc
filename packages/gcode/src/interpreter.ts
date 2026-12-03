import type { Bounds3, Vec3 } from '@envisix/shared';
import { linearizeArc } from './arc.ts';
import { parseLine, splitLines } from './parser.ts';
import {
  DEFAULT_MODAL_STATE,
  type Diagnostic,
  type DiagnosticCode,
  type DiagnosticSeverity,
  type InterpretOptions,
  type InterpretResult,
  type ModalState,
  type MotionMode,
  type Segment,
  type ToolChange,
  type WorkCoordinateSystem,
} from './types.ts';

type GGroup =
  | 'motion'
  | 'plane'
  | 'units'
  | 'distance'
  | 'arcDistance'
  | 'feedMode'
  | 'wcs'
  | 'tlo'
  | 'cutterComp'
  | 'pathControl'
  | 'nonModal';
type MGroup = 'stop' | 'spindle' | 'coolant' | 'toolChange';

/** G-codes GRBL 1.1 accepts, by modal group. Anything else is rejected. */
const G_GROUPS: Readonly<Record<string, GGroup>> = {
  '0': 'motion',
  '1': 'motion',
  '2': 'motion',
  '3': 'motion',
  '38.2': 'motion',
  '38.3': 'motion',
  '38.4': 'motion',
  '38.5': 'motion',
  '80': 'motion',
  '17': 'plane',
  '18': 'plane',
  '19': 'plane',
  '20': 'units',
  '21': 'units',
  '90': 'distance',
  '91': 'distance',
  '91.1': 'arcDistance',
  '93': 'feedMode',
  '94': 'feedMode',
  '54': 'wcs',
  '55': 'wcs',
  '56': 'wcs',
  '57': 'wcs',
  '58': 'wcs',
  '59': 'wcs',
  '43.1': 'tlo',
  '49': 'tlo',
  '40': 'cutterComp',
  '61': 'pathControl',
  '4': 'nonModal',
  '10': 'nonModal',
  '28': 'nonModal',
  '28.1': 'nonModal',
  '30': 'nonModal',
  '30.1': 'nonModal',
  '53': 'nonModal',
  '92': 'nonModal',
  '92.1': 'nonModal',
};

const M_GROUPS: Readonly<Record<string, MGroup>> = {
  '0': 'stop',
  '1': 'stop',
  '2': 'stop',
  '30': 'stop',
  '3': 'spindle',
  '4': 'spindle',
  '5': 'spindle',
  '7': 'coolant',
  '8': 'coolant',
  '9': 'coolant',
  '6': 'toolChange',
};

const VALUE_LETTERS = new Set(['X', 'Y', 'Z', 'F', 'S', 'T', 'P', 'R', 'I', 'J', 'K', 'L']);
const UNSUPPORTED_AXES = new Set(['A', 'B', 'C', 'U', 'V', 'W']);
const MM_PER_INCH = 25.4;

type Pos = { x: number | null; y: number | null; z: number | null };

class BoundsAccumulator {
  private min: Pos = { x: null, y: null, z: null };
  private max: Pos = { x: null, y: null, z: null };

  add(p: Pos): void {
    for (const k of ['x', 'y', 'z'] as const) {
      const v = p[k];
      if (v === null) continue;
      const lo = this.min[k];
      const hi = this.max[k];
      this.min[k] = lo === null ? v : Math.min(lo, v);
      this.max[k] = hi === null ? v : Math.max(hi, v);
    }
  }

  result(): Bounds3 | null {
    const { min, max } = this;
    if (min.x === null || min.y === null || min.z === null) return null;
    if (max.x === null || max.y === null || max.z === null) return null;
    return { min: { x: min.x, y: min.y, z: min.z }, max: { x: max.x, y: max.y, z: max.z } };
  }
}

const isKnown = (p: Pos): p is Vec3 => p.x !== null && p.y !== null && p.z !== null;
const dist = (a: Vec3, b: Vec3) => Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
const codeKey = (value: number) => String(value);

/**
 * Interprets a G-code program the way GRBL 1.1 would, without executing it: tracks modal state,
 * produces motion segments in work coordinates and reports diagnostics. Machine-specific checks
 * (envelope, spindle control, tool library) belong to the validation package.
 */
export function interpret(
  source: string | readonly string[],
  options: InterpretOptions = {},
): InterpretResult {
  const lines = splitLines(source);
  const tolerance = options.arcToleranceMm ?? 0.01;
  const state: ModalState = { ...DEFAULT_MODAL_STATE, ...options.initialState };
  const pos: Pos = options.initialPosition
    ? { ...options.initialPosition }
    : { x: null, y: null, z: null };

  const segments: Segment[] = [];
  const diagnostics: Diagnostic[] = [];
  const toolChanges: ToolChange[] = [];
  const bounds = new BoundsAccumulator();
  const cutBounds = new BoundsAccumulator();
  const wcsUsed = new Set<WorkCoordinateSystem>();
  let programEnded = false;
  let warnedAfterEnd = false;
  let warnedUnknownStart = false;
  let warnedInches = false;
  let feedLengthMm = 0;
  let rapidLengthMm = 0;
  if (options.initialPosition) bounds.add(pos);

  const report = (
    severity: DiagnosticSeverity,
    code: DiagnosticCode,
    message: string,
    line: number,
  ) => diagnostics.push({ severity, code, message, line });

  const emit = (kind: Segment['kind'], from: Vec3, to: Vec3, line: number, arc: boolean) => {
    const segment: Segment = {
      kind,
      from,
      to,
      feed: kind === 'feed' ? state.feed : null,
      line,
      wcs: state.wcs,
      arc,
    };
    segments.push(segment);
    const length = dist(from, to);
    if (kind === 'feed') {
      feedLengthMm += length;
      cutBounds.add(from);
      cutBounds.add(to);
    } else {
      rapidLengthMm += length;
    }
  };

  lines.forEach((raw, index) => {
    const lineNo = index + 1;
    const parsed = parseLine(raw, lineNo);
    if (parsed.error) return void report('error', 'SYNTAX', parsed.error, lineNo);
    if (parsed.systemCommand !== undefined) {
      return void report(
        'error',
        'SYSTEM_COMMAND_IN_PROGRAM',
        `GRBL system command '${parsed.systemCommand}' is not allowed in a job`,
        lineNo,
      );
    }
    if (parsed.percent || parsed.words.length === 0) return;
    if (parsed.blockDelete) {
      return void report(
        'error',
        'BLOCK_DELETE_UNSUPPORTED',
        'Block delete (/) is not supported by GRBL',
        lineNo,
      );
    }
    if (programEnded && !warnedAfterEnd) {
      warnedAfterEnd = true;
      report('warning', 'CONTENT_AFTER_PROGRAM_END', 'Program continues after M2/M30', lineNo);
    }

    // ---- collect words ----------------------------------------------------------------------
    const g: Partial<Record<GGroup, string>> = {};
    const m: Partial<Record<MGroup, string>> = {};
    const v: Partial<Record<string, number>> = {};
    let lineError = false;
    const fail = (code: DiagnosticCode, message: string) => {
      lineError = true;
      report('error', code, message, lineNo);
    };

    for (const word of parsed.words) {
      if (word.letter === 'G' || word.letter === 'M') {
        const key = codeKey(word.value);
        const table = word.letter === 'G' ? G_GROUPS : M_GROUPS;
        const group = table[key];
        if (!group) {
          fail(
            word.letter === 'G' ? 'UNSUPPORTED_GCODE' : 'UNSUPPORTED_MCODE',
            `${word.letter}${word.text} is not supported`,
          );
          continue;
        }
        const target = (word.letter === 'G' ? g : m) as Record<string, string>;
        if (target[group] !== undefined) {
          fail('MODAL_GROUP_CONFLICT', `Two ${word.letter}-codes from the same group (${group})`);
          continue;
        }
        target[group] = key;
      } else if (word.letter === 'N') {
        continue;
      } else if (VALUE_LETTERS.has(word.letter)) {
        if (v[word.letter] !== undefined) {
          fail('DUPLICATE_WORD', `Word '${word.letter}' appears twice`);
          continue;
        }
        v[word.letter] = word.value;
      } else if (UNSUPPORTED_AXES.has(word.letter)) {
        fail('UNSUPPORTED_AXIS', `Axis ${word.letter} is not supported (three-axis machine)`);
      } else {
        fail('UNSUPPORTED_WORD', `Word '${word.letter}' is not supported`);
      }
    }
    if (lineError) return;

    // ---- execute in GRBL order of execution -------------------------------------------------
    if (g.feedMode === '93') {
      return void fail('INVERSE_TIME_UNSUPPORTED', 'Inverse time feed mode (G93) is not supported');
    }
    if (g.feedMode === '94') state.feedMode = 'G94';
    if (g.units) state.units = g.units === '20' ? 'G20' : 'G21';
    const scale = state.units === 'G20' ? MM_PER_INCH : 1;
    if (state.units === 'G20' && !warnedInches) {
      warnedInches = true;
      report('info', 'INCHES', 'Program uses inches (G20); values are converted to mm', lineNo);
    }

    if (v.F !== undefined) {
      if (v.F <= 0) return void fail('SYNTAX', 'Feed rate must be positive');
      state.feed = v.F * scale;
    }
    if (v.S !== undefined) {
      if (v.S < 0) return void fail('SYNTAX', 'Spindle speed must not be negative');
      state.spindleSpeed = v.S;
    }
    if (v.T !== undefined) {
      if (!Number.isInteger(v.T) || v.T < 0)
        return void fail('SYNTAX', 'Tool number must be a non-negative integer');
      state.tool = v.T;
    }
    if (m.toolChange)
      toolChanges.push({ line: lineNo, tool: state.tool, segmentIndex: segments.length });
    if (m.spindle) state.spindle = `M${m.spindle}` as ModalState['spindle'];
    if (m.coolant) state.coolant = `M${m.coolant}` as ModalState['coolant'];

    if (g.nonModal === '4' && v.P === undefined) {
      return void fail('DWELL_MISSING_P', 'Dwell (G4) requires a P word');
    }
    if (g.plane) state.plane = `G${g.plane}` as ModalState['plane'];
    if (g.distance) state.distance = g.distance === '90' ? 'G90' : 'G91';
    if (g.wcs) state.wcs = `G${g.wcs}` as WorkCoordinateSystem;
    if (g.tlo) {
      state.toolLengthOffset = g.tlo === '49' ? 'G49' : 'G43.1';
      if (g.tlo === '43.1') {
        report(
          'warning',
          'TOOL_LENGTH_OFFSET',
          'Dynamic tool length offset (G43.1) changes Z inside the job',
          lineNo,
        );
      }
    }

    const nonModal = g.nonModal;
    if (nonModal === '10' || nonModal?.startsWith('92')) {
      return void fail(
        'COORDINATE_CHANGE_IN_PROGRAM',
        `G${nonModal} changes coordinate offsets inside the job; set work offsets outside the program`,
      );
    }
    if (
      nonModal === '28' ||
      nonModal === '28.1' ||
      nonModal === '30' ||
      nonModal === '30.1' ||
      nonModal === '53'
    ) {
      return void fail(
        'MACHINE_COORDINATE_MOVE',
        `G${nonModal} moves in machine coordinates or to stored positions, which cannot be validated`,
      );
    }

    // ---- motion -----------------------------------------------------------------------------
    const hasAxisWords = v.X !== undefined || v.Y !== undefined || v.Z !== undefined;
    if (g.motion) state.motion = `G${g.motion}` as MotionMode;
    const motion = state.motion;

    if (hasAxisWords) {
      if (motion === 'G80')
        return void fail('AXIS_WORDS_WITHOUT_MOTION', 'Axis words with motion cancelled (G80)');
      if (motion.startsWith('G38')) {
        return void fail(
          'PROBE_IN_PROGRAM',
          'Probe moves are not allowed inside jobs; use the guided probing workflow',
        );
      }
      const target: Pos = { ...pos };
      for (const [letter, key] of [
        ['X', 'x'],
        ['Y', 'y'],
        ['Z', 'z'],
      ] as const) {
        const value = v[letter];
        if (value === undefined) continue;
        const mm = value * scale;
        if (state.distance === 'G91') {
          const current = pos[key];
          if (current === null) {
            return void fail(
              'INCREMENTAL_FROM_UNKNOWN',
              `Incremental ${letter} move from an unknown position`,
            );
          }
          target[key] = current + mm;
        } else {
          target[key] = mm;
        }
      }
      if (motion !== 'G0' && state.feed === null) {
        return void fail('FEED_UNDEFINED', `${motion} requires a feed rate (F)`);
      }

      if (motion === 'G2' || motion === 'G3') {
        if (!isKnown(pos) || !isKnown(target)) {
          return void fail('UNKNOWN_START_POSITION', 'Arc from an unknown position');
        }
        const offsets: { i?: number; j?: number; k?: number } = {};
        if (v.I !== undefined) offsets.i = v.I * scale;
        if (v.J !== undefined) offsets.j = v.J * scale;
        if (v.K !== undefined) offsets.k = v.K * scale;
        const arc = linearizeArc({
          start: pos,
          end: target,
          plane: state.plane,
          clockwise: motion === 'G2',
          offsets,
          ...(v.R !== undefined ? { radius: v.R * scale } : {}),
          toleranceMm: tolerance,
        });
        if (!arc.ok) return void fail('ARC_INVALID', arc.error);
        // A copy: `pos` is the live current position and changes with every later move.
        let from: Vec3 = { ...pos } as Vec3;
        for (const point of arc.points) {
          emit('feed', from, point, lineNo, true);
          bounds.add(point);
          from = point;
        }
      } else {
        if (isKnown(pos) && isKnown(target)) {
          emit(motion === 'G0' ? 'rapid' : 'feed', { ...pos }, { ...target }, lineNo, false);
        } else if (!warnedUnknownStart) {
          warnedUnknownStart = true;
          report(
            'info',
            'UNKNOWN_START_POSITION',
            'The program sets X, Y and Z here for the first time; its preview starts at this line',
            lineNo,
          );
        }
        bounds.add(target);
      }
      wcsUsed.add(state.wcs);
      pos.x = target.x;
      pos.y = target.y;
      pos.z = target.z;
    } else if (g.motion === '2' || g.motion === '3') {
      return void fail('MOTION_WITHOUT_AXIS_WORDS', `G${g.motion} requires axis words`);
    }

    // ---- program flow -----------------------------------------------------------------------
    if (m.stop === '0' || m.stop === '1') {
      report('warning', 'PROGRAM_PAUSE', `M${m.stop} pauses the program until cycle start`, lineNo);
    } else if (m.stop === '2' || m.stop === '30') {
      programEnded = true;
      // GRBL program-end resets (gc_execute_line, "program flow").
      Object.assign(state, {
        motion: 'G1',
        plane: 'G17',
        distance: 'G90',
        feedMode: 'G94',
        wcs: 'G54',
        spindle: 'M5',
        coolant: 'M9',
      } satisfies Partial<ModalState>);
    }
  });

  return {
    segments,
    diagnostics,
    toolChanges,
    bounds: bounds.result(),
    cutBounds: cutBounds.result(),
    finalState: state,
    finalPosition: { ...pos },
    lineCount: lines.length,
    programEnded,
    feedLengthMm,
    rapidLengthMm,
    wcsUsed: [...wcsUsed],
  };
}

export const hasErrors = (result: Pick<InterpretResult, 'diagnostics'>): boolean =>
  result.diagnostics.some((d) => d.severity === 'error');
