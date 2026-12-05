import type { GrblActiveState, MachineStatus } from './types.ts';

/** Envisix machine states (docs/machine-state-model.md §1). */
export type MachineState =
  | 'DISCONNECTED'
  | 'CONNECTING'
  | 'CONNECTED_UNKNOWN'
  | 'ALARM'
  | 'IDLE'
  | 'JOGGING'
  | 'HOMING'
  | 'PROBING'
  | 'RUNNING'
  | 'HOLD'
  | 'TOOL_CHANGE'
  | 'BLOCKED'
  | 'CONNECTION_LOST';

/** Reference flags, orthogonal to state (docs/machine-state-model.md §2). */
export interface ReferenceFlags {
  xyHomed: boolean;
  zReferenced: boolean;
  workOffsetValid: boolean;
  statusFresh: boolean;
}

export const CLEARED_FLAGS: Readonly<ReferenceFlags> = Object.freeze({
  xyHomed: false,
  zReferenced: false,
  workOffsetValid: false,
  statusFresh: false,
});

export type MachineCommandName =
  | 'connect'
  | 'disconnect'
  | 'readSettings'
  | 'home'
  | 'unlock'
  | 'jog'
  | 'jogCancel'
  | 'setWorkZero'
  | 'feedHold'
  | 'resume'
  | 'softStop'
  | 'softReset'
  | 'feedOverride'
  | 'console'
  | 'probe'
  | 'runProgram'
  | 'setTool';

const CONNECTED: readonly MachineState[] = [
  'CONNECTED_UNKNOWN',
  'ALARM',
  'IDLE',
  'JOGGING',
  'HOMING',
  'PROBING',
  'RUNNING',
  'HOLD',
  'TOOL_CHANGE',
  'BLOCKED',
];

/** Command legality (docs/machine-state-model.md §4). */
export const COMMAND_LEGALITY: Readonly<Record<MachineCommandName, readonly MachineState[]>> = {
  connect: ['DISCONNECTED', 'CONNECTION_LOST'],
  disconnect: CONNECTED.filter((s) => s !== 'RUNNING'),
  readSettings: ['CONNECTED_UNKNOWN', 'ALARM', 'IDLE', 'BLOCKED'],
  home: ['CONNECTED_UNKNOWN', 'IDLE', 'ALARM'],
  unlock: ['ALARM'],
  // JOGGING: GRBL queues further jogs (hold-to-jog sends short segments back to back).
  jog: ['IDLE', 'CONNECTED_UNKNOWN', 'JOGGING'],
  jogCancel: ['JOGGING', 'HOLD'],
  setWorkZero: ['IDLE'],
  // Stopping is never gated (docs/safety.md §2.5): in every connected state, so a stale or
  // misreported state can never disable the stop of a moving machine.
  feedHold: CONNECTED,
  resume: ['HOLD'],
  softStop: CONNECTED,
  softReset: CONNECTED,
  feedOverride: CONNECTED,
  console: ['IDLE', 'CONNECTED_UNKNOWN', 'ALARM'],
  probe: ['IDLE'],
  runProgram: ['IDLE'],
  setTool: ['DISCONNECTED', 'CONNECTION_LOST', 'CONNECTED_UNKNOWN', 'ALARM', 'IDLE', 'BLOCKED'],
};

export const isCommandAllowed = (command: MachineCommandName, state: MachineState): boolean =>
  COMMAND_LEGALITY[command].includes(state);

/** Commands that never move the machine or reduce its safety; allowed without a control lease. */
export const SAFETY_COMMANDS: ReadonlySet<MachineCommandName> = new Set([
  'feedHold',
  'softStop',
  'softReset',
  'jogCancel',
  'readSettings',
]);

/**
 * Commands AI/MCP actors may issue at this layer without a human-approved operator identity:
 * reading, and the commands that only stop motion.
 */
export const NON_OPERATOR_COMMANDS: ReadonlySet<MachineCommandName> = new Set([
  'readSettings',
  'feedHold',
  'softStop',
  'jogCancel',
]);

export type Activity = 'none' | 'connecting' | 'homing' | 'jogging' | 'probing' | 'streaming';

/**
 * Maps a GRBL status to an Envisix state, given what the controller is currently doing.
 */
export function stateFromStatus(
  status: Pick<MachineStatus, 'activeState'>,
  activity: Activity,
  previous: MachineState,
): MachineState {
  const s: GrblActiveState = status.activeState;
  switch (s) {
    case 'Alarm':
      return 'ALARM';
    case 'Idle':
      // GRBL reports Idle whenever its planner runs empty, also between the lines of a program
      // we are still streaming. The program is not finished until the stream ends.
      if (activity === 'streaming') return previous === 'TOOL_CHANGE' ? 'TOOL_CHANGE' : 'RUNNING';
      return 'IDLE';
    case 'Hold':
      return 'HOLD';
    case 'Jog':
      return 'JOGGING';
    case 'Home':
      return 'HOMING';
    case 'Run':
      if (activity === 'homing') return 'HOMING';
      if (activity === 'probing') return 'PROBING';
      if (activity === 'streaming') return previous === 'TOOL_CHANGE' ? 'TOOL_CHANGE' : 'RUNNING';
      // Motion we did not start (e.g. console command) — still "running", never idle.
      return 'RUNNING';
    case 'Door':
    case 'Check':
      return 'BLOCKED';
    case 'Sleep':
      return 'CONNECTED_UNKNOWN';
  }
}
