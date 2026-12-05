import type { GrblActiveState, MachineStatus } from '@envisix/machine-core';
import type { Vec3 } from '@envisix/shared';

/** Parsed GRBL 1.1 response line. */
export type GrblLine =
  | { kind: 'ok' }
  | { kind: 'error'; code: number }
  | { kind: 'alarm'; code: number }
  | { kind: 'welcome'; version: string }
  | { kind: 'status'; report: StatusReport }
  | { kind: 'setting'; id: number; value: number }
  | { kind: 'probe'; position: Vec3; success: boolean }
  | { kind: 'message'; text: string }
  | { kind: 'feedback'; text: string }
  | { kind: 'other'; text: string };

/** Fields of a `<...>` report; positions may be MPos or WPos depending on `$10`. */
export interface StatusReport {
  activeState: GrblActiveState;
  subState?: number;
  mpos?: Vec3;
  wpos?: Vec3;
  wco?: Vec3;
  feedRate?: number;
  spindleSpeed?: number;
  overrides?: { feed: number; rapid: number; spindle: number };
  pins: string;
  buffer?: { plannerBlocksFree: number; rxBytesFree: number };
}

const STATES: readonly GrblActiveState[] = [
  'Idle',
  'Run',
  'Hold',
  'Jog',
  'Alarm',
  'Door',
  'Check',
  'Home',
  'Sleep',
];

const vec = (s: string): Vec3 | undefined => {
  const [x, y, z] = s.split(',').map(Number);
  return x === undefined || y === undefined || z === undefined || [x, y, z].some(Number.isNaN)
    ? undefined
    : { x, y, z };
};

export function parseStatusReport(line: string): StatusReport | null {
  const m = /^<(.*)>$/.exec(line.trim());
  if (!m?.[1]) return null;
  const [stateField, ...fields] = m[1].split('|');
  const [stateName, sub] = (stateField ?? '').split(':');
  const activeState = STATES.find((s) => s === stateName);
  if (!activeState) return null;
  const report: StatusReport = { activeState, pins: '' };
  if (sub !== undefined && sub !== '') report.subState = Number(sub);
  for (const field of fields) {
    const idx = field.indexOf(':');
    const key = idx >= 0 ? field.slice(0, idx) : field;
    const value = idx >= 0 ? field.slice(idx + 1) : '';
    switch (key) {
      case 'MPos': {
        const v = vec(value);
        if (v) report.mpos = v;
        break;
      }
      case 'WPos': {
        const v = vec(value);
        if (v) report.wpos = v;
        break;
      }
      case 'WCO': {
        const v = vec(value);
        if (v) report.wco = v;
        break;
      }
      case 'FS': {
        const [f, s] = value.split(',').map(Number);
        report.feedRate = f ?? 0;
        report.spindleSpeed = s ?? 0;
        break;
      }
      case 'F':
        report.feedRate = Number(value);
        break;
      case 'Ov': {
        const [feed, rapid, spindle] = value.split(',').map(Number);
        report.overrides = { feed: feed ?? 100, rapid: rapid ?? 100, spindle: spindle ?? 100 };
        break;
      }
      case 'Pn':
        report.pins = value;
        break;
      case 'Bf': {
        const [planner, rx] = value.split(',').map(Number);
        report.buffer = { plannerBlocksFree: planner ?? 0, rxBytesFree: rx ?? 0 };
        break;
      }
    }
  }
  return report;
}

export function parseLine(raw: string): GrblLine {
  const line = raw.trim();
  if (line === 'ok') return { kind: 'ok' };
  let m = /^error:(\d+)$/i.exec(line);
  if (m) return { kind: 'error', code: Number(m[1]) };
  m = /^ALARM:(\d+)$/i.exec(line);
  if (m) return { kind: 'alarm', code: Number(m[1]) };
  m = /^Grbl (\S+)/.exec(line);
  if (m?.[1]) return { kind: 'welcome', version: m[1] };
  if (line.startsWith('<')) {
    const report = parseStatusReport(line);
    if (report) return { kind: 'status', report };
  }
  m = /^\$(\d+)=([-+]?[\d.]+)/.exec(line);
  if (m) return { kind: 'setting', id: Number(m[1]), value: Number(m[2]) };
  m = /^\[PRB:([^:]+):([01])\]$/.exec(line);
  if (m?.[1]) {
    const position = vec(m[1]);
    if (position) return { kind: 'probe', position, success: m[2] === '1' };
  }
  m = /^\[MSG:(.*)\]$/.exec(line);
  if (m) return { kind: 'message', text: m[1] ?? '' };
  if (line.startsWith('[')) return { kind: 'feedback', text: line };
  return { kind: 'other', text: line };
}

const DEFAULT_OVERRIDES = { feed: 100, rapid: 100, spindle: 100 };

/**
 * Builds a MachineStatus. GRBL sends WCO and the overrides (Ov) only every few reports, so the
 * last known values fill the gaps.
 */
export function toMachineStatus(
  report: StatusReport,
  lastWco: Vec3,
  lastOverrides: { feed: number; rapid: number; spindle: number } = DEFAULT_OVERRIDES,
): MachineStatus {
  const wco = report.wco ?? lastWco;
  const mpos =
    report.mpos ??
    (report.wpos
      ? { x: report.wpos.x + wco.x, y: report.wpos.y + wco.y, z: report.wpos.z + wco.z }
      : { x: 0, y: 0, z: 0 });
  return {
    activeState: report.activeState,
    ...(report.subState !== undefined ? { subState: report.subState } : {}),
    mpos,
    wco,
    feedRate: report.feedRate ?? 0,
    spindleSpeed: report.spindleSpeed ?? 0,
    overrides: report.overrides ?? lastOverrides,
    pins: {
      limitX: report.pins.includes('X'),
      limitY: report.pins.includes('Y'),
      limitZ: report.pins.includes('Z'),
      probe: report.pins.includes('P'),
    },
    ...(report.buffer ? { buffer: report.buffer } : {}),
  };
}

/** GRBL 1.1 error and alarm texts (subset), for operator-facing messages. */
export const GRBL_ERRORS: Readonly<Record<number, string>> = {
  1: 'G-code words consist of a letter and a value. Letter was not found.',
  2: 'Numeric value format is not valid or missing an expected value.',
  3: "Grbl '$' system command was not recognized or supported.",
  8: "Grbl '$' command cannot be used unless Grbl is IDLE.",
  9: 'G-code locked out during alarm or jog state.',
  15: 'Jog target exceeds machine travel. Command ignored.',
  16: "Jog command with no '=' or contains prohibited g-code.",
  20: 'Unsupported or invalid g-code command found in block.',
  22: 'Feed rate has not yet been set or is undefined.',
  33: 'The motion command has an invalid target.',
};

export const GRBL_ALARMS: Readonly<Record<number, string>> = {
  1: 'Hard limit triggered. Machine position is likely lost due to sudden and immediate halt.',
  2: 'G-code motion target exceeds machine travel.',
  3: 'Reset while in motion. Machine position is likely lost.',
  4: 'Probe fail. The probe is not in the expected initial state before starting probe cycle.',
  5: 'Probe fail. Probe did not contact the workpiece within the programmed travel.',
  6: 'Homing fail. Reset during active homing cycle.',
  7: 'Homing fail. Safety door was opened during active homing cycle.',
  8: 'Homing fail. Cycle failed to clear limit switch when pulling off.',
  9: 'Homing fail. Could not find limit switch within search distance.',
};

/** Strips comments/whitespace for transmission; returns '' for lines with nothing to send. */
export function cleanLine(line: string): string {
  return line
    .replace(/\(.*?\)/g, '')
    .replace(/;.*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const fmt = (v: number) => (Math.round(v * 1000) / 1000).toFixed(3).replace(/\.?0+$/, '') || '0';
export const formatAxes = (values: Partial<Record<'X' | 'Y' | 'Z', number>>) =>
  (['X', 'Y', 'Z'] as const)
    .filter((a) => values[a] !== undefined)
    .map((a) => `${a}${fmt(values[a] ?? 0)}`)
    .join(' ');
