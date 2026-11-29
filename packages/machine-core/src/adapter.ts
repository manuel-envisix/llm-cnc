import type {
  AdapterListener,
  FeedOverrideStep,
  GrblSettings,
  JogRequest,
  ProbeCycleResult,
  ProbeRequest,
  Unsubscribe,
  WorkOffsetRequest,
} from './types.ts';

export type AdapterKind = 'simulation' | 'grbl';

/**
 * High-level access to one machine controller. Implemented by `SimulatedMachineAdapter`
 * (packages/simulator) and `GrblMachineAdapter` (packages/cncjs-adapter).
 *
 * Only `MachineController` may call an adapter. AI, MCP and HTTP code never see one.
 *
 * Queued commands resolve when GRBL acknowledges them (`ok`), or — for `home` — when the cycle
 * completes, and reject with `AdapterCommandError` on `error:n` or an alarm. Real-time commands
 * are fire-and-forget; their effect shows in later status reports.
 */
export interface MachineAdapter {
  readonly kind: AdapterKind;
  /** Human-readable description, e.g. "Simulated Cyclne router" or "GRBL on COM3 via CNCjs". */
  readonly description: string;

  connect(): Promise<void>;
  disconnect(): Promise<void>;
  subscribe(listener: AdapterListener): Unsubscribe;

  // Real-time commands (bypass the GRBL line buffer).
  requestStatus(): void;
  feedHold(): void;
  cycleStart(): void;
  softReset(): void;
  jogCancel(): void;
  feedOverride(step: FeedOverrideStep): void;

  // Queued commands.
  home(): Promise<void>;
  unlock(): Promise<void>;
  jog(request: JogRequest): Promise<void>;
  setWorkOffset(request: WorkOffsetRequest): Promise<void>;
  readSettings(): Promise<GrblSettings>;
  /** Raw line for the local operator console. Returns response lines before `ok`. */
  sendLine(line: string): Promise<string[]>;
  /** Probe cycle (`G38.2`). Rejects with an `alarm` error (ALARM 5) when nothing is touched. */
  probe(request: ProbeRequest): Promise<ProbeCycleResult>;
  /**
   * Streams a validated program. Emits `streamProgress` events; resolves when the last motion has
   * completed, rejects on error, alarm, reset or disconnect. Feed hold / cycle start pause and
   * resume it. Only `MachineController.runProgram` calls this.
   */
  stream(program: readonly string[]): Promise<void>;
}

/**
 * Byte/line transport below an adapter: serial port, CNCjs socket, in-memory loopback or a future
 * remote hardware gateway. Lets adapter protocol code be tested without hardware.
 */
export interface MachineTransport {
  readonly description: string;
  open(): Promise<void>;
  close(): Promise<void>;
  readonly isOpen: boolean;
  /** Writes a line; the transport appends the line terminator. */
  writeLine(line: string): void;
  /** Writes a single real-time byte (e.g. 0x18 soft reset). */
  writeRealtime(byte: number): void;
  onLine(listener: (line: string) => void): Unsubscribe;
  onClose(listener: (reason: 'requested' | 'lost', error?: Error) => void): Unsubscribe;
}

export class AdapterCommandError extends Error {
  override name = 'AdapterCommandError';
  constructor(
    message: string,
    readonly kind: 'error' | 'alarm' | 'not-connected' | 'disconnected' | 'timeout' | 'reset',
    readonly code?: number,
  ) {
    super(message);
  }
}

/** GRBL real-time command bytes. */
export const GRBL_REALTIME = {
  status: 0x3f, // '?'
  cycleStart: 0x7e, // '~'
  feedHold: 0x21, // '!'
  softReset: 0x18, // Ctrl-X
  jogCancel: 0x85,
  feedOverride: { reset: 0x90, 'coarse+': 0x91, 'coarse-': 0x92, 'fine+': 0x93, 'fine-': 0x94 },
} as const;
