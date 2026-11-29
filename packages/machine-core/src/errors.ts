import type { MachineCommandName, MachineState } from './state.ts';

export type RejectionCode =
  | 'FORBIDDEN_ACTOR'
  | 'NOT_CONTROL_OWNER'
  | 'CONTROL_HELD'
  | 'ILLEGAL_STATE'
  | 'INVALID_REQUEST'
  | 'OUT_OF_ENVELOPE'
  | 'NOT_READY'
  | 'APPROVAL_INVALID'
  | 'ADAPTER_ERROR';

/** A command was refused before or by the adapter. The machine did not act on it. */
export class CommandRejectedError extends Error {
  override name = 'CommandRejectedError';
  constructor(
    readonly code: RejectionCode,
    message: string,
    readonly command: MachineCommandName,
    readonly state: MachineState,
  ) {
    super(message);
  }
}
